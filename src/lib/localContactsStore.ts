import type { Contact } from '../types/zapei';
import { formatPhoneDisplay, hashPhoneNumber, normalizePhoneDigits } from './phoneUtils';

const STORAGE_PREFIX = 'chatfi_local_phonebook_v1_';

function storageKey(uid: string): string {
  return `${STORAGE_PREFIX}${uid}`;
}

export function readLocalPhonebookContacts(uid: string): Contact[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Contact =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Contact).id === 'string' &&
        typeof (item as Contact).name === 'string' &&
        typeof (item as Contact).phone === 'string'
    );
  } catch {
    return [];
  }
}

export function writeLocalPhonebookContacts(uid: string, contacts: Contact[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(uid), JSON.stringify(contacts));
  } catch {
    // Ignore localStorage quota limits gracefully
  }
}

function getInitialsLocal(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export interface BatchMatchCandidate {
  uid: string;
  displayName: string;
  role: 'normal' | 'reseller' | 'manufacturer';
  hasStorefront: boolean;
  storefrontName: string;
  deliveryPolicy: { label: string };
  avatarColor: string;
}

/**
 * Saves an array of phonebook contacts locally (zero Firestore writes burned!)
 * and checks in bounded parallel batches who is already registered on ChatFi.
 */
export async function upsertLocalPhonebookBatch(params: {
  ownerId: string;
  entries: Array<{ name: string; phone: string }>;
  lookupPhone: (rawPhone: string) => Promise<BatchMatchCandidate | null>;
  onProgress?: (done: number, total: number) => void;
}): Promise<{ contacts: Contact[]; total: number; matched: number }> {
  const { ownerId, entries, lookupPhone, onProgress } = params;
  const existing = readLocalPhonebookContacts(ownerId);
  const byId = new Map<string, Contact>();
  for (const c of existing) {
    byId.set(c.id, c);
  }

  // Deduplicate incoming entries by normalized digits
  const uniqueEntries: Array<{ name: string; phone: string; norm: string }> = [];
  const seenNorm = new Set<string>();
  for (const entry of entries) {
    const cleanPhoneRaw = entry.phone.trim();
    const isVline = /^(CFI|ZAP)-/i.test(cleanPhoneRaw);
    const norm = isVline ? cleanPhoneRaw.toUpperCase() : normalizePhoneDigits(cleanPhoneRaw);
    if (!norm || (!isVline && norm.length < 8)) continue;
    if (seenNorm.has(norm)) continue;
    seenNorm.add(norm);
    uniqueEntries.push({
      name: entry.name.trim() || formatPhoneDisplay(cleanPhoneRaw),
      phone: isVline ? cleanPhoneRaw.toUpperCase() : formatPhoneDisplay(cleanPhoneRaw),
      norm,
    });
  }

  let matchedCount = 0;
  let completed = 0;
  const CONCURRENCY = 6;
  const queue = [...uniqueEntries];

  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      const phoneHash = await hashPhoneNumber(item.phone);
      const id = phoneHash ? `c_${phoneHash.slice(0, 24)}` : `c_loc_${item.norm}`;
      const prev = byId.get(id);

      let match: BatchMatchCandidate | null = null;
      try {
        match = await lookupPhone(item.phone);
      } catch {
        match = null;
      }

      const isOnChatFi = Boolean(match && match.uid !== ownerId);
      if (isOnChatFi) matchedCount += 1;

      const nextContact: Contact = {
        id,
        name: item.name.slice(0, 80),
        phone: item.phone.slice(0, 32),
        phoneHash: phoneHash || prev?.phoneHash || '',
        initials: getInitialsLocal(item.name),
        avatarBg: isOnChatFi ? match!.avatarColor || '#0E7A34' : prev?.avatarBg || '#64748B',
        onZapei: isOnChatFi,
        matchedUid: isOnChatFi ? match!.uid : undefined,
        role: isOnChatFi ? match!.role : 'normal',
        hasStorefront: isOnChatFi ? Boolean(match!.hasStorefront) : false,
        storefrontName: isOnChatFi ? match!.storefrontName || undefined : undefined,
        deliveryPolicyLabel: isOnChatFi ? match!.deliveryPolicy?.label || undefined : undefined,
        invited: prev?.invited ?? false,
      };
      byId.set(id, nextContact);

      completed += 1;
      onProgress?.(completed, uniqueEntries.length);
    }
  };

  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, uniqueEntries.length)) }, () =>
    worker()
  );
  await Promise.all(workers);

  const merged = Array.from(byId.values()).sort(
    (a, b) => Number(b.onZapei) - Number(a.onZapei) || a.name.localeCompare(b.name)
  );
  writeLocalPhonebookContacts(ownerId, merged);

  return {
    contacts: merged,
    total: uniqueEntries.length,
    matched: matchedCount,
  };
}

export function markLocalPhonebookContactInvited(uid: string, contactId: string): Contact[] {
  const existing = readLocalPhonebookContacts(uid);
  const updated = existing.map((c) => (c.id === contactId ? { ...c, invited: true } : c));
  writeLocalPhonebookContacts(uid, updated);
  return updated;
}

export function deleteLocalPhonebookContact(uid: string, contactId: string): Contact[] {
  const existing = readLocalPhonebookContacts(uid);
  const updated = existing.filter((c) => c.id !== contactId);
  writeLocalPhonebookContacts(uid, updated);
  return updated;
}

export function mergePhonebookContacts(remote: Contact[], local: Contact[]): Contact[] {
  const map = new Map<string, Contact>();
  for (const item of local) {
    map.set(item.id, item);
  }
  for (const item of remote) {
    const prev = map.get(item.id);
    map.set(item.id, {
      ...prev,
      ...item,
      onZapei: Boolean(item.onZapei || prev?.onZapei),
      matchedUid: item.matchedUid || prev?.matchedUid,
      invited: Boolean(item.invited || prev?.invited),
    });
  }
  return Array.from(map.values()).sort(
    (a, b) => Number(b.onZapei) - Number(a.onZapei) || a.name.localeCompare(b.name)
  );
}
