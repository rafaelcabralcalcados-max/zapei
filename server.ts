import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import * as webpush from 'web-push';
import type { PushSubscription as WebPushSubscription } from 'web-push';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  buildAsaasSplitEntries,
  calculateOrderSplit,
} from './src/lib/splitCalculator.ts';
import {
  computeNext30DayPlanEndMs,
} from './src/lib/subscriptionPlanUtils.ts';
import type {
  AsaasSplitEntry,
  OrderSplitBreakdown,
  SplitPaymentMethod,
  SubscriptionStatus,
} from './src/types/zapei.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase projectId & databaseId (verifyIdToken is stateless; Firestore REST uses user's own Bearer token)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseAppletConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf-8')
) as { projectId?: string; firestoreDatabaseId?: string };

const firebaseProjectId = firebaseAppletConfig.projectId || '';
const firebaseDatabaseId = firebaseAppletConfig.firestoreDatabaseId || '(default)';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseProjectId });
const adminAuth = getAuth(adminApp);

// --- Persistent VAPID Keys (W3C Web Push for Android Chrome, iOS 16.4+ PWA, Desktop) ---
const vapidStorePath = path.resolve(__dirname, '.zapei-vapid.json');

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

function normalizeBase64Url(value: string): string {
  return value
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function deriveVapidPublicKey(privateKey: string): string | null {
  try {
    const normalized = normalizeBase64Url(privateKey);
    const keyBuf = Buffer.from(normalized, 'base64url');
    if (keyBuf.length !== 32) return null;
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(keyBuf);
    const derivedPublic = ecdh.getPublicKey().toString('base64url');
    return derivedPublic.length === 87 ? derivedPublic : null;
  } catch {
    return null;
  }
}

function isValidVapidKeyPair(publicKey: string, privateKey: string): boolean {
  const derivedPublic = deriveVapidPublicKey(privateKey);
  if (!derivedPublic) return false;
  return derivedPublic === normalizeBase64Url(publicKey);
}

function sanitizeVapidSubject(raw: string | undefined): string {
  const cleaned = (raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (cleaned.startsWith('mailto:') || cleaned.startsWith('https://')) {
    return cleaned;
  }
  return 'mailto:suporte.chatfi@gmail.com';
}

function loadOrCreateVapidKeys(): VapidKeys {
  const envPublic = normalizeBase64Url(process.env.VAPID_PUBLIC_KEY || '');
  const envPrivate = normalizeBase64Url(process.env.VAPID_PRIVATE_KEY || '');
  if (envPrivate) {
    const derivedPublic = deriveVapidPublicKey(envPrivate);
    if (derivedPublic) {
      if (envPublic && envPublic !== derivedPublic) {
        console.warn(
          '[push] VAPID_PUBLIC_KEY env var did not match VAPID_PRIVATE_KEY; auto-deriving the matching P-256 public key to prevent 403 rejections.'
        );
      }
      return {
        publicKey: derivedPublic,
        privateKey: envPrivate,
      };
    }
    console.warn(
      '[push] VAPID_PRIVATE_KEY env var is not a valid 32-byte P-256 key; falling back to local VAPID keypair.'
    );
  }
  if (fs.existsSync(vapidStorePath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(vapidStorePath, 'utf-8')) as VapidKeys;
      if (saved.publicKey && saved.privateKey && isValidVapidKeyPair(saved.publicKey, saved.privateKey)) {
        return saved;
      }
    } catch {
      // regenerate below
    }
  }
  const generated = webpush.generateVAPIDKeys();
  fs.writeFileSync(vapidStorePath, JSON.stringify(generated, null, 2), { mode: 0o600 });
  return generated;
}

const vapidKeys = loadOrCreateVapidKeys();
const vapidPairValid = isValidVapidKeyPair(vapidKeys.publicKey, vapidKeys.privateKey);
const vapidKeyHash = crypto
  .createHash('sha256')
  .update(vapidKeys.publicKey.replace(/=+$/g, '').trim())
  .digest('hex')
  .slice(0, 16);
const vapidSubject = sanitizeVapidSubject(process.env.VAPID_SUBJECT);
webpush.setVapidDetails(vapidSubject, vapidKeys.publicKey, vapidKeys.privateKey);

// --- Persistent Per-User Push Subscription Store (Bound to Current VAPID Key Hash) ---
const subsStorePath = path.resolve(__dirname, '.zapei-push-subs.json');

type SubscriptionMap = Record<string, WebPushSubscription[]>;

interface PersistedSubStore {
  vapidKeyHash: string;
  byUid: SubscriptionMap;
  revokedHashes?: string[];
}

const revokedEndpointHashes = new Set<string>();

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24);
}

function isEndpointRevoked(endpoint: string): boolean {
  return revokedEndpointHashes.has(hashEndpoint(endpoint));
}

function loadSubscriptions(): SubscriptionMap {
  if (!fs.existsSync(subsStorePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(subsStorePath, 'utf-8')) as
      | PersistedSubStore
      | SubscriptionMap;
    // Discard legacy untagged files or subscriptions bound to a different VAPID key to prevent 403 mismatch loops
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !('vapidKeyHash' in parsed) ||
      parsed.vapidKeyHash !== vapidKeyHash ||
      !parsed.byUid ||
      typeof parsed.byUid !== 'object'
    ) {
      return {};
    }
    if (Array.isArray(parsed.revokedHashes)) {
      for (const h of parsed.revokedHashes.slice(-500)) {
        if (typeof h === 'string' && h.length > 0) revokedEndpointHashes.add(h);
      }
    }
    const clean: SubscriptionMap = {};
    for (const [uid, list] of Object.entries(parsed.byUid)) {
      if (!Array.isArray(list)) continue;
      const valid = list.filter((s) => isValidPushSubscription(s) && !isEndpointRevoked(s.endpoint));
      if (valid.length > 0) clean[uid] = valid;
    }
    return clean;
  } catch {
    return {};
  }
}

function saveSubscriptions(map: SubscriptionMap): void {
  const payload: PersistedSubStore = {
    vapidKeyHash,
    byUid: map,
    revokedHashes: Array.from(revokedEndpointHashes).slice(-500),
  };
  fs.writeFileSync(subsStorePath, JSON.stringify(payload, null, 2), { mode: 0o600 });
}

const VALID_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function isValidPushSubscription(sub: unknown): sub is WebPushSubscription {
  if (!sub || typeof sub !== 'object') return false;
  const candidate = sub as Partial<WebPushSubscription>;
  if (typeof candidate.endpoint !== 'string' || !candidate.endpoint.startsWith('https://')) {
    return false;
  }
  if (
    !candidate.keys ||
    typeof candidate.keys.p256dh !== 'string' ||
    typeof candidate.keys.auth !== 'string'
  ) {
    return false;
  }
  return candidate.endpoint.length <= 2000;
}

const subscriptionsByUid: SubscriptionMap = loadSubscriptions();

// --- Persistent Encrypted Chat Preferences + Push Subscriptions Store (Survives Container Restarts) ---
const chatPrefsStorePath = path.resolve(__dirname, '.zapei-chat-prefs.json');
const legacyTmpChatPrefsPath = path.join(os.tmpdir(), 'chatfi-chat-prefs.json');

interface ChatCustomListServer {
  id: string;
  name: string;
  chatIds: string[];
  createdAtMs: number;
}

interface ServerUserChatPreferences {
  pinnedChatIds: string[];
  archivedChatIds: string[];
  mutedChatIds: string[];
  favoriteChatIds: string[];
  unreadChatIds: string[];
  lockedChatIds: string[];
  lockPinHash?: string;
  clearedAtByChatId: Record<string, number>;
  hiddenChatIds: Record<string, number>;
  blockedUids: string[];
  blockedAtByUid: Record<string, number>;
  customLists: ChatCustomListServer[];
  shortcutChatIds: string[];
  updatedAtMs: number;
}

const sanitizeServerIdArray = (raw: unknown, maxLen = 1000): string[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const t = item.trim();
    if (!t || t.length > 260 || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= maxLen) break;
  }
  return out;
};

const sanitizeServerTimestampMap = (raw: unknown): Record<string, number> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const num = Number(v);
    if (!key || key.length > 260 || !Number.isFinite(num) || num <= 0) continue;
    out[key] = Math.round(num);
    count += 1;
    if (count >= 1000) break;
  }
  return out;
};

const sanitizeServerChatPrefs = (raw: unknown): ServerUserChatPreferences => {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<ServerUserChatPreferences>;
  const rawLists = Array.isArray(obj.customLists) ? obj.customLists : [];
  const seenListIds = new Set<string>();
  const customLists: ChatCustomListServer[] = [];
  for (const item of rawLists) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Partial<ChatCustomListServer>;
    const id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 80) : '';
    const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 48) : '';
    if (!id || !name || seenListIds.has(id)) continue;
    seenListIds.add(id);
    customLists.push({
      id,
      name,
      chatIds: sanitizeServerIdArray(entry.chatIds, 500),
      createdAtMs:
        typeof entry.createdAtMs === 'number' && Number.isFinite(entry.createdAtMs)
          ? Math.round(entry.createdAtMs)
          : Date.now(),
    });
    if (customLists.length >= 30) break;
  }
  const lockPinHash =
    typeof obj.lockPinHash === 'string' && obj.lockPinHash.trim().length >= 16
      ? obj.lockPinHash.trim().slice(0, 128)
      : undefined;
  const blockedUids = sanitizeServerIdArray(obj.blockedUids);
  const rawBlockedAt = sanitizeServerTimestampMap(obj.blockedAtByUid);
  const blockedAtByUid: Record<string, number> = {};
  for (const uid of blockedUids) {
    if (rawBlockedAt[uid]) {
      blockedAtByUid[uid] = rawBlockedAt[uid];
    }
  }
  return {
    pinnedChatIds: sanitizeServerIdArray(obj.pinnedChatIds),
    archivedChatIds: sanitizeServerIdArray(obj.archivedChatIds),
    mutedChatIds: sanitizeServerIdArray(obj.mutedChatIds),
    favoriteChatIds: sanitizeServerIdArray(obj.favoriteChatIds),
    unreadChatIds: sanitizeServerIdArray(obj.unreadChatIds),
    lockedChatIds: sanitizeServerIdArray(obj.lockedChatIds),
    ...(lockPinHash ? { lockPinHash } : {}),
    clearedAtByChatId: sanitizeServerTimestampMap(obj.clearedAtByChatId),
    hiddenChatIds: sanitizeServerTimestampMap(obj.hiddenChatIds),
    blockedUids,
    blockedAtByUid,
    customLists,
    shortcutChatIds: sanitizeServerIdArray(obj.shortcutChatIds, 100),
    updatedAtMs:
      typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs) && obj.updatedAtMs > 0
        ? Math.round(obj.updatedAtMs)
        : 0,
  };
};

const loadChatPrefsStore = (): Record<string, ServerUserChatPreferences> => {
  for (const candidatePath of [chatPrefsStorePath, legacyTmpChatPrefsPath]) {
    try {
      if (fs.existsSync(candidatePath)) {
        const raw = JSON.parse(fs.readFileSync(candidatePath, 'utf-8')) as unknown;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          return raw as Record<string, ServerUserChatPreferences>;
        }
      }
    } catch {
      // ignore corrupted store
    }
  }
  return {};
};

const chatPrefsStore = loadChatPrefsStore();

const saveChatPrefsStore = (): void => {
  try {
    fs.writeFileSync(chatPrefsStorePath, JSON.stringify(chatPrefsStore), { mode: 0o600 });
  } catch {
    // ignore disk write error
  }
};

// --- AES-256-GCM Encryption + Firestore REST Persistence (Survives Render / Cloud Run Restarts) ---
const pushEncryptionKey = crypto.createHash('sha256').update(vapidKeys.privateKey).digest();

interface EncryptedUserVaultPayload {
  v: 2;
  subs: WebPushSubscription[];
  chatPrefs?: ServerUserChatPreferences;
}

function encryptUserVault(payload: EncryptedUserVaultPayload): {
  ciphertext: string;
  iv: string;
  authTag: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', pushEncryptionKey, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

function decryptUserVault(blob: {
  ciphertext: string;
  iv: string;
  authTag: string;
}): { subs: WebPushSubscription[]; chatPrefs?: ServerUserChatPreferences } {
  try {
    const iv = Buffer.from(blob.iv, 'base64');
    const authTag = Buffer.from(blob.authTag, 'base64');
    const ciphertext = Buffer.from(blob.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', pushEncryptionKey, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8'
    );
    const parsed = JSON.parse(decrypted) as unknown;
    if (Array.isArray(parsed)) {
      return { subs: parsed.filter(isValidPushSubscription) };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Partial<EncryptedUserVaultPayload>;
      return {
        subs: Array.isArray(obj.subs) ? obj.subs.filter(isValidPushSubscription) : [],
        chatPrefs: obj.chatPrefs ? sanitizeServerChatPrefs(obj.chatPrefs) : undefined,
      };
    }
    return { subs: [] };
  } catch {
    return { subs: [] };
  }
}

function buildPushEndpointFirestoreUrl(uid: string): string | null {
  if (!firebaseProjectId || !VALID_UID_REGEX.test(uid)) return null;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseProjectId
  )}/databases/${encodeURIComponent(
    firebaseDatabaseId
  )}/documents/push_endpoints/${encodeURIComponent(uid)}`;
}

async function persistUserStateToFirestore(
  uid: string,
  idToken: string
): Promise<void> {
  const url = buildPushEndpointFirestoreUrl(uid);
  if (!url || !idToken) return;
  const subs = (subscriptionsByUid[uid] || [])
    .filter((s) => isValidPushSubscription(s) && !isEndpointRevoked(s.endpoint))
    .slice(-6);
  const prefs = chatPrefsStore[uid];
  try {
    if (subs.length === 0 && !prefs) {
      await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      return;
    }
    let enc = encryptUserVault({
      v: 2,
      subs,
      ...(prefs ? { chatPrefs: prefs } : {}),
    });
    if (enc.ciphertext.length > 32000 && prefs) {
      // Keep blockedUids/blockedAtByUid intact even if cleared/hidden maps grew large
      enc = encryptUserVault({
        v: 2,
        subs,
        chatPrefs: {
          ...prefs,
          clearedAtByChatId: {},
          hiddenChatIds: {},
        },
      });
    }
    if (enc.ciphertext.length > 32000) return;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        fields: {
          ownerId: { stringValue: uid },
          ciphertext: { stringValue: enc.ciphertext },
          iv: { stringValue: enc.iv },
          authTag: { stringValue: enc.authTag },
          deviceCount: { integerValue: String(Math.min(10, subs.length)) },
          updatedAtMs: { integerValue: String(Date.now()) },
        },
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`[push] Firestore persist failed (${res.status}) for ${uid}:`, errBody.slice(0, 200));
    }
  } catch (err) {
    console.error('[push] Firestore persist error:', err instanceof Error ? err.message : err);
  }
}

async function fetchUserVaultFromFirestore(
  targetUid: string,
  bearerToken: string
): Promise<{ subs: WebPushSubscription[]; chatPrefs?: ServerUserChatPreferences }> {
  const url = buildPushEndpointFirestoreUrl(targetUid);
  if (!url || !bearerToken) return { subs: [] };
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!res.ok) return { subs: [] };
    const docData = (await res.json()) as {
      fields?: {
        ciphertext?: { stringValue?: string };
        iv?: { stringValue?: string };
        authTag?: { stringValue?: string };
      };
    };
    const ciphertext = docData.fields?.ciphertext?.stringValue || '';
    const iv = docData.fields?.iv?.stringValue || '';
    const authTag = docData.fields?.authTag?.stringValue || '';
    if (!ciphertext || !iv || !authTag) return { subs: [] };
    return decryptUserVault({ ciphertext, iv, authTag });
  } catch {
    return { subs: [] };
  }
}

async function fetchSubscriptionsFromFirestore(
  targetUid: string,
  bearerToken: string
): Promise<WebPushSubscription[]> {
  const vault = await fetchUserVaultFromFirestore(targetUid, bearerToken);
  return vault.subs;
}

// --- Authenticated Express Request Helper ---
interface AuthenticatedRequest extends Request {
  verifiedUid?: string;
  verifiedEmail?: string;
  idToken?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token de autenticação ausente.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.verifiedUid = decoded.uid;
    req.verifiedEmail =
      typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : undefined;
    req.idToken = idToken;
    next();
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/id-token-expired') {
      res.status(401).json({ error: 'Sessão expirada.', code: 'auth/id-token-expired' });
      return;
    }
    console.error('[push] Auth token verify failed:', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }
}

const firestoreHydratedAtByUid = new Map<string, number>();
const inFlightVaultHydrations = new Map<string, Promise<void>>();

async function hydrateUserStateFromFirestore(
  targetUid: string,
  bearerToken?: string,
  force = false
): Promise<void> {
  if (!targetUid || !bearerToken || !VALID_UID_REGEX.test(targetUid)) return;
  const lastHydrated = firestoreHydratedAtByUid.get(targetUid) || 0;
  const hasPrefs = Boolean(chatPrefsStore[targetUid]);
  if (!force && hasPrefs && Date.now() - lastHydrated < 12_000) {
    return;
  }
  const existingPromise = inFlightVaultHydrations.get(targetUid);
  if (existingPromise) {
    await existingPromise;
    return;
  }
  const task = (async () => {
    firestoreHydratedAtByUid.set(targetUid, Date.now());
    const vault = await fetchUserVaultFromFirestore(targetUid, bearerToken);
    if (vault.subs.length > 0) {
      const localSubs = (subscriptionsByUid[targetUid] || []).filter(
        (s) => !isEndpointRevoked(s.endpoint)
      );
      const merged = mergeSubscriptions(localSubs, vault.subs);
      if (merged.length !== localSubs.length) {
        subscriptionsByUid[targetUid] = merged;
        saveSubscriptions(subscriptionsByUid);
      }
    }
    if (vault.chatPrefs) {
      const current = chatPrefsStore[targetUid];
      if (!current || (vault.chatPrefs.updatedAtMs || 0) >= (current.updatedAtMs || 0)) {
        chatPrefsStore[targetUid] = vault.chatPrefs;
        saveChatPrefsStore();
      }
    }
  })().finally(() => {
    inFlightVaultHydrations.delete(targetUid);
  });
  inFlightVaultHydrations.set(targetUid, task);
  await task;
}

function rememberRevokedEndpoint(endpoint: string): void {
  if (revokedEndpointHashes.size > 1000) {
    revokedEndpointHashes.clear();
  }
  revokedEndpointHashes.add(hashEndpoint(endpoint));
}

function mergeSubscriptions(
  localSubs: WebPushSubscription[],
  remoteSubs: WebPushSubscription[]
): WebPushSubscription[] {
  const byEndpoint = new Map<string, WebPushSubscription>();
  for (const s of remoteSubs) {
    if (!isEndpointRevoked(s.endpoint)) byEndpoint.set(s.endpoint, s);
  }
  for (const s of localSubs) {
    if (!isEndpointRevoked(s.endpoint)) byEndpoint.set(s.endpoint, s);
  }
  return Array.from(byEndpoint.values()).slice(-6);
}

async function dispatchPushToUser(
  targetUid: string,
  payload: Record<string, unknown>,
  options: {
    ttl: number;
    urgency: 'very-low' | 'low' | 'normal' | 'high';
    topic?: string;
    skipAppleEndpoints?: boolean;
  },
  callerIdToken?: string
): Promise<{ sent: number; removed: number }> {
  let subs = (subscriptionsByUid[targetUid] || []).filter((s) => !isEndpointRevoked(s.endpoint));
  const lastHydrated = firestoreHydratedAtByUid.get(targetUid) || 0;
  const shouldHydrate =
    Boolean(callerIdToken) && (subs.length === 0 || Date.now() - lastHydrated > 15_000);

  // Hydrate & merge from Firestore so newly registered phones are always reached across restarts/instances
  if (shouldHydrate && callerIdToken) {
    await hydrateUserStateFromFirestore(targetUid, callerIdToken, subs.length === 0);
    subs = (subscriptionsByUid[targetUid] || []).filter((s) => !isEndpointRevoked(s.endpoint));
  }
  if (subs.length === 0) {
    console.log(`[push] No registered devices for uid=${targetUid} (type=${String(payload.type || '')})`);
    return { sent: 0, removed: 0 };
  }

  const jsonPayload = JSON.stringify(payload);
  let sent = 0;
  const validRemaining: WebPushSubscription[] = [];

  for (const sub of subs) {
    const isAppleEndpoint = sub.endpoint.includes('web.push.apple.com');
    // Apple WebKit revokes subscriptions after 3 silent pushes without showNotification (e.g. call_cancelled)
    if (options.skipAppleEndpoints && isAppleEndpoint) {
      validRemaining.push(sub);
      continue;
    }
    try {
      await webpush.sendNotification(sub, jsonPayload, {
        TTL: options.ttl,
        urgency: options.urgency,
        ...(options.topic ? { topic: options.topic } : {}),
      });
      sent += 1;
      validRemaining.push(sub);
    } catch (err) {
      const statusCode =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : 0;
      const errBody =
        typeof err === 'object' && err !== null && 'body' in err && typeof (err as { body?: unknown }).body === 'string'
          ? (err as { body: string }).body.slice(0, 140).replace(/\s+/g, ' ')
          : '';
      const host = (() => {
        try {
          return new URL(sub.endpoint).host;
        } catch {
          return 'unknown';
        }
      })();

      // Prune permanently expired, revoked, or VAPID-key-mismatched endpoints (401 / 403 / 404 / 410)
      // Marking as revoked triggers silent automatic re-subscription on the device's next /api/push/subscribe sync.
      if (statusCode === 401 || statusCode === 403 || statusCode === 404 || statusCode === 410) {
        rememberRevokedEndpoint(sub.endpoint);
        console.warn(
          `[push] Pruned stale/mismatched subscription (${statusCode}) on ${host} for uid=${targetUid}${errBody ? `: ${errBody}` : ''}`
        );
      } else {
        console.error(
          `[push] Delivery failed (${statusCode || 'ERR'}) to ${host} for uid=${targetUid}:`,
          errBody || (err instanceof Error ? err.message : err)
        );
        validRemaining.push(sub);
      }
    }
  }

  const removed = subs.length - validRemaining.length;
  if (removed > 0) {
    subscriptionsByUid[targetUid] = validRemaining;
    saveSubscriptions(subscriptionsByUid);
  }
  console.log(
    `[push] Dispatched type=${String(payload.type || '')} uid=${targetUid} sent=${sent} removed=${removed}`
  );
  return { sent, removed };
}

// --- Push Notification Sanitization & Real Sender Photo Cache ---
const PUSH_CHATFI_FALLBACK_ICON = '/pwa-192x192.png';
const PUSH_AVATAR_CACHE_TTL_MS = 5 * 60_000;

function sanitizePushTitle(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/\b(?:from|de|via|no)\s+chatfi\b/gi, '')
    .replace(/^\s*chatfi\s*[:·—-]\s*/i, '')
    .replace(/\s*[:·—-]\s*chatfi\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 80);
  if (!cleaned || cleaned.toLowerCase() === 'chatfi') return fallback;
  return cleaned;
}

function sanitizePushBody(raw: unknown, senderName: string, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  let cleaned = raw
    .replace(/^\s*(?:from|de|via)\s+chatfi\s*[:·—-]?\s*/i, '')
    .replace(/\s*(?:[-—·|]\s*)?(?:from|de|via)\s+chatfi\s*$/i, '')
    .trim();
  const safeSender = senderName.trim();
  if (safeSender && cleaned.toLowerCase().startsWith(`${safeSender.toLowerCase()}:`)) {
    cleaned = cleaned.slice(safeSender.length + 1).trim();
  }
  cleaned = cleaned.replace(/\s{2,}/g, ' ').trim().slice(0, 180);
  return cleaned || fallback;
}

interface CachedPushAvatar {
  hasPhoto: boolean;
  externalUrl?: string;
  buffer?: Buffer;
  contentType?: string;
  hash?: string;
  fetchedAtMs: number;
}

const pushAvatarCache = new Map<string, CachedPushAvatar>();
const pushAvatarDir = path.join(os.tmpdir(), 'chatfi-push-avatars');

function isSafeHttpsAvatarUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.startsWith('https://') && trimmed.length <= 1000 && !trimmed.toLowerCase().endsWith('.svg');
}

function parseAvatarDataUrl(
  dataUrl: string
): { buffer: Buffer; contentType: string } | null {
  const match = dataUrl.match(
    /^data:(image\/(?:jpeg|jpg|png|webp|gif))(?:;[^,]+)*;base64,([A-Za-z0-9+/=\s]+)$/i
  );
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const contentType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  try {
    const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (buffer.length === 0 || buffer.length > 512 * 1024) return null;
    return { buffer, contentType };
  } catch {
    return null;
  }
}

function deletePushAvatarFromDisk(uid: string): void {
  if (!VALID_UID_REGEX.test(uid)) return;
  try {
    const binPath = path.join(pushAvatarDir, `${uid}.bin`);
    const metaPath = path.join(pushAvatarDir, `${uid}.json`);
    if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  } catch {
    // Non-fatal
  }
}

function setPushAvatarMemoryCache(uid: string, entry: CachedPushAvatar): void {
  if (pushAvatarCache.size > 300) {
    const firstKey = pushAvatarCache.keys().next().value;
    if (firstKey) pushAvatarCache.delete(firstKey);
  }
  pushAvatarCache.set(uid, entry);
}

function persistPushAvatarEntry(uid: string, entry: CachedPushAvatar): void {
  setPushAvatarMemoryCache(uid, entry);
  if (!entry.hasPhoto || !entry.buffer || !entry.contentType || !entry.hash) return;
  try {
    fs.mkdirSync(pushAvatarDir, { recursive: true });
    fs.writeFileSync(path.join(pushAvatarDir, `${uid}.bin`), entry.buffer);
    fs.writeFileSync(
      path.join(pushAvatarDir, `${uid}.json`),
      JSON.stringify({ contentType: entry.contentType, hash: entry.hash }),
      'utf-8'
    );
  } catch {
    // Non-fatal disk cache failure
  }
}

function loadPushAvatarEntryFromDisk(uid: string): CachedPushAvatar | null {
  if (!VALID_UID_REGEX.test(uid)) return null;
  try {
    const binPath = path.join(pushAvatarDir, `${uid}.bin`);
    const metaPath = path.join(pushAvatarDir, `${uid}.json`);
    if (!fs.existsSync(binPath) || !fs.existsSync(metaPath)) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
      contentType?: string;
      hash?: string;
    };
    if (!meta.contentType || meta.contentType === 'image/svg+xml') {
      deletePushAvatarFromDisk(uid);
      return null;
    }
    const buffer = fs.readFileSync(binPath);
    if (!buffer.length) return null;
    return {
      hasPhoto: true,
      buffer,
      contentType: meta.contentType,
      hash: meta.hash || 'cached',
      fetchedAtMs: Date.now(),
    };
  } catch {
    return null;
  }
}

async function fetchAvatarUrlFromFirestoreDoc(
  collection: 'users' | 'public_directory',
  uid: string,
  bearerToken: string
): Promise<{ ok: boolean; avatarUrl: string }> {
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseProjectId
  )}/databases/${encodeURIComponent(
    firebaseDatabaseId
  )}/documents/${collection}/${encodeURIComponent(uid)}?mask.fieldPaths=avatarUrl`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, avatarUrl: '' };
    const docData = (await res.json()) as {
      fields?: {
        avatarUrl?: { stringValue?: string };
      };
    };
    return {
      ok: true,
      avatarUrl: (docData.fields?.avatarUrl?.stringValue || '').trim(),
    };
  } catch {
    return { ok: false, avatarUrl: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSenderAvatarForPush(
  uid: string,
  bearerToken: string,
  hintAvatarUrl?: string
): Promise<string | undefined> {
  if (!VALID_UID_REGEX.test(uid)) return undefined;

  if (isSafeHttpsAvatarUrl(hintAvatarUrl)) {
    const cleanUrl = hintAvatarUrl.trim();
    setPushAvatarMemoryCache(uid, {
      hasPhoto: true,
      externalUrl: cleanUrl,
      fetchedAtMs: Date.now(),
    });
    return cleanUrl;
  }

  const existing = pushAvatarCache.get(uid);
  if (existing && Date.now() - existing.fetchedAtMs < PUSH_AVATAR_CACHE_TTL_MS) {
    if (!existing.hasPhoto) return undefined;
    if (existing.externalUrl) return existing.externalUrl;
    if (existing.hash) return `/api/push/avatar/${encodeURIComponent(uid)}?v=${existing.hash}`;
    return undefined;
  }

  let avatarUrl = '';
  let fetchedSuccessfully = false;

  if (firebaseProjectId && bearerToken) {
    const primaryRes = await fetchAvatarUrlFromFirestoreDoc('users', uid, bearerToken);
    if (primaryRes.ok) {
      fetchedSuccessfully = true;
      avatarUrl = primaryRes.avatarUrl;
    }
    if (!avatarUrl) {
      const dirRes = await fetchAvatarUrlFromFirestoreDoc('public_directory', uid, bearerToken);
      if (dirRes.ok) {
        fetchedSuccessfully = true;
        if (dirRes.avatarUrl) avatarUrl = dirRes.avatarUrl;
      }
    }
  }

  if (isSafeHttpsAvatarUrl(avatarUrl)) {
    setPushAvatarMemoryCache(uid, {
      hasPhoto: true,
      externalUrl: avatarUrl,
      fetchedAtMs: Date.now(),
    });
    return avatarUrl;
  }

  const parsed = avatarUrl ? parseAvatarDataUrl(avatarUrl) : null;
  if (parsed) {
    const hash = crypto.createHash('sha256').update(parsed.buffer).digest('hex').slice(0, 10);
    persistPushAvatarEntry(uid, {
      hasPhoto: true,
      buffer: parsed.buffer,
      contentType: parsed.contentType,
      hash,
      fetchedAtMs: Date.now(),
    });
    return `/api/push/avatar/${encodeURIComponent(uid)}?v=${hash}`;
  }

  if (fetchedSuccessfully) {
    deletePushAvatarFromDisk(uid);
    setPushAvatarMemoryCache(uid, {
      hasPhoto: false,
      fetchedAtMs: Date.now(),
    });
    return undefined;
  }

  // Transient lookup failure: reuse any real raster photo already on disk
  const diskEntry = loadPushAvatarEntryFromDisk(uid);
  if (diskEntry?.hasPhoto && diskEntry.hash) {
    setPushAvatarMemoryCache(uid, diskEntry);
    return `/api/push/avatar/${encodeURIComponent(uid)}?v=${diskEntry.hash}`;
  }

  return undefined;
}

async function startServer(): Promise<void> {
  const app = express();
  const standardJsonParser = express.json({ limit: '64kb' });
  const shippingProofJsonParser = express.json({ limit: '600kb' });
  app.use('/api/orders/:orderId/shipping-proof', shippingProofJsonParser);
  app.use((req, res, next) => {
    if (/^\/api\/orders\/[^/]+\/shipping-proof$/.test(req.path)) {
      next();
      return;
    }
    standardJsonParser(req, res, next);
  });

  // 1. Public VAPID Key for browser PushManager.subscribe()
  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.json({ publicKey: vapidKeys.publicKey });
  });

  // 1a. Cached real sender photo for Web Push notification icon (falls back to ChatFi PNG icon only when absent)
  app.get('/api/push/avatar/:uid', (req, res) => {
    const uid = typeof req.params.uid === 'string' ? req.params.uid : '';
    if (!VALID_UID_REGEX.test(uid)) {
      res.redirect(302, PUSH_CHATFI_FALLBACK_ICON);
      return;
    }
    const entry = pushAvatarCache.get(uid) || loadPushAvatarEntryFromDisk(uid);
    if (entry?.hasPhoto) {
      if (entry.buffer && entry.contentType && entry.contentType !== 'image/svg+xml') {
        setPushAvatarMemoryCache(uid, entry);
        res.setHeader('Content-Type', entry.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(entry.buffer);
        return;
      }
      if (entry.externalUrl && isSafeHttpsAvatarUrl(entry.externalUrl)) {
        res.redirect(302, entry.externalUrl);
        return;
      }
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.redirect(302, PUSH_CHATFI_FALLBACK_ICON);
  });

  // 1a-2. Invalidate cached sender push photo when the user updates or removes their profile photo
  app.post('/api/push/avatar-refresh', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.verifiedUid!;
    pushAvatarCache.delete(uid);
    deletePushAvatarFromDisk(uid);
    res.json({ ok: true });
  });

  // 1a-3. Server-side AI sticker generation ("Criar figurinha" -> Texto -> Imagem)
  const stickerRateWindowByUid = new Map<string, number[]>();
  const STICKER_STYLE_PROMPTS: Record<string, string> = {
    '3d': 'cute glossy 3D vinyl sticker illustration with expressive features',
    cartoon: 'vibrant vector cartoon messaging sticker with bold clean outlines',
    minimal: 'clean modern flat minimalist sticker icon illustration',
  };

  app.post('/api/stickers/generate', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.verifiedUid!;
    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const rawStyle = typeof req.body?.style === 'string' ? req.body.style.trim().toLowerCase() : '3d';

    if (rawPrompt.length < 2 || rawPrompt.length > 260) {
      res.status(400).json({
        error: 'Digite entre 2 e 260 caracteres para descrever a figurinha.',
        code: 'INVALID_PROMPT',
      });
      return;
    }

    const nowMs = Date.now();
    const recent = (stickerRateWindowByUid.get(uid) || []).filter((ts) => nowMs - ts < 60_000);
    if (recent.length >= 12) {
      res.status(429).json({
        error: 'Muitas figurinhas geradas em seguida. Aguarde alguns segundos e tente novamente.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    recent.push(nowMs);
    stickerRateWindowByUid.set(uid, recent);

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'A geração de figurinhas por IA está indisponível no momento porque nenhuma chave GEMINI_API_KEY com faturamento ativo foi configurada em Settings > Secrets.',
        code: 'API_KEY_MISSING',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const styleDesc = STICKER_STYLE_PROMPTS[rawStyle] || STICKER_STYLE_PROMPTS['3d'];
      const fullPrompt =
        `Create one expressive chat messaging sticker illustration of: "${rawPrompt}". ` +
        `Art style: ${styleDesc}. ` +
        `Centered single subject on a plain pure white background, clean die-cut white sticker border feel, vivid colors, crisp silhouette, no text watermarks or frames.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: {
          parts: [{ text: fullPrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio: '1:1',
          },
        },
      });

      const candidate = response.candidates?.[0];
      const finishReason = String(candidate?.finishReason || '').toUpperCase();
      const blockReason = String(response.promptFeedback?.blockReason || '').toUpperCase();

      if (
        blockReason ||
        finishReason === 'SAFETY' ||
        finishReason === 'IMAGE_SAFETY' ||
        finishReason === 'PROHIBITED_CONTENT'
      ) {
        res.status(422).json({
          error:
            'A geração dessa figurinha foi bloqueada pelas diretrizes de segurança. Tente descrever outra ideia.',
          code: 'GENERATION_BLOCKED',
        });
        return;
      }

      let base64Data = '';
      let mimeType = 'image/png';
      for (const part of candidate?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          base64Data = part.inlineData.data;
          mimeType = part.inlineData.mimeType || 'image/png';
          break;
        }
      }

      if (!base64Data) {
        res.status(422).json({
          error:
            'A IA não retornou uma imagem para essa descrição. Tente detalhar um pouco mais o que deseja na figurinha.',
          code: 'EMPTY_IMAGE_RESULT',
        });
        return;
      }

      res.json({
        ok: true,
        imageDataUrl: `data:${mimeType};base64,${base64Data}`,
        mimeType,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const upper = msg.toUpperCase();
      console.error('[stickers/generate] Gemini error:', msg);

      if (upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID') || upper.includes('403')) {
        res.status(403).json({
          error:
            'A chave do Gemini configurada foi recusada ou não tem permissão para gerar imagens. Verifique em Settings > Secrets.',
          code: 'PERMISSION_DENIED',
        });
        return;
      }

      if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA') || upper.includes('BILLING')) {
        res.status(429).json({
          error:
            'Cota de geração por IA esgotada ou modelo exige chave com faturamento ativo em Settings > Secrets.',
          code: 'QUOTA_EXCEEDED',
        });
        return;
      }

      res.status(502).json({
        error: 'Não foi possível gerar a figurinha com IA agora. Tente novamente em instantes.',
        code: 'GENERATION_FAILED',
      });
    }
  });

  // 1b. Non-sensitive push service health check (helps verify Render backend & VAPID env setup)
  app.get('/api/push/health', (_req, res) => {
    const uids = Object.keys(subscriptionsByUid).filter(
      (u) => (subscriptionsByUid[u]?.length || 0) > 0
    );
    const totalDevices = uids.reduce((acc, u) => acc + (subscriptionsByUid[u]?.length || 0), 0);
    res.json({
      ok: true,
      hasEnvVapid: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      vapidPairValid,
      firestoreConfigured: Boolean(firebaseProjectId),
      cachedUsers: uids.length,
      cachedDevices: totalDevices,
    });
  });

  // 2. Register authenticated user's device PushSubscription (memory + disk + encrypted Firestore)
  app.post('/api/push/subscribe', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.verifiedUid!;
    const idToken = req.idToken || '';
    const sub = req.body?.subscription;
    if (!isValidPushSubscription(sub)) {
      res.status(400).json({ error: 'Inscrição Web Push inválida.' });
      return;
    }
    if (isEndpointRevoked(sub.endpoint)) {
      res.status(200).json({ ok: false, staleEndpoint: true });
      return;
    }

    let existing = subscriptionsByUid[uid] || [];
    if (idToken) {
      await hydrateUserStateFromFirestore(uid, idToken, true);
      existing = subscriptionsByUid[uid] || [];
    }
    const deduped = existing.filter(
      (item) => item.endpoint !== sub.endpoint && !isEndpointRevoked(item.endpoint)
    );
    deduped.push(sub);
    // Keep up to 6 devices per user
    const nextList = deduped.slice(-6);
    subscriptionsByUid[uid] = nextList;
    firestoreHydratedAtByUid.set(uid, Date.now());
    saveSubscriptions(subscriptionsByUid);
    await persistUserStateToFirestore(uid, idToken);
    console.log(`[push] Subscribed uid=${uid} devices=${nextList.length}`);
    res.json({ ok: true, devices: nextList.length });
  });

  // 3. Remove device subscription
  app.post('/api/push/unsubscribe', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.verifiedUid!;
    const idToken = req.idToken || '';
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    let existing = subscriptionsByUid[uid] || [];
    if (existing.length === 0 && idToken) {
      existing = await fetchSubscriptionsFromFirestore(uid, idToken);
    }
    if (endpoint && existing.length > 0) {
      const nextList = existing.filter((item) => item.endpoint !== endpoint);
      subscriptionsByUid[uid] = nextList;
      saveSubscriptions(subscriptionsByUid);
      await persistUserStateToFirestore(uid, idToken);
    }
    res.json({ ok: true });
  });

  // Active incoming call ring-cadence timers (pulses Web Push every 3.5s like a real ringing phone)
  const activeCallRingLoops = new Map<
    string,
    { timer: NodeJS.Timeout; callerId: string; calleeId: string }
  >();

  const stopCallRingLoop = (callId: string) => {
    const existing = activeCallRingLoops.get(callId);
    if (existing) {
      clearInterval(existing.timer);
      activeCallRingLoops.delete(callId);
    }
  };

  const isBlockedByPeer = (recipientUid: string, senderUid: string): boolean => {
    if (!recipientUid || !senderUid) return false;
    const prefs = chatPrefsStore[recipientUid];
    return Array.isArray(prefs?.blockedUids) && prefs.blockedUids.includes(senderUid);
  };
  const shouldHidePresenceBetween = (viewerUid: string, targetUid: string): boolean =>
    isBlockedByPeer(targetUid, viewerUid) || isBlockedByPeer(viewerUid, targetUid);

  const isBlockedByPeerAsync = async (
    recipientUid: string,
    senderUid: string,
    bearerToken?: string
  ): Promise<boolean> => {
    if (!recipientUid || !senderUid) return false;
    if (bearerToken && !chatPrefsStore[recipientUid]) {
      await hydrateUserStateFromFirestore(recipientUid, bearerToken);
    } else if (bearerToken) {
      await hydrateUserStateFromFirestore(recipientUid, bearerToken);
    }
    return isBlockedByPeer(recipientUid, senderUid);
  };

  const shouldHidePresenceBetweenAsync = async (
    viewerUid: string,
    targetUid: string,
    bearerToken?: string
  ): Promise<boolean> => {
    if (bearerToken) {
      await Promise.all([
        hydrateUserStateFromFirestore(targetUid, bearerToken),
        hydrateUserStateFromFirestore(viewerUid, bearerToken),
      ]);
    }
    return shouldHidePresenceBetween(viewerUid, targetUid);
  };

  // 4. High-priority incoming call (repeated ring cadence) / cancellation Web Push
  app.post('/api/push/notify-call', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const actorUid = req.verifiedUid!;
    const callerIdToken = req.idToken || '';
    const calleeId = typeof req.body?.calleeId === 'string' ? req.body.calleeId.slice(0, 128) : '';
    const callId = typeof req.body?.callId === 'string' ? req.body.callId.slice(0, 128) : '';
    const callerName = sanitizePushTitle(req.body?.callerName, 'Ligação recebida');
    const callerAvatarHint =
      typeof req.body?.callerAvatarUrl === 'string' ? req.body.callerAvatarUrl : undefined;
    const callType = req.body?.callType === 'video' ? 'video' : 'audio';
    const event = req.body?.event === 'cancelled' ? 'cancelled' : 'ringing';

    if (!callId) {
      res.status(400).json({ error: 'Parâmetros de chamada inválidos.' });
      return;
    }

    if (event === 'cancelled') {
      const activeLoop = activeCallRingLoops.get(callId);
      const targetUid = activeLoop?.calleeId || calleeId;
      // Only caller or callee may stop an active ring loop
      if (activeLoop && activeLoop.callerId !== actorUid && activeLoop.calleeId !== actorUid) {
        res.status(403).json({ error: 'Sem permissão para encerrar este toque.' });
        return;
      }
      stopCallRingLoop(callId);
      if (targetUid) {
        const result = await dispatchPushToUser(
          targetUid,
          { type: 'call_cancelled', callId },
          { ttl: 30, urgency: 'high', skipAppleEndpoints: true },
          callerIdToken
        );
        res.json({ ok: true, ...result });
        return;
      }
      res.json({ ok: true, sent: 0, removed: 0 });
      return;
    }

    if (!calleeId || calleeId === actorUid) {
      res.status(400).json({ error: 'Parâmetros de chamada inválidos.' });
      return;
    }

    // Stealth block: if callee blocked caller, silently drop call ring push without revealing block
    if (await isBlockedByPeerAsync(calleeId, actorUid, callerIdToken)) {
      res.json({ ok: true, sent: 0, removed: 0 });
      return;
    }

    // Stop any previous loop for the same callId
    stopCallRingLoop(callId);

    const callerAvatarUrl = await resolveSenderAvatarForPush(
      actorUid,
      callerIdToken,
      callerAvatarHint
    );

    const sendRingPulse = async (ringIndex: number) =>
      dispatchPushToUser(
        calleeId,
        {
          type: 'incoming_call',
          callId,
          callerId: actorUid,
          callerName,
          ...(callerAvatarUrl ? { callerAvatarUrl } : {}),
          callType,
          ringIndex,
        },
        {
          ttl: 45,
          urgency: 'high',
        },
        callerIdToken
      );

    // Pulse #1 immediately
    const firstResult = await sendRingPulse(1);

    // Repeat ringing pulses every 4.2 seconds (up to 7 pulses ~26s) so locked Android & iOS phones ring reliably without APNs throttling
    if (firstResult.sent > 0) {
      let pulseCount = 1;
      const timer = setInterval(() => {
        pulseCount += 1;
        if (pulseCount > 7) {
          stopCallRingLoop(callId);
          return;
        }
        void sendRingPulse(pulseCount).then((r) => {
          if (r.sent === 0) {
            stopCallRingLoop(callId);
          }
        });
      }, 4200);
      activeCallRingLoops.set(callId, { timer, callerId: actorUid, calleeId });
    }

    res.json({ ok: true, ...firstResult });
  });

  // Active foreground chat tracking (uid -> currently viewed peerId) so Apple WebKit endpoints
  // never receive silent pushes while open on screen (preventing iOS subscription revocation),
  // while Android/Desktop endpoints still deliver and let the Service Worker suppress locally only if focused.
  const activeChatByUid = new Map<string, { peerId: string; updatedAt: number }>();
  const ACTIVE_CHAT_TTL_MS = 22_000;
  const lastTestPushByUid = new Map<string, number>();

  app.post(
    '/api/push/active-chat',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const rawPeerId = typeof req.body?.peerId === 'string' ? req.body.peerId.trim().slice(0, 128) : '';
      if (rawPeerId) {
        activeChatByUid.set(uid, { peerId: rawPeerId, updatedAt: Date.now() });
      } else {
        activeChatByUid.delete(uid);
      }
      res.json({ ok: true });
    }
  );

  // 4b. Authenticated self-test Web Push so users can verify end-to-end delivery on their own phone
  app.post('/api/push/test', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.verifiedUid!;
    const idToken = req.idToken || '';
    const now = Date.now();
    const lastMs = lastTestPushByUid.get(uid) || 0;
    if (now - lastMs < 4_000) {
      res.status(429).json({
        ok: false,
        error: 'Aguarde alguns segundos antes de enviar outro teste.',
      });
      return;
    }
    lastTestPushByUid.set(uid, now);
    if (lastTestPushByUid.size > 5000) {
      lastTestPushByUid.clear();
    }

    const result = await dispatchPushToUser(
      uid,
      {
        type: 'test_notification',
        senderName: 'ChatFi',
        body: 'Notificações ativas! Você receberá mensagens e ligações na hora neste aparelho.',
        messageId: `test-${now}`,
      },
      { ttl: 120, urgency: 'high' },
      idToken
    );

    const registeredDevices = (subscriptionsByUid[uid] || []).filter(
      (s) => !isEndpointRevoked(s.endpoint)
    ).length;

    res.json({
      ok: result.sent > 0,
      sent: result.sent,
      removed: result.removed,
      devices: registeredDevices,
      hasEnvVapid: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
    });
  });

  // 5. Real background chat message push alert (unique messageId so every message chimes & vibrates)
  app.post(
    '/api/push/notify-message',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res) => {
      const senderId = req.verifiedUid!;
      const callerIdToken = req.idToken || '';
      const recipientId =
        typeof req.body?.recipientId === 'string' ? req.body.recipientId.slice(0, 128) : '';
      const senderName = sanitizePushTitle(req.body?.senderName, 'Nova mensagem');
      const senderAvatarHint =
        typeof req.body?.senderAvatarUrl === 'string' ? req.body.senderAvatarUrl : undefined;
      const previewText = sanitizePushBody(req.body?.previewText, senderName, 'Nova mensagem');
      const messageType =
        req.body?.messageType === 'audio' ||
        req.body?.messageType === 'image' ||
        req.body?.messageType === 'video'
          ? req.body.messageType
          : 'text';
      const messageId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      if (!recipientId || recipientId === senderId) {
        res.status(400).json({ error: 'Destinatário inválido.' });
        return;
      }

      // Stealth block: never send push notification if recipient blocked sender
      if (await isBlockedByPeerAsync(recipientId, senderId, callerIdToken)) {
        res.json({ ok: true, sent: 0, removed: 0 });
        return;
      }

      // Only skip Apple WebKit endpoints while the recipient has this exact chat actively open & focused;
      // Android/Desktop devices always receive the push and the Service Worker suppresses locally ONLY if focused.
      let skipAppleEndpoints = false;
      const activeChat = activeChatByUid.get(recipientId);
      if (activeChat) {
        const ageMs = Date.now() - activeChat.updatedAt;
        if (ageMs > ACTIVE_CHAT_TTL_MS) {
          activeChatByUid.delete(recipientId);
        } else if (activeChat.peerId === senderId) {
          skipAppleEndpoints = true;
        }
      }

      const senderAvatarUrl = await resolveSenderAvatarForPush(
        senderId,
        callerIdToken,
        senderAvatarHint
      );

      const result = await dispatchPushToUser(
        recipientId,
        {
          type: 'new_message',
          senderId,
          senderName,
          ...(senderAvatarUrl ? { senderAvatarUrl } : {}),
          body: previewText,
          messageType,
          messageId,
        },
        { ttl: 3600, urgency: 'high', skipAppleEndpoints },
        callerIdToken
      );

      res.json({ ok: true, ...result });
    }
  );

  // 5a-2. Authenticated Web Push notification for Group Messages (respecting mute, block, and open group)
  app.post('/api/push/notify-group', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const senderId = req.verifiedUid!;
    const callerIdToken = req.idToken || '';
    const groupId = typeof req.body?.groupId === 'string' ? req.body.groupId.trim().slice(0, 128) : '';
    const senderName = sanitizePushTitle(req.body?.senderName, 'Participante');
    const senderAvatarHint =
      typeof req.body?.senderAvatarUrl === 'string' ? req.body.senderAvatarUrl : undefined;
    const previewText = sanitizePushBody(req.body?.previewText, senderName, 'Nova mensagem');
    const messageType =
      req.body?.messageType === 'audio' ||
      req.body?.messageType === 'image' ||
      req.body?.messageType === 'video'
        ? req.body.messageType
        : 'text';
    const messageId =
      typeof req.body?.messageId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(req.body.messageId)
        ? req.body.messageId
        : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (!/^grp_[a-zA-Z0-9_-]{1,120}$/.test(groupId)) {
      res.status(400).json({ error: 'Grupo inválido.' });
      return;
    }

    const groupDoc = await firestoreRestGetDoc('groups', groupId, callerIdToken).catch(() => null);
    const memberIdsRaw = Array.isArray(groupDoc?.memberIds) ? (groupDoc.memberIds as unknown[]) : [];
    const memberIds = memberIdsRaw
      .filter((id): id is string => typeof id === 'string' && VALID_UID_REGEX.test(id))
      .slice(0, 250);

    if (!groupDoc || !memberIds.includes(senderId)) {
      res.status(403).json({ error: 'Sem permissão para notificar este grupo.' });
      return;
    }

    const groupName = sanitizePushTitle(groupDoc.name, 'Grupo');
    const senderAvatarUrl = await resolveSenderAvatarForPush(
      senderId,
      callerIdToken,
      senderAvatarHint
    );

    let totalSent = 0;
    let totalRemoved = 0;
    const targets = memberIds.filter((uid) => uid !== senderId);

    await Promise.all(
      targets.map(async (recipientId) => {
        if (await isBlockedByPeerAsync(recipientId, senderId, callerIdToken)) {
          return;
        }
        const mutedIds = chatPrefsStore[recipientId]?.mutedChatIds;
        if (Array.isArray(mutedIds) && mutedIds.includes(groupId)) {
          return;
        }
        let skipAppleEndpoints = false;
        const activeChat = activeChatByUid.get(recipientId);
        if (activeChat) {
          const ageMs = Date.now() - activeChat.updatedAt;
          if (ageMs > ACTIVE_CHAT_TTL_MS) {
            activeChatByUid.delete(recipientId);
          } else if (activeChat.peerId === groupId) {
            skipAppleEndpoints = true;
          }
        }
        const result = await dispatchPushToUser(
          recipientId,
          {
            type: 'new_message',
            groupId,
            groupName,
            senderId,
            senderName,
            ...(senderAvatarUrl ? { senderAvatarUrl } : {}),
            body: previewText,
            messageType,
            messageId,
          },
          { ttl: 3600, urgency: 'high', skipAppleEndpoints },
          callerIdToken
        );
        totalSent += result.sent;
        totalRemoved += result.removed;
      })
    );

    res.json({ ok: true, sent: totalSent, removed: totalRemoved });
  });

  // 5b. Real-Time In-Memory Presence & WhatsApp-Style Ephemeral Message Relay (Zero Firestore Quota!)
  interface ServerPresenceRecord {
    uid: string;
    isOnline: boolean;
    lastSeenAt: number;
    showOnlineStatus: boolean;
    showLastSeen: boolean;
  }

  interface RelayedChatEnvelope {
    id: string;
    chatId: string;
    userA: string;
    userB: string;
    senderId: string;
    senderName: string;
    recipientId: string;
    recipientName: string;
    type: 'text' | 'audio' | 'image' | 'video' | 'order_card' | 'billing_reminder';
    text: string;
    createdAtMs: number;
    timestampLabel: string;
    mediaUrl?: string;
    audioDuration?: string;
    videoDuration?: string;
    mediaTransitPath?: string;
    mediaDelivered?: boolean;
    mediaSizeBytes?: number;
    mediaMimeType?: string;
    mediaExpiresAtMs?: number;
    orderId?: string;
    orderCode?: string;
    orderSummary?: string;
    orderTotal?: number;
    orderStatusLabel?: string;
    pushPreviewText?: string;
    pushMessageType?: 'text' | 'audio' | 'image' | 'video';
  }

  interface DeliveryReceiptBatch {
    chatId: string;
    messageIds: string[];
    deliveredAtMs: number;
  }

  const presenceByUid = new Map<string, ServerPresenceRecord>();
  const socketsByUid = new Map<string, Set<WebSocket>>();
  const socketMeta = new Map<
    WebSocket,
    { uid: string; token: string; subscribedPeers: Set<string>; isAlive: boolean }
  >();
  const subscribersByTargetUid = new Map<string, Set<WebSocket>>();

  const RELAY_QUEUE_PATH = path.join(os.tmpdir(), 'chatfi-relay-queue.json');
  const RELAY_MAX_TTL_MS = 14 * 24 * 60 * 60 * 1000;
  const pendingRelayByRecipient = new Map<string, RelayedChatEnvelope[]>();
  const deliveryReceiptsBySender = new Map<string, DeliveryReceiptBatch[]>();

  try {
    if (fs.existsSync(RELAY_QUEUE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(RELAY_QUEUE_PATH, 'utf-8')) as {
        pendingByRecipient?: Record<string, RelayedChatEnvelope[]>;
        receiptsBySender?: Record<string, DeliveryReceiptBatch[]>;
      };
      const nowMs = Date.now();
      if (raw.pendingByRecipient) {
        for (const [uid, list] of Object.entries(raw.pendingByRecipient)) {
          if (Array.isArray(list)) {
            const valid = list.filter((m) => m && nowMs - (m.createdAtMs || 0) < RELAY_MAX_TTL_MS);
            if (valid.length > 0) pendingRelayByRecipient.set(uid, valid);
          }
        }
      }
      if (raw.receiptsBySender) {
        for (const [uid, list] of Object.entries(raw.receiptsBySender)) {
          if (Array.isArray(list)) {
            const valid = list.filter((r) => r && nowMs - (r.deliveredAtMs || 0) < RELAY_MAX_TTL_MS);
            if (valid.length > 0) deliveryReceiptsBySender.set(uid, valid);
          }
        }
      }
    }
  } catch {
    // Non-fatal relay queue init error
  }

  let relaySaveTimer: NodeJS.Timeout | null = null;
  const scheduleSaveRelayQueue = () => {
    if (relaySaveTimer) return;
    relaySaveTimer = setTimeout(() => {
      relaySaveTimer = null;
      try {
        const pendingObj: Record<string, RelayedChatEnvelope[]> = {};
        pendingRelayByRecipient.forEach((v, k) => {
          if (v.length > 0) pendingObj[k] = v;
        });
        const receiptsObj: Record<string, DeliveryReceiptBatch[]> = {};
        deliveryReceiptsBySender.forEach((v, k) => {
          if (v.length > 0) receiptsObj[k] = v;
        });
        fs.writeFileSync(
          RELAY_QUEUE_PATH,
          JSON.stringify({ pendingByRecipient: pendingObj, receiptsBySender: receiptsObj }),
          'utf-8'
        );
      } catch {
        // Non-fatal
      }
    }, 350);
  };

  const toPublicPresence = (uid: string, viewerUid?: string) => {
    if (viewerUid && shouldHidePresenceBetween(viewerUid, uid)) {
      return {
        uid,
        isOnline: false,
        lastSeenAt: 0,
        showOnlineStatus: false,
        showLastSeen: false,
      };
    }
    const rec = presenceByUid.get(uid);
    if (!rec) {
      return {
        uid,
        isOnline: false,
        lastSeenAt: 0,
        showOnlineStatus: true,
        showLastSeen: true,
      };
    }
    const showOnline = rec.showOnlineStatus !== false;
    const showLastSeen = rec.showLastSeen !== false;
    return {
      uid,
      isOnline: showOnline ? rec.isOnline : false,
      lastSeenAt: showLastSeen ? rec.lastSeenAt : 0,
      showOnlineStatus: showOnline,
      showLastSeen,
    };
  };

  const sendWsJson = (socket: WebSocket, payload: Record<string, unknown>) => {
    if (socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // ignore closed socket race
      }
    }
  };

  const broadcastPresenceDelta = (uid: string) => {
    const subs = subscribersByTargetUid.get(uid);
    if (!subs || subs.size === 0) return;
    subs.forEach((sock) => {
      const viewerUid = socketMeta.get(sock)?.uid;
      const entry = toPublicPresence(uid, viewerUid);
      sendWsJson(sock, { type: 'presence:update', entries: [entry] });
    });
  };

  const updateUserPresenceInMemory = (
    uid: string,
    patch: Partial<Omit<ServerPresenceRecord, 'uid'>>
  ) => {
    const prev = presenceByUid.get(uid) || {
      uid,
      isOnline: false,
      lastSeenAt: Date.now(),
      showOnlineStatus: true,
      showLastSeen: true,
    };
    const next: ServerPresenceRecord = {
      uid,
      isOnline: patch.isOnline ?? prev.isOnline,
      lastSeenAt: patch.lastSeenAt ?? prev.lastSeenAt,
      showOnlineStatus: patch.showOnlineStatus ?? prev.showOnlineStatus,
      showLastSeen: patch.showLastSeen ?? prev.showLastSeen,
    };
    presenceByUid.set(uid, next);
    broadcastPresenceDelta(uid);
  };

  type ServerChatActivityKind = 'idle' | 'typing' | 'recording_audio' | 'recording_video';
  interface ServerChatActivityRecord {
    actorUid: string;
    targetUid: string;
    chatId: string;
    activity: Exclude<ServerChatActivityKind, 'idle'>;
    updatedAt: number;
    expiresAt: number;
  }
  const chatActivityByKey = new Map<string, ServerChatActivityRecord>();

  const setChatActivityInMemory = (
    actorUid: string,
    targetUid: string,
    activity: ServerChatActivityKind
  ) => {
    if (!actorUid || !targetUid || actorUid === targetUid || !VALID_UID_REGEX.test(targetUid)) {
      return;
    }
    const [uA, uB] = [actorUid, targetUid].sort();
    const chatId = `${uA}__${uB}`;
    const key = `${actorUid}->${targetUid}`;
    const now = Date.now();

    if (activity === 'idle' || shouldHidePresenceBetween(actorUid, targetUid)) {
      const existed = chatActivityByKey.delete(key);
      if (existed) {
        const targetSockets = socketsByUid.get(targetUid);
        targetSockets?.forEach((sock) => {
          sendWsJson(sock, {
            type: 'chat:activity',
            peerUid: actorUid,
            chatId,
            activity: 'idle',
            updatedAt: now,
          });
        });
      }
      return;
    }

    const ttlMs = activity === 'typing' ? 6_000 : 120_000;
    chatActivityByKey.set(key, {
      actorUid,
      targetUid,
      chatId,
      activity,
      updatedAt: now,
      expiresAt: now + ttlMs,
    });
    const targetSockets = socketsByUid.get(targetUid);
    targetSockets?.forEach((sock) => {
      sendWsJson(sock, {
        type: 'chat:activity',
        peerUid: actorUid,
        chatId,
        activity,
        updatedAt: now,
      });
    });
  };

  const sanitizeRelayEnvelope = (
    actorUid: string,
    raw: Record<string, unknown>
  ): RelayedChatEnvelope | null => {
    const recipientId =
      typeof raw.recipientId === 'string' ? raw.recipientId.trim().slice(0, 128) : '';
    if (!recipientId || !VALID_UID_REGEX.test(recipientId)) return null;
    const [userA, userB] = [actorUid, recipientId].sort();
    const chatId = `${userA}__${userB}`;
    const createdAtMs =
      typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs)
        ? Math.round(raw.createdAtMs)
        : Date.now();
    const rawId = typeof raw.id === 'string' ? raw.id.trim().slice(0, 96) : '';
    const id =
      rawId && VALID_MESSAGE_ID_REGEX.test(rawId)
        ? rawId
        : `m_${createdAtMs}_${Math.random().toString(36).slice(2, 7)}`;
    const allowedTypes = new Set([
      'text',
      'audio',
      'image',
      'video',
      'order_card',
      'billing_reminder',
    ]);
    const type = allowedTypes.has(String(raw.type))
      ? (String(raw.type) as RelayedChatEnvelope['type'])
      : 'text';
    const d = new Date(createdAtMs);
    const defaultLabel = `${d.getHours().toString().padStart(2, '0')}:${d
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;

    const env: RelayedChatEnvelope = {
      id,
      chatId,
      userA,
      userB,
      senderId: actorUid,
      senderName:
        typeof raw.senderName === 'string' && raw.senderName.trim()
          ? raw.senderName.trim().slice(0, 80)
          : 'Usuário',
      recipientId,
      recipientName:
        typeof raw.recipientName === 'string' && raw.recipientName.trim()
          ? raw.recipientName.trim().slice(0, 80)
          : 'Contato',
      type,
      text:
        typeof raw.text === 'string' && raw.text.trim()
          ? raw.text.trim().slice(0, 1000)
          : 'Mensagem',
      createdAtMs,
      timestampLabel:
        typeof raw.timestampLabel === 'string' && raw.timestampLabel.trim()
          ? raw.timestampLabel.trim().slice(0, 16)
          : defaultLabel,
    };

    if (typeof raw.mediaUrl === 'string' && raw.mediaUrl.length > 0 && raw.mediaUrl.length <= 520000) {
      env.mediaUrl = raw.mediaUrl;
    }
    if (typeof raw.audioDuration === 'string' && raw.audioDuration) {
      env.audioDuration = raw.audioDuration.slice(0, 16);
    }
    if (typeof raw.videoDuration === 'string' && raw.videoDuration) {
      env.videoDuration = raw.videoDuration.slice(0, 16);
    }
    if (typeof raw.mediaTransitPath === 'string' && raw.mediaTransitPath) {
      env.mediaTransitPath = raw.mediaTransitPath.slice(0, 260);
    }
    if (typeof raw.mediaDelivered === 'boolean') {
      env.mediaDelivered = raw.mediaDelivered;
    }
    if (typeof raw.mediaSizeBytes === 'number' && raw.mediaSizeBytes >= 0) {
      env.mediaSizeBytes = Math.round(raw.mediaSizeBytes);
    }
    if (typeof raw.mediaMimeType === 'string' && raw.mediaMimeType) {
      env.mediaMimeType = raw.mediaMimeType.slice(0, 80);
    }
    if (typeof raw.mediaExpiresAtMs === 'number' && raw.mediaExpiresAtMs >= 0) {
      env.mediaExpiresAtMs = Math.round(raw.mediaExpiresAtMs);
    }
    if (typeof raw.orderId === 'string' && raw.orderId) {
      env.orderId = raw.orderId.slice(0, 128);
    }
    if (typeof raw.orderCode === 'string' && raw.orderCode) {
      env.orderCode = raw.orderCode.slice(0, 32);
    }
    if (typeof raw.orderSummary === 'string' && raw.orderSummary) {
      env.orderSummary = raw.orderSummary.slice(0, 240);
    }
    if (typeof raw.orderTotal === 'number' && Number.isFinite(raw.orderTotal)) {
      env.orderTotal = raw.orderTotal;
    }
    if (typeof raw.orderStatusLabel === 'string' && raw.orderStatusLabel) {
      env.orderStatusLabel = raw.orderStatusLabel.slice(0, 120);
    }
    if (typeof raw.pushPreviewText === 'string' && raw.pushPreviewText) {
      env.pushPreviewText = raw.pushPreviewText.slice(0, 180);
    }
    if (
      raw.pushMessageType === 'text' ||
      raw.pushMessageType === 'audio' ||
      raw.pushMessageType === 'image' ||
      raw.pushMessageType === 'video'
    ) {
      env.pushMessageType = raw.pushMessageType;
    }
    return env;
  };

  const relayAndDeliverChatMessage = async (
    env: RelayedChatEnvelope,
    callerIdToken?: string,
    originSocket?: WebSocket
  ): Promise<void> => {
    const blockedByRecipient =
      env.recipientId !== env.senderId &&
      (await isBlockedByPeerAsync(env.recipientId, env.senderId, callerIdToken));

    // 1) Store in recipient temporary pending queue until recipient device ACKs saving to IndexedDB
    if (env.recipientId !== env.senderId && !blockedByRecipient) {
      const q = pendingRelayByRecipient.get(env.recipientId) || [];
      if (!q.some((item) => item.id === env.id)) {
        q.push(env);
        // Keep queue bounded cleanly (newest 500 pending envelopes)
        if (q.length > 500) {
          q.splice(0, q.length - 500);
        }
        pendingRelayByRecipient.set(env.recipientId, q);
        scheduleSaveRelayQueue();
      }
    }

    // 2) Push immediately over WebSocket to all online sockets of recipient
    if (!blockedByRecipient) {
      const recipientSockets = socketsByUid.get(env.recipientId);
      if (recipientSockets && recipientSockets.size > 0) {
        recipientSockets.forEach((sock) => {
          sendWsJson(sock, { type: 'chat:message', envelope: env });
        });
      }
    }

    // 3) Sync sender's other open tabs/devices so multi-tab chats stay identical
    const senderSockets = socketsByUid.get(env.senderId);
    if (senderSockets && senderSockets.size > 0) {
      senderSockets.forEach((sock) => {
        if (sock !== originSocket) {
          sendWsJson(sock, { type: 'chat:message', envelope: env });
        }
      });
    }

    // 4) Trigger Web Push only if recipient is not actively viewing this exact chat on screen
    if (env.recipientId !== env.senderId && !blockedByRecipient) {
      const activeChat = activeChatByUid.get(env.recipientId);
      const isViewingThisChat =
        activeChat &&
        Date.now() - activeChat.updatedAt <= ACTIVE_CHAT_TTL_MS &&
        activeChat.peerId === env.senderId;

      if (!isViewingThisChat) {
        const cleanSenderName = sanitizePushTitle(env.senderName, 'Nova mensagem');
        const preview = sanitizePushBody(
          env.pushPreviewText || env.text,
          cleanSenderName,
          'Nova mensagem'
        );
        const msgType =
          env.pushMessageType ||
          (env.type === 'audio' || env.type === 'image' || env.type === 'video'
            ? env.type
            : 'text');
        void resolveSenderAvatarForPush(env.senderId, callerIdToken || '').then(
          (senderAvatarUrl) =>
            dispatchPushToUser(
              env.recipientId,
              {
                type: 'new_message',
                senderId: env.senderId,
                senderName: cleanSenderName,
                ...(senderAvatarUrl ? { senderAvatarUrl } : {}),
                body: preview,
                messageType: msgType,
                messageId: env.id,
              },
              { ttl: 3600, urgency: 'high' },
              callerIdToken || ''
            )
        );
      }
    }
  };

  const acknowledgeRelayedMessages = (recipientUid: string, messageIds: string[]): void => {
    if (!recipientUid || messageIds.length === 0) return;
    const queue = pendingRelayByRecipient.get(recipientUid);
    if (!queue || queue.length === 0) return;
    const ackSet = new Set(messageIds);
    const ackedBySenderAndChat = new Map<string, { senderId: string; chatId: string; ids: string[] }>();
    const remaining: RelayedChatEnvelope[] = [];

    for (const env of queue) {
      if (ackSet.has(env.id)) {
        const key = `${env.senderId}::${env.chatId}`;
        const bucket = ackedBySenderAndChat.get(key) || {
          senderId: env.senderId,
          chatId: env.chatId,
          ids: [],
        };
        bucket.ids.push(env.id);
        ackedBySenderAndChat.set(key, bucket);
      } else {
        remaining.push(env);
      }
    }

    if (remaining.length > 0) {
      pendingRelayByRecipient.set(recipientUid, remaining);
    } else {
      pendingRelayByRecipient.delete(recipientUid);
    }

    const nowMs = Date.now();
    ackedBySenderAndChat.forEach(({ senderId, chatId, ids }) => {
      const senderSockets = socketsByUid.get(senderId);
      if (senderSockets && senderSockets.size > 0) {
        senderSockets.forEach((sock) => {
          sendWsJson(sock, { type: 'chat:delivered', chatId, messageIds: ids });
        });
      } else {
        const list = deliveryReceiptsBySender.get(senderId) || [];
        list.push({ chatId, messageIds: ids, deliveredAtMs: nowMs });
        if (list.length > 200) list.splice(0, list.length - 200);
        deliveryReceiptsBySender.set(senderId, list);
      }
    });

    scheduleSaveRelayQueue();
  };

  app.post(
    '/api/chat/relay/send',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const rawEnv =
        req.body && typeof req.body.envelope === 'object' && req.body.envelope !== null
          ? (req.body.envelope as Record<string, unknown>)
          : (req.body as Record<string, unknown>);
      const env = sanitizeRelayEnvelope(actorUid, rawEnv || {});
      if (!env) {
        res.status(400).json({ error: 'Envelope de mensagem inválido.' });
        return;
      }
      await relayAndDeliverChatMessage(env, req.idToken || '');
      res.json({ ok: true, id: env.id, chatId: env.chatId });
    }
  );

  app.post(
    '/api/chat/relay/ack',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const messageIds = Array.isArray(req.body?.messageIds)
        ? (req.body.messageIds as unknown[]).filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          )
        : [];
      acknowledgeRelayedMessages(uid, messageIds);
      res.json({ ok: true, acknowledged: messageIds.length });
    }
  );

  app.get(
    '/api/chat/relay/pending',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const envelopes = pendingRelayByRecipient.get(uid) || [];
      const receipts = deliveryReceiptsBySender.get(uid) || [];
      if (receipts.length > 0) {
        deliveryReceiptsBySender.delete(uid);
        scheduleSaveRelayQueue();
      }
      res.json({ ok: true, envelopes, deliveredReceipts: receipts });
    }
  );

  // 6. Authenticated temporary media transit bridge (up to 25 MB, 7-day auto-expiring TTL, zero DB storage)
  const transitRootDir = path.join(os.tmpdir(), 'chatfi-transit');
  const VALID_CHAT_ID_REGEX = /^[a-zA-Z0-9_-]{3,260}$/;
  const VALID_MESSAGE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
  const MAX_TRANSIT_BYTES = 25 * 1024 * 1024;
  const TRANSIT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  const sweepExpiredTransitMedia = async () => {
    try {
      const chatDirs = await fs.promises.readdir(transitRootDir, { withFileTypes: true }).catch(() => []);
      const now = Date.now();
      for (const dir of chatDirs) {
        if (!dir.isDirectory()) continue;
        const chatPath = path.join(transitRootDir, dir.name);
        const files = await fs.promises.readdir(chatPath).catch(() => []);
        let remaining = files.length;
        for (const fileName of files) {
          if (!fileName.endsWith('.json')) continue;
          const metaPath = path.join(chatPath, fileName);
          const dataPath = path.join(chatPath, `${fileName.slice(0, -5)}.bin`);
          try {
            const raw = await fs.promises.readFile(metaPath, 'utf-8');
            const meta = JSON.parse(raw) as { expiresAtMs?: number };
            if (meta.expiresAtMs && now > meta.expiresAtMs) {
              await fs.promises.rm(metaPath, { force: true }).catch(() => {});
              await fs.promises.rm(dataPath, { force: true }).catch(() => {});
              remaining -= 2;
            }
          } catch {
            // Skip unreadable meta
          }
        }
        if (remaining <= 0) {
          await fs.promises.rmdir(chatPath).catch(() => {});
        }
      }
    } catch {
      // Non-fatal background disk sweep
    }
  };
  setTimeout(() => void sweepExpiredTransitMedia(), 30_000).unref();
  setInterval(() => void sweepExpiredTransitMedia(), 6 * 60 * 60 * 1000).unref();
  const groupMemberAuthCache = new Map<string, { isMember: boolean; isAdmin: boolean; expiresAtMs: number }>();

  const getServerGroupRole = async (
    groupId: string,
    uid: string,
    idToken?: string
  ): Promise<{ isMember: boolean; isAdmin: boolean }> => {
    if (!/^grp_[a-zA-Z0-9_-]{1,120}$/.test(groupId) || !VALID_UID_REGEX.test(uid)) {
      return { isMember: false, isAdmin: false };
    }
    const cacheKey = `${groupId}__${uid}`;
    const cached = groupMemberAuthCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      return { isMember: cached.isMember, isAdmin: cached.isAdmin };
    }
    if (!idToken) {
      return { isMember: false, isAdmin: false };
    }
    const memberDoc = await firestoreRestGetDoc(
      `groups/${encodeURIComponent(groupId)}/members`,
      uid,
      idToken
    ).catch(() => null);
    const isMember = Boolean(memberDoc && String(memberDoc.uid || '') === uid);
    const isAdmin = isMember && String(memberDoc?.role || '') === 'admin';
    groupMemberAuthCache.set(cacheKey, {
      isMember,
      isAdmin,
      expiresAtMs: Date.now() + 10_000,
    });
    return { isMember, isAdmin };
  };

  const resolveAuthorizedTransitFileAsync = async (
    chatId: string,
    messageId: string,
    uid: string,
    idToken?: string
  ): Promise<{ dataPath: string; metaPath: string; isGroup: boolean; isAdmin: boolean } | null> => {
    if (!VALID_CHAT_ID_REGEX.test(chatId) || !VALID_MESSAGE_ID_REGEX.test(messageId)) {
      return null;
    }
    if (chatId.startsWith('grp_')) {
      const role = await getServerGroupRole(chatId, uid, idToken);
      if (!role.isMember) return null;
      const safeDir = path.join(transitRootDir, chatId);
      return {
        dataPath: path.join(safeDir, `${messageId}.bin`),
        metaPath: path.join(safeDir, `${messageId}.json`),
        isGroup: true,
        isAdmin: role.isAdmin,
      };
    }
    const parts = chatId.split('__');
    if (parts.length !== 2 || (parts[0] !== uid && parts[1] !== uid)) {
      return null;
    }
    const safeDir = path.join(transitRootDir, chatId);
    return {
      dataPath: path.join(safeDir, `${messageId}.bin`),
      metaPath: path.join(safeDir, `${messageId}.json`),
      isGroup: false,
      isAdmin: false,
    };
  };

  app.post(
    '/api/media/transit/:chatId/:messageId',
    requireFirebaseAuth,
    express.raw({ type: '*/*', limit: '26mb' }),
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const { chatId = '', messageId = '' } = req.params;
      const paths = await resolveAuthorizedTransitFileAsync(chatId, messageId, uid, req.idToken);
      if (!paths) {
        res.status(403).json({ error: 'Acesso negado ao trânsito de mídia.' });
        return;
      }
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0 || buf.length > MAX_TRANSIT_BYTES) {
        res.status(400).json({ error: 'Arquivo de mídia inválido ou maior que 25 MB.' });
        return;
      }
      const contentType =
        typeof req.headers['content-type'] === 'string' && req.headers['content-type'].trim()
          ? req.headers['content-type'].slice(0, 80)
          : 'application/octet-stream';
      try {
        await fs.promises.mkdir(path.dirname(paths.dataPath), { recursive: true });
        await fs.promises.writeFile(paths.dataPath, buf);
        await fs.promises.writeFile(
          paths.metaPath,
          JSON.stringify({
            mimeType: contentType,
            expiresAtMs: Date.now() + TRANSIT_TTL_MS,
            senderId: uid,
          })
        );
        res.json({
          ok: true,
          url: `/api/media/transit/${encodeURIComponent(chatId)}/${encodeURIComponent(messageId)}`,
        });
      } catch (err) {
        console.error('[media-transit] Upload failed:', err);
        res.status(500).json({ error: 'Falha ao armazenar mídia em trânsito.' });
      }
    }
  );

  app.head(
    '/api/media/transit/:chatId/:messageId',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const { chatId = '', messageId = '' } = req.params;
      const paths = await resolveAuthorizedTransitFileAsync(chatId, messageId, uid, req.idToken);
      if (!paths) {
        res.status(403).end();
        return;
      }
      try {
        const metaRaw = await fs.promises.readFile(paths.metaPath, 'utf-8');
        const meta = JSON.parse(metaRaw) as { mimeType?: string; expiresAtMs?: number };
        if (meta.expiresAtMs && Date.now() > meta.expiresAtMs) {
          await fs.promises.rm(paths.dataPath, { force: true }).catch(() => {});
          await fs.promises.rm(paths.metaPath, { force: true }).catch(() => {});
          res.status(404).end();
          return;
        }
        const stat = await fs.promises.stat(paths.dataPath);
        res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.status(200).end();
      } catch {
        res.status(404).end();
      }
    }
  );

  app.get(
    '/api/media/transit/:chatId/:messageId',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const { chatId = '', messageId = '' } = req.params;
      const paths = await resolveAuthorizedTransitFileAsync(chatId, messageId, uid, req.idToken);
      if (!paths) {
        res.status(403).json({ error: 'Acesso negado ao trânsito de mídia.' });
        return;
      }
      try {
        const metaRaw = await fs.promises.readFile(paths.metaPath, 'utf-8');
        const meta = JSON.parse(metaRaw) as { mimeType?: string; expiresAtMs?: number };
        if (meta.expiresAtMs && Date.now() > meta.expiresAtMs) {
          await fs.promises.rm(paths.dataPath, { force: true }).catch(() => {});
          await fs.promises.rm(paths.metaPath, { force: true }).catch(() => {});
          res.status(404).json({ error: 'Mídia expirada.' });
          return;
        }
        const data = await fs.promises.readFile(paths.dataPath);
        res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.send(data);
      } catch {
        res.status(404).json({ error: 'Mídia não encontrada ou já entregue.' });
      }
    }
  );

  app.delete(
    '/api/media/transit/:chatId/:messageId',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      const { chatId = '', messageId = '' } = req.params;
      const paths = await resolveAuthorizedTransitFileAsync(chatId, messageId, uid, req.idToken);
      if (!paths) {
        res.status(403).json({ error: 'Acesso negado ao trânsito de mídia.' });
        return;
      }
      if (paths.isGroup && !paths.isAdmin) {
        try {
          const metaRaw = await fs.promises.readFile(paths.metaPath, 'utf-8');
          const meta = JSON.parse(metaRaw) as { senderId?: string };
          if (meta.senderId && meta.senderId !== uid) {
            res.status(403).json({ error: 'Apenas o remetente ou admin do grupo pode apagar esta mídia.' });
            return;
          }
        } catch {
          // Proceed if meta missing
        }
      }
      await fs.promises.rm(paths.dataPath, { force: true }).catch(() => {});
      await fs.promises.rm(paths.metaPath, { force: true }).catch(() => {});
      res.json({ ok: true });
    }
  );

  interface PendingOriginMediaRequest {
    peerUid: string;
    remainingResponses: number;
    resolve: (result: { available: boolean; reason?: string }) => void;
    timer: NodeJS.Timeout;
  }
  const pendingOriginMediaRequests = new Map<string, PendingOriginMediaRequest>();

  app.post(
    '/api/media/origin-request',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '';
      const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId.trim() : '';
      const peerUid = typeof req.body?.peerUid === 'string' ? req.body.peerUid.trim() : '';

      const paths = await resolveAuthorizedTransitFileAsync(chatId, messageId, actorUid, req.idToken);
      if (!paths || !peerUid || !VALID_UID_REGEX.test(peerUid)) {
        res.status(400).json({ ok: false, available: false, reason: 'invalid_request' });
        return;
      }

      // 1) Fast check: already cached & valid in temporary transit?
      try {
        const metaRaw = await fs.promises.readFile(paths.metaPath, 'utf-8');
        const meta = JSON.parse(metaRaw) as { expiresAtMs?: number };
        if (!meta.expiresAtMs || Date.now() <= meta.expiresAtMs) {
          await fs.promises.access(paths.dataPath);
          res.json({
            ok: true,
            available: true,
            source: 'transit',
            url: `/api/media/transit/${encodeURIComponent(chatId)}/${encodeURIComponent(messageId)}`,
          });
          return;
        }
      } catch {
        // Not in transit — proceed to check peer app origin over WS
      }

      if (peerUid !== actorUid && (await isBlockedByPeerAsync(peerUid, actorUid, req.idToken || ''))) {
        res.json({ ok: true, available: false, reason: 'unavailable' });
        return;
      }

      const peerSockets = socketsByUid.get(peerUid);
      if (!peerSockets || peerSockets.size === 0) {
        res.json({ ok: true, available: false, reason: 'peer_offline' });
        return;
      }

      const requestId = `org_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const originResult = await new Promise<{ available: boolean; reason?: string }>((resolve) => {
        const timer = setTimeout(() => {
          pendingOriginMediaRequests.delete(requestId);
          resolve({ available: false, reason: 'timeout' });
        }, 4800);
        pendingOriginMediaRequests.set(requestId, {
          peerUid,
          remainingResponses: peerSockets.size,
          resolve,
          timer,
        });
        peerSockets.forEach((sock) => {
          sendWsJson(sock, {
            type: 'media:origin_request',
            requestId,
            chatId,
            messageId,
            requesterUid: actorUid,
          });
        });
      });

      res.json({
        ok: true,
        available: originResult.available,
        ...(originResult.available
          ? {
              source: 'origin',
              url: `/api/media/transit/${encodeURIComponent(chatId)}/${encodeURIComponent(messageId)}`,
            }
          : { reason: originResult.reason || 'not_found' }),
      });
    }
  );

  // 7. Asaas Payment Split Charge Creation & Webhook Confirmation
  const asaasLedgerPath = path.join(os.tmpdir(), 'chatfi-asaas-ledger.json');

  interface AsaasLedgerRecord {
    chargeId: string;
    orderId: string;
    orderCode: string;
    buyerId: string;
    resellerId: string;
    factoryIds: string[];
    mode: 'live' | 'preview';
    asaasStatus: string;
    mappedPaymentStatus: 'Aguardando' | 'Parcial' | 'Quitado' | 'Em Atraso';
    lastWebhookEvent?: string;
    invoiceUrl?: string;
    pixQrCode?: string;
    pixCopyPaste?: string;
    splitBreakdown: OrderSplitBreakdown;
    splitRecipients: AsaasSplitEntry[];
    createdAtMs: number;
    updatedAtMs: number;
    confirmedAtMs?: number;
  }

  interface CancelledOrderRecord {
    orderId: string;
    orderCode: string;
    participantUids: string[];
    status: 'cancelled';
    stockRestored: boolean;
    cancelledAtMs: number;
    cancelReason: string;
    cancelledByUid: string;
    asaasChargeStatus: string;
    asaasCancelled: boolean;
    restoredItems: Array<{
      productId: string;
      productName: string;
      boxesRestored: number;
      newStockBoxes: number;
    }>;
    syncedToFirestore: boolean;
  }

  interface AsaasSubscriptionLedgerRecord {
    chargeId: string;
    uid: string;
    paymentMethod: 'pix' | 'credit_card';
    amount: number;
    mode: 'live' | 'preview';
    asaasStatus: string;
    paidVerified: boolean;
    appliedToPlan: boolean;
    appliedEndsAtMs?: number;
    appliedAtMs?: number;
    invoiceUrl?: string;
    pixCopyPaste?: string;
    pixQrCode?: string;
    dueDate: string;
    expectedNextEndsAtMs: number;
    lastWebhookEvent?: string;
    createdAtMs: number;
    updatedAtMs: number;
    confirmedAtMs?: number;
  }

  interface DeliveryOrderRecord {
    orderId: string;
    orderCode: string;
    buyerId?: string;
    resellerId?: string;
    hasPartnerFactory?: boolean;
    participantUids: string[];
    deliveryAddress?: string;
    volumeMarkingNote?: string;
    deliveryAddressSubmittedAtMs?: number;
    factoryDeliveryMode?: 'reseller_address' | 'customer_address';
    factoryDeliveryAddress?: string;
    factoryVolumeMarkingNote?: string;
    factoryDeliverySubmittedAtMs?: number;
    factoryShippingReceiptNote?: string;
    factoryShippingReceiptUrl?: string;
    factoryShippingDispatchedAtMs?: number;
    shippingReceiptNote?: string;
    shippingReceiptUrl?: string;
    shippingDispatchedAtMs?: number;
    customerDispatched?: boolean;
    customerCompleted?: boolean;
    completedAtMs?: number;
    completedByUid?: string;
    resellerShareReleaseStatus?: string;
    resellerShareReleasedAtMs?: number;
    resellerShareReleasedByUid?: string;
    submittedByUid: string;
    syncedToFirestore: boolean;
  }

  interface ResellerShippingProfileRecord {
    uid: string;
    address: string;
    volumeNote: string;
    defaultMode: 'reseller_address' | 'customer_address';
    updatedAtMs: number;
  }

  interface PersistedAsaasLedger {
    chargesByOrderId: Record<string, AsaasLedgerRecord>;
    orderIdByChargeId: Record<string, string>;
    processedWebhookKeys: string[];
    cancelledOrdersByOrderId: Record<string, CancelledOrderRecord>;
    deliveryByOrderId: Record<string, DeliveryOrderRecord>;
    resellerShippingByUid: Record<string, ResellerShippingProfileRecord>;
    subscriptionChargesById: Record<string, AsaasSubscriptionLedgerRecord>;
    latestSubChargeIdByUid: Record<string, string>;
  }

  const SUBSCRIPTION_PLAN_PRICE_BRL = 59.9;
  const verifyingSubscriptionCharges = new Set<string>();

  const loadAsaasLedger = (): PersistedAsaasLedger => {
    try {
      if (fs.existsSync(asaasLedgerPath)) {
        const parsed = JSON.parse(
          fs.readFileSync(asaasLedgerPath, 'utf-8')
        ) as Partial<PersistedAsaasLedger>;
        return {
          chargesByOrderId:
            parsed.chargesByOrderId && typeof parsed.chargesByOrderId === 'object'
              ? parsed.chargesByOrderId
              : {},
          orderIdByChargeId:
            parsed.orderIdByChargeId && typeof parsed.orderIdByChargeId === 'object'
              ? parsed.orderIdByChargeId
              : {},
          processedWebhookKeys: Array.isArray(parsed.processedWebhookKeys)
            ? parsed.processedWebhookKeys.slice(-1000)
            : [],
          cancelledOrdersByOrderId:
            parsed.cancelledOrdersByOrderId && typeof parsed.cancelledOrdersByOrderId === 'object'
              ? parsed.cancelledOrdersByOrderId
              : {},
          deliveryByOrderId:
            parsed.deliveryByOrderId && typeof parsed.deliveryByOrderId === 'object'
              ? parsed.deliveryByOrderId
              : {},
          resellerShippingByUid:
            parsed.resellerShippingByUid && typeof parsed.resellerShippingByUid === 'object'
              ? parsed.resellerShippingByUid
              : {},
          subscriptionChargesById:
            parsed.subscriptionChargesById && typeof parsed.subscriptionChargesById === 'object'
              ? parsed.subscriptionChargesById
              : {},
          latestSubChargeIdByUid:
            parsed.latestSubChargeIdByUid && typeof parsed.latestSubChargeIdByUid === 'object'
              ? parsed.latestSubChargeIdByUid
              : {},
        };
      }
    } catch {
      // fallback to clean ledger
    }
    return {
      chargesByOrderId: {},
      orderIdByChargeId: {},
      processedWebhookKeys: [],
      cancelledOrdersByOrderId: {},
      deliveryByOrderId: {},
      resellerShippingByUid: {},
      subscriptionChargesById: {},
      latestSubChargeIdByUid: {},
    };
  };

  const asaasLedger = loadAsaasLedger();

  const CANCELLED_ORDER_RETENTION_MS = 24 * 60 * 60 * 1000;

  const saveAsaasLedger = (): void => {
    try {
      asaasLedger.processedWebhookKeys = asaasLedger.processedWebhookKeys.slice(-1000);
      fs.writeFileSync(asaasLedgerPath, JSON.stringify(asaasLedger, null, 2), { mode: 0o600 });
    } catch (err) {
      console.error('[asaas] Failed to persist ledger:', err);
    }
  };

  const purgeOrderFromAsaasLedger = (orderId: string): boolean => {
    let changed = false;
    if (asaasLedger.cancelledOrdersByOrderId[orderId]) {
      delete asaasLedger.cancelledOrdersByOrderId[orderId];
      changed = true;
    }
    const chargeRec = asaasLedger.chargesByOrderId[orderId];
    if (chargeRec) {
      if (chargeRec.chargeId && asaasLedger.orderIdByChargeId[chargeRec.chargeId] === orderId) {
        delete asaasLedger.orderIdByChargeId[chargeRec.chargeId];
      }
      delete asaasLedger.chargesByOrderId[orderId];
      changed = true;
    }
    if (asaasLedger.deliveryByOrderId[orderId]) {
      delete asaasLedger.deliveryByOrderId[orderId];
      changed = true;
    }
    for (const [cid, mappedOrderId] of Object.entries(asaasLedger.orderIdByChargeId)) {
      if (mappedOrderId === orderId) {
        delete asaasLedger.orderIdByChargeId[cid];
        changed = true;
      }
    }
    return changed;
  };

  const pruneExpiredCancelledOrdersFromLedger = (): number => {
    const now = Date.now();
    let purgedCount = 0;
    for (const [orderId, rec] of Object.entries(asaasLedger.cancelledOrdersByOrderId)) {
      const chargeRec = asaasLedger.chargesByOrderId[orderId];
      if (
        chargeRec &&
        (chargeRec.mappedPaymentStatus === 'Quitado' || isAsaasPaidStatus(chargeRec.asaasStatus))
      ) {
        continue;
      }
      if (typeof rec.cancelledAtMs === 'number' && rec.cancelledAtMs > 0 && now - rec.cancelledAtMs >= CANCELLED_ORDER_RETENTION_MS) {
        if (purgeOrderFromAsaasLedger(orderId)) {
          purgedCount += 1;
        }
      }
    }
    if (purgedCount > 0) {
      saveAsaasLedger();
      console.log(`[orders-purge] Pruned ${purgedCount} cancelled order(s) older than 24h from server ledger.`);
    }
    return purgedCount;
  };

  pruneExpiredCancelledOrdersFromLedger();
  const cancelledLedgerPruneTimer = setInterval(() => {
    pruneExpiredCancelledOrdersFromLedger();
  }, 60 * 60 * 1000);
  if (typeof cancelledLedgerPruneTimer.unref === 'function') {
    cancelledLedgerPruneTimer.unref();
  }

  type FirestoreRestValue = {
    nullValue?: null;
    stringValue?: string;
    integerValue?: string;
    doubleValue?: number;
    booleanValue?: boolean;
    arrayValue?: { values?: FirestoreRestValue[] };
    mapValue?: { fields?: Record<string, FirestoreRestValue> };
  };

  const decodeFirestoreValue = (val: FirestoreRestValue | undefined): unknown => {
    if (!val || typeof val !== 'object') return undefined;
    if ('nullValue' in val) return null;
    if ('stringValue' in val) return val.stringValue ?? '';
    if ('booleanValue' in val) return Boolean(val.booleanValue);
    if ('doubleValue' in val) return Number(val.doubleValue ?? 0);
    if ('integerValue' in val) return Number(val.integerValue ?? 0);
    if ('arrayValue' in val) {
      return (val.arrayValue?.values || []).map((v) => decodeFirestoreValue(v));
    }
    if ('mapValue' in val) {
      const obj: Record<string, unknown> = {};
      const fields = val.mapValue?.fields || {};
      for (const [k, v] of Object.entries(fields)) {
        obj[k] = decodeFirestoreValue(v);
      }
      return obj;
    }
    return undefined;
  };

  const decodeFirestoreFields = (
    fields: Record<string, FirestoreRestValue> | undefined
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (!fields) return out;
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  };

  const ORDER_RESERVATION_TTL_MS = 2 * 60 * 60 * 1000;

  const isAsaasPaidStatus = (rawStatus?: string): boolean => {
    const normalized = (rawStatus || '').trim().toUpperCase();
    return (
      normalized === 'CONFIRMED' ||
      normalized === 'RECEIVED' ||
      normalized === 'RECEIVED_IN_CASH' ||
      normalized === 'PAYMENT_CONFIRMED' ||
      normalized === 'PAYMENT_RECEIVED' ||
      normalized === 'PAYMENT_ANTICIPATED' ||
      normalized === 'QUITADO'
    );
  };

  interface FirestoreDocWithMeta {
    data: Record<string, unknown>;
    updateTime?: string;
    createTime?: string;
  }

  const firestoreRestGetDocWithMeta = async (
    collectionPath: string,
    docId: string,
    idToken: string
  ): Promise<FirestoreDocWithMeta | null> => {
    if (!firebaseProjectId || !VALID_UID_REGEX.test(docId)) return null;
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseProjectId
    )}/databases/${encodeURIComponent(
      firebaseDatabaseId
    )}/documents/${collectionPath}/${encodeURIComponent(docId)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      fields?: Record<string, FirestoreRestValue>;
      updateTime?: string;
      createTime?: string;
    };
    return {
      data: decodeFirestoreFields(json.fields),
      updateTime: json.updateTime,
      createTime: json.createTime,
    };
  };

  const firestoreRestGetDoc = async (
    collectionPath: string,
    docId: string,
    idToken: string
  ): Promise<Record<string, unknown> | null> => {
    const meta = await firestoreRestGetDocWithMeta(collectionPath, docId, idToken);
    return meta ? meta.data : null;
  };

  const encodeFirestoreRestValue = (val: unknown): FirestoreRestValue => {
    if (val === null || val === undefined) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return { integerValue: '0' };
      return Number.isInteger(val)
        ? { integerValue: String(val) }
        : { doubleValue: val };
    }
    if (Array.isArray(val)) {
      return {
        arrayValue: {
          values: val.map((item) => encodeFirestoreRestValue(item)),
        },
      };
    }
    if (typeof val === 'object') {
      const fields: Record<string, FirestoreRestValue> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v !== undefined) {
          fields[k] = encodeFirestoreRestValue(v);
        }
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
  };

  const firestoreRestCommit = async (
    writes: Array<Record<string, unknown>>,
    idToken: string
  ): Promise<{ ok: boolean; status: number; bodyText: string }> => {
    if (!firebaseProjectId || writes.length === 0) {
      return { ok: true, status: 200, bodyText: '' };
    }
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseProjectId
    )}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents:commit`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ writes }),
    });
    const bodyText = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, bodyText };
  };

  interface QueriedSubOrder {
    id: string;
    subOrderCode: string;
    factoryId: string;
    factoryName: string;
    factoryCost: number;
    status: string;
    receiptAttached: boolean;
    receiptUrl: string;
    items: Array<{
      productId: string;
      productName: string;
      selectedColor?: string;
      boxesRequested: number;
      availability: string;
    }>;
    updateTime?: string;
  }

  const parseQueriedSubOrder = (
    docId: string,
    d: Record<string, unknown>,
    updateTime?: string
  ): QueriedSubOrder => {
    const rawItems = Array.isArray(d.items) ? d.items : [];
    const items = rawItems
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it) => ({
        productId: String(it.productId || ''),
        productName: String(it.productName || 'Produto'),
        selectedColor: typeof it.selectedColor === 'string' && it.selectedColor.trim()
          ? it.selectedColor.trim().slice(0, 40)
          : undefined,
        boxesRequested: Math.max(0, Math.round(Number(it.boxesRequested || 0))),
        availability: String(it.availability || 'pending'),
      }));
    return {
      id: docId,
      subOrderCode: String(d.subOrderCode || ''),
      factoryId: String(d.factoryId || ''),
      factoryName: String(d.factoryName || 'Fábrica'),
      factoryCost: Number(d.factoryCost || 0),
      status: String(d.status || 'pending_inquiry'),
      receiptAttached: Boolean(d.receiptAttached),
      receiptUrl: String(d.receiptUrl || ''),
      items,
      updateTime,
    };
  };

  const firestoreRestQuerySubOrdersForActor = async (
    parentOrderId: string,
    actorField: 'buyerId' | 'resellerId' | 'factoryId',
    actorUid: string,
    idToken: string
  ): Promise<QueriedSubOrder[]> => {
    if (!firebaseProjectId) return [];
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseProjectId
    )}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents:runQuery`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'sub_orders' }],
          where: {
            fieldFilter: {
              field: { fieldPath: actorField },
              op: 'EQUAL',
              value: { stringValue: actorUid },
            },
          },
          limit: 200,
        },
      }),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      document?: {
        name?: string;
        fields?: Record<string, FirestoreRestValue>;
        updateTime?: string;
      };
    }>;
    const out: QueriedSubOrder[] = [];
    for (const row of rows) {
      if (!row.document?.fields || !row.document.name) continue;
      const d = decodeFirestoreFields(row.document.fields);
      if (String(d.parentOrderId || '') !== parentOrderId) continue;
      const docId = row.document.name.split('/').pop() || '';
      out.push(parseQueriedSubOrder(docId, d, row.document.updateTime));
    }
    return out;
  };

  const getAsaasBaseUrl = (): string => {
    const custom = (process.env.ASAAS_BASE_URL || '').trim().replace(/\/+$/g, '');
    if (custom.startsWith('https://')) return custom;
    const env = (process.env.ASAAS_ENV || 'sandbox').trim().toLowerCase();
    return env === 'production'
      ? 'https://api.asaas.com/v3'
      : 'https://api-sandbox.asaas.com/v3';
  };

  const cancelAsaasPaymentIfPresent = async (
    asaasPaymentId: string
  ): Promise<{
    alreadyPaid: boolean;
    asaasCancelled: boolean;
    asaasStatus: string;
    checkFailed?: boolean;
    errorMessage?: string;
  }> => {
    const cleanId = asaasPaymentId.trim();
    const asaasApiKey = (process.env.ASAAS_API_KEY || '').trim();
    if (!cleanId || cleanId.startsWith('asaas_preview_') || !asaasApiKey) {
      return {
        alreadyPaid: false,
        asaasCancelled: false,
        asaasStatus: cleanId ? 'CANCELLED' : 'CANCELLED',
      };
    }

    const baseUrl = getAsaasBaseUrl();
    try {
      const checkRes = await fetch(`${baseUrl}/payments/${encodeURIComponent(cleanId)}`, {
        headers: {
          access_token: asaasApiKey,
          'User-Agent': 'ChatFi/1.0',
        },
      });
      if (checkRes.status === 404) {
        return { alreadyPaid: false, asaasCancelled: true, asaasStatus: 'DELETED' };
      }
      if (!checkRes.ok) {
        return {
          alreadyPaid: false,
          asaasCancelled: false,
          asaasStatus: 'PENDING',
          checkFailed: true,
          errorMessage: `Asaas HTTP ${checkRes.status} ao verificar cobrança`,
        };
      }
      const current = (await checkRes.json().catch(() => ({}))) as {
        status?: string;
        deleted?: boolean;
      };
      if (current.deleted || String(current.status || '').toUpperCase() === 'DELETED') {
        return { alreadyPaid: false, asaasCancelled: true, asaasStatus: 'DELETED' };
      }
      if (isAsaasPaidStatus(current.status)) {
        return {
          alreadyPaid: true,
          asaasCancelled: false,
          asaasStatus: String(current.status || 'CONFIRMED'),
        };
      }

      const delRes = await fetch(`${baseUrl}/payments/${encodeURIComponent(cleanId)}`, {
        method: 'DELETE',
        headers: {
          access_token: asaasApiKey,
          'User-Agent': 'ChatFi/1.0',
        },
      });
      if (delRes.ok || delRes.status === 404) {
        return { alreadyPaid: false, asaasCancelled: true, asaasStatus: 'DELETED' };
      }
      const delJson = (await delRes.json().catch(() => ({}))) as {
        errors?: Array<{ description?: string }>;
      };
      const errDesc = delJson.errors?.[0]?.description || '';
      if (/recebid|confirmad|paid|confirmed|received/i.test(errDesc)) {
        return {
          alreadyPaid: true,
          asaasCancelled: false,
          asaasStatus: 'CONFIRMED',
          errorMessage: errDesc,
        };
      }
      return {
        alreadyPaid: false,
        asaasCancelled: false,
        asaasStatus: 'CANCELLED',
        checkFailed: true,
        errorMessage: errDesc || `Asaas HTTP ${delRes.status}`,
      };
    } catch (err) {
      return {
        alreadyPaid: false,
        asaasCancelled: false,
        asaasStatus: 'CANCELLED',
        checkFailed: true,
        errorMessage: err instanceof Error ? err.message : 'Falha de comunicação com Asaas',
      };
    }
  };

  const mapAsaasEventToStatus = (
    event: string
  ): 'Aguardando' | 'Parcial' | 'Quitado' | 'Em Atraso' => {
    switch (event) {
      case 'PAYMENT_CONFIRMED':
      case 'PAYMENT_RECEIVED':
      case 'PAYMENT_ANTICIPATED':
      case 'CONFIRMED':
      case 'RECEIVED':
      case 'RECEIVED_IN_CASH':
        return 'Quitado';
      case 'PAYMENT_OVERDUE':
      case 'OVERDUE':
        return 'Em Atraso';
      case 'PAYMENT_PARTIALLY_REFUNDED':
      case 'PARTIALLY_REFUNDED':
        return 'Parcial';
      default:
        return 'Aguardando';
    }
  };

  app.post(
    '/api/payments/asaas/create-charge',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';

      const orderId =
        typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
      const paymentMethod: SplitPaymentMethod =
        req.body?.paymentMethod === 'credit_card' ? 'credit_card' : 'pix';
      const rawInstallments = Number(req.body?.installments ?? 1);
      const installments =
        paymentMethod === 'credit_card'
          ? Math.min(12, Math.max(1, Math.round(Number.isFinite(rawInstallments) ? rawInstallments : 1)))
          : 1;

      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID do pedido inválido.' });
        return;
      }

      const orderData = await firestoreRestGetDoc('orders', orderId, idToken);
      if (!orderData) {
        res.status(404).json({ error: 'Pedido não encontrado no Firestore.' });
        return;
      }

      const buyerId = String(orderData.buyerId || '');
      const resellerId = String(orderData.resellerId || '');
      const factoryIds = Array.isArray(orderData.factoryIds)
        ? orderData.factoryIds.map((id) => String(id))
        : [];

      if (actorUid !== buyerId && actorUid !== resellerId) {
        res.status(403).json({ error: 'Sem permissão para gerar cobrança deste pedido.' });
        return;
      }

      const currentOrderStatus = String(orderData.status || 'pending_inquiry');
      if (currentOrderStatus === 'cancelled' || currentOrderStatus === 'completed') {
        res.status(409).json({
          error: 'Este pedido não está mais disponível para geração de cobrança.',
        });
        return;
      }

      const existingLedgerCharge = asaasLedger.chargesByOrderId[orderId];
      const alreadyPaid =
        isAsaasPaidStatus(String(orderData.asaasChargeStatus || '')) ||
        existingLedgerCharge?.mappedPaymentStatus === 'Quitado' ||
        isAsaasPaidStatus(existingLedgerCharge?.asaasStatus);
      if (alreadyPaid) {
        res.status(409).json({
          error:
            'Este pedido já está com o pagamento confirmado pelo Asaas. Nova cobrança bloqueada para evitar pagamento em duplicidade.',
          errorCode: 'ASAAS_ORDER_ALREADY_PAID',
          alreadyPaid: true,
          chargeId:
            existingLedgerCharge?.chargeId || String(orderData.asaasChargeId || ''),
          asaasStatus:
            existingLedgerCharge?.asaasStatus ||
            String(orderData.asaasChargeStatus || 'CONFIRMED'),
        });
        return;
      }

      const orderTotal = Number(orderData.buyerFinalTotal ?? orderData.buyerSubtotal ?? 0);
      const factoryCostTotal = Number(orderData.factoryCostTotal ?? 0);
      if (!Number.isFinite(orderTotal) || orderTotal <= 0) {
        res.status(400).json({ error: 'Valor do pedido inválido para cobrança.' });
        return;
      }

      const actorRoleField = actorUid === buyerId ? 'buyerId' : 'resellerId';
      let subOrders = await firestoreRestQuerySubOrdersForActor(
        orderId,
        actorRoleField,
        actorUid,
        idToken
      );

      // Keep server validation aligned with client isOrderStockConfirmedStatus:
      // allow charge generation if parent status is confirmed OR all sub_orders are already confirmed.
      const allQueriedSubsConfirmed =
        subOrders.length > 0 &&
        subOrders.every(
          (s) =>
            s.status !== 'pending_inquiry' &&
            s.status !== 'checking_stock' &&
            s.status !== 'cancelled'
        );
      const isStockConfirmed =
        (currentOrderStatus !== 'pending_inquiry' && currentOrderStatus !== 'checking_stock') ||
        allQueriedSubsConfirmed;

      if (!isStockConfirmed) {
        res.status(409).json({
          error:
            'Aguarde a confirmação de disponibilidade em estoque antes de realizar o pagamento.',
        });
        return;
      }

      if (
        allQueriedSubsConfirmed &&
        (currentOrderStatus === 'pending_inquiry' || currentOrderStatus === 'checking_stock') &&
        actorUid === resellerId &&
        firebaseProjectId
      ) {
        const healedStatus = subOrders.some((s) => s.status === 'partial_confirmed')
          ? 'partial_confirmed'
          : 'confirmed';
        const orderDocName = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents/orders/${orderId}`;
        void firestoreRestCommit(
          [
            {
              update: {
                name: orderDocName,
                fields: {
                  status: { stringValue: healedStatus },
                },
              },
              updateMask: { fieldPaths: ['status'] },
            },
          ],
          idToken
        ).catch(() => {});
      }

      if (subOrders.length === 0 && factoryIds.length > 0) {
        subOrders = [
          {
            id: `sub_${orderId}_0`,
            subOrderCode: `${String(orderData.orderCode || '')}-A`,
            factoryId: factoryIds[0],
            factoryName: 'Fábrica',
            factoryCost: factoryCostTotal,
            status: currentOrderStatus,
            receiptAttached: false,
            receiptUrl: '',
            items: [],
          },
        ];
      }

      const isDirectManufacturerSale =
        factoryIds.length === 1 &&
        factoryIds[0] === resellerId &&
        Math.abs(orderTotal - factoryCostTotal) < 0.01;

      const splitBreakdown = calculateOrderSplit({
        orderTotal,
        factoryCostTotal,
        paymentMethod,
        installments,
        isDirectManufacturerSale,
        subOrders,
      });

      // Fetch Asaas Wallet IDs from user profiles
      const distinctFactoryIds = Array.from(
        new Set(subOrders.map((s) => s.factoryId).filter((id) => VALID_UID_REGEX.test(id)))
      );
      const [resellerDoc, ...factoryDocs] = await Promise.all([
        VALID_UID_REGEX.test(resellerId)
          ? firestoreRestGetDoc('users', resellerId, idToken)
          : Promise.resolve(null),
        ...distinctFactoryIds.map((fid) => firestoreRestGetDoc('users', fid, idToken)),
      ]);

      const factoryWalletMap: Record<string, string | undefined> = {};
      distinctFactoryIds.forEach((fid, idx) => {
        const docData = factoryDocs[idx];
        factoryWalletMap[fid] = docData?.asaasWalletId
          ? String(docData.asaasWalletId).trim()
          : undefined;
      });

      const resellerWalletId = resellerDoc?.asaasWalletId
        ? String(resellerDoc.asaasWalletId).trim()
        : undefined;
      const resellerName = String(
        orderData.storefrontName || resellerDoc?.storefrontName || resellerDoc?.displayName || 'Vendedor'
      );

      const { asaasApiSplits, detailedSplits, missingWallets } = buildAsaasSplitEntries({
        breakdown: splitBreakdown,
        resellerId,
        resellerName,
        resellerWalletId,
        factoryWalletMap,
        platformWalletId: process.env.ASAAS_PLATFORM_WALLET_ID,
        includePlatformWalletInSplitArray:
          process.env.ASAAS_INCLUDE_PLATFORM_WALLET_IN_SPLIT === 'true',
      });

      const due = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const dueDate = due.toISOString().slice(0, 10);
      const orderCode = String(orderData.orderCode || orderId);
      const asaasApiKey = (process.env.ASAAS_API_KEY || '').trim();

      const baseAsaasPayload = {
        billingType: (paymentMethod === 'credit_card' ? 'CREDIT_CARD' : 'PIX') as
          | 'PIX'
          | 'CREDIT_CARD',
        value: splitBreakdown.buyerChargedTotal,
        dueDate,
        description: `Pedido ChatFi ${orderCode}`,
        externalReference: orderId,
        ...(paymentMethod === 'credit_card' && splitBreakdown.installments > 1
          ? {
              installmentCount: splitBreakdown.installments,
              totalValue: splitBreakdown.buyerChargedTotal,
            }
          : {}),
        split: asaasApiSplits,
      };

      if (!asaasApiKey) {
        const previewChargeId = `asaas_preview_${orderId}`;
        const record: AsaasLedgerRecord = {
          chargeId: previewChargeId,
          orderId,
          orderCode,
          buyerId,
          resellerId,
          factoryIds,
          mode: 'preview',
          asaasStatus: 'PENDING_GATEWAY_KEY',
          mappedPaymentStatus: 'Aguardando',
          splitBreakdown,
          splitRecipients: detailedSplits,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        asaasLedger.chargesByOrderId[orderId] = record;
        asaasLedger.orderIdByChargeId[previewChargeId] = orderId;
        saveAsaasLedger();

        res.json({
          ok: true,
          mode: 'preview',
          asaasConfigured: false,
          chargeId: previewChargeId,
          status: 'PENDING_GATEWAY_KEY',
          mappedPaymentStatus: 'Aguardando',
          missingWallets,
          message:
            'Split calculado e payload Asaas pronto. Adicione ASAAS_API_KEY nas variáveis do servidor para emitir cobranças reais no Asaas.',
          splitBreakdown,
          splitRecipients: detailedSplits,
          asaasPayload: baseAsaasPayload,
        });
        return;
      }

      if (missingWallets.length > 0) {
        res.status(422).json({
          error: `Wallet ID Asaas não configurado para: ${missingWallets
            .map((w) => `${w.label} (${w.role === 'manufacturer' ? 'Fabricante' : 'Vendedor'})`)
            .join(', ')}. Peça para configurarem no painel comercial.`,
          missingWallets,
        });
        return;
      }

      const asaasBaseUrl = getAsaasBaseUrl();
      const customerInfo =
        req.body?.customerInfo && typeof req.body.customerInfo === 'object'
          ? (req.body.customerInfo as Record<string, unknown>)
          : {};
      const customerName = String(
        customerInfo.name || orderData.buyerName || 'Cliente ChatFi'
      ).slice(0, 80);
      const customerCpfCnpj = String(customerInfo.cpfCnpj || '').replace(/\D/g, '').slice(0, 14);
      const customerEmail = String(customerInfo.email || '').trim().slice(0, 120);
      const customerPhone = String(customerInfo.phone || '').replace(/\D/g, '').slice(0, 15);

      try {
        let asaasCustomerId = '';
        if (customerCpfCnpj) {
          const findRes = await fetch(
            `${asaasBaseUrl}/customers?cpfCnpj=${encodeURIComponent(customerCpfCnpj)}`,
            {
              headers: {
                access_token: asaasApiKey,
                'User-Agent': 'ChatFi/1.0',
              },
            }
          );
          if (findRes.ok) {
            const found = (await findRes.json()) as { data?: Array<{ id?: string }> };
            asaasCustomerId = String(found.data?.[0]?.id || '');
          }
        }
        if (!asaasCustomerId) {
          const createCustRes = await fetch(`${asaasBaseUrl}/customers`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              access_token: asaasApiKey,
              'User-Agent': 'ChatFi/1.0',
            },
            body: JSON.stringify({
              name: customerName,
              ...(customerCpfCnpj ? { cpfCnpj: customerCpfCnpj } : {}),
              ...(customerEmail ? { email: customerEmail } : {}),
              ...(customerPhone ? { mobilePhone: customerPhone } : {}),
              externalReference: buyerId,
            }),
          });
          const custJson = (await createCustRes.json().catch(() => ({}))) as {
            id?: string;
            errors?: Array<{ description?: string }>;
          };
          if (!createCustRes.ok || !custJson.id) {
            res.status(400).json({
              error:
                custJson.errors?.[0]?.description ||
                'Não foi possível criar/localizar o cliente no Asaas (informe CPF/CNPJ válido).',
            });
            return;
          }
          asaasCustomerId = custJson.id;
        }

        const chargeRes = await fetch(`${asaasBaseUrl}/payments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            access_token: asaasApiKey,
            'User-Agent': 'ChatFi/1.0',
          },
          body: JSON.stringify({
            customer: asaasCustomerId,
            ...baseAsaasPayload,
          }),
        });

        const chargeJson = (await chargeRes.json().catch(() => ({}))) as {
          id?: string;
          status?: string;
          invoiceUrl?: string;
          errors?: Array<{ code?: string; description?: string }>;
        };
        if (!chargeRes.ok || !chargeJson.id) {
          const allErrors = Array.isArray(chargeJson.errors) ? chargeJson.errors : [];
          const rawDescription = String(allErrors[0]?.description || '').trim();
          const firstErrorCode = String(allErrors[0]?.code || '').trim();
          const combinedText = allErrors
            .map((e) => `${e.code || ''} ${e.description || ''}`)
            .join(' ')
            .toLowerCase();
          const isSplitDisabled =
            /split/i.test(combinedText) &&
            /(desabilitad|habilitar\s+split|seguran[cç]a|token\s*app|disabled|not[_\s-]?enabled|inativ)/i.test(
              combinedText
            );
          res.status(chargeRes.status || 400).json({
            error: isSplitDisabled
              ? 'A criação de Split de pagamento está desabilitada no Asaas. Para que o sistema não gere erros, todas as contas envolvidas devem estar com o Split habilitado em Integrações > Segurança > Habilitar Split, confirmando por SMS ou Token App.'
              : rawDescription || 'Erro ao gerar cobrança com Split no Asaas.',
            errorCode: isSplitDisabled
              ? 'ASAAS_SPLIT_DISABLED'
              : firstErrorCode || 'ASAAS_CHARGE_FAILED',
            splitDisabled: isSplitDisabled,
          });
          return;
        }

        let pixQrCode = '';
        let pixCopyPaste = '';
        let pixUnavailableMessage = '';
        if (paymentMethod === 'pix') {
          try {
            const pixRes = await fetch(
              `${asaasBaseUrl}/payments/${encodeURIComponent(chargeJson.id)}/pixQrCode`,
              {
                headers: {
                  access_token: asaasApiKey,
                  'User-Agent': 'ChatFi/1.0',
                },
              }
            );
            const pixData = (await pixRes.json().catch(() => ({}))) as {
              encodedImage?: string;
              payload?: string;
              errors?: Array<{ description?: string }>;
            };
            if (pixRes.ok) {
              const rawImg = String(pixData.encodedImage || '').trim();
              if (rawImg) {
                pixQrCode = rawImg.startsWith('data:image/')
                  ? rawImg
                  : `data:image/png;base64,${rawImg}`;
              }
              const rawPayload = String(pixData.payload || '').trim();
              if (
                rawPayload &&
                !/^(PIX-PEDIDO|ASAAS-SPLIT-PREVIEW):/i.test(rawPayload)
              ) {
                pixCopyPaste = rawPayload;
              }
            } else {
              pixUnavailableMessage = String(
                pixData.errors?.[0]?.description || ''
              ).trim();
              console.warn(
                `[asaas] pixQrCode unavailable for charge ${chargeJson.id} (status ${pixRes.status}):`,
                pixUnavailableMessage || 'no details'
              );
            }
          } catch (pixErr) {
            console.warn(
              `[asaas] pixQrCode fetch failed for charge ${chargeJson.id}:`,
              pixErr
            );
          }
        }

        const record: AsaasLedgerRecord = {
          chargeId: chargeJson.id,
          orderId,
          orderCode,
          buyerId,
          resellerId,
          factoryIds,
          mode: 'live',
          asaasStatus: String(chargeJson.status || 'PENDING'),
          mappedPaymentStatus: 'Aguardando',
          invoiceUrl: chargeJson.invoiceUrl ? String(chargeJson.invoiceUrl) : undefined,
          pixQrCode: pixQrCode || undefined,
          pixCopyPaste: pixCopyPaste || undefined,
          splitBreakdown,
          splitRecipients: detailedSplits,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        asaasLedger.chargesByOrderId[orderId] = record;
        asaasLedger.orderIdByChargeId[chargeJson.id] = orderId;
        saveAsaasLedger();

        const missingRealPix = paymentMethod === 'pix' && !record.pixCopyPaste && !record.pixQrCode;

        res.json({
          ok: true,
          mode: 'live',
          asaasConfigured: true,
          chargeId: chargeJson.id,
          status: record.asaasStatus,
          mappedPaymentStatus: 'Aguardando',
          invoiceUrl: record.invoiceUrl,
          pixQrCode: record.pixQrCode,
          pixCopyPaste: record.pixCopyPaste,
          ...(missingRealPix
            ? {
                message:
                  pixUnavailableMessage ||
                  'O Pix Copia e Cola não foi retornado pelo gateway Asaas para esta cobrança. Utilize "Abrir Fatura / Pagar com Cartão" para concluir o pagamento.',
              }
            : {}),
          splitBreakdown,
          splitRecipients: detailedSplits,
          asaasPayload: baseAsaasPayload,
        });
      } catch (err) {
        console.error('[asaas] Create charge error:', err);
        res.status(502).json({ error: 'Falha de comunicação com a API do Asaas.' });
      }
    }
  );

  app.post('/api/webhooks/asaas', async (req: Request, res: Response) => {
    const expectedToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();
    if (!expectedToken) {
      res.status(503).json({
        error: 'Webhook Asaas indisponível: ASAAS_WEBHOOK_TOKEN não configurado no servidor.',
      });
      return;
    }

    const receivedToken =
      typeof req.headers['asaas-access-token'] === 'string'
        ? req.headers['asaas-access-token'].trim()
        : '';

    const expectedBuf = Buffer.from(expectedToken, 'utf8');
    const receivedBuf = Buffer.from(receivedToken, 'utf8');
    if (
      expectedBuf.length !== receivedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, receivedBuf)
    ) {
      res.status(401).json({ error: 'Token de webhook Asaas inválido.' });
      return;
    }

    const event = typeof req.body?.event === 'string' ? req.body.event.trim().slice(0, 60) : '';
    const payment =
      req.body?.payment && typeof req.body.payment === 'object'
        ? (req.body.payment as Record<string, unknown>)
        : null;

    if (!event || !payment || typeof payment.id !== 'string') {
      res.status(400).json({ error: 'Payload de webhook Asaas inválido.' });
      return;
    }

    const chargeId = String(payment.id).slice(0, 128);
    const externalReference =
      typeof payment.externalReference === 'string'
        ? payment.externalReference.trim().slice(0, 128)
        : '';
    const dedupKey = `${event}:${chargeId}`;
    if (asaasLedger.processedWebhookKeys.includes(dedupKey)) {
      res.json({ received: true, deduplicated: true, chargeId, event });
      return;
    }

    asaasLedger.processedWebhookKeys.push(dedupKey);
    const subRecord = asaasLedger.subscriptionChargesById[chargeId];
    const orderId = asaasLedger.orderIdByChargeId[chargeId] || externalReference;
    const mappedPaymentStatus = mapAsaasEventToStatus(event);
    const existingRecord =
      !subRecord && orderId ? asaasLedger.chargesByOrderId[orderId] : undefined;

    if (subRecord) {
      subRecord.asaasStatus = String(payment.status || event).slice(0, 40);
      subRecord.lastWebhookEvent = event;
      subRecord.updatedAtMs = Date.now();
      if (mappedPaymentStatus === 'Quitado' && subRecord.mode === 'live') {
        subRecord.paidVerified = true;
        subRecord.confirmedAtMs = subRecord.confirmedAtMs || Date.now();
      } else if (
        event === 'PAYMENT_REFUNDED' ||
        event === 'PAYMENT_DELETED' ||
        event === 'PAYMENT_CHARGEBACK_REQUESTED'
      ) {
        subRecord.paidVerified = false;
      }
      saveAsaasLedger();

      if (mappedPaymentStatus === 'Quitado' && subRecord.mode === 'live') {
        void dispatchPushToUser(
          subRecord.uid,
          {
            type: 'new_message',
            senderId: 'chatfi-asaas',
            senderName: 'Pagamento confirmado',
            body: 'Assinatura comercial de 30 dias confirmada. Abra o ChatFi para liberar seu plano.',
            messageType: 'text',
            messageId: `asaas-sub-${chargeId}-${Date.now()}`,
          },
          { ttl: 3600, urgency: 'high' }
        ).catch(() => {});
      }
    } else if (existingRecord) {
      existingRecord.asaasStatus = String(payment.status || event).slice(0, 40);
      existingRecord.mappedPaymentStatus = mappedPaymentStatus;
      existingRecord.lastWebhookEvent = event;
      existingRecord.updatedAtMs = Date.now();
      if (mappedPaymentStatus === 'Quitado') {
        existingRecord.confirmedAtMs = Date.now();
      }
      saveAsaasLedger();

      if (mappedPaymentStatus === 'Quitado') {
        const recipients = Array.from(
          new Set([
            existingRecord.buyerId,
            existingRecord.resellerId,
            ...existingRecord.factoryIds,
          ])
        ).filter(Boolean);
        for (const uid of recipients) {
          const isBuyerRecipient = uid === existingRecord.buyerId;
          void dispatchPushToUser(
            uid,
            {
              type: 'new_message',
              senderId: 'chatfi-asaas',
              senderName: 'Pagamento confirmado',
              body: isBuyerRecipient
                ? `Pagamento confirmado no pedido ${existingRecord.orderCode}. Informe o endereço e a observação dos volumes na conversa.`
                : `Pedido ${existingRecord.orderCode} pago. Split confirmado via Asaas.`,
              messageType: 'text',
              messageId: `asaas-${chargeId}-${Date.now()}`,
            },
            { ttl: 3600, urgency: 'high' }
          ).catch(() => {});
        }
      }
    } else {
      saveAsaasLedger();
    }

    console.log(
      `[asaas-webhook] event=${event} chargeId=${chargeId} type=${subRecord ? 'subscription' : 'order'} orderId=${orderId || 'unknown'} status=${mappedPaymentStatus}`
    );

    res.json({
      received: true,
      chargeId,
      orderId: orderId || null,
      event,
      mappedPaymentStatus,
    });
  });

  app.get(
    '/api/payments/asaas/status/:orderId',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';
      const orderId = typeof req.params?.orderId === 'string' ? req.params.orderId.trim() : '';

      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID do pedido inválido.' });
        return;
      }

      let record = asaasLedger.chargesByOrderId[orderId];
      if (!record) {
        const orderDoc = await firestoreRestGetDoc('orders', orderId, idToken);
        if (!orderDoc) {
          res.status(404).json({ error: 'Pedido não encontrado.' });
          return;
        }
        const factoryIds = Array.isArray(orderDoc.factoryIds)
          ? orderDoc.factoryIds.map((x) => String(x))
          : [];
        if (
          orderDoc.buyerId !== actorUid &&
          orderDoc.resellerId !== actorUid &&
          !factoryIds.includes(actorUid)
        ) {
          res.status(403).json({ error: 'Sem permissão para consultar este pedido.' });
          return;
        }
        const docChargeId = String(orderDoc.asaasChargeId || '').trim();
        const asaasApiKeyFallback = (process.env.ASAAS_API_KEY || '').trim();
        if (
          docChargeId &&
          !docChargeId.startsWith('asaas_preview_') &&
          asaasApiKeyFallback
        ) {
          try {
            const liveFallbackRes = await fetch(
              `${getAsaasBaseUrl()}/payments/${encodeURIComponent(docChargeId)}`,
              {
                headers: {
                  access_token: asaasApiKeyFallback,
                  'User-Agent': 'ChatFi/1.0',
                },
              }
            );
            if (liveFallbackRes.ok) {
              const liveJson = (await liveFallbackRes.json()) as {
                status?: string;
                invoiceUrl?: string;
                bankSlipUrl?: string;
              };
              const liveStatus = String(
                liveJson.status || orderDoc.asaasChargeStatus || 'PENDING'
              );
              const mapped = mapAsaasEventToStatus(liveStatus);
              record = {
                chargeId: docChargeId,
                orderId,
                orderCode: String(orderDoc.orderCode || orderId),
                buyerId: String(orderDoc.buyerId || ''),
                resellerId: String(orderDoc.resellerId || ''),
                factoryIds,
                mode: 'live',
                asaasStatus: liveStatus,
                mappedPaymentStatus: mapped,
                invoiceUrl:
                  liveJson.invoiceUrl ||
                  liveJson.bankSlipUrl ||
                  (orderDoc.asaasInvoiceUrl ? String(orderDoc.asaasInvoiceUrl) : undefined),
                pixCopyPaste: orderDoc.asaasPixPayload
                  ? String(orderDoc.asaasPixPayload)
                  : undefined,
                splitBreakdown: calculateOrderSplit({
                  orderTotal: Number(orderDoc.buyerFinalTotal ?? orderDoc.buyerSubtotal ?? 0),
                  factoryCostTotal: Number(orderDoc.factoryCostTotal ?? 0),
                  paymentMethod:
                    orderDoc.paymentMethod === 'credit_card' ? 'credit_card' : 'pix',
                  installments: Number(orderDoc.installments ?? 1) || 1,
                  isDirectManufacturerSale:
                    factoryIds.length === 1 &&
                    factoryIds[0] === String(orderDoc.resellerId || '') &&
                    Math.abs(
                      Number(orderDoc.buyerFinalTotal ?? orderDoc.buyerSubtotal ?? 0) -
                        Number(orderDoc.factoryCostTotal ?? 0)
                    ) < 0.01,
                }),
                splitRecipients: [],
                createdAtMs: Date.now(),
                updatedAtMs: Date.now(),
                confirmedAtMs: mapped === 'Quitado' ? Date.now() : undefined,
              };
              asaasLedger.chargesByOrderId[orderId] = record;
              asaasLedger.orderIdByChargeId[docChargeId] = orderId;
              saveAsaasLedger();
            }
          } catch (err) {
            console.warn('[asaas-status] Fallback Asaas fetch failed:', err);
          }
        }
        if (!record) {
          res.json({ ok: true, found: false, orderId });
          return;
        }
      }

      if (
        record.buyerId !== actorUid &&
        record.resellerId !== actorUid &&
        !record.factoryIds.includes(actorUid)
      ) {
        res.status(403).json({ error: 'Sem permissão para consultar esta cobrança.' });
        return;
      }

      const asaasApiKey = (process.env.ASAAS_API_KEY || '').trim();
      if (
        asaasApiKey &&
        record.mode === 'live' &&
        record.chargeId &&
        !record.chargeId.startsWith('asaas_preview_')
      ) {
        try {
          const liveRes = await fetch(
            `${getAsaasBaseUrl()}/payments/${encodeURIComponent(record.chargeId)}`,
            {
              headers: {
                access_token: asaasApiKey,
              },
            }
          );
          if (liveRes.ok) {
            const liveJson = (await liveRes.json()) as {
              status?: string;
              invoiceUrl?: string;
              bankSlipUrl?: string;
            };
            if (liveJson.status) {
              record.asaasStatus = liveJson.status;
              record.mappedPaymentStatus = mapAsaasEventToStatus(liveJson.status);
              record.updatedAtMs = Date.now();
              if (record.mappedPaymentStatus === 'Quitado' && !record.confirmedAtMs) {
                record.confirmedAtMs = Date.now();
              }
            }
            if (liveJson.invoiceUrl || liveJson.bankSlipUrl) {
              record.invoiceUrl = liveJson.invoiceUrl || liveJson.bankSlipUrl;
            }
            // If this is still a pending Pix charge without cached real Pix payload/QR,
            // fetch /pixQrCode once during manual status check to hydrate real bank Pix data.
            const stillPendingPix =
              record.splitBreakdown?.paymentMethod === 'pix' &&
              (!record.pixCopyPaste || !record.pixQrCode) &&
              record.mappedPaymentStatus === 'Aguardando' &&
              !['DELETED', 'CANCELLED', 'CANCELLED_EXPIRED', 'REFUNDED'].includes(
                String(record.asaasStatus || '').toUpperCase()
              );
            if (stillPendingPix) {
              try {
                const pixRes = await fetch(
                  `${getAsaasBaseUrl()}/payments/${encodeURIComponent(record.chargeId)}/pixQrCode`,
                  {
                    headers: {
                      access_token: asaasApiKey,
                      'User-Agent': 'ChatFi/1.0',
                    },
                  }
                );
                if (pixRes.ok) {
                  const pixData = (await pixRes.json().catch(() => ({}))) as {
                    encodedImage?: string;
                    payload?: string;
                  };
                  const rawImg = String(pixData.encodedImage || '').trim();
                  if (rawImg) {
                    record.pixQrCode = rawImg.startsWith('data:image/')
                      ? rawImg
                      : `data:image/png;base64,${rawImg}`;
                  }
                  const rawPayload = String(pixData.payload || '').trim();
                  if (
                    rawPayload &&
                    !/^(PIX-PEDIDO|ASAAS-SPLIT-PREVIEW):/i.test(rawPayload)
                  ) {
                    record.pixCopyPaste = rawPayload;
                  }
                }
              } catch {
                // Keep existing record fields if QR lookup fails
              }
            }
            saveAsaasLedger();
          }
        } catch (err) {
          console.warn('[asaas-status] Live poll fallback to cached ledger:', err);
        }
      }

      res.json({
        ok: true,
        found: true,
        orderId,
        chargeId: record.chargeId,
        asaasStatus: record.asaasStatus,
        mappedPaymentStatus: record.mappedPaymentStatus,
        invoiceUrl: record.invoiceUrl,
        pixCopyPaste: record.pixCopyPaste,
        pixQrCode: record.pixQrCode,
        splitBreakdown: record.splitBreakdown,
        splitRecipients: record.splitRecipients,
        lastWebhookEvent: record.lastWebhookEvent,
        confirmedAtMs: record.confirmedAtMs,
      });
    }
  );

  // 7a-sub. Commercial Subscription Payment & Real Confirmation (R$ 59,90 / 30 dias via Asaas)
  const SUBSCRIPTION_CHARGE_STALE_MS = 24 * 60 * 60 * 1000;

  const formatSubscriptionChargeResponse = (record: AsaasSubscriptionLedgerRecord) => ({
    chargeId: record.chargeId,
    paymentMethod: record.paymentMethod,
    amount: record.amount,
    mode: record.mode,
    asaasConfigured: record.mode === 'live',
    status: record.asaasStatus,
    paidVerified: record.paidVerified,
    appliedToPlan: record.appliedToPlan,
    appliedEndsAtMs: record.appliedEndsAtMs,
    appliedAtMs: record.appliedAtMs,
    invoiceUrl: record.invoiceUrl,
    pixCopyPaste: record.pixCopyPaste,
    pixQrCode: record.pixQrCode,
    dueDate: record.dueDate,
    expectedNextEndsAtMs: record.expectedNextEndsAtMs,
    createdAtMs: record.createdAtMs,
    confirmedAtMs: record.confirmedAtMs,
  });

  app.get(
    '/api/subscriptions/asaas/pending',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const latestChargeId = asaasLedger.latestSubChargeIdByUid[actorUid];
      if (!latestChargeId) {
        res.json({ ok: true, found: false });
        return;
      }
      const record = asaasLedger.subscriptionChargesById[latestChargeId];
      if (
        !record ||
        record.uid !== actorUid ||
        record.appliedToPlan ||
        record.mode !== 'live' ||
        Date.now() - record.createdAtMs > SUBSCRIPTION_CHARGE_STALE_MS ||
        ['DELETED', 'REFUNDED', 'OVERDUE'].includes(record.asaasStatus.toUpperCase())
      ) {
        res.json({ ok: true, found: false });
        return;
      }
      res.json({
        ok: true,
        found: true,
        charge: formatSubscriptionChargeResponse(record),
      });
    }
  );

  app.post(
    '/api/subscriptions/asaas/create-charge',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';

      const paymentMethod: 'pix' | 'credit_card' =
        req.body?.paymentMethod === 'credit_card' ? 'credit_card' : 'pix';
      const forceNew = Boolean(req.body?.forceNew);

      const userDoc = await firestoreRestGetDoc('users', actorUid, idToken);
      if (!userDoc) {
        res.status(404).json({ error: 'Perfil do usuário não encontrado.' });
        return;
      }
      if (userDoc.commercialBanned === true) {
        res.status(403).json({
          error:
            'Os papéis comerciais estão suspensos para esta conta. Solicite revisão pela Central de Ajuda antes de assinar.',
        });
        return;
      }

      const rawStatus =
        userDoc.subscriptionStatus === 'active' ||
        userDoc.subscriptionStatus === 'trial' ||
        userDoc.subscriptionStatus === 'expired' ||
        userDoc.subscriptionStatus === 'free'
          ? (userDoc.subscriptionStatus as SubscriptionStatus)
          : 'free';
      const currentSubEndsAt = Number(userDoc.subscriptionEndsAt ?? 0) || 0;
      const nowMs = Date.now();
      const expectedNextEndsAtMs = computeNext30DayPlanEndMs({
        rawStatus,
        subscriptionEndsAt: currentSubEndsAt,
        nowMs,
      });

      const due = new Date(nowMs + 24 * 60 * 60 * 1000);
      const dueDate = due.toISOString().slice(0, 10);
      const asaasApiKey = (process.env.ASAAS_API_KEY || '').trim();

      // Reuse an existing unpaid live charge for the same payment method if still fresh
      if (!forceNew && asaasApiKey) {
        const existingId = asaasLedger.latestSubChargeIdByUid[actorUid];
        const existingRec = existingId
          ? asaasLedger.subscriptionChargesById[existingId]
          : undefined;
        if (
          existingRec &&
          existingRec.uid === actorUid &&
          existingRec.mode === 'live' &&
          !existingRec.appliedToPlan &&
          existingRec.paymentMethod === paymentMethod &&
          nowMs - existingRec.createdAtMs < SUBSCRIPTION_CHARGE_STALE_MS &&
          !['DELETED', 'REFUNDED', 'OVERDUE'].includes(existingRec.asaasStatus.toUpperCase())
        ) {
          res.json({
            ok: true,
            reused: true,
            ...formatSubscriptionChargeResponse(existingRec),
          });
          return;
        }
      }

      if (!asaasApiKey) {
        const previewChargeId = `sub_preview_${crypto.randomBytes(6).toString('hex')}`;
        const previewRecord: AsaasSubscriptionLedgerRecord = {
          chargeId: previewChargeId,
          uid: actorUid,
          paymentMethod,
          amount: SUBSCRIPTION_PLAN_PRICE_BRL,
          mode: 'preview',
          asaasStatus: 'PENDING_GATEWAY_KEY',
          paidVerified: false,
          appliedToPlan: false,
          dueDate,
          expectedNextEndsAtMs,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        asaasLedger.subscriptionChargesById[previewChargeId] = previewRecord;
        asaasLedger.latestSubChargeIdByUid[actorUid] = previewChargeId;
        saveAsaasLedger();

        res.json({
          ok: true,
          ...formatSubscriptionChargeResponse(previewRecord),
          message:
            'Pagamento online ainda não está ativo neste servidor (chave ASAAS_API_KEY ausente). Nenhum dia foi adicionado ao plano.',
        });
        return;
      }

      const customerInfo =
        req.body?.customerInfo && typeof req.body.customerInfo === 'object'
          ? (req.body.customerInfo as Record<string, unknown>)
          : {};
      const customerName = String(
        customerInfo.name || userDoc.displayName || 'Assinante ChatFi'
      )
        .trim()
        .slice(0, 80);
      const customerCpfCnpj = String(customerInfo.cpfCnpj || '')
        .replace(/\D/g, '')
        .slice(0, 14);
      const customerEmail = String(customerInfo.email || '').trim().slice(0, 120);
      const customerPhone = String(customerInfo.phone || '')
        .replace(/\D/g, '')
        .slice(0, 15);

      if (customerCpfCnpj.length !== 11 && customerCpfCnpj.length !== 14) {
        res.status(400).json({
          error:
            'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para gerar a cobrança de R$ 59,90.',
        });
        return;
      }

      const asaasBaseUrl = getAsaasBaseUrl();
      try {
        let asaasCustomerId = '';
        const lookupRes = await fetch(
          `${asaasBaseUrl}/customers?cpfCnpj=${encodeURIComponent(customerCpfCnpj)}`,
          {
            headers: {
              access_token: asaasApiKey,
              'User-Agent': 'ChatFi/1.0',
            },
          }
        );
        if (lookupRes.ok) {
          const lookupJson = (await lookupRes.json()) as { data?: Array<{ id?: string }> };
          asaasCustomerId = lookupJson.data?.[0]?.id || '';
        }

        if (!asaasCustomerId) {
          const createCustomerRes = await fetch(`${asaasBaseUrl}/customers`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              access_token: asaasApiKey,
              'User-Agent': 'ChatFi/1.0',
            },
            body: JSON.stringify({
              name: customerName || 'Assinante ChatFi',
              cpfCnpj: customerCpfCnpj,
              ...(customerEmail ? { email: customerEmail } : {}),
              ...(customerPhone ? { mobilePhone: customerPhone } : {}),
            }),
          });
          const createCustomerJson = (await createCustomerRes.json()) as {
            id?: string;
            errors?: Array<{ description?: string }>;
          };
          if (!createCustomerRes.ok || !createCustomerJson.id) {
            res.status(502).json({
              error:
                createCustomerJson.errors?.[0]?.description ||
                'Não foi possível cadastrar o pagador no Asaas.',
            });
            return;
          }
          asaasCustomerId = createCustomerJson.id;
        }

        const chargeNonce = crypto.randomBytes(6).toString('hex');
        const paymentRes = await fetch(`${asaasBaseUrl}/payments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            access_token: asaasApiKey,
            'User-Agent': 'ChatFi/1.0',
          },
          body: JSON.stringify({
            customer: asaasCustomerId,
            billingType: paymentMethod === 'credit_card' ? 'CREDIT_CARD' : 'PIX',
            value: SUBSCRIPTION_PLAN_PRICE_BRL,
            dueDate,
            description: 'Assinatura Comercial ChatFi — 30 dias',
            externalReference: `chatfi_sub:${actorUid}:${chargeNonce}`,
          }),
        });

        const paymentJson = (await paymentRes.json()) as {
          id?: string;
          status?: string;
          invoiceUrl?: string;
          bankSlipUrl?: string;
          errors?: Array<{ description?: string }>;
        };

        if (!paymentRes.ok || !paymentJson.id) {
          res.status(502).json({
            error:
              paymentJson.errors?.[0]?.description ||
              'O Asaas recusou a criação da cobrança da assinatura.',
          });
          return;
        }

        let pixQrCode: string | undefined;
        let pixCopyPaste: string | undefined;
        if (paymentMethod === 'pix') {
          try {
            const qrRes = await fetch(
              `${asaasBaseUrl}/payments/${encodeURIComponent(paymentJson.id)}/pixQrCode`,
              {
                headers: {
                  access_token: asaasApiKey,
                  'User-Agent': 'ChatFi/1.0',
                },
              }
            );
            if (qrRes.ok) {
              const qrJson = (await qrRes.json()) as {
                encodedImage?: string;
                payload?: string;
              };
              pixQrCode = qrJson.encodedImage;
              pixCopyPaste = qrJson.payload;
            }
          } catch (qrErr) {
            console.warn('[asaas-sub] Pix QR fetch warning:', qrErr);
          }
        }

        const liveRecord: AsaasSubscriptionLedgerRecord = {
          chargeId: paymentJson.id,
          uid: actorUid,
          paymentMethod,
          amount: SUBSCRIPTION_PLAN_PRICE_BRL,
          mode: 'live',
          asaasStatus: paymentJson.status || 'PENDING',
          paidVerified: false,
          appliedToPlan: false,
          invoiceUrl: paymentJson.invoiceUrl || paymentJson.bankSlipUrl,
          pixCopyPaste,
          pixQrCode,
          dueDate,
          expectedNextEndsAtMs,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        asaasLedger.subscriptionChargesById[liveRecord.chargeId] = liveRecord;
        asaasLedger.latestSubChargeIdByUid[actorUid] = liveRecord.chargeId;
        saveAsaasLedger();

        res.json({
          ok: true,
          ...formatSubscriptionChargeResponse(liveRecord),
        });
      } catch (err) {
        console.error('[asaas-sub] Live charge creation failed:', err);
        res.status(502).json({
          error: 'Falha de comunicação com o gateway Asaas ao gerar cobrança da assinatura.',
        });
      }
    }
  );

  app.post(
    '/api/subscriptions/asaas/verify',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';
      const chargeId =
        typeof req.body?.chargeId === 'string' ? req.body.chargeId.trim().slice(0, 128) : '';

      if (!chargeId || !/^[a-zA-Z0-9_\-]+$/.test(chargeId)) {
        res.status(400).json({ error: 'Código de cobrança inválido.' });
        return;
      }

      const subRecord = asaasLedger.subscriptionChargesById[chargeId];
      if (!subRecord) {
        res.status(404).json({ error: 'Cobrança de assinatura não encontrada.' });
        return;
      }
      if (subRecord.uid !== actorUid) {
        res.status(403).json({ error: 'Sem permissão para validar esta cobrança.' });
        return;
      }

      // Idempotency: never add +30 days twice for the same confirmed payment
      if (subRecord.appliedToPlan && subRecord.appliedEndsAtMs) {
        res.json({
          ok: true,
          confirmed: true,
          alreadyApplied: true,
          chargeId,
          asaasStatus: subRecord.asaasStatus,
          subscriptionStatus: 'active',
          subscriptionEndsAt: subRecord.appliedEndsAtMs,
          lastPlanPaymentAt: subRecord.appliedAtMs || subRecord.confirmedAtMs || Date.now(),
        });
        return;
      }

      const asaasApiKey = (process.env.ASAAS_API_KEY || '').trim();
      if (
        subRecord.mode !== 'live' ||
        chargeId.startsWith('sub_preview_') ||
        !asaasApiKey
      ) {
        res.json({
          ok: true,
          confirmed: false,
          mode: 'preview',
          chargeId,
          asaasStatus: subRecord.asaasStatus,
          message:
            'Nenhum pagamento real confirmado pelo Asaas. A renovação de +30 dias só é liberada após confirmação real do pagamento.',
        });
        return;
      }

      if (verifyingSubscriptionCharges.has(chargeId)) {
        res.status(409).json({
          error: 'Verificação já em andamento para esta cobrança. Aguarde alguns segundos.',
        });
        return;
      }

      verifyingSubscriptionCharges.add(chargeId);
      try {
        let liveStatus = subRecord.asaasStatus;
        let liveConfirmed = false;

        try {
          const liveRes = await fetch(
            `${getAsaasBaseUrl()}/payments/${encodeURIComponent(chargeId)}`,
            {
              headers: {
                access_token: asaasApiKey,
                'User-Agent': 'ChatFi/1.0',
              },
            }
          );
          if (liveRes.ok) {
            const liveJson = (await liveRes.json()) as {
              status?: string;
              value?: number;
              invoiceUrl?: string;
              bankSlipUrl?: string;
              deleted?: boolean;
            };
            if (liveJson.deleted) {
              liveStatus = 'DELETED';
              subRecord.paidVerified = false;
            } else if (liveJson.status) {
              liveStatus = liveJson.status;
            }
            if (liveJson.invoiceUrl || liveJson.bankSlipUrl) {
              subRecord.invoiceUrl = liveJson.invoiceUrl || liveJson.bankSlipUrl;
            }
            const amountMatches =
              typeof liveJson.value !== 'number' ||
              liveJson.value >= SUBSCRIPTION_PLAN_PRICE_BRL - 0.05;
            if (!liveJson.deleted && amountMatches && isAsaasPaidStatus(liveStatus)) {
              liveConfirmed = true;
              subRecord.paidVerified = true;
              subRecord.confirmedAtMs = subRecord.confirmedAtMs || Date.now();
            } else if (
              ['REFUNDED', 'DELETED', 'OVERDUE', 'CHARGEBACK_REQUESTED'].includes(
                liveStatus.toUpperCase()
              )
            ) {
              subRecord.paidVerified = false;
            }
            subRecord.asaasStatus = liveStatus;
            subRecord.updatedAtMs = Date.now();
            saveAsaasLedger();
          }
        } catch (err) {
          console.warn('[asaas-sub] Live verification fetch failed:', err);
        }

        const isConfirmedPaid = liveConfirmed || (subRecord.paidVerified && isAsaasPaidStatus(subRecord.asaasStatus));
        if (!isConfirmedPaid) {
          res.json({
            ok: true,
            confirmed: false,
            mode: 'live',
            chargeId,
            asaasStatus: subRecord.asaasStatus,
            message:
              'Pagamento ainda aguardando confirmação no Asaas. Assim que compensar, toque novamente para liberar os +30 dias.',
          });
          return;
        }

        const userMeta = await firestoreRestGetDocWithMeta('users', actorUid, idToken);
        if (!userMeta) {
          res.status(404).json({ error: 'Perfil do usuário não encontrado para liberar o plano.' });
          return;
        }

        const rawStatus =
          userMeta.data.subscriptionStatus === 'active' ||
          userMeta.data.subscriptionStatus === 'trial' ||
          userMeta.data.subscriptionStatus === 'expired' ||
          userMeta.data.subscriptionStatus === 'free'
            ? (userMeta.data.subscriptionStatus as SubscriptionStatus)
            : 'free';
        const currentSubEndsAt = Number(userMeta.data.subscriptionEndsAt ?? 0) || 0;
        const nowMs = Date.now();
        const nextEndsAt = computeNext30DayPlanEndMs({
          rawStatus,
          subscriptionEndsAt: currentSubEndsAt,
          nowMs,
        });

        const docBase = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents`;
        const commitRes = await firestoreRestCommit(
          [
            {
              update: {
                name: `${docBase}/users/${actorUid}`,
                fields: {
                  subscriptionStatus: encodeFirestoreRestValue('active'),
                  subscriptionEndsAt: encodeFirestoreRestValue(nextEndsAt),
                  lastPlanPaymentAt: encodeFirestoreRestValue(nowMs),
                },
              },
              updateMask: {
                fieldPaths: ['subscriptionStatus', 'subscriptionEndsAt', 'lastPlanPaymentAt'],
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              ...(userMeta.updateTime
                ? { currentDocument: { updateTime: userMeta.updateTime } }
                : {}),
            },
          ],
          idToken
        );

        if (!commitRes.ok) {
          console.error('[asaas-sub] Firestore commit failed:', commitRes.status, commitRes.bodyText);
          res.status(502).json({
            error:
              'Pagamento confirmado no Asaas, mas houve falha temporária ao atualizar seu plano. Toque novamente em verificar.',
          });
          return;
        }

        subRecord.appliedToPlan = true;
        subRecord.appliedEndsAtMs = nextEndsAt;
        subRecord.appliedAtMs = nowMs;
        subRecord.updatedAtMs = nowMs;
        saveAsaasLedger();

        res.json({
          ok: true,
          confirmed: true,
          alreadyApplied: false,
          chargeId,
          asaasStatus: subRecord.asaasStatus,
          subscriptionStatus: 'active',
          subscriptionEndsAt: nextEndsAt,
          lastPlanPaymentAt: nowMs,
        });
      } finally {
        verifyingSubscriptionCharges.delete(chargeId);
      }
    }
  );

  // 7b. Cancel unpaid order, delete pending Asaas payment, mark cancelled, and atomically return stock without duplication
  app.post(
    '/api/orders/:orderId/cancel',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';
      const orderId = typeof req.params?.orderId === 'string' ? req.params.orderId.trim() : '';
      const rawReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      const cancelReason =
        rawReason === 'expired_2h' ||
        rawReason === 'buyer_cancelled' ||
        rawReason === 'reseller_cancelled' ||
        rawReason === 'factory_cancelled'
          ? rawReason
          : 'manual_cancelled';

      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID do pedido inválido.' });
        return;
      }

      const orderMeta = await firestoreRestGetDocWithMeta('orders', orderId, idToken);
      if (!orderMeta) {
        let ledgerDirty = false;
        if (asaasLedger.cancelledOrdersByOrderId[orderId]) {
          delete asaasLedger.cancelledOrdersByOrderId[orderId];
          ledgerDirty = true;
        }
        if (ledgerDirty) {
          saveAsaasLedger();
        }
        res.status(404).json({
          error: 'Pedido não encontrado no Firestore.',
          deletedInFirestore: true,
        });
        return;
      }

      const orderData = orderMeta.data;
      const buyerId = String(orderData.buyerId || '');
      const resellerId = String(orderData.resellerId || '');
      const factoryIds = Array.isArray(orderData.factoryIds)
        ? orderData.factoryIds.map((id) => String(id))
        : [];

      if (actorUid !== buyerId && actorUid !== resellerId && !factoryIds.includes(actorUid)) {
        res.status(403).json({ error: 'Sem permissão para cancelar este pedido.' });
        return;
      }

      const currentStatus = String(orderData.status || 'pending_inquiry');
      const ledgerRecord = asaasLedger.chargesByOrderId[orderId];
      const resellerShareReleaseStatus = String(orderData.resellerShareReleaseStatus || '');
      const hasOrderShippingProof = Boolean(
        String(orderData.shippingReceiptUrl || '').trim() ||
          String(orderData.factoryShippingReceiptUrl || '').trim()
      );
      const rbPaymentDoc = await firestoreRestGetDoc('payments', `pay_rb_${orderId}`, idToken).catch(
        () => null
      );
      const rbPaymentPaid =
        Boolean(rbPaymentDoc) &&
        (String(rbPaymentDoc?.status || '') === 'Quitado' ||
          isAsaasPaidStatus(String(rbPaymentDoc?.asaasChargeStatus || '')));

      const paidChargeId = String(
        orderData.asaasChargeId ||
          ledgerRecord?.chargeId ||
          rbPaymentDoc?.asaasChargeId ||
          ''
      ).trim();
      const paidAsaasStatus = isAsaasPaidStatus(String(orderData.asaasChargeStatus || ''))
        ? String(orderData.asaasChargeStatus)
        : isAsaasPaidStatus(ledgerRecord?.asaasStatus)
          ? String(ledgerRecord?.asaasStatus)
          : isAsaasPaidStatus(String(rbPaymentDoc?.asaasChargeStatus || ''))
            ? String(rbPaymentDoc?.asaasChargeStatus)
            : 'CONFIRMED';

      const alreadyPaidInRecords =
        isAsaasPaidStatus(String(orderData.asaasChargeStatus || '')) ||
        isAsaasPaidStatus(ledgerRecord?.asaasStatus) ||
        ledgerRecord?.mappedPaymentStatus === 'Quitado' ||
        rbPaymentPaid ||
        resellerShareReleaseStatus === 'held' ||
        resellerShareReleaseStatus === 'released_on_receipt' ||
        resellerShareReleaseStatus === 'released_on_delivery' ||
        currentStatus === 'logistics_sent' ||
        currentStatus === 'dispatched' ||
        currentStatus === 'completed' ||
        hasOrderShippingProof;

      const recordPaidInServerLedger = (chargeIdVal: string, statusVal: string) => {
        const nowTs = Date.now();
        const existingRec = asaasLedger.chargesByOrderId[orderId];
        if (existingRec) {
          if (chargeIdVal) existingRec.chargeId = chargeIdVal;
          existingRec.asaasStatus = statusVal || existingRec.asaasStatus || 'CONFIRMED';
          existingRec.mappedPaymentStatus = 'Quitado';
          existingRec.confirmedAtMs = existingRec.confirmedAtMs || nowTs;
          existingRec.updatedAtMs = nowTs;
        } else {
          const fallbackTotal = Number(orderData.buyerFinalTotal || orderData.buyerChargedTotal || 0);
          const fallbackFactory = Number(orderData.factoryCostTotal || 0);
          const fallbackMethod = orderData.paymentMethod === 'credit_card' ? 'credit_card' : 'pix';
          const fallbackInst =
            fallbackMethod === 'credit_card' ? Number(orderData.installments || 1) : 1;
          asaasLedger.chargesByOrderId[orderId] = {
            chargeId: chargeIdVal || `confirmed_${orderId}`,
            orderId,
            orderCode: String(orderData.orderCode || orderId),
            buyerId,
            resellerId,
            factoryIds,
            mode: 'live',
            asaasStatus: statusVal || 'CONFIRMED',
            mappedPaymentStatus: 'Quitado',
            splitBreakdown: calculateOrderSplit({
              orderTotal: fallbackTotal,
              factoryCostTotal: fallbackFactory,
              paymentMethod: fallbackMethod,
              installments: fallbackInst,
            }),
            splitRecipients: [],
            confirmedAtMs: nowTs,
            createdAtMs: nowTs,
            updatedAtMs: nowTs,
          };
        }
        if (chargeIdVal) {
          asaasLedger.orderIdByChargeId[chargeIdVal] = orderId;
        }
        if (asaasLedger.cancelledOrdersByOrderId[orderId]) {
          delete asaasLedger.cancelledOrdersByOrderId[orderId];
        }
        saveAsaasLedger();
      };

      if (alreadyPaidInRecords) {
        recordPaidInServerLedger(paidChargeId, paidAsaasStatus);
        res.status(409).json({
          error:
            'Pedido já está pago e não pode expirar nem ser cancelado como não pago.',
          errorCode: 'ASAAS_ORDER_ALREADY_PAID',
          alreadyPaid: true,
          chargeId: paidChargeId,
          asaasStatus: paidAsaasStatus,
        });
        return;
      }

      const existingCancelledRecord = asaasLedger.cancelledOrdersByOrderId[orderId];
      if (
        currentStatus === 'cancelled' ||
        orderData.stockRestored === true ||
        existingCancelledRecord
      ) {
        res.json({
          ok: true,
          alreadyCancelled: true,
          orderId,
          asaasCancelled: false,
          stockRestored: Boolean(orderData.stockRestored || existingCancelledRecord?.stockRestored),
          cancelReason: existingCancelledRecord?.cancelReason || String(orderData.cancelReason || ''),
          cancelledAtMs: existingCancelledRecord?.cancelledAtMs,
          asaasChargeStatus: existingCancelledRecord?.asaasChargeStatus || String(orderData.asaasChargeStatus || ''),
          restoredItems: [],
        });
        return;
      }

      if (cancelReason === 'expired_2h') {
        const createdMsFromDoc =
          typeof orderData.createdAtMs === 'number' && orderData.createdAtMs > 0
            ? orderData.createdAtMs
            : orderMeta.createTime
              ? Date.parse(orderMeta.createTime)
              : 0;
        const expiresAtMs =
          typeof orderData.reservationExpiresAtMs === 'number' &&
          orderData.reservationExpiresAtMs > 0
            ? orderData.reservationExpiresAtMs
            : createdMsFromDoc > 0
              ? createdMsFromDoc + ORDER_RESERVATION_TTL_MS
              : 0;
        if (expiresAtMs > 0 && Date.now() + 5000 < expiresAtMs) {
          res.status(400).json({
            error: 'A reserva de 2 horas para este pedido ainda está vigente.',
          });
          return;
        }
      }

      let asaasPaymentId = String(
        orderData.asaasChargeId || ledgerRecord?.chargeId || rbPaymentDoc?.asaasChargeId || ''
      ).trim();

      const asaasApiKey = (process.env.ASAAS_API_KEY || '').trim();
      if (cancelReason === 'expired_2h' && !asaasPaymentId && asaasApiKey) {
        try {
          const extRes = await fetch(
            `${getAsaasBaseUrl()}/payments?externalReference=${encodeURIComponent(orderId)}&limit=10`,
            {
              headers: {
                access_token: asaasApiKey,
                'User-Agent': 'ChatFi/1.0',
              },
            }
          );
          if (!extRes.ok) {
            res.status(503).json({
              error: 'Não foi possível confirmar o status da cobrança antes da expiração.',
            });
            return;
          }
          const extJson = (await extRes.json().catch(() => ({}))) as {
            data?: Array<{ id?: string; status?: string; deleted?: boolean }>;
          };
          const extPayments = Array.isArray(extJson.data) ? extJson.data : [];
          const paidExt = extPayments.find(
            (p) => !p.deleted && isAsaasPaidStatus(p.status)
          );
          if (paidExt) {
            const foundChargeId = String(paidExt.id || '').trim();
            const foundStatus = String(paidExt.status || 'CONFIRMED');
            recordPaidInServerLedger(foundChargeId, foundStatus);
            res.status(409).json({
              error: 'Pagamento já confirmado no Asaas. Pedido pago não pode expirar.',
              errorCode: 'ASAAS_ORDER_ALREADY_PAID',
              alreadyPaid: true,
              chargeId: foundChargeId,
              asaasStatus: foundStatus,
            });
            return;
          }
          const pendingExt = extPayments.find(
            (p) => !p.deleted && String(p.status || '').toUpperCase() !== 'DELETED' && p.id
          );
          if (pendingExt?.id) {
            asaasPaymentId = String(pendingExt.id).trim();
          }
        } catch {
          res.status(503).json({
            error: 'Não foi possível confirmar o status da cobrança antes da expiração.',
          });
          return;
        }
      }

      const asaasCancelRes = await cancelAsaasPaymentIfPresent(asaasPaymentId);
      if (asaasCancelRes.alreadyPaid) {
        recordPaidInServerLedger(asaasPaymentId, asaasCancelRes.asaasStatus || 'CONFIRMED');
        res.status(409).json({
          error:
            asaasCancelRes.errorMessage ||
            'A cobrança já foi paga no Asaas e não pode expirar ou ser cancelada.',
          errorCode: 'ASAAS_ORDER_ALREADY_PAID',
          alreadyPaid: true,
          chargeId: asaasPaymentId,
          asaasStatus: asaasCancelRes.asaasStatus || 'CONFIRMED',
        });
        return;
      }

      if (cancelReason === 'expired_2h' && asaasCancelRes.checkFailed) {
        res.status(503).json({
          error:
            asaasCancelRes.errorMessage ||
            'Não foi possível confirmar o status da cobrança no Asaas antes da expiração.',
        });
        return;
      }

      const nextAsaasStatus =
        cancelReason === 'expired_2h'
          ? 'CANCELLED_EXPIRED'
          : asaasCancelRes.asaasStatus || 'DELETED';

      // Gather all sub-orders authorized for this caller
      const actorField: 'buyerId' | 'resellerId' | 'factoryId' =
        actorUid === buyerId
          ? 'buyerId'
          : actorUid === resellerId
            ? 'resellerId'
            : 'factoryId';
      const queriedSubs = await firestoreRestQuerySubOrdersForActor(
        orderId,
        actorField,
        actorUid,
        idToken
      );
      const subById = new Map<string, QueriedSubOrder>();
      for (const s of queriedSubs) {
        subById.set(s.id, s);
      }

      // If a manufacturer cancels a multi-factory order, probe deterministic sibling sub-order IDs too
      if (actorField === 'factoryId' && factoryIds.length > subById.size) {
        const probeCount = Math.min(10, factoryIds.length + 1);
        for (let idx = 0; idx < probeCount; idx += 1) {
          const candidateId = `sub_${orderId}_${idx}`;
          if (subById.has(candidateId)) continue;
          const subMeta = await firestoreRestGetDocWithMeta('sub_orders', candidateId, idToken);
          if (subMeta && String(subMeta.data.parentOrderId || '') === orderId) {
            subById.set(
              candidateId,
              parseQueriedSubOrder(candidateId, subMeta.data, subMeta.updateTime)
            );
          }
        }
      }

      const subOrders = Array.from(subById.values());
      const normalizeServerColorKey = (name?: string) =>
        (name || '')
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
      const boxesToRestoreByProduct = new Map<
        string,
        { productName: string; boxes: number; byColor: Map<string, number> }
      >();

      for (const sub of subOrders) {
        if (sub.status === 'cancelled') continue;
        const wasStockDeducted =
          orderData.stockReserved === true ||
          sub.status === 'confirmed' ||
          sub.status === 'partial_confirmed' ||
          sub.status === 'logistics_sent';
        if (!wasStockDeducted) continue;

        for (const item of sub.items) {
          if (item.availability === 'unavailable') continue;
          if (!VALID_UID_REGEX.test(item.productId) || item.boxesRequested <= 0) continue;
          const prev = boxesToRestoreByProduct.get(item.productId) || {
            productName: item.productName,
            boxes: 0,
            byColor: new Map<string, number>(),
          };
          prev.productName = item.productName || prev.productName;
          prev.boxes += item.boxesRequested;
          const colorKey = normalizeServerColorKey(item.selectedColor);
          if (colorKey) {
            prev.byColor.set(colorKey, (prev.byColor.get(colorKey) || 0) + item.boxesRequested);
          }
          boxesToRestoreByProduct.set(item.productId, prev);
        }
      }

      const docBase = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents`;
      const coreWrites: Array<Record<string, unknown>> = [];
      const paymentWrites: Array<Record<string, unknown>> = [];
      const factoryDirectProductWrites: Array<Record<string, unknown>> = [];
      const restoredItems: Array<{
        productId: string;
        productName: string;
        boxesRestored: number;
        newStockBoxes: number;
      }> = [];

      // 1) Order update (with updateTime precondition so duplicate/concurrent cancellation is impossible)
      const cancelledAtMs = Date.now();
      const orderCancelReason =
        cancelReason === 'expired_2h'
          ? 'expired_2h'
          : actorUid === buyerId
            ? 'buyer_cancelled'
            : actorUid === resellerId
              ? 'reseller_cancelled'
              : 'factory_cancelled';

      coreWrites.push({
        update: {
          name: `${docBase}/orders/${orderId}`,
          fields: {
            status: encodeFirestoreRestValue('cancelled'),
            stockRestored: encodeFirestoreRestValue(true),
            cancelledAtMs: encodeFirestoreRestValue(cancelledAtMs),
            cancelReason: encodeFirestoreRestValue(orderCancelReason),
            cancelledByUid: encodeFirestoreRestValue(actorUid),
            asaasChargeStatus: encodeFirestoreRestValue(nextAsaasStatus),
          },
        },
        updateMask: {
          fieldPaths: [
            'status',
            'stockRestored',
            'cancelledAtMs',
            'cancelReason',
            'cancelledByUid',
            'asaasChargeStatus',
          ],
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        ...(orderMeta.updateTime
          ? { currentDocument: { updateTime: orderMeta.updateTime } }
          : {}),
      });

      // 2) Sub-order updates
      for (const sub of subOrders) {
        if (sub.status === 'cancelled' || !VALID_UID_REGEX.test(sub.id)) continue;
        coreWrites.push({
          update: {
            name: `${docBase}/sub_orders/${sub.id}`,
            fields: {
              status: encodeFirestoreRestValue('cancelled'),
            },
          },
          updateMask: {
            fieldPaths: ['status'],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      }

      // 3) Product stock restoration updates (read latest stock + updateTime precondition)
      for (const [productId, restoreInfo] of boxesToRestoreByProduct.entries()) {
        const prodMeta = await firestoreRestGetDocWithMeta('products', productId, idToken);
        if (!prodMeta) continue;
        const rawColorVariants = Array.isArray(prodMeta.data.colorVariants)
          ? (prodMeta.data.colorVariants as unknown[])
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
              .map((c) => ({
                name: String(c.name || '').trim().slice(0, 40),
                ...(typeof c.hex === 'string' && c.hex.trim()
                  ? { hex: c.hex.trim().slice(0, 16) }
                  : {}),
                stockBoxes: Math.min(100000, Math.max(0, Math.round(Number(c.stockBoxes ?? 0)))),
              }))
              .filter((c) => c.name.length > 0)
              .slice(0, 24)
          : [];

        let nextColorVariants: typeof rawColorVariants | null = null;
        let nextStock = Math.min(
          100000,
          Math.max(0, Number(prodMeta.data.stockBoxes ?? 0)) + restoreInfo.boxes
        );

        if (rawColorVariants.length > 0 && restoreInfo.byColor.size > 0) {
          nextColorVariants = rawColorVariants.map((variant) => {
            const delta = restoreInfo.byColor.get(normalizeServerColorKey(variant.name)) || 0;
            return {
              ...variant,
              stockBoxes: Math.min(100000, variant.stockBoxes + delta),
            };
          });
          nextStock = Math.min(
            100000,
            nextColorVariants.reduce((sum, v) => sum + v.stockBoxes, 0)
          );
        }

        const coreFields: Record<string, unknown> = {
          stockBoxes: encodeFirestoreRestValue(nextStock),
          isSoldOutToday: encodeFirestoreRestValue(nextStock <= 0),
          lastStockOrderId: encodeFirestoreRestValue(orderId),
        };
        const coreFieldPaths = ['stockBoxes', 'isSoldOutToday', 'lastStockOrderId'];
        if (nextColorVariants) {
          coreFields.colorVariants = encodeFirestoreRestValue(nextColorVariants);
          coreFieldPaths.push('colorVariants');
        }

        coreWrites.push({
          update: {
            name: `${docBase}/products/${productId}`,
            fields: coreFields,
          },
          updateMask: {
            fieldPaths: coreFieldPaths,
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          ...(prodMeta.updateTime
            ? { currentDocument: { updateTime: prodMeta.updateTime } }
            : {}),
        });
        if (String(prodMeta.data.factoryId || '') === actorUid) {
          const directFields: Record<string, unknown> = {
            stockBoxes: encodeFirestoreRestValue(nextStock),
            isSoldOutToday: encodeFirestoreRestValue(nextStock <= 0),
          };
          const directPaths = ['stockBoxes', 'isSoldOutToday'];
          if (nextColorVariants) {
            directFields.colorVariants = encodeFirestoreRestValue(nextColorVariants);
            directPaths.push('colorVariants');
          }
          factoryDirectProductWrites.push({
            update: {
              name: `${docBase}/products/${productId}`,
              fields: directFields,
            },
            updateMask: {
              fieldPaths: directPaths,
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            ...(prodMeta.updateTime
              ? { currentDocument: { updateTime: prodMeta.updateTime } }
              : {}),
          });
        }
        restoredItems.push({
          productId,
          productName: restoreInfo.productName,
          boxesRestored: restoreInfo.boxes,
          newStockBoxes: nextStock,
        });
      }

      // 4) Payment status sync -> 'Cancelado'
      const paymentIdsToCheck = [
        `pay_rb_${orderId}`,
        ...subOrders.map((s) => `pay_fr_${s.id}`),
      ];
      for (const payId of paymentIdsToCheck) {
        const payMeta = await firestoreRestGetDocWithMeta('payments', payId, idToken);
        if (!payMeta) continue;
        if (String(payMeta.data.status || '') === 'Cancelado') continue;
        paymentWrites.push({
          update: {
            name: `${docBase}/payments/${payId}`,
            fields: {
              status: encodeFirestoreRestValue('Cancelado'),
              asaasChargeStatus: encodeFirestoreRestValue(nextAsaasStatus),
            },
          },
          updateMask: {
            fieldPaths: ['status', 'asaasChargeStatus'],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      }

      let syncedToFirestore = false;
      let commitRes = await firestoreRestCommit([...coreWrites, ...paymentWrites], idToken);
      if (commitRes.ok) {
        syncedToFirestore = true;
      } else {
        // Check if another concurrent caller just cancelled this order
        const recheck = await firestoreRestGetDoc('orders', orderId, idToken);
        if (recheck && (recheck.status === 'cancelled' || recheck.stockRestored === true)) {
          res.json({
            ok: true,
            alreadyCancelled: true,
            orderId,
            asaasCancelled: asaasCancelRes.asaasCancelled,
            stockRestored: Boolean(recheck.stockRestored),
            restoredItems: [],
          });
          return;
        }

        // Retry core writes without payment docs in case a legacy payment doc triggered 403
        if (commitRes.status === 403 && paymentWrites.length > 0 && coreWrites.length > 0) {
          const coreRetry = await firestoreRestCommit(coreWrites, idToken);
          if (coreRetry.ok) {
            syncedToFirestore = true;
          } else {
            commitRes = coreRetry;
          }
        }

        if (!syncedToFirestore) {
          if (commitRes.status === 403) {
            // If live Firestore rules on this project are pending publish, still restore factory-owned stock when possible
            if (factoryDirectProductWrites.length > 0) {
              await firestoreRestCommit(factoryDirectProductWrites, idToken).catch(() => {});
            }
            console.warn(
              `[orders-cancel] Firestore commit returned 403 for ${orderId}; persisted cancellation in server ledger (pending firestore.rules publish).`
            );
          } else {
            console.error(
              `[orders-cancel] Firestore commit failed (${commitRes.status}) for ${orderId}:`,
              commitRes.bodyText.slice(0, 400)
            );
            res.status(commitRes.status >= 400 ? commitRes.status : 500).json({
              error: 'Não foi possível concluir o cancelamento e a devolução do estoque no Firestore.',
            });
            return;
          }
        }
      }

      const orderCodeLabel = String(orderData.orderCode || orderId);
      const participantUids = Array.from(
        new Set([buyerId, resellerId, ...factoryIds].filter(Boolean))
      );

      asaasLedger.cancelledOrdersByOrderId[orderId] = {
        orderId,
        orderCode: orderCodeLabel,
        participantUids,
        status: 'cancelled',
        stockRestored: true,
        cancelledAtMs,
        cancelReason: orderCancelReason,
        cancelledByUid: actorUid,
        asaasChargeStatus: nextAsaasStatus,
        asaasCancelled: asaasCancelRes.asaasCancelled,
        restoredItems,
        syncedToFirestore,
      };

      if (ledgerRecord) {
        ledgerRecord.asaasStatus = nextAsaasStatus;
        ledgerRecord.mappedPaymentStatus = 'Aguardando';
        ledgerRecord.updatedAtMs = cancelledAtMs;
      }
      saveAsaasLedger();

      const notifyTargets = participantUids.filter((u) => u !== actorUid);
      for (const targetUid of notifyTargets) {
        void dispatchPushToUser(
          targetUid,
          {
            type: 'new_message',
            senderId: 'chatfi-orders',
            senderName: 'Atualização de pedido',
            body:
              cancelReason === 'expired_2h'
                ? `Reserva de 2h do pedido ${orderCodeLabel} expirou. Itens devolvidos ao estoque.`
                : `Pedido ${orderCodeLabel} foi cancelado e os itens voltaram ao estoque.`,
            messageType: 'text',
            messageId: `cancel-${orderId}-${cancelledAtMs}`,
          },
          { ttl: 3600, urgency: 'normal' },
          idToken
        ).catch(() => {});
      }

      console.log(
        `[orders-cancel] orderId=${orderId} reason=${orderCancelReason} asaasCancelled=${asaasCancelRes.asaasCancelled} restoredProducts=${restoredItems.length} syncedToFirestore=${syncedToFirestore}`
      );

      res.json({
        ok: true,
        alreadyCancelled: false,
        pendingRulesSync: !syncedToFirestore,
        orderId,
        asaasCancelled: asaasCancelRes.asaasCancelled,
        stockRestored: true,
        cancelReason: orderCancelReason,
        cancelledAtMs,
        asaasChargeStatus: nextAsaasStatus,
        restoredItems,
      });
    }
  );

  // 7c. Return server-recorded order cancellations for the authenticated participant (auto-pruning > 24h)
  app.get(
    '/api/orders/cancelled-overrides',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      pruneExpiredCancelledOrdersFromLedger();
      const now = Date.now();
      const overrides = Object.values(asaasLedger.cancelledOrdersByOrderId).filter((rec) => {
        if (!rec.participantUids.includes(actorUid)) return false;
        if (
          typeof rec.cancelledAtMs === 'number' &&
          rec.cancelledAtMs > 0 &&
          now - rec.cancelledAtMs >= CANCELLED_ORDER_RETENTION_MS
        ) {
          return false;
        }
        const chargeRec = asaasLedger.chargesByOrderId[rec.orderId];
        if (
          chargeRec &&
          (chargeRec.mappedPaymentStatus === 'Quitado' || isAsaasPaidStatus(chargeRec.asaasStatus))
        ) {
          return false;
        }
        return true;
      });
      res.json({ ok: true, overrides });
    }
  );

  // 7c-purge. Remove any server-side trace of a cancelled order once 24 hours have passed (or if already deleted)
  app.post(
    '/api/orders/:orderId/purge-cancelled',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken!;
      const orderId = String(req.params.orderId || '').trim();
      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID do pedido inválido.' });
        return;
      }

      const cancelRec = asaasLedger.cancelledOrdersByOrderId[orderId];
      const chargeRec = asaasLedger.chargesByOrderId[orderId];
      if (
        chargeRec &&
        (chargeRec.mappedPaymentStatus === 'Quitado' || isAsaasPaidStatus(chargeRec.asaasStatus))
      ) {
        res.status(409).json({ error: 'Pedidos pagos não podem ser excluídos.' });
        return;
      }

      const orderDoc = await firestoreRestGetDoc('orders', orderId, idToken).catch(() => null);
      const isParticipant =
        Boolean(cancelRec?.participantUids.includes(actorUid)) ||
        Boolean(
          chargeRec &&
            (chargeRec.buyerId === actorUid ||
              chargeRec.resellerId === actorUid ||
              chargeRec.factoryIds.includes(actorUid))
        ) ||
        Boolean(
          orderDoc &&
            (orderDoc.buyerId === actorUid ||
              orderDoc.resellerId === actorUid ||
              (Array.isArray(orderDoc.factoryIds) &&
                orderDoc.factoryIds.map((x) => String(x)).includes(actorUid)))
        );

      if (!isParticipant && (cancelRec || chargeRec || orderDoc)) {
        res.status(403).json({ error: 'Sem permissão para limpar este pedido.' });
        return;
      }

      if (orderDoc) {
        const status = String(orderDoc.status || '');
        const paid =
          isAsaasPaidStatus(String(orderDoc.asaasChargeStatus || '')) ||
          status === 'dispatched' ||
          status === 'completed';
        if (status !== 'cancelled' || paid) {
          res.status(409).json({ error: 'Somente pedidos cancelados após 24h podem ser removidos.' });
          return;
        }
        const cancelledAtMs = Number(orderDoc.cancelledAtMs || cancelRec?.cancelledAtMs || 0);
        if (cancelledAtMs > 0 && Date.now() - cancelledAtMs < CANCELLED_ORDER_RETENTION_MS) {
          res.status(409).json({ error: 'Pedido cancelado ainda dentro do prazo de 24 horas.' });
          return;
        }
      } else if (
        cancelRec &&
        cancelRec.cancelledAtMs > 0 &&
        Date.now() - cancelRec.cancelledAtMs < CANCELLED_ORDER_RETENTION_MS
      ) {
        res.status(409).json({ error: 'Pedido cancelado ainda dentro do prazo de 24 horas.' });
        return;
      }

      const purged = purgeOrderFromAsaasLedger(orderId);
      if (purged) saveAsaasLedger();
      res.json({ ok: true, orderId, purged });
    }
  );

  // 7c-paid. Return server-confirmed paid orders (from Asaas webhooks/status checks)
  // for the authenticated participant (buyer, reseller, or participating advertiser) with zero extra Asaas API calls
  app.get(
    '/api/orders/paid-overrides',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const overrides = Object.values(asaasLedger.chargesByOrderId)
        .filter(
          (rec) =>
            (rec.mappedPaymentStatus === 'Quitado' || isAsaasPaidStatus(rec.asaasStatus)) &&
            (rec.buyerId === actorUid ||
              rec.resellerId === actorUid ||
              rec.factoryIds.includes(actorUid))
        )
        .map((rec) => ({
          orderId: rec.orderId,
          orderCode: rec.orderCode,
          chargeId: rec.chargeId,
          asaasStatus: rec.asaasStatus,
          mappedPaymentStatus: 'Quitado' as const,
          confirmedAtMs: rec.confirmedAtMs || rec.updatedAtMs,
        }));
      res.json({ ok: true, overrides });
    }
  );

  // 7c-delivery. Persist buyer delivery address & volume marking note reliably (Firestore + server ledger fallback)
  app.post(
    '/api/orders/:orderId/delivery-details',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken!;
      const orderId = String(req.params.orderId || '').trim();
      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID de pedido inválido.' });
        return;
      }

      const body = (req.body || {}) as {
        deliveryAddress?: unknown;
        volumeMarkingNote?: unknown;
      };
      const cleanAddress = String(body.deliveryAddress || '').trim().slice(0, 400);
      const cleanVolumeNote = String(body.volumeMarkingNote || '').trim().slice(0, 240);
      if (cleanAddress.length < 8) {
        res.status(400).json({ error: 'Informe o endereço completo de entrega.' });
        return;
      }
      if (cleanVolumeNote.length < 2) {
        res.status(400).json({ error: 'Informe a observação do que escrever nos volumes.' });
        return;
      }

      const orderMeta = await firestoreRestGetDocWithMeta('orders', orderId, idToken);
      if (!orderMeta) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }

      const orderData = orderMeta.data;
      const buyerId = String(orderData.buyerId || '');
      const resellerId = String(orderData.resellerId || '');
      const factoryIds = Array.isArray(orderData.factoryIds)
        ? orderData.factoryIds.map((id) => String(id || '')).filter(Boolean)
        : [];
      const hasPartnerFactory = factoryIds.some((fid) => fid && fid !== resellerId);
      if (buyerId !== actorUid && resellerId !== actorUid) {
        res.status(403).json({ error: 'Sem permissão para atualizar o endereço deste pedido.' });
        return;
      }

      const currentStatus = String(orderData.status || 'pending_inquiry');
      if (currentStatus === 'cancelled' || currentStatus === 'completed') {
        res.status(400).json({ error: 'Este pedido já foi encerrado e não aceita alterações.' });
        return;
      }

      const submittedAtMs = Date.now();
      const existingRec = asaasLedger.deliveryByOrderId[orderId];
      const resellerShipping = asaasLedger.resellerShippingByUid[resellerId];

      let nextFactoryMode =
        existingRec?.factoryDeliveryMode ||
        (orderData.factoryDeliveryMode === 'customer_address' ||
        orderData.factoryDeliveryMode === 'reseller_address'
          ? (orderData.factoryDeliveryMode as 'reseller_address' | 'customer_address')
          : undefined);
      let nextFactoryAddress =
        existingRec?.factoryDeliveryAddress ||
        (orderData.factoryDeliveryAddress ? String(orderData.factoryDeliveryAddress) : undefined);
      let nextFactoryVolumeNote =
        existingRec?.factoryVolumeMarkingNote ||
        (orderData.factoryVolumeMarkingNote
          ? String(orderData.factoryVolumeMarkingNote)
          : undefined);
      let nextFactorySubmittedAtMs =
        existingRec?.factoryDeliverySubmittedAtMs ||
        (typeof orderData.factoryDeliverySubmittedAtMs === 'number'
          ? orderData.factoryDeliverySubmittedAtMs
          : undefined);
      let autoPopulatedFactory = false;

      if (hasPartnerFactory) {
        if (nextFactoryMode === 'customer_address') {
          // Reseller explicitly chose to use the customer's address for this order -> keep synced when customer updates
          nextFactoryAddress = cleanAddress;
          nextFactoryVolumeNote = cleanVolumeNote;
          nextFactorySubmittedAtMs = submittedAtMs;
          autoPopulatedFactory = true;
        } else if (!nextFactoryAddress && resellerShipping) {
          if (resellerShipping.defaultMode === 'customer_address') {
            nextFactoryMode = 'customer_address';
            nextFactoryAddress = cleanAddress;
            nextFactoryVolumeNote = cleanVolumeNote;
            nextFactorySubmittedAtMs = submittedAtMs;
            autoPopulatedFactory = true;
          } else if (
            resellerShipping.address.trim().length >= 8 &&
            resellerShipping.volumeNote.trim().length >= 2
          ) {
            nextFactoryMode = 'reseller_address';
            nextFactoryAddress = resellerShipping.address.trim().slice(0, 400);
            nextFactoryVolumeNote = resellerShipping.volumeNote.trim().slice(0, 240);
            nextFactorySubmittedAtMs = submittedAtMs;
            autoPopulatedFactory = true;
          }
        }
      }

      const docBase = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents`;
      let syncedToFirestore = false;
      const commitFields: Record<string, FirestoreRestValue> = {
        deliveryAddress: encodeFirestoreRestValue(cleanAddress),
        volumeMarkingNote: encodeFirestoreRestValue(cleanVolumeNote),
        deliveryAddressSubmittedAtMs: encodeFirestoreRestValue(submittedAtMs),
      };
      const commitPaths = [
        'deliveryAddress',
        'volumeMarkingNote',
        'deliveryAddressSubmittedAtMs',
      ];
      if (autoPopulatedFactory && nextFactoryMode && nextFactoryAddress && nextFactoryVolumeNote) {
        commitFields.factoryDeliveryMode = encodeFirestoreRestValue(nextFactoryMode);
        commitFields.factoryDeliveryAddress = encodeFirestoreRestValue(nextFactoryAddress);
        commitFields.factoryVolumeMarkingNote = encodeFirestoreRestValue(nextFactoryVolumeNote);
        commitFields.factoryDeliverySubmittedAtMs = encodeFirestoreRestValue(
          nextFactorySubmittedAtMs || submittedAtMs
        );
        commitPaths.push(
          'factoryDeliveryMode',
          'factoryDeliveryAddress',
          'factoryVolumeMarkingNote',
          'factoryDeliverySubmittedAtMs'
        );
      }

      const commitRes = await firestoreRestCommit(
        [
          {
            update: {
              name: `${docBase}/orders/${orderId}`,
              fields: commitFields,
            },
            updateMask: {
              fieldPaths: commitPaths,
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
        idToken
      );

      if (commitRes.ok) {
        syncedToFirestore = true;
      } else if (commitRes.status === 403) {
        console.warn(
          `[orders-delivery] Firestore commit returned 403 for ${orderId}; persisted delivery details in server ledger (pending firestore.rules publish).`
        );
      } else {
        console.warn(
          `[orders-delivery] Firestore commit returned ${commitRes.status} for ${orderId}:`,
          commitRes.bodyText.slice(0, 300)
        );
      }

      const orderCodeLabel = String(orderData.orderCode || orderId);
      const participantUids = Array.from(
        new Set([buyerId, resellerId, ...factoryIds].filter(Boolean))
      );

      const record: DeliveryOrderRecord = {
        ...(existingRec || {}),
        orderId,
        orderCode: orderCodeLabel,
        buyerId,
        resellerId,
        hasPartnerFactory,
        participantUids,
        deliveryAddress: cleanAddress,
        volumeMarkingNote: cleanVolumeNote,
        deliveryAddressSubmittedAtMs: submittedAtMs,
        ...(nextFactoryMode ? { factoryDeliveryMode: nextFactoryMode } : {}),
        ...(nextFactoryAddress ? { factoryDeliveryAddress: nextFactoryAddress } : {}),
        ...(nextFactoryVolumeNote ? { factoryVolumeMarkingNote: nextFactoryVolumeNote } : {}),
        ...(nextFactorySubmittedAtMs
          ? { factoryDeliverySubmittedAtMs: nextFactorySubmittedAtMs }
          : {}),
        submittedByUid: actorUid,
        syncedToFirestore,
      };
      asaasLedger.deliveryByOrderId[orderId] = record;
      saveAsaasLedger();

      // Strictly isolate buyer address from partner advertisers:
      // For partner-reseller orders, notify ONLY the reseller with customer's address.
      // Partner advertisers only get notified if/when factoryDeliveryAddress is set.
      const buyerNotifyTargets = hasPartnerFactory
        ? [resellerId].filter((u) => u && u !== actorUid)
        : participantUids.filter((u) => u !== actorUid);
      for (const targetUid of buyerNotifyTargets) {
        void dispatchPushToUser(
          targetUid,
          {
            type: 'new_message',
            senderId: actorUid,
            senderName: `Pedido ${orderCodeLabel}`,
            body: `Endereço do cliente enviado: ${cleanAddress.slice(0, 90)}`,
            messageType: 'text',
            messageId: `delivery-${orderId}-${submittedAtMs}`,
          },
          { ttl: 3600, urgency: 'normal' },
          idToken
        ).catch(() => {});
      }
      if (hasPartnerFactory && autoPopulatedFactory && nextFactoryAddress) {
        const partnerFactoryTargets = factoryIds.filter(
          (fid) => fid && fid !== resellerId && fid !== actorUid
        );
        for (const targetUid of partnerFactoryTargets) {
          void dispatchPushToUser(
            targetUid,
            {
              type: 'new_message',
              senderId: resellerId,
              senderName: `Pedido ${orderCodeLabel}`,
              body: `Endereço para despacho enviado pelo revendedor: ${nextFactoryAddress.slice(0, 90)}`,
              messageType: 'text',
              messageId: `factory-delivery-${orderId}-${submittedAtMs}`,
            },
            { ttl: 3600, urgency: 'normal' },
            idToken
          ).catch(() => {});
        }
      }

      res.json({
        ok: true,
        pendingRulesSync: !syncedToFirestore,
        orderId,
        orderCode: orderCodeLabel,
        deliveryAddress: cleanAddress,
        volumeMarkingNote: cleanVolumeNote,
        deliveryAddressSubmittedAtMs: submittedAtMs,
        ...(nextFactoryMode ? { factoryDeliveryMode: nextFactoryMode } : {}),
        ...(nextFactoryAddress ? { factoryDeliveryAddress: nextFactoryAddress } : {}),
        ...(nextFactoryVolumeNote ? { factoryVolumeMarkingNote: nextFactoryVolumeNote } : {}),
        ...(nextFactorySubmittedAtMs
          ? { factoryDeliverySubmittedAtMs: nextFactorySubmittedAtMs }
          : {}),
      });
    }
  );

  // 7c-factory-delivery. Reseller chooses whether partner advertiser receives Reseller's address (default) or Customer's address
  app.post(
    '/api/orders/:orderId/factory-delivery-details',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken!;
      const orderId = String(req.params.orderId || '').trim();
      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID de pedido inválido.' });
        return;
      }

      const body = (req.body || {}) as {
        mode?: unknown;
        factoryDeliveryAddress?: unknown;
        factoryVolumeMarkingNote?: unknown;
        saveAsResellerDefault?: unknown;
      };
      const mode: 'reseller_address' | 'customer_address' =
        body.mode === 'customer_address' ? 'customer_address' : 'reseller_address';

      const orderMeta = await firestoreRestGetDocWithMeta('orders', orderId, idToken);
      if (!orderMeta) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }

      const orderData = orderMeta.data;
      const buyerId = String(orderData.buyerId || '');
      const resellerId = String(orderData.resellerId || '');
      const factoryIds = Array.isArray(orderData.factoryIds)
        ? orderData.factoryIds.map((id) => String(id || '')).filter(Boolean)
        : [];
      const hasPartnerFactory = factoryIds.some((fid) => fid && fid !== resellerId);

      if (resellerId !== actorUid) {
        res.status(403).json({
          error: 'Somente o revendedor do pedido pode definir o endereço enviado ao anunciante.',
        });
        return;
      }

      const currentStatus = String(orderData.status || 'pending_inquiry');
      if (currentStatus === 'cancelled' || currentStatus === 'completed' || currentStatus === 'dispatched') {
        res.status(400).json({
          error: 'Este pedido já foi despachado ou encerrado e não aceita alteração de endereço.',
        });
        return;
      }

      const existingRec = asaasLedger.deliveryByOrderId[orderId];
      const existingCustomerAddress = String(
        existingRec?.deliveryAddress || orderData.deliveryAddress || ''
      )
        .trim()
        .slice(0, 400);
      const existingCustomerVolume = String(
        existingRec?.volumeMarkingNote || orderData.volumeMarkingNote || ''
      )
        .trim()
        .slice(0, 240);

      let resolvedAddress = '';
      let resolvedVolumeNote = '';

      if (mode === 'customer_address') {
        if (existingCustomerAddress.length < 8) {
          res.status(400).json({
            error:
              'O cliente ainda não informou o endereço de entrega para encaminhar ao anunciante.',
          });
          return;
        }
        resolvedAddress = existingCustomerAddress;
        const overrideVol = String(body.factoryVolumeMarkingNote || '').trim().slice(0, 240);
        resolvedVolumeNote = overrideVol.length >= 2 ? overrideVol : existingCustomerVolume;
        if (resolvedVolumeNote.length < 2) {
          res.status(400).json({
            error: 'Informe a identificação do que escrever nos volumes.',
          });
          return;
        }
      } else {
        resolvedAddress = String(body.factoryDeliveryAddress || '').trim().slice(0, 400);
        resolvedVolumeNote = String(body.factoryVolumeMarkingNote || '').trim().slice(0, 240);
        if (resolvedAddress.length < 8) {
          res.status(400).json({
            error: 'Informe o endereço completo do revendedor (mínimo 8 caracteres).',
          });
          return;
        }
        if (resolvedVolumeNote.length < 2) {
          res.status(400).json({
            error: 'Informe o que o anunciante deve escrever nos volumes.',
          });
          return;
        }
        if (body.saveAsResellerDefault === true) {
          asaasLedger.resellerShippingByUid[actorUid] = {
            uid: actorUid,
            address: resolvedAddress,
            volumeNote: resolvedVolumeNote,
            defaultMode: 'reseller_address',
            updatedAtMs: Date.now(),
          };
        }
      }

      const submittedAtMs = Date.now();
      const docBase = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents`;
      let syncedToFirestore = false;
      const commitRes = await firestoreRestCommit(
        [
          {
            update: {
              name: `${docBase}/orders/${orderId}`,
              fields: {
                factoryDeliveryMode: encodeFirestoreRestValue(mode),
                factoryDeliveryAddress: encodeFirestoreRestValue(resolvedAddress),
                factoryVolumeMarkingNote: encodeFirestoreRestValue(resolvedVolumeNote),
                factoryDeliverySubmittedAtMs: encodeFirestoreRestValue(submittedAtMs),
              },
            },
            updateMask: {
              fieldPaths: [
                'factoryDeliveryMode',
                'factoryDeliveryAddress',
                'factoryVolumeMarkingNote',
                'factoryDeliverySubmittedAtMs',
              ],
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
        idToken
      );

      if (commitRes.ok) {
        syncedToFirestore = true;
      } else if (commitRes.status === 403) {
        console.warn(
          `[orders-factory-delivery] Firestore commit returned 403 for ${orderId}; persisted in server ledger.`
        );
      }

      const orderCodeLabel = String(orderData.orderCode || orderId);
      const participantUids = Array.from(
        new Set([buyerId, resellerId, ...factoryIds].filter(Boolean))
      );

      asaasLedger.deliveryByOrderId[orderId] = {
        ...(existingRec || {}),
        orderId,
        orderCode: orderCodeLabel,
        buyerId,
        resellerId,
        hasPartnerFactory,
        participantUids,
        ...(existingCustomerAddress ? { deliveryAddress: existingCustomerAddress } : {}),
        ...(existingCustomerVolume ? { volumeMarkingNote: existingCustomerVolume } : {}),
        ...(existingRec?.deliveryAddressSubmittedAtMs || orderData.deliveryAddressSubmittedAtMs
          ? {
              deliveryAddressSubmittedAtMs:
                existingRec?.deliveryAddressSubmittedAtMs ||
                Number(orderData.deliveryAddressSubmittedAtMs),
            }
          : {}),
        factoryDeliveryMode: mode,
        factoryDeliveryAddress: resolvedAddress,
        factoryVolumeMarkingNote: resolvedVolumeNote,
        factoryDeliverySubmittedAtMs: submittedAtMs,
        submittedByUid: existingRec?.submittedByUid || actorUid,
        syncedToFirestore,
      };
      saveAsaasLedger();

      const partnerFactoryTargets = factoryIds.filter((fid) => fid && fid !== actorUid);
      for (const targetUid of partnerFactoryTargets) {
        void dispatchPushToUser(
          targetUid,
          {
            type: 'new_message',
            senderId: actorUid,
            senderName: `Pedido ${orderCodeLabel}`,
            body:
              mode === 'customer_address'
                ? `Revendedor liberou endereço para envio: ${resolvedAddress.slice(0, 90)}`
                : `Endereço do revendedor para envio: ${resolvedAddress.slice(0, 90)}`,
            messageType: 'text',
            messageId: `factory-delivery-${orderId}-${submittedAtMs}`,
          },
          { ttl: 3600, urgency: 'normal' },
          idToken
        ).catch(() => {});
      }

      res.json({
        ok: true,
        pendingRulesSync: !syncedToFirestore,
        orderId,
        orderCode: orderCodeLabel,
        factoryDeliveryMode: mode,
        factoryDeliveryAddress: resolvedAddress,
        factoryVolumeMarkingNote: resolvedVolumeNote,
        factoryDeliverySubmittedAtMs: submittedAtMs,
      });
    }
  );

  // 7c-shipping-proof. Persist separated advertiser->reseller vs reseller->customer shipping proof (and mirror when customer_address)
  app.post(
    '/api/orders/:orderId/shipping-proof',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken!;
      const orderId = String(req.params.orderId || '').trim();
      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID de pedido inválido.' });
        return;
      }

      const body = (req.body || {}) as {
        leg?: unknown;
        receiptNote?: unknown;
        receiptUrl?: unknown;
      };
      const cleanNote = String(body.receiptNote || '').trim().slice(0, 240) || 'Comprovante de envio anexado';
      const cleanUrl = String(body.receiptUrl || '').trim();
      if (!cleanUrl || cleanUrl.length > 350000) {
        res.status(400).json({ error: 'Anexe a foto/comprovante de envio válida (até 350 KB).' });
        return;
      }
      const isSafeImageUrl =
        cleanUrl.startsWith('data:image/') ||
        cleanUrl.startsWith('https://') ||
        cleanUrl.startsWith('http://');
      if (!isSafeImageUrl) {
        res.status(400).json({ error: 'Formato de URL de comprovante inválido.' });
        return;
      }

      const orderMeta = await firestoreRestGetDocWithMeta('orders', orderId, idToken);
      if (!orderMeta) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }

      const orderData = orderMeta.data;
      const buyerId = String(orderData.buyerId || '');
      const resellerId = String(orderData.resellerId || '');
      const factoryIds = Array.isArray(orderData.factoryIds)
        ? orderData.factoryIds.map((id) => String(id || '')).filter(Boolean)
        : [];
      const hasPartnerFactory = factoryIds.some((fid) => fid && fid !== resellerId);

      const isResellerActor = resellerId === actorUid;
      const isFactoryActor = factoryIds.includes(actorUid);
      if (!isResellerActor && !isFactoryActor) {
        res.status(403).json({
          error: 'Sem permissão para registrar comprovante de envio neste pedido.',
        });
        return;
      }

      const currentStatus = String(orderData.status || 'pending_inquiry');
      if (currentStatus === 'cancelled' || currentStatus === 'completed') {
        res.status(400).json({ error: 'Este pedido já foi encerrado e não aceita alteração.' });
        return;
      }

      if (currentStatus === 'pending_inquiry' || currentStatus === 'checking_stock') {
        res.status(400).json({
          error:
            'Confirme a disponibilidade de estoque do pedido antes de anexar o comprovante de envio.',
        });
        return;
      }

      const ledgerCharge = asaasLedger.chargesByOrderId[orderId];
      const resellerShareReleaseStatus = String(orderData.resellerShareReleaseStatus || '');
      const rbPaymentDoc = await firestoreRestGetDoc('payments', `pay_rb_${orderId}`, idToken).catch(
        () => null
      );
      let isPaidOrder =
        isAsaasPaidStatus(String(orderData.asaasChargeStatus || '')) ||
        isAsaasPaidStatus(ledgerCharge?.asaasStatus) ||
        ledgerCharge?.mappedPaymentStatus === 'Quitado' ||
        (Boolean(rbPaymentDoc) &&
          (String(rbPaymentDoc?.status || '') === 'Quitado' ||
            isAsaasPaidStatus(String(rbPaymentDoc?.asaasChargeStatus || '')))) ||
        resellerShareReleaseStatus === 'held' ||
        resellerShareReleaseStatus === 'released_on_receipt' ||
        resellerShareReleaseStatus === 'released_on_delivery' ||
        currentStatus === 'logistics_sent' ||
        currentStatus === 'dispatched';

      const asaasKey = (process.env.ASAAS_API_KEY || '').trim();
      if (!isPaidOrder && asaasKey) {
        const chargeIdToCheck = String(
          orderData.asaasChargeId || ledgerCharge?.chargeId || rbPaymentDoc?.asaasChargeId || ''
        ).trim();
        if (chargeIdToCheck && !chargeIdToCheck.startsWith('prev_')) {
          try {
            const liveResp = await fetch(
              `${getAsaasBaseUrl()}/payments/${encodeURIComponent(chargeIdToCheck)}`,
              {
                headers: {
                  access_token: asaasKey,
                  'User-Agent': 'ChatFi/1.0',
                },
              }
            );
            if (liveResp.ok) {
              const liveData = (await liveResp.json().catch(() => ({}))) as {
                status?: string;
                deleted?: boolean;
              };
              if (!liveData.deleted && isAsaasPaidStatus(liveData.status)) {
                isPaidOrder = true;
              }
            }
          } catch {
            // ignore transient Asaas lookup error
          }
        }
      }

      if (!isPaidOrder) {
        res.status(400).json({
          error:
            'O comprovante de envio só é liberado após a confirmação real do pagamento do pedido.',
        });
        return;
      }

      const existingRec = asaasLedger.deliveryByOrderId[orderId];
      const effFactoryMode: 'reseller_address' | 'customer_address' =
        existingRec?.factoryDeliveryMode ||
        (orderData.factoryDeliveryMode === 'customer_address'
          ? 'customer_address'
          : 'reseller_address');

      const requestedLeg = body.leg === 'customer' ? 'customer' : body.leg === 'factory' ? 'factory' : undefined;
      const isPartnerFactorySending = hasPartnerFactory && !isResellerActor;
      const effectiveLeg: 'factory' | 'customer' = isPartnerFactorySending
        ? 'factory'
        : requestedLeg === 'factory' && isFactoryActor
          ? 'factory'
          : 'customer';

      const resolvedCustomerAddress = String(
        existingRec?.deliveryAddress || orderData.deliveryAddress || ''
      ).trim();
      const resolvedCustomerVolumeNote = String(
        existingRec?.volumeMarkingNote || orderData.volumeMarkingNote || ''
      ).trim();
      const resolvedFactoryAddress = String(
        existingRec?.factoryDeliveryAddress ||
          orderData.factoryDeliveryAddress ||
          (effFactoryMode === 'customer_address' ? resolvedCustomerAddress : '')
      ).trim();
      const resolvedFactoryVolumeNote = String(
        existingRec?.factoryVolumeMarkingNote ||
          orderData.factoryVolumeMarkingNote ||
          (effFactoryMode === 'customer_address' ? resolvedCustomerVolumeNote : '')
      ).trim();

      if (hasPartnerFactory && effectiveLeg === 'factory') {
        if (resolvedFactoryAddress.length < 8 || resolvedFactoryVolumeNote.length < 2) {
          res.status(400).json({
            error:
              'Aguardando o endereço de entrega e a observação dos volumes antes de anexar o comprovante de envio.',
          });
          return;
        }
      } else {
        if (resolvedCustomerAddress.length < 8 || resolvedCustomerVolumeNote.length < 2) {
          res.status(400).json({
            error:
              'O endereço de entrega e a observação dos volumes precisam ser informados antes de anexar o comprovante de envio.',
          });
          return;
        }
      }

      const dispatchedAtMs = Date.now();
      const shouldMirrorToCustomer =
        !hasPartnerFactory ||
        effectiveLeg === 'customer' ||
        (effectiveLeg === 'factory' && effFactoryMode === 'customer_address');

      const docBase = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents`;
      const commitFields: Record<string, FirestoreRestValue> = {};
      const commitPaths: string[] = [];

      if (hasPartnerFactory && effectiveLeg === 'factory') {
        commitFields.factoryShippingReceiptNote = encodeFirestoreRestValue(cleanNote);
        commitFields.factoryShippingReceiptUrl = encodeFirestoreRestValue(cleanUrl);
        commitFields.factoryShippingDispatchedAtMs = encodeFirestoreRestValue(dispatchedAtMs);
        commitPaths.push(
          'factoryShippingReceiptNote',
          'factoryShippingReceiptUrl',
          'factoryShippingDispatchedAtMs'
        );
      }

      if (shouldMirrorToCustomer) {
        commitFields.status = encodeFirestoreRestValue('dispatched');
        commitFields.shippingReceiptNote = encodeFirestoreRestValue(cleanNote);
        commitFields.shippingReceiptUrl = encodeFirestoreRestValue(cleanUrl);
        commitFields.shippingDispatchedAtMs = encodeFirestoreRestValue(dispatchedAtMs);
        commitPaths.push(
          'status',
          'shippingReceiptNote',
          'shippingReceiptUrl',
          'shippingDispatchedAtMs'
        );
      }

      let syncedToFirestore = false;
      if (commitPaths.length > 0) {
        const commitRes = await firestoreRestCommit(
          [
            {
              update: {
                name: `${docBase}/orders/${orderId}`,
                fields: commitFields,
              },
              updateMask: {
                fieldPaths: commitPaths,
              },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
          idToken
        );
        if (commitRes.ok) {
          syncedToFirestore = true;
        } else if (commitRes.status === 403 && shouldMirrorToCustomer && hasPartnerFactory) {
          // If live rules reject new factoryShippingReceipt* keys, still commit standard customer shipping fields
          const fallbackRes = await firestoreRestCommit(
            [
              {
                update: {
                  name: `${docBase}/orders/${orderId}`,
                  fields: {
                    status: encodeFirestoreRestValue('dispatched'),
                    shippingReceiptNote: encodeFirestoreRestValue(cleanNote),
                    shippingReceiptUrl: encodeFirestoreRestValue(cleanUrl),
                    shippingDispatchedAtMs: encodeFirestoreRestValue(dispatchedAtMs),
                  },
                },
                updateMask: {
                  fieldPaths: [
                    'status',
                    'shippingReceiptNote',
                    'shippingReceiptUrl',
                    'shippingDispatchedAtMs',
                  ],
                },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
            idToken
          );
          if (fallbackRes.ok) syncedToFirestore = true;
        }
      }

      const orderCodeLabel = String(orderData.orderCode || orderId);
      const participantUids = Array.from(
        new Set([buyerId, resellerId, ...factoryIds].filter(Boolean))
      );

      const nextRecord: DeliveryOrderRecord = {
        ...(existingRec || {}),
        orderId,
        orderCode: orderCodeLabel,
        buyerId,
        resellerId,
        hasPartnerFactory,
        participantUids,
        factoryDeliveryMode: existingRec?.factoryDeliveryMode || effFactoryMode,
        ...(hasPartnerFactory && effectiveLeg === 'factory'
          ? {
              factoryShippingReceiptNote: cleanNote,
              factoryShippingReceiptUrl: cleanUrl,
              factoryShippingDispatchedAtMs: dispatchedAtMs,
            }
          : {}),
        ...(shouldMirrorToCustomer
          ? {
              shippingReceiptNote: cleanNote,
              shippingReceiptUrl: cleanUrl,
              shippingDispatchedAtMs: dispatchedAtMs,
              customerDispatched: true,
            }
          : {}),
        submittedByUid: existingRec?.submittedByUid || actorUid,
        syncedToFirestore,
      };
      asaasLedger.deliveryByOrderId[orderId] = nextRecord;
      saveAsaasLedger();

      // Isolated push notifications:
      // - If partner advertiser ships to reseller's address -> push ONLY to reseller (NEVER to buyer)
      // - If advertiser ships directly to customer's address -> push to BOTH reseller and buyer
      // - If reseller ships to customer -> push ONLY to buyer
      const notifyTargets: Array<{ uid: string; body: string }> = [];
      if (hasPartnerFactory && effectiveLeg === 'factory') {
        if (resellerId && resellerId !== actorUid) {
          notifyTargets.push({
            uid: resellerId,
            body:
              effFactoryMode === 'customer_address'
                ? `Anunciante enviou direto ao cliente e anexou comprovante (${cleanNote.slice(0, 70)})`
                : `Anunciante anexou comprovante de envio para você (${cleanNote.slice(0, 70)})`,
          });
        }
        if (effFactoryMode === 'customer_address' && buyerId && buyerId !== actorUid) {
          notifyTargets.push({
            uid: buyerId,
            body: `Pedido ${orderCodeLabel} enviado! Comprovante anexado na conversa.`,
          });
        }
      } else if (shouldMirrorToCustomer && buyerId && buyerId !== actorUid) {
        notifyTargets.push({
          uid: buyerId,
          body: `Pedido ${orderCodeLabel} enviado! Comprovante anexado na conversa.`,
        });
      }

      for (const target of notifyTargets) {
        void dispatchPushToUser(
          target.uid,
          {
            type: 'new_message',
            senderId: actorUid,
            senderName: `Pedido ${orderCodeLabel}`,
            body: target.body,
            messageType: 'text',
            messageId: `shipping-proof-${orderId}-${dispatchedAtMs}`,
          },
          { ttl: 3600, urgency: 'normal' },
          idToken
        ).catch(() => {});
      }

      res.json({
        ok: true,
        pendingRulesSync: !syncedToFirestore,
        orderId,
        orderCode: orderCodeLabel,
        leg: effectiveLeg,
        mirroredToCustomer: shouldMirrorToCustomer,
        ...(hasPartnerFactory && effectiveLeg === 'factory'
          ? {
              factoryShippingReceiptNote: cleanNote,
              factoryShippingReceiptUrl: cleanUrl,
              factoryShippingDispatchedAtMs: dispatchedAtMs,
            }
          : {}),
        ...(shouldMirrorToCustomer
          ? {
              shippingReceiptNote: cleanNote,
              shippingReceiptUrl: cleanUrl,
              shippingDispatchedAtMs: dispatchedAtMs,
              customerDispatched: true,
            }
          : {}),
      });
    }
  );

  app.post(
    '/api/orders/:orderId/confirm-delivery',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const actorEmail = (req.verifiedEmail || '').trim().toLowerCase();
      const idToken = req.idToken!;
      const orderId = String(req.params.orderId || '').trim();
      if (!VALID_UID_REGEX.test(orderId)) {
        res.status(400).json({ error: 'ID de pedido inválido.' });
        return;
      }

      const body = (req.body || {}) as {
        actorName?: unknown;
        subOrderIds?: unknown;
        autoCompletedAfter20Days?: unknown;
      };
      const isAuto20Days = body.autoCompletedAfter20Days === true;
      const isAdminEmailActor =
        actorEmail === 'rafaelcabraldeoli@gmail.com' ||
        actorEmail === 'suporte.chatfi@gmail.com';

      const orderMeta = await firestoreRestGetDocWithMeta('orders', orderId, idToken);
      if (!orderMeta) {
        res.status(404).json({ error: 'Pedido não encontrado.' });
        return;
      }

      const orderData = orderMeta.data;
      const buyerId = String(orderData.buyerId || '');
      const resellerId = String(orderData.resellerId || '');
      const factoryIds = Array.isArray(orderData.factoryIds)
        ? orderData.factoryIds.map((id) => String(id || '')).filter(Boolean)
        : [];
      const hasPartnerFactory = factoryIds.some((fid) => fid && fid !== resellerId);
      const isParticipant =
        buyerId === actorUid ||
        resellerId === actorUid ||
        factoryIds.includes(actorUid);

      if (buyerId !== actorUid && !(isAuto20Days && isParticipant) && !isAdminEmailActor) {
        res.status(403).json({
          error: 'Somente o comprador pode confirmar o recebimento do pedido.',
        });
        return;
      }

      const currentStatus = String(orderData.status || 'pending_inquiry');
      if (currentStatus === 'cancelled') {
        res.status(400).json({ error: 'Pedidos cancelados não podem ser confirmados.' });
        return;
      }

      const existingRec = asaasLedger.deliveryByOrderId[orderId];
      const effFactoryMode: 'reseller_address' | 'customer_address' =
        existingRec?.factoryDeliveryMode ||
        (orderData.factoryDeliveryMode === 'customer_address'
          ? 'customer_address'
          : 'reseller_address');
      const isDirectOrMirrored =
        !hasPartnerFactory || effFactoryMode === 'customer_address';
      const dispatchedAtMs = Number(
        orderData.shippingDispatchedAtMs ||
          existingRec?.shippingDispatchedAtMs ||
          (isDirectOrMirrored
            ? orderData.factoryShippingDispatchedAtMs ||
              existingRec?.factoryShippingDispatchedAtMs
            : 0) ||
          0
      );
      let isCustomerDispatched =
        currentStatus === 'dispatched' ||
        currentStatus === 'completed' ||
        Boolean(String(orderData.shippingReceiptUrl || '').trim()) ||
        Boolean(Number(orderData.shippingDispatchedAtMs || 0) > 0) ||
        Boolean(existingRec?.customerDispatched) ||
        Boolean(existingRec?.shippingReceiptUrl?.trim()) ||
        (isDirectOrMirrored &&
          (Boolean(String(orderData.factoryShippingReceiptUrl || '').trim()) ||
            Boolean(existingRec?.factoryShippingReceiptUrl?.trim())));

      if (!isCustomerDispatched && isDirectOrMirrored) {
        const subQueryField: 'buyerId' | 'resellerId' | 'factoryId' =
          buyerId === actorUid
            ? 'buyerId'
            : resellerId === actorUid
              ? 'resellerId'
              : factoryIds.includes(actorUid)
                ? 'factoryId'
                : 'buyerId';
        const subQueryUid =
          subQueryField === 'buyerId' && isAdminEmailActor && buyerId
            ? buyerId
            : actorUid;
        const queriedSubs = await firestoreRestQuerySubOrdersForActor(
          orderId,
          subQueryField,
          subQueryUid,
          idToken
        ).catch(() => [] as QueriedSubOrder[]);
        if (
          queriedSubs.some(
            (s) =>
              s.status === 'dispatched' ||
              s.status === 'completed' ||
              s.receiptAttached ||
              Boolean(s.receiptUrl.trim())
          )
        ) {
          isCustomerDispatched = true;
        }
      }

      if (!isCustomerDispatched) {
        res.status(400).json({
          error:
            'O comprovante de envio ao cliente ainda não foi registrado para este pedido.',
        });
        return;
      }

      if (isAuto20Days && buyerId !== actorUid && !isAdminEmailActor) {
        const TWENTY_DAYS_MS = 20 * 24 * 60 * 60 * 1000;
        if (!dispatchedAtMs || Date.now() < dispatchedAtMs + TWENTY_DAYS_MS) {
          res.status(400).json({
            error: 'O prazo automático de 20 dias após o envio ainda não foi atingido.',
          });
          return;
        }
      }

      const nowMs = Date.now();
      const orderCodeLabel = String(orderData.orderCode || orderId);
      const participantUids = Array.from(
        new Set([buyerId, resellerId, ...factoryIds].filter(Boolean))
      );

      if (currentStatus === 'completed') {
        const syncedRecord: DeliveryOrderRecord = {
          ...(existingRec || {}),
          orderId,
          orderCode: orderCodeLabel,
          buyerId,
          resellerId,
          hasPartnerFactory,
          participantUids,
          customerDispatched: true,
          customerCompleted: true,
          completedAtMs: existingRec?.completedAtMs || nowMs,
          completedByUid: existingRec?.completedByUid || actorUid,
          resellerShareReleaseStatus: String(
            orderData.resellerShareReleaseStatus ||
              existingRec?.resellerShareReleaseStatus ||
              'released_on_delivery'
          ),
          resellerShareReleasedAtMs: Number(
            orderData.resellerShareReleasedAtMs ||
              existingRec?.resellerShareReleasedAtMs ||
              nowMs
          ),
          resellerShareReleasedByUid: String(
            orderData.resellerShareReleasedByUid ||
              existingRec?.resellerShareReleasedByUid ||
              actorUid
          ),
          submittedByUid: existingRec?.submittedByUid || actorUid,
          syncedToFirestore: true,
        };
        asaasLedger.deliveryByOrderId[orderId] = syncedRecord;
        saveAsaasLedger();
        res.json({
          ok: true,
          pendingRulesSync: false,
          ...syncedRecord,
        });
        return;
      }

      const existingHistory = Array.isArray(orderData.orderAgreementHistory)
        ? [...orderData.orderAgreementHistory]
        : [];
      const actorName = String(
        body.actorName || orderData.buyerName || 'Cliente'
      )
        .trim()
        .slice(0, 80);
      const actorRole =
        buyerId === actorUid
          ? 'buyer'
          : resellerId === actorUid
            ? 'reseller'
            : 'manufacturer';
      const currentRelease = String(orderData.resellerShareReleaseStatus || '');
      const alreadyReleased =
        currentRelease === 'released_on_receipt' ||
        currentRelease === 'released_on_delivery';
      const nextReleaseStatus = alreadyReleased
        ? currentRelease
        : 'released_on_delivery';
      const nextReleasedAtMs = alreadyReleased
        ? Number(orderData.resellerShareReleasedAtMs || nowMs)
        : nowMs;
      const nextReleasedByUid = alreadyReleased
        ? String(orderData.resellerShareReleasedByUid || actorUid)
        : actorUid;

      const historyEntry = {
        id: `agr_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
        actorUid,
        actorRole,
        actorName: actorName || 'Cliente',
        eventType: 'delivery_confirmed',
        timestampMs: nowMs,
        summary: isAuto20Days
          ? 'Pedido finalizado automaticamente após 20 dias do envio sem contestação do cliente.'
          : alreadyReleased
            ? 'Cliente confirmou recebimento do produto em mãos (parcela do vendedor já liberada anteriormente).'
            : 'Cliente confirmou recebimento do produto em mãos e liberou a parcela do vendedor.',
      };
      const nextHistory = [...existingHistory, historyEntry].slice(-30);

      const docBase = `projects/${firebaseProjectId}/databases/${firebaseDatabaseId}/documents`;
      const commitFields: Record<string, FirestoreRestValue> = {
        status: encodeFirestoreRestValue('completed'),
        orderAgreementHistory: encodeFirestoreRestValue(nextHistory),
      };
      const commitPaths = ['status', 'orderAgreementHistory'];
      if (!alreadyReleased) {
        commitFields.resellerShareReleaseStatus = encodeFirestoreRestValue(nextReleaseStatus);
        commitFields.resellerShareReleasedAtMs = encodeFirestoreRestValue(nextReleasedAtMs);
        commitFields.resellerShareReleasedByUid = encodeFirestoreRestValue(nextReleasedByUid);
        commitPaths.push(
          'resellerShareReleaseStatus',
          'resellerShareReleasedAtMs',
          'resellerShareReleasedByUid'
        );
      }

      let syncedToFirestore = false;
      let commitRes = await firestoreRestCommit(
        [
          {
            update: {
              name: `${docBase}/orders/${orderId}`,
              fields: commitFields,
            },
            updateMask: {
              fieldPaths: commitPaths,
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
        idToken
      );

      if (!commitRes.ok && (commitRes.status === 400 || commitRes.status === 403)) {
        const minimalFields: Record<string, FirestoreRestValue> = {
          status: encodeFirestoreRestValue('completed'),
        };
        const minimalPaths = ['status'];
        if (!alreadyReleased) {
          minimalFields.resellerShareReleaseStatus = encodeFirestoreRestValue(nextReleaseStatus);
          minimalFields.resellerShareReleasedAtMs = encodeFirestoreRestValue(nextReleasedAtMs);
          minimalFields.resellerShareReleasedByUid = encodeFirestoreRestValue(nextReleasedByUid);
          minimalPaths.push(
            'resellerShareReleaseStatus',
            'resellerShareReleasedAtMs',
            'resellerShareReleasedByUid'
          );
        }
        commitRes = await firestoreRestCommit(
          [
            {
              update: {
                name: `${docBase}/orders/${orderId}`,
                fields: minimalFields,
              },
              updateMask: { fieldPaths: minimalPaths },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
          idToken
        );
        if (!commitRes.ok && !alreadyReleased) {
          commitRes = await firestoreRestCommit(
            [
              {
                update: {
                  name: `${docBase}/orders/${orderId}`,
                  fields: { status: encodeFirestoreRestValue('completed') },
                },
                updateMask: { fieldPaths: ['status'] },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              },
            ],
            idToken
          );
        }
      }

      if (commitRes.ok) {
        syncedToFirestore = true;
        const subIds = Array.isArray(body.subOrderIds)
          ? body.subOrderIds
              .map((s) => String(s || '').trim())
              .filter((s) => VALID_UID_REGEX.test(s))
              .slice(0, 10)
          : [];
        if (subIds.length > 0) {
          await firestoreRestCommit(
            subIds.map((subId) => ({
              update: {
                name: `${docBase}/sub_orders/${subId}`,
                fields: {
                  status: encodeFirestoreRestValue('completed'),
                },
              },
              updateMask: { fieldPaths: ['status'] },
              updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
            })),
            idToken
          ).catch(() => {});
        }
      } else {
        console.warn(
          `[orders-confirm-delivery] Firestore commit returned ${commitRes.status} for ${orderId}; persisted completion in server ledger.`
        );
      }

      const nextRecord: DeliveryOrderRecord = {
        ...(existingRec || {}),
        orderId,
        orderCode: orderCodeLabel,
        buyerId,
        resellerId,
        hasPartnerFactory,
        participantUids,
        customerDispatched: true,
        customerCompleted: true,
        completedAtMs: nowMs,
        completedByUid: actorUid,
        resellerShareReleaseStatus: nextReleaseStatus,
        resellerShareReleasedAtMs: nextReleasedAtMs,
        resellerShareReleasedByUid: nextReleasedByUid,
        submittedByUid: existingRec?.submittedByUid || actorUid,
        syncedToFirestore,
      };
      asaasLedger.deliveryByOrderId[orderId] = nextRecord;
      saveAsaasLedger();

      const notifyTargets = [resellerId, ...(hasPartnerFactory ? factoryIds : [])].filter(
        (u) => Boolean(u) && u !== actorUid
      );
      for (const targetUid of Array.from(new Set(notifyTargets))) {
        void dispatchPushToUser(
          targetUid,
          {
            type: 'new_message',
            senderId: actorUid,
            senderName: `Pedido ${orderCodeLabel}`,
            body: `Recebimento do pedido ${orderCodeLabel} confirmado pelo cliente!`,
            messageType: 'text',
            messageId: `delivery-confirmed-${orderId}-${nowMs}`,
          },
          { ttl: 3600, urgency: 'normal' },
          idToken
        ).catch(() => {});
      }

      res.json({
        ok: true,
        pendingRulesSync: !syncedToFirestore,
        orderId,
        orderCode: orderCodeLabel,
        customerDispatched: true,
        customerCompleted: true,
        completedAtMs: nowMs,
        completedByUid: actorUid,
        resellerShareReleaseStatus: nextReleaseStatus,
        resellerShareReleasedAtMs: nextReleasedAtMs,
        resellerShareReleasedByUid: nextReleasedByUid,
      });
    }
  );

  app.get(
    '/api/orders/delivery-overrides',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const actorEmail = (req.verifiedEmail || '').trim().toLowerCase();
      const isSupportAdmin =
        actorEmail === 'rafaelcabraldeoli@gmail.com' ||
        actorEmail === 'suporte.chatfi@gmail.com';
      const overrides = Object.values(asaasLedger.deliveryByOrderId)
        .filter((rec) => isSupportAdmin || rec.participantUids.includes(actorUid))
        .map((rec) => {
          const effBuyerId = rec.buyerId || rec.participantUids[0];
          const effResellerId =
            rec.resellerId || (rec.participantUids.length >= 2 ? rec.participantUids[1] : undefined);
          const isPartnerFactoryOnly =
            !isSupportAdmin && actorUid !== effBuyerId && actorUid !== effResellerId;
          const isBuyerOnly =
            !isSupportAdmin && actorUid === effBuyerId && actorUid !== effResellerId;

          if (isPartnerFactoryOnly) {
            return {
              orderId: rec.orderId,
              orderCode: rec.orderCode,
              factoryDeliveryMode: rec.factoryDeliveryMode,
              factoryDeliveryAddress: rec.factoryDeliveryAddress,
              factoryVolumeMarkingNote: rec.factoryVolumeMarkingNote,
              factoryDeliverySubmittedAtMs: rec.factoryDeliverySubmittedAtMs,
              factoryShippingReceiptNote: rec.factoryShippingReceiptNote,
              factoryShippingReceiptUrl: rec.factoryShippingReceiptUrl,
              factoryShippingDispatchedAtMs: rec.factoryShippingDispatchedAtMs,
              customerCompleted: rec.customerCompleted,
              completedAtMs: rec.completedAtMs,
              syncedToFirestore: rec.syncedToFirestore,
            };
          }

          if (isBuyerOnly && rec.hasPartnerFactory && rec.factoryDeliveryMode !== 'customer_address') {
            return {
              orderId: rec.orderId,
              orderCode: rec.orderCode,
              deliveryAddress: rec.deliveryAddress,
              volumeMarkingNote: rec.volumeMarkingNote,
              deliveryAddressSubmittedAtMs: rec.deliveryAddressSubmittedAtMs,
              factoryDeliveryMode: rec.factoryDeliveryMode,
              shippingReceiptNote: rec.shippingReceiptNote,
              shippingReceiptUrl: rec.shippingReceiptUrl,
              shippingDispatchedAtMs: rec.shippingDispatchedAtMs,
              customerDispatched: rec.customerDispatched,
              customerCompleted: rec.customerCompleted,
              completedAtMs: rec.completedAtMs,
              completedByUid: rec.completedByUid,
              resellerShareReleaseStatus: rec.resellerShareReleaseStatus,
              resellerShareReleasedAtMs: rec.resellerShareReleasedAtMs,
              resellerShareReleasedByUid: rec.resellerShareReleasedByUid,
              syncedToFirestore: rec.syncedToFirestore,
            };
          }

          return rec;
        });
      res.json({ ok: true, overrides });
    }
  );

  // 7c-reseller-shipping. Save/load Reseller's own receiving address, volume marking, and default routing preference
  app.get(
    '/api/reseller/shipping-profile',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const profileRec = asaasLedger.resellerShippingByUid[actorUid] || null;
      res.json({ ok: true, shippingProfile: profileRec });
    }
  );

  app.post(
    '/api/reseller/shipping-profile',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const body = (req.body || {}) as {
        address?: unknown;
        volumeNote?: unknown;
        defaultMode?: unknown;
      };
      const cleanAddress = String(body.address || '').trim().slice(0, 400);
      const cleanVolumeNote = String(body.volumeNote || '').trim().slice(0, 240);
      const defaultMode: 'reseller_address' | 'customer_address' =
        body.defaultMode === 'customer_address' ? 'customer_address' : 'reseller_address';

      if (defaultMode === 'reseller_address' && cleanAddress.length > 0 && cleanAddress.length < 8) {
        res.status(400).json({
          error: 'Informe o endereço completo do revendedor (mínimo 8 caracteres).',
        });
        return;
      }

      const record: ResellerShippingProfileRecord = {
        uid: actorUid,
        address: cleanAddress,
        volumeNote: cleanVolumeNote,
        defaultMode,
        updatedAtMs: Date.now(),
      };
      asaasLedger.resellerShippingByUid[actorUid] = record;
      saveAsaasLedger();
      res.json({ ok: true, shippingProfile: record });
    }
  );

  // 7d. Chat message deletions ("Apagar para mim" & "Apagar para todos") persisted cleanly on disk
  const chatDeletionsPath = path.join(os.tmpdir(), 'chatfi-chat-deletions.json');
  interface DeletedForAllRecord {
    chatId: string;
    messageId: string;
    senderId: string;
    deletedAtMs: number;
  }
  interface ChatDeletionsStore {
    deletedForMeByUid: Record<string, string[]>;
    deletedForAllByKey: Record<string, DeletedForAllRecord>;
  }
  const loadChatDeletionsStore = (): ChatDeletionsStore => {
    try {
      if (fs.existsSync(chatDeletionsPath)) {
        const raw = JSON.parse(fs.readFileSync(chatDeletionsPath, 'utf-8')) as Partial<ChatDeletionsStore>;
        return {
          deletedForMeByUid:
            raw && typeof raw.deletedForMeByUid === 'object' && raw.deletedForMeByUid
              ? raw.deletedForMeByUid
              : {},
          deletedForAllByKey:
            raw && typeof raw.deletedForAllByKey === 'object' && raw.deletedForAllByKey
              ? raw.deletedForAllByKey
              : {},
        };
      }
    } catch {
      // ignore corrupted store
    }
    return { deletedForMeByUid: {}, deletedForAllByKey: {} };
  };
  const chatDeletionsStore = loadChatDeletionsStore();
  const saveChatDeletionsStore = (): void => {
    try {
      fs.writeFileSync(chatDeletionsPath, JSON.stringify(chatDeletionsStore), { mode: 0o600 });
    } catch {
      // ignore disk write error
    }
  };
  const isChatParticipantId = (chatId: string, uid: string): boolean => {
    if (!chatId || !uid || !/^[a-zA-Z0-9_-]{3,260}$/.test(chatId)) return false;
    const parts = chatId.split('__');
    return parts.length === 2 && (parts[0] === uid || parts[1] === uid);
  };

  app.get(
    '/api/chats/deleted-state',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';
      const deletedForMeIds = Array.isArray(chatDeletionsStore.deletedForMeByUid[actorUid])
        ? chatDeletionsStore.deletedForMeByUid[actorUid]
        : [];
      const allRecords = Object.values(chatDeletionsStore.deletedForAllByKey);
      const groupChecks = new Map<string, boolean>();
      const deletedForAll = [] as typeof allRecords;
      for (const rec of allRecords) {
        if (isChatParticipantId(rec.chatId, actorUid)) {
          deletedForAll.push(rec);
        } else if (rec.chatId.startsWith('grp_')) {
          let allowed = groupChecks.get(rec.chatId);
          if (allowed === undefined) {
            const role = await getServerGroupRole(rec.chatId, actorUid, idToken);
            allowed = role.isMember;
            groupChecks.set(rec.chatId, allowed);
          }
          if (allowed) {
            deletedForAll.push(rec);
          }
        }
      }
      res.json({ ok: true, deletedForMeIds, deletedForAll });
    }
  );

  app.post(
    '/api/chats/delete-for-me',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const rawIds = Array.isArray((req.body as { messageIds?: unknown })?.messageIds)
        ? ((req.body as { messageIds: unknown[] }).messageIds as unknown[])
        : [];
      const cleanIds = rawIds
        .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id))
        .slice(0, 200);
      if (cleanIds.length === 0) {
        res.status(400).json({ error: 'Nenhuma mensagem válida informada.' });
        return;
      }
      const existing = new Set(chatDeletionsStore.deletedForMeByUid[actorUid] || []);
      for (const id of cleanIds) existing.add(id);
      chatDeletionsStore.deletedForMeByUid[actorUid] = Array.from(existing).slice(-5000);
      saveChatDeletionsStore();
      res.json({ ok: true, count: cleanIds.length });
    }
  );

  app.post(
    '/api/chats/delete-for-all',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';
      const body = (req.body || {}) as { chatId?: unknown; messageIds?: unknown };
      const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : '';
      const isGroup = chatId.startsWith('grp_');
      const groupRole = isGroup
        ? await getServerGroupRole(chatId, actorUid, idToken)
        : { isMember: false, isAdmin: false };
      if (!isGroup && !isChatParticipantId(chatId, actorUid)) {
        res.status(403).json({ error: 'Conversa inválida ou sem permissão.' });
        return;
      }
      if (isGroup && !groupRole.isMember) {
        res.status(403).json({ error: 'Você não participa deste grupo.' });
        return;
      }
      const rawIds = Array.isArray(body.messageIds) ? (body.messageIds as unknown[]) : [];
      const cleanIds = rawIds
        .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id))
        .slice(0, 100);
      if (cleanIds.length === 0) {
        res.status(400).json({ error: 'Nenhuma mensagem válida informada.' });
        return;
      }

      const deletedIds: string[] = [];
      const nowMs = Date.now();
      for (const messageId of cleanIds) {
        // Verify sender ownership (or group admin) against Firestore when message exists there
        if (idToken) {
          const msgCollection = isGroup
            ? `groups/${encodeURIComponent(chatId)}/messages`
            : `chats/${encodeURIComponent(chatId)}/messages`;
          const msgDoc = await firestoreRestGetDoc(
            msgCollection,
            messageId,
            idToken
          ).catch(() => null);
          if (msgDoc && String(msgDoc.senderId || '') !== actorUid && !(isGroup && groupRole.isAdmin)) {
            continue;
          }
        }
        const key = `${chatId}__${messageId}`;
        chatDeletionsStore.deletedForAllByKey[key] = {
          chatId,
          messageId,
          senderId: actorUid,
          deletedAtMs: nowMs,
        };
        deletedIds.push(messageId);
      }

      if (deletedIds.length === 0) {
        res.status(403).json({ error: 'Você só pode apagar para todos as mensagens que enviou.' });
        return;
      }

      saveChatDeletionsStore();
      res.json({ ok: true, deletedIds, deletedAtMs: nowMs });
    }
  );

  // 7e. Per-user Chat Organization Preferences endpoints (sanitizers & store loaded above)
  app.get(
    '/api/chats/preferences',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      await hydrateUserStateFromFirestore(actorUid, req.idToken || '', true);
      const existing = chatPrefsStore[actorUid] || sanitizeServerChatPrefs({});
      res.json({ ok: true, prefs: existing });
    }
  );

  app.put(
    '/api/chats/preferences',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const idToken = req.idToken || '';
      await hydrateUserStateFromFirestore(actorUid, idToken, false);
      const prevBlocked = new Set(chatPrefsStore[actorUid]?.blockedUids || []);
      const body = (req.body || {}) as { prefs?: unknown };
      const sanitized = sanitizeServerChatPrefs(body.prefs);
      const now = Date.now();
      sanitized.updatedAtMs = Math.max(sanitized.updatedAtMs || 0, now);
      for (const uid of sanitized.blockedUids) {
        if (!sanitized.blockedAtByUid[uid]) {
          sanitized.blockedAtByUid[uid] =
            chatPrefsStore[actorUid]?.blockedAtByUid?.[uid] || now;
        }
      }
      chatPrefsStore[actorUid] = sanitized;
      saveChatPrefsStore();
      await persistUserStateToFirestore(actorUid, idToken);

      // Push live presence & clear activity for all blocked, newly blocked, or unblocked peers
      const nextBlocked = new Set(sanitized.blockedUids);
      const peersToNotify = new Set<string>(sanitized.blockedUids);
      prevBlocked.forEach((uid) => {
        if (!nextBlocked.has(uid)) peersToNotify.add(uid);
      });
      const actorSocks = socketsByUid.get(actorUid);
      peersToNotify.forEach((peerUid) => {
        setChatActivityInMemory(actorUid, peerUid, 'idle');
        setChatActivityInMemory(peerUid, actorUid, 'idle');
        const peerSocks = socketsByUid.get(peerUid);
        peerSocks?.forEach((sock) => {
          sendWsJson(sock, {
            type: 'presence:update',
            entries: [toPublicPresence(actorUid, peerUid)],
          });
        });
        actorSocks?.forEach((sock) => {
          sendWsJson(sock, {
            type: 'presence:update',
            entries: [toPublicPresence(peerUid, actorUid)],
          });
        });
      });

      res.json({ ok: true, prefs: sanitized });
    }
  );

  // Stealth peer reachability check: returns { reachable, hidePresence } without ever exposing block state
  app.get(
    '/api/chats/peer-reachability',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const callerToken = req.idToken || '';
      const peerUid =
        typeof req.query.peerUid === 'string' ? req.query.peerUid.trim().slice(0, 128) : '';
      if (!peerUid || !VALID_UID_REGEX.test(peerUid)) {
        res.status(400).json({ ok: false, error: 'Destinatário inválido.' });
        return;
      }
      const blockedByRecipient = await isBlockedByPeerAsync(peerUid, actorUid, callerToken);
      const hidePresence = await shouldHidePresenceBetweenAsync(actorUid, peerUid, callerToken);
      res.json({
        ok: true,
        reachable: !blockedByRecipient,
        hidePresence,
      });
    }
  );

  // Ephemeral typing / recording audio / recording video HTTP fallback (0 Firestore writes)
  app.post(
    '/api/chat/activity',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actorUid = req.verifiedUid!;
      const body = (req.body || {}) as { targetUid?: unknown; activity?: unknown };
      const targetUid =
        typeof body.targetUid === 'string' ? body.targetUid.trim().slice(0, 128) : '';
      const rawActivity = String(body.activity || '').trim();
      const allowed = new Set<ServerChatActivityKind>([
        'idle',
        'typing',
        'recording_audio',
        'recording_video',
      ]);
      if (!targetUid || !VALID_UID_REGEX.test(targetUid) || !allowed.has(rawActivity as ServerChatActivityKind)) {
        res.status(400).json({ ok: false, error: 'Parâmetros inválidos.' });
        return;
      }
      if (await shouldHidePresenceBetweenAsync(actorUid, targetUid, req.idToken || '')) {
        res.json({ ok: true });
        return;
      }
      setChatActivityInMemory(actorUid, targetUid, rawActivity as ServerChatActivityKind);
      res.json({ ok: true });
    }
  );

  // Background 60s sweeper: expires unpaid Asaas charges older than 2 hours
  const sweepExpiredAsaasReservations = async (): Promise<void> => {
    const now = Date.now();
    let changed = false;
    for (const rec of Object.values(asaasLedger.chargesByOrderId)) {
      if (
        isAsaasPaidStatus(rec.asaasStatus) ||
        rec.mappedPaymentStatus === 'Quitado' ||
        rec.asaasStatus === 'DELETED' ||
        rec.asaasStatus === 'CANCELLED_EXPIRED' ||
        rec.asaasStatus === 'CANCELLED'
      ) {
        continue;
      }
      if (now - rec.createdAtMs < ORDER_RESERVATION_TTL_MS) continue;
      const cancelRes = await cancelAsaasPaymentIfPresent(rec.chargeId);
      if (cancelRes.alreadyPaid) {
        rec.asaasStatus = cancelRes.asaasStatus;
        rec.mappedPaymentStatus = 'Quitado';
        rec.confirmedAtMs = rec.confirmedAtMs || now;
        rec.updatedAtMs = now;
        changed = true;
        continue;
      }
      rec.asaasStatus = 'CANCELLED_EXPIRED';
      rec.updatedAtMs = now;
      changed = true;
      console.log(
        `[asaas-expiry] Charge ${rec.chargeId} for order ${rec.orderId} expired after 2h without payment.`
      );
    }
    if (changed) saveAsaasLedger();
  };

  setInterval(() => {
    void sweepExpiredAsaasReservations().catch((err) => {
      console.warn('[asaas-expiry] Sweeper error:', err);
    });
  }, 60_000);

  // Cleanup ephemeral server-side messaging/push state upon explicit owner account deletion
  app.delete(
    '/api/account/cleanup',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.verifiedUid!;
      try {
        delete subscriptionsByUid[uid];
        saveSubscriptions(subscriptionsByUid);
      } catch {
        // non-fatal
      }
      try {
        delete chatPrefsStore[uid];
        saveChatPrefsStore();
      } catch {
        // non-fatal
      }
      pendingRelayByRecipient.delete(uid);
      deliveryReceiptsBySender.delete(uid);
      activeChatByUid.delete(uid);
      try {
        scheduleSaveRelayQueue();
      } catch {
        // non-fatal
      }
      const userSocks = socketsByUid.get(uid);
      if (userSocks) {
        userSocks.forEach((sock) => {
          try {
            sock.close(4000, 'account_deleted');
          } catch {
            // ignore
          }
        });
        socketsByUid.delete(uid);
      }
      res.json({ ok: true });
    }
  );

  // Public unauthenticated standalone HTML5 LGPD Privacy Policy page
  app.get(
    ['/politica-de-privacidade', '/politica-de-privacidade/', '/privacidade', '/privacidade/'],
    (_req: Request, res: Response) => {
      const prodFile = path.resolve(__dirname, 'dist', 'politica-de-privacidade', 'index.html');
      const publicFile = path.resolve(__dirname, 'public', 'politica-de-privacidade', 'index.html');
      const targetFile = fs.existsSync(prodFile) ? prodFile : publicFile;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(targetFile);
    }
  );

  // Public unauthenticated Account Deletion instructions page (Google Play Console Data Safety link)
  app.get('/exclusao-de-conta', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Exclusão de Conta e Dados — ChatFi</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; background: #f8fafc; color: #0f172a; line-height: 1.6; }
    header { background: #0B5D27; color: #fff; padding: 24px 16px; }
    main { max-width: 780px; margin: 24px auto; padding: 0 16px 48px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }
    h1 { margin: 0 0 6px; font-size: 1.4rem; }
    h2 { margin-top: 24px; font-size: 1.05rem; color: #0B5D27; }
    a { color: #0E7A34; font-weight: 600; }
    .pill { display: inline-block; background: rgba(255,255,255,0.16); padding: 4px 10px; border-radius: 8px; font-size: 0.78rem; }
  </style>
</head>
<body>
  <header>
    <div style="max-width:780px;margin:0 auto;">
      <span class="pill">ChatFi · Segurança de Dados</span>
      <h1 style="margin-top:10px;">Como excluir sua conta e seus dados</h1>
      <p style="margin:0;font-size:0.9rem;opacity:0.92;">Solicitação imediata dentro do próprio aplicativo</p>
    </div>
  </header>
  <main>
    <div class="card">
      <h2>Passo a passo no aplicativo ChatFi</h2>
      <ol>
        <li>Abra o <strong>ChatFi</strong> com sua conta conectada.</li>
        <li>Acesse a aba <strong>Ajustes</strong> → <strong>Conta, Segurança e Privacidade</strong> → <strong>Privacidade e Termos de Uso</strong>.</li>
        <li>Toque em <strong>Excluir minha conta permanentemente</strong>, confirme a ciência e digite exatamente <code>EXCLUIR CONTA</code>.</li>
      </ol>
      <h2>O que é excluído imediatamente</h2>
      <ul>
        <li>Sua credencial de login, perfil público, diretório e índice de telefone/Linha Virtual;</li>
        <li>Seus dados cadastrais privados, agenda de contatos sincronizada, aparelhos conectados, assinatura de notificações e preferências locais;</li>
        <li>Sua vitrine e anúncios próprios (nunca excluídos automaticamente sem essa confirmação expressa).</li>
      </ul>
      <h2>O que pode ser mantido por obrigação legal ou antifraude</h2>
      <ul>
        <li>Histórico de pedidos pagos, notas fiscais/comprovantes de pagamento já concluídos para cumprimento legal entre comprador, revendedor e anunciante;</li>
        <li>Registros ativos de bloqueio comercial por má-fé na entrega (para impedir evasão de banimento comercial).</li>
      </ul>
      <p>Se não conseguir acessar sua conta, escreva para <a href="mailto:suporte.chatfi@gmail.com">suporte.chatfi@gmail.com</a> informando seu telefone ou Linha Virtual para atendimento pela equipe oficial.</p>
      <p style="margin-top:24px;"><a href="/">← Voltar para o ChatFi</a> · <a href="/privacidade">Política de Privacidade</a></p>
    </div>
  </main>
</body>
</html>`);
  });

  // Fallback for PWA Web Share Target if invoked before Service Worker intercepts POST /share-target
  app.all('/share-target', (_req: Request, res: Response) => {
    res.redirect(303, '/?shared=1');
  });

  const httpServer = http.createServer(app);

  // Attach real WebSocket relay & in-memory presence server on /ws/chatfi
  const chatWsServer = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  const cleanupSocketSubscriptions = (socket: WebSocket) => {
    const meta = socketMeta.get(socket);
    if (!meta) return;
    meta.subscribedPeers.forEach((targetUid) => {
      const set = subscribersByTargetUid.get(targetUid);
      if (set) {
        set.delete(socket);
        if (set.size === 0) subscribersByTargetUid.delete(targetUid);
      }
    });
    meta.subscribedPeers.clear();

    const userSockets = socketsByUid.get(meta.uid);
    if (userSockets) {
      userSockets.delete(socket);
      if (userSockets.size === 0) {
        socketsByUid.delete(meta.uid);
        activeChatByUid.delete(meta.uid);
        updateUserPresenceInMemory(meta.uid, {
          isOnline: false,
          lastSeenAt: Date.now(),
        });
        chatActivityByKey.forEach((rec) => {
          if (rec.actorUid === meta.uid) {
            setChatActivityInMemory(rec.actorUid, rec.targetUid, 'idle');
          }
        });
      }
    }
    socketMeta.delete(socket);
  };

  chatWsServer.on('connection', (socket) => {
    const authTimeout = setTimeout(() => {
      if (!socketMeta.has(socket) && socket.readyState === WebSocket.OPEN) {
        socket.close(4001, 'auth_timeout');
      }
    }, 10_000);

    socket.on('pong', () => {
      const meta = socketMeta.get(socket);
      if (meta) meta.isAlive = true;
    });

    socket.on('message', async (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString('utf-8')) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');
      const meta = socketMeta.get(socket);

      if (type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        if (!token) {
          socket.close(4002, 'missing_token');
          return;
        }
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          const uid = decoded.uid;
          clearTimeout(authTimeout);

          if (socket.readyState !== WebSocket.OPEN) return;

          // Replace previous meta if re-authenticating on same socket
          if (meta) cleanupSocketSubscriptions(socket);

          socketMeta.set(socket, {
            uid,
            token,
            subscribedPeers: new Set(),
            isAlive: true,
          });
          await hydrateUserStateFromFirestore(uid, token, false);
          let userSockets = socketsByUid.get(uid);
          if (!userSockets) {
            userSockets = new Set();
            socketsByUid.set(uid, userSockets);
          }
          userSockets.add(socket);

          const isOnlineNow = msg.isOnline !== false;
          const showOnlineStatus = msg.showOnlineStatus !== false;
          const showLastSeen = msg.showLastSeen !== false;
          updateUserPresenceInMemory(uid, {
            isOnline: isOnlineNow,
            lastSeenAt: Date.now(),
            showOnlineStatus,
            showLastSeen,
          });

          if (typeof msg.activePeerId === 'string' && msg.activePeerId.trim()) {
            activeChatByUid.set(uid, {
              peerId: msg.activePeerId.trim().slice(0, 128),
              updatedAt: Date.now(),
            });
          }

          sendWsJson(socket, { type: 'auth:ok', uid });

          // Deliver any currently active typing/recording statuses targeting this user
          const nowActMs = Date.now();
          chatActivityByKey.forEach((rec, key) => {
            if (rec.expiresAt <= nowActMs) {
              chatActivityByKey.delete(key);
              return;
            }
            if (rec.targetUid === uid) {
              sendWsJson(socket, {
                type: 'chat:activity',
                peerUid: rec.actorUid,
                chatId: rec.chatId,
                activity: rec.activity,
                updatedAt: rec.updatedAt,
              });
            }
          });

          // Push any pending offline messages queued while recipient was away
          const pending = pendingRelayByRecipient.get(uid);
          if (pending && pending.length > 0) {
            sendWsJson(socket, { type: 'chat:sync', envelopes: pending });
          }

          // Push any pending delivery receipts for messages sent while sender was offline
          const receipts = deliveryReceiptsBySender.get(uid);
          if (receipts && receipts.length > 0) {
            for (const r of receipts) {
              sendWsJson(socket, {
                type: 'chat:delivered',
                chatId: r.chatId,
                messageIds: r.messageIds,
              });
            }
          }
        } catch {
          socket.close(4003, 'invalid_token');
        }
        return;
      }

      if (!meta) return;
      meta.isAlive = true;

      if (type === 'presence:subscribe') {
        const uids = Array.isArray(msg.uids)
          ? (msg.uids as unknown[])
              .filter((u): u is string => typeof u === 'string' && VALID_UID_REGEX.test(u))
              .slice(0, 500)
          : [];
        // Hydrate uncached or stale peers (capped cleanly to avoid thundering herd) so blocks sync across restarts
        const nowHydrateMs = Date.now();
        const peersToHydrate = uids
          .filter(
            (targetUid) =>
              !chatPrefsStore[targetUid] ||
              nowHydrateMs - (firestoreHydratedAtByUid.get(targetUid) || 0) > 30_000
          )
          .slice(0, 40);
        if (peersToHydrate.length > 0 && meta.token) {
          await Promise.all(
            peersToHydrate.map((targetUid) => hydrateUserStateFromFirestore(targetUid, meta.token))
          );
        }
        const entries: Array<ReturnType<typeof toPublicPresence>> = [];
        for (const targetUid of uids) {
          if (!meta.subscribedPeers.has(targetUid)) {
            meta.subscribedPeers.add(targetUid);
            let subs = subscribersByTargetUid.get(targetUid);
            if (!subs) {
              subs = new Set();
              subscribersByTargetUid.set(targetUid, subs);
            }
            subs.add(socket);
          }
          entries.push(toPublicPresence(targetUid, meta.uid));
        }
        sendWsJson(socket, { type: 'presence:snapshot', entries });
        return;
      }

      if (type === 'presence:set') {
        updateUserPresenceInMemory(meta.uid, {
          isOnline: msg.isOnline !== false,
          lastSeenAt: Date.now(),
          ...(typeof msg.showOnlineStatus === 'boolean'
            ? { showOnlineStatus: msg.showOnlineStatus }
            : {}),
          ...(typeof msg.showLastSeen === 'boolean'
            ? { showLastSeen: msg.showLastSeen }
            : {}),
        });
        return;
      }

      if (type === 'chat:active') {
        const rawPeer =
          typeof msg.peerId === 'string' ? msg.peerId.trim().slice(0, 128) : '';
        if (rawPeer) {
          activeChatByUid.set(meta.uid, { peerId: rawPeer, updatedAt: Date.now() });
        } else {
          activeChatByUid.delete(meta.uid);
        }
        return;
      }

      if (type === 'chat:activity') {
        const targetUid =
          typeof msg.targetUid === 'string' ? msg.targetUid.trim().slice(0, 128) : '';
        const rawActivity = String(msg.activity || '').trim();
        if (
          rawActivity === 'idle' ||
          rawActivity === 'typing' ||
          rawActivity === 'recording_audio' ||
          rawActivity === 'recording_video'
        ) {
          if (!(await shouldHidePresenceBetweenAsync(meta.uid, targetUid, meta.token))) {
            setChatActivityInMemory(meta.uid, targetUid, rawActivity);
          }
        }
        return;
      }

      if (type === 'chat:send' && typeof msg.envelope === 'object' && msg.envelope !== null) {
        const env = sanitizeRelayEnvelope(
          meta.uid,
          msg.envelope as Record<string, unknown>
        );
        if (!env) return;
        setChatActivityInMemory(meta.uid, env.recipientId, 'idle');
        await relayAndDeliverChatMessage(env, meta.token, socket);
        sendWsJson(socket, {
          type: 'chat:sent',
          clientReqId: typeof msg.clientReqId === 'string' ? msg.clientReqId : undefined,
          id: env.id,
          chatId: env.chatId,
        });
        return;
      }

      if (type === 'chat:ack') {
        const messageIds = Array.isArray(msg.messageIds)
          ? (msg.messageIds as unknown[]).filter(
              (id): id is string => typeof id === 'string' && id.length > 0
            )
          : [];
        acknowledgeRelayedMessages(meta.uid, messageIds);
        return;
      }

      if (type === 'chat:receipt_ack') {
        const receiptIds = Array.isArray(msg.messageIds)
          ? new Set(
              (msg.messageIds as unknown[]).filter(
                (id): id is string => typeof id === 'string' && id.length > 0
              )
            )
          : new Set<string>();
        const existing = deliveryReceiptsBySender.get(meta.uid);
        if (existing && existing.length > 0 && receiptIds.size > 0) {
          const remaining = existing
            .map((batch) => ({
              ...batch,
              messageIds: batch.messageIds.filter((id) => !receiptIds.has(id)),
            }))
            .filter((batch) => batch.messageIds.length > 0);
          if (remaining.length > 0) {
            deliveryReceiptsBySender.set(meta.uid, remaining);
          } else {
            deliveryReceiptsBySender.delete(meta.uid);
          }
          scheduleSaveRelayQueue();
        }
        return;
      }

      if (type === 'media:origin_response') {
        const requestId = typeof msg.requestId === 'string' ? msg.requestId.trim() : '';
        const pending = requestId ? pendingOriginMediaRequests.get(requestId) : undefined;
        if (pending && pending.peerUid === meta.uid) {
          const isAvailable = Boolean(msg.available);
          if (isAvailable) {
            clearTimeout(pending.timer);
            pendingOriginMediaRequests.delete(requestId);
            pending.resolve({ available: true });
          } else {
            pending.remainingResponses = Math.max(0, pending.remainingResponses - 1);
            if (pending.remainingResponses === 0) {
              clearTimeout(pending.timer);
              pendingOriginMediaRequests.delete(requestId);
              pending.resolve({
                available: false,
                reason: typeof msg.reason === 'string' ? msg.reason : 'not_found',
              });
            }
          }
        }
      }
    });

    socket.on('close', () => {
      clearTimeout(authTimeout);
      cleanupSocketSubscriptions(socket);
    });
  });

  // Heartbeat keep-alive so disconnected mobile tabs drop promptly and update "last seen"
  setInterval(() => {
    chatWsServer.clients.forEach((socket) => {
      const meta = socketMeta.get(socket);
      if (!meta) return;
      if (!meta.isAlive) {
        socket.terminate();
        return;
      }
      meta.isAlive = false;
      try {
        socket.ping();
      } catch {
        // ignore
      }
    });
  }, 25_000);

  // Expire stale typing/recording statuses promptly
  setInterval(() => {
    if (chatActivityByKey.size === 0) return;
    const now = Date.now();
    chatActivityByKey.forEach((rec) => {
      if (rec.expiresAt <= now) {
        setChatActivityInMemory(rec.actorUid, rec.targetUid, 'idle');
      }
    });
  }, 4_000);

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname === '/ws/chatfi') {
        chatWsServer.handleUpgrade(request, socket, head, (ws) => {
          chatWsServer.emit('connection', ws, request);
        });
      }
    } catch {
      // Ignore malformed upgrade URLs
    }
  });

  // Mount Vite middleware in dev OR serve dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true as const,
        hmr: hmrDisabled ? false : true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const setNoCacheHeaders = (res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest' ||
            base === 'manifest.json'
          ) {
            setNoCacheHeaders(res);
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      setNoCacheHeaders(res);
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`ChatFi server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
