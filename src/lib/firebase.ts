import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPhoneNumber,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type Auth,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  getCachedDirectorySearch,
  getCachedStorefrontBundle,
  getCachedUserStorefront,
  getFreshMemoryDirectoryUser,
  invalidateStorefrontBundleCache,
  rememberDirectoryUsersInMemory,
  setCachedDirectorySearch,
  setCachedStorefrontBundle,
  setCachedUserStorefront,
  writeCachedDirectoryPeers,
  type StorefrontCatalogBundle,
} from './lightweightCache';
import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes,
  type FirebaseStorage,
} from 'firebase/storage';
import { triggerRemoteMessagePush } from './pushService';
import appletConfig from '../../firebase-applet-config.json';
import type {
  AdminUserAccount,
  CallSessionRecord,
  CategoryMargin,
  ChatMessage,
  ChatThreadSummary,
  CommercialBanRecord,
  CommercialMode,
  CommercialReview,
  ConnectedDevice,
  ConnectionApprovalStatus,
  Contact,
  DeliveryReport,
  DeliveryReportStatus,
  DeviceAuthRequest,
  DualPaymentRecord,
  FactoryConnection,
  FavoriteGrade,
  LogisticsType,
  MinimumDeliveryPolicy,
  BuyerReleaseOption,
  MixedOrder,
  OrderAgreementHistoryEntry,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductCategory,
  ProductColorVariant,
  ProductUnitType,
  ResellerReleasePreference,
  ResellerShareReleaseStatus,
  SubOrder,
  SubOrderLineItem,
  SubscriptionStatus,
  SupportTicket,
  SupportTicketReason,
  SupportTicketStatus,
  TargetCommercialRole,
  UserProfile,
} from '../types/zapei';
import { buildDefaultMarginsMap, cloneMarginsMap } from './categories';
import {
  adjustColorVariantsStock,
  normalizeColorKey,
  sanitizeProductColorVariants,
  sumColorVariantsStock,
} from './colorVariants';
import {
  isSupportAdminEmail,
  OFFICIAL_SUPPORT_EMAIL,
  OFFICIAL_SUPPORT_NAME,
  OFFICIAL_SUPPORT_VIRTUAL_LINE,
  resolveAdminLoginCandidates,
} from './supportConfig';
import { DEFAULT_STATUS_MESSAGE, sanitizeStatusMessage } from './presenceUtils';
import {
  generateRequestToken,
  generateSixDigitCode,
  generateVirtualLine,
  getOrCreateLocalDeviceInfo,
  hashCpfSha256,
  hasRealCarrierPhoneNumber,
  isValidCpf,
  isVirtualLinePrefix,
  maskEmailForDisplay,
  type LocalDeviceInfo,
} from './cpfAndDeviceUtils';
import { DEFAULT_FAVORITE_GRADES, getInitials } from './gradeParser';
import {
  appendAgreementHistory,
  createAgreementHistoryEntry,
  getBuyerReleaseOptionMeta,
  getResellerReleaseOptionMeta,
} from './orderAgreement';
import {
  fitProductPhotosToDocBudget,
  formatPhoneDisplay,
  hashPhoneNumber,
} from './phoneUtils';
import { evaluateSubscriptionCycle } from './subscriptionPlanUtils';

export const firebaseConfig = {
  apiKey: appletConfig.apiKey || '',
  authDomain: appletConfig.authDomain || '',
  projectId: appletConfig.projectId || '',
  storageBucket: appletConfig.storageBucket || '',
  messagingSenderId: appletConfig.messagingSenderId || '',
  appId: appletConfig.appId || '',
  firestoreDatabaseId: appletConfig.firestoreDatabaseId || '(default)',
};

const app: FirebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

function initPersistentFirestore(firebaseApp: FirebaseApp): Firestore {
  try {
    return initializeFirestore(
      firebaseApp,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    // Fallback if Firestore was already initialized or IndexedDB is unavailable (e.g., private browsing)
    return getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
  }
}

export const auth: Auth = getAuth(app);
export const db: Firestore = initPersistentFirestore(app);
export const storage: FirebaseStorage = getStorage(app);
storage.maxUploadRetryTime = 8000;
storage.maxOperationRetryTime = 8000;

function isMissingIndexError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg =
    error instanceof Error ? error.message.toLowerCase() : String(error || '').toLowerCase();
  return code.includes('failed-precondition') || msg.includes('requires an index');
}

function subscribeWithIndexFallback(
  primaryQuery: Query<DocumentData>,
  fallbackQuery: Query<DocumentData>,
  onSnap: (snap: QuerySnapshot<DocumentData>) => void,
  onFatalError: (error: unknown) => void,
  options?: { includeMetadataChanges?: boolean }
): () => void {
  let activeUnsub: (() => void) | null = null;
  let cancelled = false;
  let switchedToFallback = false;
  const includeMeta = Boolean(options?.includeMetadataChanges);

  const attach = (
    targetQuery: Query<DocumentData>,
    onError: (error: unknown) => void
  ): (() => void) =>
    includeMeta
      ? onSnapshot(targetQuery, { includeMetadataChanges: true }, (snap) => onSnap(snap), onError)
      : onSnapshot(targetQuery, (snap) => onSnap(snap), onError);

  activeUnsub = attach(primaryQuery, (error) => {
    if (cancelled) return;
    if (!switchedToFallback && isMissingIndexError(error)) {
      switchedToFallback = true;
      try {
        activeUnsub?.();
      } catch {
        // ignore
      }
      activeUnsub = attach(fallbackQuery, onFatalError);
      return;
    }
    onFatalError(error);
  });

  return () => {
    cancelled = true;
    activeUnsub?.();
  };
}

async function getDocsWithIndexFallback(
  primaryQuery: Query<DocumentData>,
  fallbackQuery: Query<DocumentData>
): Promise<QuerySnapshot<DocumentData>> {
  try {
    return await getDocs(primaryQuery);
  } catch (error) {
    if (isMissingIndexError(error)) {
      return await getDocs(fallbackQuery);
    }
    throw error;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatUserFacingFirestoreError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      const inner = String(parsed.error || '').toLowerCase();
      if (inner.includes('permission') || inner.includes('insufficient')) {
        return 'Não foi possível concluir a validação de permissões agora. Atualize a página ou tente novamente em instantes.';
      }
      if (inner.includes('offline') || inner.includes('unavailable') || inner.includes('network')) {
        return 'Sem conexão estável com o servidor. Verifique sua internet e tente novamente.';
      }
      return fallback;
    } catch {
      // fall through
    }
  }
  const lower = raw.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
    return 'Não foi possível concluir a validação de permissões agora. Tente novamente em instantes.';
  }
  return raw || fallback;
}

export async function testFirestoreConnection(): Promise<'connected' | 'offline'> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'offline';
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return 'connected';
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      return 'offline';
    }
    return 'connected';
  }
}

void testFirestoreConnection();

export async function signInWithGoogleFirebase(): Promise<User> {
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

let activeRecaptchaVerifier: RecaptchaVerifier | null = null;
let activeRecaptchaHost: HTMLDivElement | null = null;

export function clearPhoneRecaptcha(containerId = 'zapei-recaptcha-container'): void {
  if (activeRecaptchaVerifier) {
    try {
      activeRecaptchaVerifier.clear();
    } catch {
      // verifier already cleared
    }
    activeRecaptchaVerifier = null;
  }

  if (activeRecaptchaHost) {
    try {
      activeRecaptchaHost.remove();
    } catch {
      // already detached
    }
    activeRecaptchaHost = null;
  }

  if (typeof document !== 'undefined') {
    const wrapper = document.getElementById(containerId);
    if (wrapper) {
      wrapper.replaceChildren();
    }
  }
}

export async function sendWhatsAppStyleSmsCode(
  e164Phone: string,
  recaptchaContainerId: string,
  options?: { recaptchaSize?: 'invisible' | 'normal' }
): Promise<ConfirmationResult> {
  const recaptchaSize = options?.recaptchaSize === 'normal' ? 'normal' : 'invisible';
  clearPhoneRecaptcha(recaptchaContainerId);
  auth.languageCode = 'pt-BR';

  let wrapper = document.getElementById(recaptchaContainerId);
  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.id = recaptchaContainerId;
    document.body.appendChild(wrapper);
  }
  wrapper.replaceChildren();

  const freshHost = document.createElement('div');
  freshHost.id = `zapei-recaptcha-host-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  wrapper.appendChild(freshHost);
  activeRecaptchaHost = freshHost;

  const verifier = new RecaptchaVerifier(auth, freshHost, {
    size: recaptchaSize,
    'expired-callback': () => {
      clearPhoneRecaptcha(recaptchaContainerId);
    },
    'error-callback': () => {
      clearPhoneRecaptcha(recaptchaContainerId);
    },
  });
  activeRecaptchaVerifier = verifier;

  const timeoutMs = recaptchaSize === 'normal' ? 90_000 : 35_000;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  try {
    await verifier.render();
    const result = await Promise.race<ConfirmationResult>([
      signInWithPhoneNumber(auth, e164Phone, verifier),
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => {
          const timeoutErr = new Error(
            'A verificação de segurança demorou demais para responder. Tente novamente ou use a verificação manual (reCAPTCHA).'
          ) as Error & { code?: string };
          timeoutErr.code = 'auth/captcha-check-failed';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
    return result;
  } catch (error) {
    clearPhoneRecaptcha(recaptchaContainerId);
    throw error;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

export async function verifyWhatsAppStyleSmsCode(
  confirmationResult: ConfirmationResult,
  smsCode: string
): Promise<User> {
  const credential = await confirmationResult.confirm(smsCode);
  clearPhoneRecaptcha();
  return credential.user;
}

export async function signOutFirebase(): Promise<void> {
  clearPhoneRecaptcha();
  await signOut(auth);
}

export function subscribeFirebaseAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

function formatTimestampClock(ts: Timestamp | undefined): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  const d = ts.toDate();
  return `${d.getHours().toString().padStart(2, '0')}:${d
    .getMinutes()
    .toString()
    .padStart(2, '0')}`;
}

function formatTimestampShort(ts: Timestamp | undefined): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  const d = ts.toDate();
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return `${d.getHours().toString().padStart(2, '0')}:${d
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;
  }
  return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1)
    .toString()
    .padStart(2, '0')}`;
}

function timestampToMs(ts: Timestamp | undefined): number {
  if (!ts || typeof ts.toMillis !== 'function') return 0;
  return ts.toMillis();
}

export function getDeterministicChatId(uid1: string, uid2: string): string {
  return [uid1, uid2].sort().join('__');
}

export const DEFAULT_CATEGORY_MARGINS: Record<string, CategoryMargin> = buildDefaultMarginsMap();

// --- USER PROFILE & PHONE / VIRTUAL LINE HASH INDEX ---

export async function computeContactLookupHash(rawIdentifier: string): Promise<string> {
  const trimmed = rawIdentifier.trim().toUpperCase();
  if (isVirtualLinePrefix(trimmed)) {
    const data = new TextEncoder().encode(`zapei-vline-v1:${trimmed}`);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return hashPhoneNumber(rawIdentifier);
}

export async function registerOrUpdateUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  virtualLine?: string;
  authMethod?: 'phone' | 'cpf';
  cpfHash?: string;
  cpfVerified?: boolean;
  statusMessage?: string;
  avatarColor?: string;
  avatarUrl?: string;
  commercialMode?: CommercialMode;
  manufacturerActivated?: boolean;
  resellerActivated?: boolean;
  storefrontName?: string;
  storefrontPrivacy?: 'open' | 'approved';
  factoryName?: string;
  asaasWalletId?: string;
  anchorDiscountPercent?: number;
  factoryPolicy?: MinimumDeliveryPolicy;
  subscriptionStatus?: SubscriptionStatus;
  trialEndsAt?: number;
  subscriptionEndsAt?: number;
  lastPlanPaymentAt?: number;
  favoriteGrades?: FavoriteGrade[];
  showOnlineStatus?: boolean;
  showLastSeen?: boolean;
  primaryDevice?: LocalDeviceInfo;
  resellerReleasePreference?: ResellerReleasePreference;
  resellerReleaseNote?: string;
  defaultCarrierDeadlineDays?: number;
  deliveryAddress?: string;
}): Promise<{ isNewProfile: boolean }> {
  const userRef = doc(db, 'users', params.uid);
  let existingUser = await getDoc(userRef);
  if (!existingUser.exists()) {
    existingUser = await getDocFromServer(userRef).catch(() => existingUser);
  }
  const isNewProfile = !existingUser.exists();
  const existingPubData = existingUser.exists()
    ? (existingUser.data() as Record<string, unknown>)
    : null;

  const privateRef = doc(db, 'users', params.uid, 'private', 'info');
  let existingPrivate = await getDoc(privateRef);
  if (!existingPrivate.exists()) {
    existingPrivate = await getDocFromServer(privateRef).catch(() => existingPrivate);
  }
  const existingPrivData = existingPrivate.exists()
    ? (existingPrivate.data() as Record<string, unknown>)
    : null;

  const resolvedVirtualLine =
    params.virtualLine ||
    (existingPubData?.virtualLine ? String(existingPubData.virtualLine) : '') ||
    (existingPrivData?.virtualLine ? String(existingPrivData.virtualLine) : '');
  const resolvedAuthMethod: 'phone' | 'cpf' =
    params.authMethod ||
    (existingPubData?.authMethod === 'cpf' || existingPrivData?.authMethod === 'cpf'
      ? 'cpf'
      : 'phone');
  const resolvedCpfHash =
    params.cpfHash ||
    (existingPrivData?.cpfHash ? String(existingPrivData.cpfHash) : '');
  const resolvedCpfVerified =
    Boolean(params.cpfVerified) ||
    Boolean(existingPubData?.cpfVerified) ||
    resolvedCpfHash.length === 64;

  const rawIdentifier =
    params.phone.trim() ||
    (existingPrivData?.phone ? String(existingPrivData.phone).trim() : '') ||
    resolvedVirtualLine;
  const isVirtualLineValue = isVirtualLinePrefix(rawIdentifier);
  const cleanPhone = isVirtualLineValue
    ? rawIdentifier.toUpperCase()
    : formatPhoneDisplay(rawIdentifier);
  const phoneHash = await computeContactLookupHash(cleanPhone);

  const safeDisplayName = params.displayName.trim() || 'Usuário ChatFi';
  const existingBanned = Boolean(existingPubData?.commercialBanned);
  const initials = getInitials(safeDisplayName);

  // Storefront protection: NEVER reset or wipe existing commercial/storefront fields
  // when logging in on another device, self-healing a profile, or updating personal fields.
  const existingMode: CommercialMode =
    existingPubData?.commercialMode === 'manufacturer' ||
    existingPubData?.commercialMode === 'reseller' ||
    existingPubData?.commercialMode === 'buyer'
      ? (existingPubData.commercialMode as CommercialMode)
      : 'buyer';
  const requestedMode = params.commercialMode ?? existingMode;
  const mode: CommercialMode = existingBanned
    ? 'buyer'
    : requestedMode !== 'buyer' && !resolvedCpfVerified
      ? 'buyer'
      : requestedMode;

  const existingSubStatus: SubscriptionStatus =
    existingPubData?.subscriptionStatus === 'trial' ||
    existingPubData?.subscriptionStatus === 'active' ||
    existingPubData?.subscriptionStatus === 'expired' ||
    existingPubData?.subscriptionStatus === 'free'
      ? (existingPubData.subscriptionStatus as SubscriptionStatus)
      : 'free';
  const existingTrialEndsAt = Number(existingPubData?.trialEndsAt ?? 0) || 0;
  const existingSubscriptionEndsAt = Number(existingPubData?.subscriptionEndsAt ?? 0) || 0;
  const existingLastPlanPaymentAt = Number(existingPubData?.lastPlanPaymentAt ?? 0) || 0;

  // Security guard: client-side profile updates can NEVER activate a paid plan ('active')
  // or re-grant a second free trial. Paid activation/renewal happens exclusively via
  // server-verified Asaas confirmation (/api/subscriptions/asaas/verify) or Admin Control Center.
  const canGrantInitialFreeTrial =
    existingSubStatus === 'free' &&
    existingTrialEndsAt === 0 &&
    existingSubscriptionEndsAt === 0;
  let subStatus: SubscriptionStatus = existingSubStatus;
  if (params.subscriptionStatus === 'trial' && canGrantInitialFreeTrial) {
    subStatus = 'trial';
  } else if (params.subscriptionStatus === 'expired' && existingSubStatus !== 'free') {
    subStatus = 'expired';
  }

  const resolvedManufacturerActivated =
    params.manufacturerActivated !== undefined
      ? Boolean(params.manufacturerActivated)
      : Boolean(existingPubData?.manufacturerActivated);
  const resolvedResellerActivated =
    params.resellerActivated !== undefined
      ? Boolean(params.resellerActivated)
      : Boolean(existingPubData?.resellerActivated);

  const hasStorefront =
    !existingBanned &&
    (mode === 'manufacturer' || mode === 'reseller') &&
    subStatus !== 'expired';

  const existingDeliveryType =
    existingPubData?.deliveryPolicyType === 'boxes' ||
    existingPubData?.deliveryPolicyType === 'pieces' ||
    existingPubData?.deliveryPolicyType === 'amount'
      ? (existingPubData.deliveryPolicyType as MinimumDeliveryPolicy['type'])
      : 'pieces';
  const policy: MinimumDeliveryPolicy =
    params.factoryPolicy ??
    (existingPubData
      ? {
          type: existingDeliveryType,
          value: Math.max(0, Number(existingPubData.deliveryPolicyValue ?? 1) || 0),
          allowCounterPickup: Boolean(existingPubData.deliveryPolicyPickup),
          label: existingPubData.deliveryPolicyLabel
            ? String(existingPubData.deliveryPolicyLabel)
            : '',
        }
      : {
          type: 'pieces',
          value: 1,
          allowCounterPickup: false,
          label: '',
        });

  const resolvedStorefrontNameValue = (
    params.storefrontName !== undefined
      ? params.storefrontName
      : existingPubData?.storefrontName !== undefined
        ? String(existingPubData.storefrontName)
        : `Vitrine ${safeDisplayName}`
  ).slice(0, 80);
  const resolvedStorefrontPrivacyValue: 'open' | 'approved' =
    params.storefrontPrivacy ??
    (existingPubData?.storefrontPrivacy === 'approved' ? 'approved' : 'open');
  const resolvedFactoryNameValue = (
    params.factoryName !== undefined
      ? params.factoryName
      : existingPubData?.factoryName
        ? String(existingPubData.factoryName)
        : safeDisplayName
  ).slice(0, 80);
  const maxAllowedTrialEndMs = Date.now() + 31 * 24 * 60 * 60 * 1000;
  const resolvedTrialEndsAt =
    subStatus === 'trial' && canGrantInitialFreeTrial && params.trialEndsAt !== undefined
      ? Math.min(maxAllowedTrialEndMs, Math.max(0, Math.floor(params.trialEndsAt)))
      : existingTrialEndsAt;
  const resolvedSubscriptionEndsAt = existingSubscriptionEndsAt;
  const resolvedLastPlanPaymentAt = existingLastPlanPaymentAt;
  const resolvedAvatarColor = (
    params.avatarColor ??
    (existingPubData?.avatarColor ? String(existingPubData.avatarColor) : '#0E7A34')
  ).slice(0, 20);
  const resolvedAvatarUrl = (
    params.avatarUrl !== undefined
      ? params.avatarUrl
      : existingPubData?.avatarUrl
        ? String(existingPubData.avatarUrl)
        : ''
  ).slice(0, 450000);

  const resolvedShowOnline =
    params.showOnlineStatus ??
    (existingPubData?.showOnlineStatus !== undefined
      ? Boolean(existingPubData.showOnlineStatus)
      : true);
  const resolvedShowLastSeen =
    params.showLastSeen ??
    (existingPubData?.showLastSeen !== undefined
      ? Boolean(existingPubData.showLastSeen)
      : true);
  const cleanStatusMessage = sanitizeStatusMessage(
    params.statusMessage ?? (existingPubData?.statusMessage ? String(existingPubData.statusMessage) : '')
  ).slice(0, 160);
  const resolvedWalletId = (
    params.asaasWalletId !== undefined
      ? params.asaasWalletId
      : existingPubData?.asaasWalletId
        ? String(existingPubData.asaasWalletId)
        : ''
  )
    .trim()
    .slice(0, 128);
  const resolvedAnchorDiscount = Math.min(
    80,
    Math.max(
      0,
      Math.round(
        params.anchorDiscountPercent !== undefined
          ? params.anchorDiscountPercent
          : Number(existingPubData?.anchorDiscountPercent ?? 0) || 0
      )
    )
  );
  const nowMs = Date.now();

  const publicData: Record<string, unknown> = {
    uid: params.uid,
    displayName: safeDisplayName.slice(0, 80),
    initials,
    statusMessage: cleanStatusMessage,
    avatarColor: resolvedAvatarColor,
    avatarUrl: resolvedAvatarUrl,
    commercialMode: mode,
    manufacturerActivated: resolvedManufacturerActivated,
    resellerActivated: resolvedResellerActivated,
    hasStorefront,
    storefrontName: resolvedStorefrontNameValue,
    storefrontPrivacy: resolvedStorefrontPrivacyValue,
    factoryName: resolvedFactoryNameValue,
    asaasWalletId: resolvedWalletId,
    anchorDiscountPercent: resolvedAnchorDiscount,
    deliveryPolicyType: policy.type,
    deliveryPolicyValue: policy.value,
    deliveryPolicyPickup: policy.allowCounterPickup,
    deliveryPolicyLabel: policy.label.slice(0, 160),
    subscriptionStatus: subStatus,
    ...(isNewProfile || resolvedTrialEndsAt > 0 || (existingPubData && 'trialEndsAt' in existingPubData)
      ? { trialEndsAt: resolvedTrialEndsAt }
      : {}),
    ...(isNewProfile || resolvedSubscriptionEndsAt > 0 || (existingPubData && 'subscriptionEndsAt' in existingPubData)
      ? { subscriptionEndsAt: resolvedSubscriptionEndsAt }
      : {}),
    ...(isNewProfile || resolvedLastPlanPaymentAt > 0 || (existingPubData && 'lastPlanPaymentAt' in existingPubData)
      ? { lastPlanPaymentAt: resolvedLastPlanPaymentAt }
      : {}),
    authMethod: resolvedAuthMethod,
    showOnlineStatus: resolvedShowOnline,
    showLastSeen: resolvedShowLastSeen,
    isOnline: resolvedShowOnline,
    lastSeenAt: resolvedShowLastSeen ? nowMs : 0,
    updatedAt: serverTimestamp(),
  };
  const resolvedReleasePref =
    params.resellerReleasePreference !== undefined
      ? params.resellerReleasePreference
      : existingPubData?.resellerReleasePreference === 'after_account_release' ||
          existingPubData?.resellerReleasePreference === 'upon_carrier_receipt' ||
          existingPubData?.resellerReleasePreference === 'after_delivery_confirmation'
        ? (existingPubData.resellerReleasePreference as ResellerReleasePreference)
        : undefined;
  const resolvedReleaseNote =
    params.resellerReleaseNote !== undefined
      ? params.resellerReleaseNote.trim().slice(0, 240)
      : existingPubData?.resellerReleaseNote
        ? String(existingPubData.resellerReleaseNote).slice(0, 240)
        : '';
  const resolvedCarrierDays =
    params.defaultCarrierDeadlineDays !== undefined
      ? Math.min(180, Math.max(1, Math.round(params.defaultCarrierDeadlineDays)))
      : typeof existingPubData?.defaultCarrierDeadlineDays === 'number' &&
          existingPubData.defaultCarrierDeadlineDays >= 1
        ? Math.min(180, Math.max(1, Math.round(existingPubData.defaultCarrierDeadlineDays)))
        : undefined;

  if (resolvedReleasePref) {
    publicData.resellerReleasePreference = resolvedReleasePref;
  }
  if (params.resellerReleaseNote !== undefined || resolvedReleaseNote) {
    publicData.resellerReleaseNote = resolvedReleaseNote;
  }
  if (typeof resolvedCarrierDays === 'number' && resolvedCarrierDays >= 1) {
    publicData.defaultCarrierDeadlineDays = resolvedCarrierDays;
  }

  if (resolvedCpfVerified) {
    publicData.cpfVerified = true;
  }
  if (resolvedVirtualLine) {
    publicData.virtualLine = resolvedVirtualLine.slice(0, 24);
  }
  if (existingBanned) {
    publicData.commercialBanned = true;
  }

  if (isNewProfile && params.primaryDevice) {
    await registerPrimaryDeviceForAccount(params.uid, params.primaryDevice);
  }

  try {
    if (existingUser.exists()) {
      await updateDoc(userRef, publicData);
    } else {
      try {
        await setDoc(userRef, {
          ...publicData,
          createdAt: serverTimestamp(),
        });
      } catch (setErr) {
        if (getErrorCodeString(setErr) === 'permission-denied') {
          await updateDoc(userRef, publicData);
        } else {
          throw setErr;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }

  const resolvedFavoriteGrades =
    params.favoriteGrades ??
    (Array.isArray(existingPrivData?.favoriteGrades)
      ? (existingPrivData.favoriteGrades as FavoriteGrade[])
      : DEFAULT_FAVORITE_GRADES);
  const privateData: Record<string, unknown> = {
    ownerId: params.uid,
    phone: cleanPhone.slice(0, 32),
    phoneHash,
    authMethod: resolvedAuthMethod,
    email: params.email.slice(0, 120),
    favoriteGrades: resolvedFavoriteGrades,
    updatedAt: serverTimestamp(),
  };
  const resolvedPrivDeliveryAddress = (
    params.deliveryAddress !== undefined
      ? params.deliveryAddress
      : existingPrivData?.deliveryAddress
        ? String(existingPrivData.deliveryAddress)
        : ''
  )
    .trim()
    .slice(0, 300);
  if (params.deliveryAddress !== undefined || resolvedPrivDeliveryAddress) {
    privateData.deliveryAddress = resolvedPrivDeliveryAddress;
  }
  if (resolvedVirtualLine) {
    privateData.virtualLine = resolvedVirtualLine.slice(0, 24);
  }
  if (resolvedCpfHash && resolvedCpfHash.length === 64) {
    privateData.cpfHash = resolvedCpfHash;
  }

  try {
    if (existingPrivate.exists()) {
      await updateDoc(privateRef, privateData);
    } else {
      try {
        await setDoc(privateRef, { ...privateData, createdAt: serverTimestamp() });
      } catch (setErr) {
        if (getErrorCodeString(setErr) === 'permission-denied') {
          await updateDoc(privateRef, privateData);
        } else {
          throw setErr;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}/private/info`);
  }

  // Sync non-PII SHA-256 identity hashes for cross-identifier compliance enforcement
  void syncCommercialIdentityHashes({
    uid: params.uid,
    cpfHash: resolvedCpfHash || undefined,
    phoneHash,
    virtualLine: resolvedVirtualLine || undefined,
  });

  const indexRole: 'normal' | 'reseller' | 'manufacturer' =
    existingBanned
      ? 'normal'
      : mode === 'manufacturer'
        ? 'manufacturer'
        : mode === 'reseller'
          ? 'reseller'
          : 'normal';
  const resolvedStorefrontName = (
    mode === 'manufacturer' ? resolvedFactoryNameValue : resolvedStorefrontNameValue
  ).slice(0, 80);

  const existingRatingAvg = Number(existingPubData?.ratingAverage ?? 0) || 0;
  const existingRatingCnt = Math.max(0, Math.round(Number(existingPubData?.ratingCount ?? 0) || 0));

  const upsertPhoneIndexDoc = async (hashKey: string) => {
    if (!hashKey) return;
    const indexRef = doc(db, 'phone_index', hashKey);
    const indexPayload: Record<string, unknown> = {
      ownerId: params.uid,
      displayName: safeDisplayName.slice(0, 80),
      initials,
      avatarColor: (params.avatarColor ?? '#0E7A34').slice(0, 20),
      avatarUrl: (params.avatarUrl ?? '').slice(0, 450000),
      role: indexRole,
      hasStorefront,
      storefrontName: resolvedStorefrontName,
      deliveryPolicyType: policy.type,
      deliveryPolicyValue: policy.value,
      deliveryPolicyPickup: policy.allowCounterPickup,
      deliveryPolicyLabel: policy.label.slice(0, 160),
      updatedAt: serverTimestamp(),
    };
    if (existingRatingCnt > 0 || existingRatingAvg > 0) {
      indexPayload.ratingAverage = existingRatingAvg;
      indexPayload.ratingCount = existingRatingCnt;
    }
    if (existingBanned) {
      indexPayload.commercialBanned = true;
    }

    try {
      let existingIndex = await getDoc(indexRef).catch(() => null);
      if (!existingIndex?.exists()) {
        existingIndex = await getDocFromServer(indexRef).catch(() => existingIndex);
      }

      if (!existingIndex?.exists()) {
        await setDoc(indexRef, indexPayload);
        return;
      }

      const existingOwnerId = String(existingIndex.data()?.ownerId || '');
      if (existingOwnerId && existingOwnerId !== params.uid) {
        // Stale or conflicting phone_index owned by another UID: never block profile or commercial activation
        console.warn(`phone_index/${hashKey} belongs to another UID (${existingOwnerId}); skipping overwrite.`);
        return;
      }

      const updateFields: Record<string, unknown> = { ...indexPayload };
      delete updateFields.ownerId;
      try {
        await updateDoc(indexRef, updateFields);
      } catch (updateErr) {
        if (getErrorCodeString(updateErr) === 'permission-denied') {
          // Heal legacy phone_index docs containing deprecated fields by recreating cleanly as owner
          await deleteDoc(indexRef).catch(() => {});
          await setDoc(indexRef, indexPayload);
        } else {
          throw updateErr;
        }
      }
    } catch (error) {
      // Secondary discovery index must never crash commercial activation or profile updates
      console.warn(`Non-fatal phone_index sync warning (${hashKey}):`, error);
    }
  };

  if (phoneHash) {
    await upsertPhoneIndexDoc(phoneHash);
  }

  // Also index Virtual Line hash if user has both a phone and a virtualLine
  if (resolvedVirtualLine && cleanPhone !== resolvedVirtualLine) {
    const vlineHash = await computeContactLookupHash(resolvedVirtualLine);
    if (vlineHash && vlineHash !== phoneHash) {
      await upsertPhoneIndexDoc(vlineHash);
    }
  }

  const directoryRef = doc(db, 'public_directory', params.uid);
  let existingDir = await getDoc(directoryRef).catch(() => null);
  if (!existingDir?.exists()) {
    existingDir = await getDocFromServer(directoryRef).catch(() => existingDir);
  }
  const existingDirData = existingDir?.exists()
    ? (existingDir.data() as Record<string, unknown>)
    : null;
  const dirBanned = existingBanned || Boolean(existingDirData?.commercialBanned);

  const directoryPayload: Record<string, unknown> = {
    uid: params.uid,
    displayName: safeDisplayName.slice(0, 80),
    displayNameLower: safeDisplayName.toLowerCase().slice(0, 80),
    initials,
    statusMessage: cleanStatusMessage,
    avatarColor: (params.avatarColor ?? '#0E7A34').slice(0, 20),
    avatarUrl: (params.avatarUrl ?? '').slice(0, 450000),
    role: dirBanned ? 'normal' : indexRole,
    hasStorefront: dirBanned ? false : hasStorefront,
    storefrontName: resolvedStorefrontName,
    deliveryPolicyLabel: policy.label.slice(0, 160),
    isDiscoverable: true,
    showOnlineStatus: resolvedShowOnline,
    showLastSeen: resolvedShowLastSeen,
    isOnline: resolvedShowOnline,
    lastSeenAt: resolvedShowLastSeen ? nowMs : 0,
    updatedAt: serverTimestamp(),
  };
  if (resolvedVirtualLine) {
    directoryPayload.virtualLine = resolvedVirtualLine.slice(0, 24);
  }
  if (dirBanned) {
    directoryPayload.commercialBanned = true;
  }

  try {
    if (existingDir?.exists()) {
      await updateDoc(directoryRef, directoryPayload);
    } else {
      const createDirPayload: Record<string, unknown> = { ...directoryPayload };
      if (existingRatingCnt > 0 || existingRatingAvg > 0) {
        createDirPayload.ratingAverage = existingRatingAvg;
        createDirPayload.ratingCount = existingRatingCnt;
      }
      try {
        await setDoc(directoryRef, createDirPayload);
      } catch (setErr) {
        if (getErrorCodeString(setErr) === 'permission-denied') {
          await updateDoc(directoryRef, directoryPayload);
        } else {
          throw setErr;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `public_directory/${params.uid}`);
  }

  return { isNewProfile };
}

function buildUserProfileFromDocs(
  uid: string,
  email: string,
  publicData: Record<string, unknown> | null,
  privateData: Record<string, unknown> | null
): UserProfile | null {
  if (!publicData || !privateData) return null;

  const trialEndsAt = Number(publicData.trialEndsAt ?? 0) || 0;
  const subscriptionEndsAt = Number(publicData.subscriptionEndsAt ?? 0) || 0;
  const lastPlanPaymentAt = Number(publicData.lastPlanPaymentAt ?? 0) || 0;
  const rawSub = (publicData.subscriptionStatus as SubscriptionStatus) ?? 'free';
  const cycle = evaluateSubscriptionCycle({
    rawStatus: rawSub,
    subscriptionEndsAt,
    trialEndsAt,
  });
  const effectiveSub: SubscriptionStatus = cycle.effectiveStatus;
  const trialDaysLeft = rawSub === 'trial' ? cycle.daysLeft : 0;

  const virtualLine = publicData.virtualLine
    ? String(publicData.virtualLine)
    : privateData.virtualLine
      ? String(privateData.virtualLine)
      : undefined;
  const authMethod: 'phone' | 'cpf' =
    publicData.authMethod === 'cpf' || privateData.authMethod === 'cpf' ? 'cpf' : 'phone';
  const cpfVerified =
    Boolean(publicData.cpfVerified) ||
    (typeof privateData.cpfHash === 'string' && privateData.cpfHash.length === 64);
  const commercialBanned = Boolean(publicData.commercialBanned);

  const rawStatusMessage = String(publicData.statusMessage ?? '');
  const sanitizedStatus = sanitizeStatusMessage(rawStatusMessage);

  return {
    uid,
    name: String(publicData.displayName ?? ''),
    initials: String(publicData.initials ?? getInitials(String(publicData.displayName ?? 'CF'))),
    phone: String(privateData.phone ?? virtualLine ?? ''),
    phoneHash: String(privateData.phoneHash ?? ''),
    virtualLine,
    authMethod,
    cpfVerified,
    email: String(privateData.email ?? email),
    statusMessage: sanitizedStatus,
    isOnline: Boolean(publicData.isOnline),
    lastSeenAt: Number(publicData.lastSeenAt ?? 0),
    showOnlineStatus: publicData.showOnlineStatus !== false,
    showLastSeen: publicData.showLastSeen !== false,
    avatarBg: String(publicData.avatarColor ?? '#0E7A34'),
    avatarUrl: publicData.avatarUrl ? String(publicData.avatarUrl) : undefined,
    commercialMode: commercialBanned
      ? 'buyer'
      : ((publicData.commercialMode as CommercialMode) ?? 'buyer'),
    manufacturerActivated: Boolean(publicData.manufacturerActivated),
    resellerActivated: Boolean(publicData.resellerActivated),
    hasStorefront: commercialBanned ? false : Boolean(publicData.hasStorefront),
    subscriptionStatus: effectiveSub,
    rawSubscriptionStatus: rawSub,
    trialEndsAt,
    trialDaysLeft,
    subscriptionEndsAt,
    lastPlanPaymentAt,
    planDaysLeft: cycle.daysLeft,
    planDueToday: cycle.isDueToday,
    storefrontName: String(publicData.storefrontName ?? ''),
    storefrontPrivacy: (publicData.storefrontPrivacy as 'open' | 'approved') ?? 'open',
    factoryName: String(publicData.factoryName ?? ''),
    asaasWalletId: publicData.asaasWalletId ? String(publicData.asaasWalletId) : '',
    anchorDiscountPercent: Math.min(
      80,
      Math.max(0, Math.round(Number(publicData.anchorDiscountPercent ?? 0) || 0))
    ),
    factoryPolicy: {
      type: (publicData.deliveryPolicyType as MinimumDeliveryPolicy['type']) ?? 'pieces',
      value: Number(publicData.deliveryPolicyValue ?? 1),
      allowCounterPickup: Boolean(publicData.deliveryPolicyPickup ?? false),
      label: String(publicData.deliveryPolicyLabel ?? ''),
    },
    favoriteGrades:
      Array.isArray(privateData.favoriteGrades) && privateData.favoriteGrades.length > 0
        ? (privateData.favoriteGrades as FavoriteGrade[])
        : DEFAULT_FAVORITE_GRADES,
    ratingAverage: Number(publicData.ratingAverage ?? 0) || 0,
    ratingCount: Math.max(0, Math.round(Number(publicData.ratingCount ?? 0) || 0)),
    commercialBanned,
    commercialBanReason: publicData.commercialBanReason
      ? String(publicData.commercialBanReason)
      : undefined,
    commercialBanAtMs: publicData.commercialBanAtMs
      ? Number(publicData.commercialBanAtMs)
      : undefined,
    resellerReleasePreference:
      publicData.resellerReleasePreference === 'after_account_release' ||
      publicData.resellerReleasePreference === 'upon_carrier_receipt' ||
      publicData.resellerReleasePreference === 'after_delivery_confirmation'
        ? (publicData.resellerReleasePreference as ResellerReleasePreference)
        : undefined,
    resellerReleaseNote: publicData.resellerReleaseNote
      ? String(publicData.resellerReleaseNote)
      : '',
    defaultCarrierDeadlineDays:
      typeof publicData.defaultCarrierDeadlineDays === 'number' &&
      publicData.defaultCarrierDeadlineDays >= 1
        ? Math.round(publicData.defaultCarrierDeadlineDays)
        : undefined,
    deliveryAddress: privateData.deliveryAddress
      ? String(privateData.deliveryAddress)
      : undefined,
    resellerVolumeNote: privateData.resellerVolumeNote
      ? String(privateData.resellerVolumeNote)
      : undefined,
    resellerDefaultShippingMode:
      privateData.resellerDefaultShippingMode === 'customer_address' ||
      privateData.resellerDefaultShippingMode === 'reseller_address'
        ? (privateData.resellerDefaultShippingMode as 'reseller_address' | 'customer_address')
        : undefined,
  };
}

export async function fetchUserProfileOnce(
  uid: string,
  email: string
): Promise<UserProfile | null> {
  const pubRef = doc(db, 'users', uid);
  const privRef = doc(db, 'users', uid, 'private', 'info');
  const [pubSnap, privSnap] = await Promise.all([getDoc(pubRef), getDoc(privRef)]);
  return buildUserProfileFromDocs(
    uid,
    email,
    pubSnap.exists() ? (pubSnap.data() as Record<string, unknown>) : null,
    privSnap.exists() ? (privSnap.data() as Record<string, unknown>) : null
  );
}

export function subscribeUserProfile(
  uid: string,
  email: string,
  callback: (profile: UserProfile | null) => void
): () => void {
  let active = true;
  let publicData: Record<string, unknown> | null = null;
  let privateData: Record<string, unknown> | null = null;
  let publicLoaded = false;
  let privateLoaded = false;
  let migratedLegacyStatus = false;
  let hasEmittedOnce = false;
  let retriedAfterError = false;

  const pubRef = doc(db, 'users', uid);
  const privRef = doc(db, 'users', uid, 'private', 'info');

  const maybeMigrateLegacyStatus = (data: Record<string, unknown> | null) => {
    if (
      !migratedLegacyStatus &&
      data &&
      typeof data.statusMessage === 'string' &&
      /zapei/i.test(data.statusMessage)
    ) {
      migratedLegacyStatus = true;
      const clean = sanitizeStatusMessage(data.statusMessage);
      void updateDoc(pubRef, {
        statusMessage: clean,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const emit = () => {
    if (!active || !publicLoaded || !privateLoaded) return;
    hasEmittedOnce = true;
    callback(buildUserProfileFromDocs(uid, email, publicData, privateData));
  };

  const bootstrapViaGetDoc = async (forceTokenRefresh = false) => {
    try {
      if (forceTokenRefresh && auth.currentUser) {
        await auth.currentUser.getIdToken(true).catch(() => {});
      }
      const [pubRes, privRes] = await Promise.allSettled([getDoc(pubRef), getDoc(privRef)]);
      if (!active) return;
      if (pubRes.status === 'fulfilled') {
        publicLoaded = true;
        publicData = pubRes.value.exists()
          ? (pubRes.value.data() as Record<string, unknown>)
          : null;
        maybeMigrateLegacyStatus(publicData);
      }
      if (privRes.status === 'fulfilled') {
        privateLoaded = true;
        privateData = privRes.value.exists()
          ? (privRes.value.data() as Record<string, unknown>)
          : null;
      }
      emit();
    } catch {
      // Handled by safety fallback timer if both listeners and direct fetch fail
    }
  };

  const handleListenerError = (path: string, error: unknown) => {
    console.error(`Firestore profile listener error (${path}):`, error);
    if (!active) return;
    if (!retriedAfterError) {
      retriedAfterError = true;
      // On mobile fresh SMS/CPF login, retry once after refreshing the Firebase ID token
      window.setTimeout(() => {
        if (active && !hasEmittedOnce) {
          void bootstrapViaGetDoc(true);
        }
      }, 650);
    }
  };

  // Parallel direct getDoc bootstrap so mobile 4G/5G networks never stall waiting solely on WebChannel streams
  void bootstrapViaGetDoc(false);

  // Safety fallback timer: if neither onSnapshot nor initial getDoc resolves within 4s, retry once with a refreshed ID token
  const fallbackTimer = window.setTimeout(() => {
    if (!active || hasEmittedOnce) return;
    void bootstrapViaGetDoc(true);
  }, 4000);

  const unsubPub = onSnapshot(
    pubRef,
    (snap) => {
      publicLoaded = true;
      publicData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      maybeMigrateLegacyStatus(publicData);
      emit();
    },
    (error) => handleListenerError(`users/${uid}`, error)
  );

  const unsubPriv = onSnapshot(
    privRef,
    (snap) => {
      privateLoaded = true;
      privateData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      emit();
    },
    (error) => handleListenerError(`users/${uid}/private/info`, error)
  );

  return () => {
    active = false;
    window.clearTimeout(fallbackTimer);
    unsubPub();
    unsubPriv();
  };
}

// --- REAL PHONEBOOK CONTACTS, NAME DIRECTORY & PHONE HASH DISCOVERY ---

export interface PublicDirectoryUser {
  uid: string;
  displayName: string;
  initials: string;
  statusMessage: string;
  avatarColor: string;
  avatarUrl?: string;
  role: 'normal' | 'reseller' | 'manufacturer';
  hasStorefront: boolean;
  storefrontName: string;
  deliveryPolicyLabel: string;
  virtualLine?: string;
  ratingAverage?: number;
  ratingCount?: number;
  commercialBanned?: boolean;
  isOnline?: boolean;
  lastSeenAt?: number;
  showOnlineStatus?: boolean;
  showLastSeen?: boolean;
}

export async function syncPublicDirectoryEntry(profile: UserProfile): Promise<void> {
  if (!profile.uid || !profile.name.trim()) return;
  const dirRef = doc(db, 'public_directory', profile.uid);
  let existing = await getDoc(dirRef).catch(() => null);
  if (!existing?.exists()) {
    existing = await getDocFromServer(dirRef).catch(() => existing);
  }
  const existingData = existing?.exists()
    ? (existing.data() as Record<string, unknown>)
    : null;
  const banned = Boolean(profile.commercialBanned) || Boolean(existingData?.commercialBanned);
  const role: 'normal' | 'reseller' | 'manufacturer' = banned
    ? 'normal'
    : profile.commercialMode === 'manufacturer'
      ? 'manufacturer'
      : profile.commercialMode === 'reseller'
        ? 'reseller'
        : 'normal';
  const storefrontName = (
    profile.commercialMode === 'manufacturer'
      ? profile.factoryName || profile.name
      : profile.storefrontName || `Vitrine ${profile.name}`
  ).slice(0, 80);

  const showOnline = profile.showOnlineStatus !== false;
  const showLastSeen = profile.showLastSeen !== false;
  const nowMs = Date.now();

  const payload: Record<string, unknown> = {
    uid: profile.uid,
    displayName: profile.name.slice(0, 80),
    displayNameLower: profile.name.trim().toLowerCase().slice(0, 80),
    initials: (profile.initials || getInitials(profile.name)).slice(0, 4),
    statusMessage: sanitizeStatusMessage(profile.statusMessage).slice(0, 160),
    avatarColor: (profile.avatarBg || '#0E7A34').slice(0, 20),
    avatarUrl: (profile.avatarUrl || '').slice(0, 450000),
    role,
    hasStorefront: banned ? false : Boolean(profile.hasStorefront),
    storefrontName,
    deliveryPolicyLabel: (profile.factoryPolicy?.label || '').slice(0, 160),
    isDiscoverable: true,
    showOnlineStatus: showOnline,
    showLastSeen,
    isOnline:
      showOnline && typeof document !== 'undefined'
        ? document.visibilityState === 'visible'
        : showOnline,
    lastSeenAt: showLastSeen ? nowMs : 0,
    updatedAt: serverTimestamp(),
  };
  if (profile.virtualLine) {
    payload.virtualLine = profile.virtualLine.slice(0, 24);
  }
  if (banned) {
    payload.commercialBanned = true;
  }

  try {
    if (existing?.exists()) {
      const prev = existing.data() as Record<string, unknown>;
      const unchanged =
        prev.displayName === payload.displayName &&
        prev.initials === payload.initials &&
        prev.statusMessage === payload.statusMessage &&
        prev.avatarColor === payload.avatarColor &&
        (prev.avatarUrl || '') === payload.avatarUrl &&
        prev.role === payload.role &&
        Boolean(prev.hasStorefront) === Boolean(payload.hasStorefront) &&
        (prev.storefrontName || '') === payload.storefrontName &&
        (prev.deliveryPolicyLabel || '') === payload.deliveryPolicyLabel &&
        (prev.virtualLine || '') === (payload.virtualLine || '') &&
        Boolean(prev.commercialBanned) === Boolean(payload.commercialBanned) &&
        prev.showOnlineStatus === payload.showOnlineStatus &&
        prev.showLastSeen === payload.showLastSeen;
      if (unchanged) {
        return;
      }
      await updateDoc(dirRef, payload);
    } else {
      const ratingAverage = Number(profile.ratingAverage ?? 0) || 0;
      const ratingCount = Math.max(0, Math.round(Number(profile.ratingCount ?? 0) || 0));
      const createPayload: Record<string, unknown> = { ...payload };
      if (ratingCount > 0 || ratingAverage > 0) {
        createPayload.ratingAverage = ratingAverage;
        createPayload.ratingCount = ratingCount;
      }
      try {
        await setDoc(dirRef, createPayload);
      } catch (setErr) {
        if (getErrorCodeString(setErr) === 'permission-denied') {
          await updateDoc(dirRef, payload);
        } else {
          throw setErr;
        }
      }
    }
  } catch {
    // Non-fatal background directory sync (same pattern as updateUserPresenceHeartbeat)
  }
}

/**
 * Publishes lightweight WhatsApp-style presence ("online" / "visto por último") to
 * `public_directory/{uid}` without touching `users/{uid}` (so the local session never flickers).
 * Respects user privacy at the data layer: never publishes online=true or timestamps when disabled.
 */
let presenceQuotaBackoffUntilMs = 0;

export async function updateUserPresenceHeartbeat(
  uid: string,
  opts: {
    isOnline: boolean;
    showOnlineStatus: boolean;
    showLastSeen: boolean;
  }
): Promise<void> {
  if (!uid) return;
  if (Date.now() < presenceQuotaBackoffUntilMs) return;
  const showOnline = opts.showOnlineStatus !== false;
  const showLastSeen = opts.showLastSeen !== false;
  const effectiveOnline = showOnline ? opts.isOnline : false;
  const effectiveLastSeen = showLastSeen ? Date.now() : 0;

  try {
    await updateDoc(doc(db, 'public_directory', uid), {
      isOnline: effectiveOnline,
      lastSeenAt: effectiveLastSeen,
      showOnlineStatus: showOnline,
      showLastSeen,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (getErrorCodeString(err) === 'resource-exhausted') {
      // Pause background heartbeats for 15 minutes when daily write quota is hit
      presenceQuotaBackoffUntilMs = Date.now() + 15 * 60 * 1000;
    }
    // Non-fatal: directory entry may not exist yet or network is temporarily offline
  }
}

/**
 * Persists user's WhatsApp-style presence privacy choice ("online" and "visto por último")
 * to both `users/{uid}` and `public_directory/{uid}` immediately.
 */
export async function updateUserPresencePrivacy(
  uid: string,
  opts: {
    showOnlineStatus: boolean;
    showLastSeen: boolean;
    currentlyOnline: boolean;
  }
): Promise<void> {
  if (!uid) return;
  const effectiveOnline = opts.showOnlineStatus ? opts.currentlyOnline : false;
  const effectiveLastSeen = opts.showLastSeen ? Date.now() : 0;

  const patch = {
    showOnlineStatus: opts.showOnlineStatus,
    showLastSeen: opts.showLastSeen,
    isOnline: effectiveOnline,
    lastSeenAt: effectiveLastSeen,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'users', uid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }

  try {
    await updateDoc(doc(db, 'public_directory', uid), patch);
  } catch {
    // Directory doc will sync on next profile sync if not created yet
  }
}

function parseDirectoryDocSnap(
  docId: string,
  d: Record<string, unknown>
): PublicDirectoryUser {
  const displayName = String(d.displayName || '');
  const showOnline = d.showOnlineStatus !== false;
  const showLastSeen = d.showLastSeen !== false;
  const isBanned = Boolean(d.commercialBanned);
  return {
    uid: String(d.uid || docId),
    displayName,
    initials: String(d.initials || getInitials(displayName || 'CF')),
    statusMessage: sanitizeStatusMessage(String(d.statusMessage || '')),
    avatarColor: String(d.avatarColor || '#0E7A34'),
    avatarUrl: d.avatarUrl ? String(d.avatarUrl) : undefined,
    role: isBanned
      ? 'normal'
      : ((d.role as 'normal' | 'reseller' | 'manufacturer') ?? 'normal'),
    hasStorefront: isBanned ? false : Boolean(d.hasStorefront),
    storefrontName: String(d.storefrontName || ''),
    deliveryPolicyLabel: String(d.deliveryPolicyLabel || ''),
    virtualLine: d.virtualLine ? String(d.virtualLine) : undefined,
    ratingAverage: Number(d.ratingAverage ?? 0) || 0,
    ratingCount: Math.max(0, Math.round(Number(d.ratingCount ?? 0) || 0)),
    commercialBanned: isBanned,
    showOnlineStatus: showOnline,
    showLastSeen,
    isOnline: showOnline ? Boolean(d.isOnline) : false,
    lastSeenAt: showLastSeen ? Number(d.lastSeenAt || 0) : 0,
  };
}

function parseUserFallbackAsDirectory(
  docId: string,
  d: Record<string, unknown>
): PublicDirectoryUser {
  const displayName = String(d.displayName || '');
  const isBanned = Boolean(d.commercialBanned);
  const mode = isBanned ? 'buyer' : String(d.commercialMode || 'buyer');
  const role: 'normal' | 'reseller' | 'manufacturer' =
    mode === 'manufacturer'
      ? 'manufacturer'
      : mode === 'reseller'
        ? 'reseller'
        : 'normal';
  const storefrontName =
    mode === 'manufacturer'
      ? String(d.factoryName || d.storefrontName || displayName)
      : String(d.storefrontName || '');
  const showOnline = d.showOnlineStatus !== false;
  const showLastSeen = d.showLastSeen !== false;
  return {
    uid: String(d.uid || docId),
    displayName,
    initials: String(d.initials || getInitials(displayName || 'CF')),
    statusMessage: sanitizeStatusMessage(String(d.statusMessage || '')),
    avatarColor: String(d.avatarColor || '#0E7A34'),
    avatarUrl: d.avatarUrl ? String(d.avatarUrl) : undefined,
    role,
    hasStorefront:
      !isBanned &&
      Boolean(d.hasStorefront) &&
      String(d.subscriptionStatus || '') !== 'expired',
    storefrontName,
    deliveryPolicyLabel: String(d.deliveryPolicyLabel || ''),
    virtualLine: d.virtualLine ? String(d.virtualLine) : undefined,
    ratingAverage: Number(d.ratingAverage ?? 0) || 0,
    ratingCount: Math.max(0, Math.round(Number(d.ratingCount ?? 0) || 0)),
    commercialBanned: isBanned,
    showOnlineStatus: showOnline,
    showLastSeen,
    isOnline: showOnline ? Boolean(d.isOnline) : false,
    lastSeenAt: showLastSeen ? Number(d.lastSeenAt || 0) : 0,
  };
}

/**
 * Fetches specific directory peers by UID with in-memory + IndexedDB caching,
 * avoiding a full-collection download across 500k+ users.
 */
export async function fetchDirectoryUsersByUids(
  uids: string[],
  options?: { forceRefresh?: boolean; excludeUid?: string }
): Promise<PublicDirectoryUser[]> {
  const cleanUids = Array.from(
    new Set(
      uids
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter((u) => u && u !== options?.excludeUid)
    )
  );
  if (cleanUids.length === 0) return [];

  const resolved: PublicDirectoryUser[] = [];
  const missing: string[] = [];

  for (const uid of cleanUids) {
    if (!options?.forceRefresh) {
      const mem = getFreshMemoryDirectoryUser(uid);
      if (mem && mem.displayName) {
        resolved.push(mem);
        continue;
      }
    }
    missing.push(uid);
  }

  if (missing.length === 0) return resolved;

  const fetched: PublicDirectoryUser[] = [];
  const concurrency = 8;
  for (let i = 0; i < missing.length; i += concurrency) {
    const batch = missing.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async (uid) => {
        try {
          const dirSnap = await getDoc(doc(db, 'public_directory', uid));
          if (dirSnap.exists()) {
            const parsed = parseDirectoryDocSnap(
              dirSnap.id,
              dirSnap.data() as Record<string, unknown>
            );
            if (parsed.displayName) return parsed;
          }
          const userSnap = await getDoc(doc(db, 'users', uid));
          if (userSnap.exists()) {
            const parsed = parseUserFallbackAsDirectory(
              userSnap.id,
              userSnap.data() as Record<string, unknown>
            );
            if (parsed.displayName) return parsed;
          }
        } catch {
          // Non-fatal individual peer miss
        }
        return null;
      })
    );
    for (const item of results) {
      if (item) fetched.push(item);
    }
  }

  if (fetched.length > 0) {
    rememberDirectoryUsersInMemory(fetched);
    void writeCachedDirectoryPeers(fetched);
  }

  return [...resolved, ...fetched];
}

/**
 * Lightweight single-document listener for the currently open 1:1 chat peer.
 * Reads 1 doc instead of subscribing to all users in the platform.
 */
export function subscribeSingleDirectoryUser(
  uid: string,
  callback: (user: PublicDirectoryUser | null) => void
): () => void {
  if (!uid) {
    callback(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'public_directory', uid),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      const parsed = parseDirectoryDocSnap(
        snap.id,
        snap.data() as Record<string, unknown>
      );
      rememberDirectoryUsersInMemory([parsed]);
      void writeCachedDirectoryPeers([parsed]);
      callback(parsed);
    },
    () => {
      // Non-fatal: keep cached peer info if offline/denied
    }
  );
}

/**
 * On-demand bounded directory & storefront search.
 * Replaces global `onSnapshot` over all 500k+ users/public_directory docs.
 */
export async function searchPublicDirectory(params: {
  myUid: string;
  queryText?: string;
  storefrontsOnly?: boolean;
  limitCount?: number;
  cursorNameLower?: string;
}): Promise<{
  users: PublicDirectoryUser[];
  hasMore: boolean;
  nextCursorNameLower: string | null;
}> {
  const rawQuery = (params.queryText || '').trim();
  const limitCount = Math.min(40, Math.max(8, params.limitCount ?? 25));
  const storefrontsOnly = Boolean(params.storefrontsOnly);
  const cacheKey = `${params.myUid}|${rawQuery.toLowerCase()}|${storefrontsOnly ? '1' : '0'}|${limitCount}|${params.cursorNameLower || ''}`;
  const cached = getCachedDirectorySearch(cacheKey);
  if (cached) {
    return {
      users: cached,
      hasMore: cached.length >= limitCount,
      nextCursorNameLower:
        cached.length > 0 ? cached[cached.length - 1].displayName.toLowerCase() : null,
    };
  }

  const byUid = new Map<string, PublicDirectoryUser>();
  let gotFullPage = false;
  let lastNameLower: string | null = null;

  try {
    // 1. Virtual line exact lookup (CFI-XXXX-XXXX) — includes isDiscoverable == true to satisfy Firestore list rules
    const upper = rawQuery.toUpperCase();
    if (upper.startsWith('CFI-') && upper.length >= 6) {
      const snapVl = await getDocs(
        query(
          collection(db, 'public_directory'),
          where('isDiscoverable', '==', true),
          where('virtualLine', '==', upper),
          limit(10)
        )
      );
      for (const ds of snapVl.docs) {
        const parsed = parseDirectoryDocSnap(ds.id, ds.data() as Record<string, unknown>);
        if (parsed.uid !== params.myUid && parsed.displayName) {
          byUid.set(parsed.uid, parsed);
        }
      }
    }

    // 2. Prefix search by displayNameLower (strictly filtered by isDiscoverable == true for Firestore rules)
    if (rawQuery.length >= 2) {
      const qLower = rawQuery.toLowerCase();
      const qPrefixPrimary = query(
        collection(db, 'public_directory'),
        where('isDiscoverable', '==', true),
        orderBy('displayNameLower'),
        where('displayNameLower', '>=', qLower),
        where('displayNameLower', '<=', `${qLower}\uf8ff`),
        limit(limitCount)
      );
      const qPrefixFallback = query(
        collection(db, 'public_directory'),
        where('isDiscoverable', '==', true),
        limit(80)
      );
      const snapPrefix = await getDocsWithIndexFallback(qPrefixPrimary, qPrefixFallback);
      if (snapPrefix.docs.length >= limitCount) gotFullPage = true;
      const qNormPrefix = rawQuery
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      for (const ds of snapPrefix.docs) {
        const parsed = parseDirectoryDocSnap(ds.id, ds.data() as Record<string, unknown>);
        if (!parsed.displayName || parsed.uid === params.myUid) continue;
        if (storefrontsOnly && (!parsed.hasStorefront || parsed.commercialBanned)) continue;
        const hay = `${parsed.displayName} ${parsed.storefrontName || ''} ${parsed.virtualLine || ''}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (!hay.includes(qNormPrefix)) continue;
        byUid.set(parsed.uid, parsed);
        lastNameLower = parsed.displayName.toLowerCase();
      }
    }

    // 3. Storefront listing / fallback search when browsing storefronts or few prefix hits
    if (storefrontsOnly && byUid.size < limitCount) {
      const primaryStoreQ = params.cursorNameLower
        ? query(
            collection(db, 'public_directory'),
            where('hasStorefront', '==', true),
            where('isDiscoverable', '==', true),
            orderBy('displayNameLower'),
            startAfter(params.cursorNameLower),
            limit(limitCount)
          )
        : query(
            collection(db, 'public_directory'),
            where('hasStorefront', '==', true),
            where('isDiscoverable', '==', true),
            orderBy('displayNameLower'),
            limit(limitCount)
          );
      // Equality-only fallback keeps isDiscoverable == true so Firestore list rules ALWAYS allow it
      const fallbackStoreQ = query(
        collection(db, 'public_directory'),
        where('hasStorefront', '==', true),
        where('isDiscoverable', '==', true),
        limit(limitCount)
      );
      let snapStores = await getDocsWithIndexFallback(primaryStoreQ, fallbackStoreQ);
      if (snapStores.empty && !params.cursorNameLower) {
        snapStores = await getDocs(fallbackStoreQ);
      }
      if (snapStores.docs.length >= limitCount) gotFullPage = true;
      const qNorm = rawQuery
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

      for (const ds of snapStores.docs) {
        const parsed = parseDirectoryDocSnap(ds.id, ds.data() as Record<string, unknown>);
        if (!parsed.displayName || parsed.uid === params.myUid || parsed.commercialBanned) {
          continue;
        }
        if (qNorm.length >= 2) {
          const hay = `${parsed.displayName} ${parsed.storefrontName || ''} ${parsed.virtualLine || ''}`
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          if (!hay.includes(qNorm)) {
            lastNameLower = parsed.displayName.toLowerCase();
            continue;
          }
        }
        byUid.set(parsed.uid, parsed);
        lastNameLower = parsed.displayName.toLowerCase();
      }
    } else if (!storefrontsOnly && rawQuery.length < 2 && byUid.size === 0) {
      const primaryDirQ = query(
        collection(db, 'public_directory'),
        where('isDiscoverable', '==', true),
        limit(limitCount)
      );
      const snapDir = await getDocs(primaryDirQ);
      if (snapDir.docs.length >= limitCount) gotFullPage = true;
      for (const ds of snapDir.docs) {
        const parsed = parseDirectoryDocSnap(ds.id, ds.data() as Record<string, unknown>);
        if (parsed.uid !== params.myUid && parsed.displayName) {
          byUid.set(parsed.uid, parsed);
          lastNameLower = parsed.displayName.toLowerCase();
        }
      }
    }
  } catch (err) {
    console.warn('[public_directory] On-demand search fallback:', err);
  }

  const list = Array.from(byUid.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName, 'pt-BR')
  );
  if (list.length > 0) {
    rememberDirectoryUsersInMemory(list);
    void writeCachedDirectoryPeers(list);
    setCachedDirectorySearch(cacheKey, list);
  }
  return {
    users: list,
    hasMore: gotFullPage,
    nextCursorNameLower: lastNameLower,
  };
}

/**
 * Legacy compatibility alias now bounded safely via on-demand initial fetch instead of global fan-out.
 */
export function subscribePublicDirectory(
  myUid: string,
  callback: (users: PublicDirectoryUser[]) => void
): () => void {
  let cancelled = false;
  void searchPublicDirectory({
    myUid,
    storefrontsOnly: true,
    limitCount: 25,
  }).then((res) => {
    if (!cancelled) callback(res.users);
  });
  return () => {
    cancelled = true;
  };
}

export interface PhoneLookupResult {
  uid: string;
  displayName: string;
  initials: string;
  avatarColor: string;
  avatarUrl?: string;
  role: 'normal' | 'reseller' | 'manufacturer';
  hasStorefront: boolean;
  storefrontName: string;
  deliveryPolicy: MinimumDeliveryPolicy;
  ratingAverage?: number;
  ratingCount?: number;
  commercialBanned?: boolean;
}

export async function lookupRegisteredUserByPhone(
  rawPhone: string
): Promise<PhoneLookupResult | null> {
  const phoneHash = await computeContactLookupHash(rawPhone);
  if (!phoneHash) return null;
  try {
    const snap = await getDoc(doc(db, 'phone_index', phoneHash));
    if (!snap.exists()) return null;
    const d = snap.data();
    const isBanned = Boolean(d.commercialBanned);
    return {
      uid: String(d.ownerId),
      displayName: String(d.displayName),
      initials: String(d.initials || getInitials(String(d.displayName))),
      avatarColor: String(d.avatarColor || '#0E7A34'),
      avatarUrl: d.avatarUrl ? String(d.avatarUrl) : undefined,
      role: isBanned
        ? 'normal'
        : ((d.role as 'normal' | 'reseller' | 'manufacturer') ?? 'normal'),
      hasStorefront: isBanned ? false : Boolean(d.hasStorefront),
      storefrontName: String(d.storefrontName || d.displayName),
      deliveryPolicy: {
        type: (d.deliveryPolicyType as MinimumDeliveryPolicy['type']) ?? 'pieces',
        value: Number(d.deliveryPolicyValue ?? 1),
        allowCounterPickup: Boolean(d.deliveryPolicyPickup ?? false),
        label: String(d.deliveryPolicyLabel || ''),
      },
      ratingAverage: Number(d.ratingAverage ?? 0) || 0,
      ratingCount: Math.max(0, Math.round(Number(d.ratingCount ?? 0) || 0)),
      commercialBanned: isBanned,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `phone_index/${phoneHash}`);
  }
}

export async function saveRealContactToPhonebook(params: {
  ownerId: string;
  name: string;
  phone: string;
}): Promise<{ matched: boolean; matchedName?: string }> {
  const isVline = isVirtualLinePrefix(params.phone);
  const cleanPhone = isVline ? params.phone.trim().toUpperCase() : formatPhoneDisplay(params.phone);
  const phoneHash = await computeContactLookupHash(params.phone);
  if (!phoneHash) return { matched: false };

  const match = await lookupRegisteredUserByPhone(params.phone);
  const contactId = `c_${phoneHash.slice(0, 24)}`;
  const ref = doc(db, 'users', params.ownerId, 'contacts', contactId);
  const existing = await getDoc(ref);

  const payload = {
    ownerId: params.ownerId,
    name: params.name.trim().slice(0, 80),
    phone: cleanPhone.slice(0, 32),
    phoneHash,
    matchedUid: match && match.uid !== params.ownerId ? match.uid : '',
    matchedRole: match ? match.role : 'normal',
    matchedHasStorefront: Boolean(match && match.uid !== params.ownerId && match.hasStorefront),
    matchedStorefrontName: match ? match.storefrontName.slice(0, 80) : '',
    matchedDeliveryPolicyLabel: match ? match.deliveryPolicy.label.slice(0, 160) : '',
    avatarColor: match ? match.avatarColor : '#64748B',
    invited: existing.exists() ? Boolean(existing.data().invited) : false,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.ownerId}/contacts/${contactId}`);
  }

  return {
    matched: Boolean(match && match.uid !== params.ownerId),
    matchedName: match?.displayName,
  };
}

export async function resyncAllPhonebookContacts(
  ownerId: string,
  contacts: Contact[]
): Promise<number> {
  let matchedCount = 0;
  for (const c of contacts) {
    const res = await saveRealContactToPhonebook({
      ownerId,
      name: c.name,
      phone: c.phone,
    });
    if (res.matched) matchedCount += 1;
  }
  return matchedCount;
}

export async function markContactInvited(ownerId: string, contactId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', ownerId, 'contacts', contactId), {
      invited: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${ownerId}/contacts/${contactId}`);
  }
}

export async function deletePhonebookContact(ownerId: string, contactId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', ownerId, 'contacts', contactId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${ownerId}/contacts/${contactId}`);
  }
}

export function subscribeUserContacts(
  uid: string,
  callback: (contacts: Contact[]) => void,
  limitCount = 250
): () => void {
  const q = query(
    collection(db, 'users', uid, 'contacts'),
    where('ownerId', '==', uid),
    limit(limitCount)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: Contact[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const matchedUid = String(d.matchedUid || '');
        const onZapei = Boolean(matchedUid);
        return {
          id: docSnap.id,
          name: String(d.name || ''),
          phone: String(d.phone || ''),
          phoneHash: String(d.phoneHash || ''),
          initials: getInitials(String(d.name || 'CF')),
          avatarBg: String(d.avatarColor || (onZapei ? '#0E7A34' : '#64748B')),
          onZapei,
          matchedUid: matchedUid || undefined,
          role: (d.matchedRole as 'normal' | 'reseller' | 'manufacturer') ?? 'normal',
          hasStorefront: Boolean(d.matchedHasStorefront),
          storefrontName: d.matchedStorefrontName ? String(d.matchedStorefrontName) : undefined,
          deliveryPolicyLabel: d.matchedDeliveryPolicyLabel
            ? String(d.matchedDeliveryPolicyLabel)
            : undefined,
          invited: Boolean(d.invited),
        };
      });
      list.sort((a, b) => Number(b.onZapei) - Number(a.onZapei) || a.name.localeCompare(b.name));
      callback(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `users/${uid}/contacts`)
  );
}

// --- REAL-TIME MULTI-USER CHATS & MESSAGES ---

export function subscribeUserChats(
  uid: string,
  callback: (chats: ChatThreadSummary[]) => void,
  limitPerSide = 60
): () => void {
  const qAPrimary = query(
    collection(db, 'chats'),
    where('userA', '==', uid),
    orderBy('updatedAt', 'desc'),
    limit(limitPerSide)
  );
  const qAFallback = query(
    collection(db, 'chats'),
    where('userA', '==', uid),
    limit(limitPerSide)
  );
  const qBPrimary = query(
    collection(db, 'chats'),
    where('userB', '==', uid),
    orderBy('updatedAt', 'desc'),
    limit(limitPerSide)
  );
  const qBFallback = query(
    collection(db, 'chats'),
    where('userB', '==', uid),
    limit(limitPerSide)
  );

  let listA: ChatThreadSummary[] = [];
  let listB: ChatThreadSummary[] = [];
  let readyA = false;
  let readyB = false;

  const mergeAndEmit = () => {
    if (!readyA || !readyB) return;
    const map = new Map<string, ChatThreadSummary>();
    for (const item of [...listA, ...listB]) {
      map.set(item.id, item);
    }
    const sorted = Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    callback(sorted);
  };

  const mapDoc = (docSnap: { id: string; data: () => Record<string, unknown> }): ChatThreadSummary => {
    const d = docSnap.data();
    const userA = String(d.userA);
    const userB = String(d.userB);
    const userAName = String(d.userAName || 'Contato');
    const userBName = String(d.userBName || 'Contato');
    const isA = userA === uid;
    return {
      id: docSnap.id,
      userA,
      userB,
      userAName,
      userBName,
      otherUid: isA ? userB : userA,
      otherName: isA ? userBName : userAName,
      lastMessage: String(d.lastMessage || ''),
      lastSenderId: d.lastSenderId ? String(d.lastSenderId) : undefined,
      updatedAtLabel: formatTimestampShort(d.updatedAt as Timestamp | undefined),
      updatedAtMs: timestampToMs(d.updatedAt as Timestamp | undefined),
    };
  };

  const unsubA = subscribeWithIndexFallback(
    qAPrimary,
    qAFallback,
    (snap) => {
      listA = snap.docs.map((ds) => mapDoc({ id: ds.id, data: () => ds.data() }));
      readyA = true;
      mergeAndEmit();
    },
    (error) => {
      readyA = true;
      handleFirestoreError(error, OperationType.LIST, 'chats');
    }
  );

  const unsubB = subscribeWithIndexFallback(
    qBPrimary,
    qBFallback,
    (snap) => {
      listB = snap.docs.map((ds) => mapDoc({ id: ds.id, data: () => ds.data() }));
      readyB = true;
      mergeAndEmit();
    },
    (error) => {
      readyB = true;
      handleFirestoreError(error, OperationType.LIST, 'chats');
    }
  );

  return () => {
    unsubA();
    unsubB();
  };
}

function parseChatMessageSnap(
  chatId: string,
  docSnap: { id: string; data: () => Record<string, unknown> }
): { msg: ChatMessage; ms: number; rawCreatedAtMs: number } {
  const d = docSnap.data();
  const rawCreatedAtMs = timestampToMs(d.createdAt as Timestamp | undefined);
  const ms = rawCreatedAtMs || Date.now();
  return {
    ms,
    rawCreatedAtMs,
    msg: {
      id: docSnap.id,
      chatId,
      senderId: String(d.senderId),
      senderName: String(d.senderName || ''),
      type: (d.type as ChatMessage['type']) ?? 'text',
      text: String(d.text || ''),
      timestamp: formatTimestampClock(d.createdAt as Timestamp | undefined) || 'Agora',
      createdAtMs: ms,
      mediaUrl: d.mediaUrl ? String(d.mediaUrl) : undefined,
      audioDuration: d.audioDuration ? String(d.audioDuration) : undefined,
      videoDuration: d.videoDuration ? String(d.videoDuration) : undefined,
      mediaTransitPath: d.mediaTransitPath ? String(d.mediaTransitPath) : undefined,
      mediaDelivered: typeof d.mediaDelivered === 'boolean' ? d.mediaDelivered : undefined,
      deliveryStatus:
        d.mediaDelivered === true
          ? 'delivered'
          : d.mediaDelivered === false
            ? 'sent'
            : undefined,
      mediaSizeBytes:
        typeof d.mediaSizeBytes === 'number'
          ? d.mediaSizeBytes
          : typeof d.mediaUrl === 'string' && d.mediaUrl.startsWith('local://device-video')
            ? (() => {
                const m = d.mediaUrl.match(/[?&]size=(\d+)/);
                const n = m ? Number(m[1]) : NaN;
                return Number.isFinite(n) && n > 0 ? n : undefined;
              })()
            : undefined,
      mediaMimeType: d.mediaMimeType ? String(d.mediaMimeType) : undefined,
      mediaExpiresAtMs: typeof d.mediaExpiresAtMs === 'number' ? d.mediaExpiresAtMs : undefined,
      orderId: d.orderId ? String(d.orderId) : undefined,
      orderCode: d.orderCode ? String(d.orderCode) : undefined,
      orderSummary: d.orderSummary ? String(d.orderSummary) : undefined,
      orderTotal: typeof d.orderTotal === 'number' ? d.orderTotal : undefined,
      orderStatusLabel: d.orderStatusLabel ? String(d.orderStatusLabel) : undefined,
      deletedForAll: Boolean(d.deletedForAll),
      deletedAtMs: typeof d.deletedAtMs === 'number' ? Number(d.deletedAtMs) : undefined,
    },
  };
}

export interface ChatMessagesPageMeta {
  hasMore: boolean;
  oldestMs: number | null;
}

export function subscribeChatMessages(
  chatId: string,
  uid: string,
  callback: (messages: ChatMessage[], meta?: ChatMessagesPageMeta) => void,
  pageSize = 35
): () => void {
  const parts = chatId.split('__');
  const participantField =
    parts.length === 2 && parts[1] === uid && parts[0] !== uid ? 'userB' : 'userA';
  const msgCol = collection(db, 'chats', chatId, 'messages');
  const qPrimary = query(
    msgCol,
    where(participantField, '==', uid),
    orderBy('createdAt', 'desc'),
    limit(pageSize)
  );
  const qFallback = query(
    msgCol,
    where(participantField, '==', uid),
    limit(pageSize)
  );

  return subscribeWithIndexFallback(
    qPrimary,
    qFallback,
    (snap) => {
      const entries = snap.docs
        .map((ds) =>
          parseChatMessageSnap(chatId, {
            id: ds.id,
            data: () => ds.data() as Record<string, unknown>,
          })
        )
        .sort((a, b) => a.ms - b.ms);
      const oldestRaw = entries.reduce<number | null>((min, e) => {
        if (!e.rawCreatedAtMs) return min;
        return min === null ? e.rawCreatedAtMs : Math.min(min, e.rawCreatedAtMs);
      }, null);
      callback(
        entries.map((e) => e.msg),
        {
          hasMore: snap.docs.length >= pageSize,
          oldestMs: oldestRaw,
        }
      );
    },
    (error) => {
      callback([], { hasMore: false, oldestMs: null });
      handleFirestoreError(error, OperationType.LIST, `chats/${chatId}/messages`);
    }
  );
}

export async function fetchOlderChatMessages(params: {
  chatId: string;
  uid: string;
  beforeMs: number;
  pageSize?: number;
}): Promise<{ messages: ChatMessage[]; hasMore: boolean; oldestMs: number | null }> {
  const pageSize = params.pageSize ?? 35;
  if (!params.chatId || !params.uid || !params.beforeMs) {
    return { messages: [], hasMore: false, oldestMs: null };
  }
  const parts = params.chatId.split('__');
  const participantField =
    parts.length === 2 && parts[1] === params.uid && parts[0] !== params.uid
      ? 'userB'
      : 'userA';
  const msgCol = collection(db, 'chats', params.chatId, 'messages');

  try {
    const qOlder = query(
      msgCol,
      where(participantField, '==', params.uid),
      orderBy('createdAt', 'desc'),
      startAfter(Timestamp.fromMillis(params.beforeMs)),
      limit(pageSize)
    );
    const snap = await getDocs(qOlder);
    const entries = snap.docs
      .map((ds) =>
        parseChatMessageSnap(params.chatId, {
          id: ds.id,
          data: () => ds.data() as Record<string, unknown>,
        })
      )
      .sort((a, b) => a.ms - b.ms);
    const oldestRaw = entries.reduce<number | null>((min, e) => {
      if (!e.rawCreatedAtMs) return min;
      return min === null ? e.rawCreatedAtMs : Math.min(min, e.rawCreatedAtMs);
    }, null);
    return {
      messages: entries.map((e) => e.msg),
      hasMore: snap.docs.length >= pageSize,
      oldestMs: oldestRaw,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      // Without composite index (userA/userB + createdAt desc), older history comes seamlessly from local IndexedDB cache
      return { messages: [], hasMore: false, oldestMs: null };
    }
    handleFirestoreError(error, OperationType.LIST, `chats/${params.chatId}/messages`);
  }
}

const knownExistingChatIds = new Set<string>();

export async function sendRealChatMessage(params: {
  myUid: string;
  myName: string;
  otherUid: string;
  otherName: string;
  type: ChatMessage['type'];
  text: string;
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
  customMessageId?: string;
  skipPush?: boolean;
}): Promise<string> {
  const safeMyName = (params.myName || '').trim().slice(0, 80) || 'Usuário';
  const safeOtherName = (params.otherName || '').trim().slice(0, 80) || 'Contato';
  const [userA, userB] = [params.myUid, params.otherUid].sort();
  const userAName = userA === params.myUid ? safeMyName : safeOtherName;
  const userBName = userB === params.myUid ? safeMyName : safeOtherName;
  const chatId = `${userA}__${userB}`;
  const chatRef = doc(db, 'chats', chatId);

  const msgId =
    params.customMessageId && params.customMessageId.trim()
      ? params.customMessageId.trim().slice(0, 96)
      : `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const payload: Record<string, unknown> = {
    chatId,
    userA,
    userB,
    senderId: params.myUid,
    senderName: safeMyName,
    type: params.type,
    text: ((params.text || '').trim() || 'Mensagem').slice(0, 1000),
    createdAt: serverTimestamp(),
  };
  if (typeof params.mediaUrl === 'string' && params.mediaUrl.length > 0) {
    // Hard safety guard: never write binary/base64 video payloads into Firestore documents
    const isUnsafeVideoBinary =
      params.type === 'video' && params.mediaUrl.startsWith('data:');
    if (!isUnsafeVideoBinary && params.mediaUrl.length <= 498000) {
      payload.mediaUrl = params.mediaUrl;
    }
  }
  if (params.audioDuration) payload.audioDuration = params.audioDuration.slice(0, 16);
  if (params.videoDuration) payload.videoDuration = params.videoDuration.slice(0, 16);
  if (params.mediaTransitPath) payload.mediaTransitPath = params.mediaTransitPath.slice(0, 260);
  payload.mediaDelivered =
    typeof params.mediaDelivered === 'boolean' ? params.mediaDelivered : false;
  if (typeof params.mediaSizeBytes === 'number' && params.mediaSizeBytes >= 0) {
    payload.mediaSizeBytes = Math.round(params.mediaSizeBytes);
  }
  if (params.mediaMimeType) payload.mediaMimeType = params.mediaMimeType.slice(0, 80);
  if (typeof params.mediaExpiresAtMs === 'number' && params.mediaExpiresAtMs >= 0) {
    payload.mediaExpiresAtMs = Math.round(params.mediaExpiresAtMs);
  }
  if (params.orderId) payload.orderId = params.orderId.slice(0, 128);
  if (params.orderCode) payload.orderCode = params.orderCode.slice(0, 32);
  if (params.orderSummary) payload.orderSummary = params.orderSummary.slice(0, 240);
  if (typeof params.orderTotal === 'number') payload.orderTotal = params.orderTotal;
  if (params.orderStatusLabel) payload.orderStatusLabel = params.orderStatusLabel.slice(0, 120);

  const writeMessageDocSafe = async () => {
    try {
      await setDoc(doc(db, 'chats', chatId, 'messages', msgId), payload);
    } catch (err) {
      // Defense-in-depth: if deployed rules still cap mediaSizeBytes at 25 MB,
      // omit mediaSizeBytes and rely on the lightweight local://device-video?size=... marker.
      if (
        typeof payload.mediaSizeBytes === 'number' &&
        payload.mediaSizeBytes > 26214400
      ) {
        const fallbackPayload = { ...payload };
        delete fallbackPayload.mediaSizeBytes;
        await setDoc(doc(db, 'chats', chatId, 'messages', msgId), fallbackPayload);
        return;
      }
      throw err;
    }
  };

  const chatUpdateFields = {
    userAName,
    userBName,
    lastMessage: (params.text || '').slice(0, 400),
    lastSenderId: params.myUid,
    updatedAt: serverTimestamp(),
  };

  const dispatchAutoPush = () => {
    if (params.skipPush) return;
    const currentUser = auth.currentUser;
    if (!currentUser || !params.otherUid || params.otherUid === params.myUid) return;
    const pushType: 'text' | 'audio' | 'image' | 'video' =
      params.type === 'audio' || params.type === 'image' || params.type === 'video'
        ? params.type
        : 'text';
    const preview =
      ((params.text || '').trim() || params.orderSummary || 'Nova mensagem').slice(0, 220);
    void triggerRemoteMessagePush(currentUser, {
      recipientId: params.otherUid,
      senderName: safeMyName,
      previewText: preview,
      messageType: pushType,
    });
  };

  // Fast path: if this chat thread already exists, skip the extra getDoc() round-trip
  // and write the message + chat summary in parallel!
  if (knownExistingChatIds.has(chatId)) {
    try {
      await Promise.all([
        writeMessageDocSafe(),
        updateDoc(chatRef, chatUpdateFields),
      ]);
      dispatchAutoPush();
      return chatId;
    } catch {
      knownExistingChatIds.delete(chatId);
      // Fall through to full check-and-create path below
    }
  }

  let chatExists = false;
  try {
    const existingChat = await getDoc(chatRef);
    chatExists = existingChat.exists();
  } catch {
    chatExists = false;
  }

  try {
    if (chatExists) {
      knownExistingChatIds.add(chatId);
      await Promise.all([
        writeMessageDocSafe(),
        updateDoc(chatRef, chatUpdateFields),
      ]);
      dispatchAutoPush();
      return chatId;
    }

    await setDoc(chatRef, {
      userA,
      userB,
      ...chatUpdateFields,
      createdAt: serverTimestamp(),
    });
    knownExistingChatIds.add(chatId);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `chats/${chatId}`);
  }

  try {
    await writeMessageDocSafe();
    dispatchAutoPush();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `chats/${chatId}/messages/${msgId}`);
  }

  return chatId;
}

/**
 * Idempotently mirrors an order card into the Reseller <-> Advertiser chat at most ONCE.
 * Uses a deterministic message ID (`mirror_order_<orderId>`) enforced by Firestore rules
 * (`allow create` only; overwrites are rejected) plus an upfront existence check so neither
 * reloads nor concurrent reseller/advertiser sessions can ever send duplicate mirrored cards.
 */
export async function sendMirroredOrderCardOnce(params: {
  myUid: string;
  myName: string;
  otherUid: string;
  otherName: string;
  orderId: string;
  orderCode: string;
  text: string;
  orderSummary: string;
  orderTotal: number;
  orderStatusLabel: string;
}): Promise<{ chatId: string; sent: boolean; alreadyExists: boolean }> {
  const [userA, userB] = [params.myUid, params.otherUid].sort();
  const chatId = `${userA}__${userB}`;
  const safeOrderKey = params.orderId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const deterministicMsgId = `mirror_order_${safeOrderKey}`;

  // 1. Check if the deterministic mirrored card already exists in this chat
  try {
    const existingMsgSnap = await getDoc(
      doc(db, 'chats', chatId, 'messages', deterministicMsgId)
    );
    if (existingMsgSnap.exists()) {
      return { chatId, sent: false, alreadyExists: true };
    }
  } catch {
    // Chat may not exist yet (rules check get(chats/chatId)); continue to chat check below
  }

  // 2. Check chat header to avoid re-sending if an older (pre-fix) mirrored card was already the latest message
  try {
    const chatSnap = await getDoc(doc(db, 'chats', chatId));
    if (chatSnap.exists()) {
      const chatData = chatSnap.data() as { lastMessage?: string };
      const lastMsg = String(chatData?.lastMessage || '');
      if (
        lastMsg &&
        params.orderCode &&
        lastMsg.includes(params.orderCode) &&
        lastMsg.toLowerCase().includes('pedido espelhado')
      ) {
        return { chatId, sent: false, alreadyExists: true };
      }
    }
  } catch {
    // Non-fatal: proceed to deterministic create
  }

  try {
    await sendRealChatMessage({
      myUid: params.myUid,
      myName: params.myName,
      otherUid: params.otherUid,
      otherName: params.otherName,
      type: 'order_card',
      text: params.text,
      orderId: params.orderId,
      orderCode: params.orderCode,
      orderSummary: params.orderSummary,
      orderTotal: params.orderTotal,
      orderStatusLabel: params.orderStatusLabel,
      customMessageId: deterministicMsgId,
    });
    return { chatId, sent: true, alreadyExists: false };
  } catch (err) {
    // Verify whether another device won the race and already created `mirror_order_<orderId>`
    try {
      const checkSnap = await getDoc(
        doc(db, 'chats', chatId, 'messages', deterministicMsgId)
      );
      if (checkSnap.exists()) {
        return { chatId, sent: false, alreadyExists: true };
      }
    } catch {
      // ignore check error
    }
    const errMsg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
    if (errMsg.includes('permission-denied') || errMsg.includes('already-exists')) {
      return { chatId, sent: false, alreadyExists: true };
    }
    throw err;
  }
}

export type OrderChatMilestone =
  | 'stock_confirmed'
  | 'payment_confirmed'
  | 'delivery_submitted'
  | 'factory_delivery_submitted'
  | 'factory_shipping_dispatched'
  | 'shipping_dispatched'
  | 'order_completed'
  | 'auto_completed_20d';

/**
 * Idempotently re-surfaces an order card at the bottom of a conversation when a real
 * order milestone changes (e.g., stock confirmed, payment confirmed, address submitted,
 * shipping proof attached, or delivery completed).
 * Uses a deterministic message ID (`order_upd_<orderId>_<milestone>`) so each real update
 * can be written at most ONCE per chat — guaranteed by Firestore rules (no loops/duplicates).
 */
export async function sendOrderUpdateCardOnce(params: {
  myUid: string;
  myName: string;
  otherUid: string;
  otherName: string;
  orderId: string;
  orderCode: string;
  milestone: OrderChatMilestone;
  text: string;
  orderSummary: string;
  orderTotal: number;
  orderStatusLabel: string;
}): Promise<{ chatId: string; sent: boolean; alreadyExists: boolean }> {
  const [userA, userB] = [params.myUid, params.otherUid].sort();
  const chatId = `${userA}__${userB}`;
  const safeOrderKey = params.orderId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const safeMilestone = params.milestone.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const deterministicMsgId = `order_upd_${safeOrderKey}_${safeMilestone}`;

  try {
    const existingMsgSnap = await getDoc(
      doc(db, 'chats', chatId, 'messages', deterministicMsgId)
    );
    if (existingMsgSnap.exists()) {
      return { chatId, sent: false, alreadyExists: true };
    }
  } catch {
    // Chat may not exist yet; proceed to deterministic create
  }

  try {
    await sendRealChatMessage({
      myUid: params.myUid,
      myName: params.myName,
      otherUid: params.otherUid,
      otherName: params.otherName,
      type: 'order_card',
      text: params.text,
      orderId: params.orderId,
      orderCode: params.orderCode,
      orderSummary: params.orderSummary,
      orderTotal: params.orderTotal,
      orderStatusLabel: params.orderStatusLabel,
      customMessageId: deterministicMsgId,
    });
    return { chatId, sent: true, alreadyExists: false };
  } catch {
    // Another participant already created this exact milestone card — treat as done
    return { chatId, sent: false, alreadyExists: true };
  }
}

/**
 * Called by the recipient immediately after persisting incoming media into local IndexedDB.
 * Marks the message as mediaDelivered: true (blue double checks for sender) and clears
 * any temporary inline URL from Firestore.
 */
export async function markChatMessageMediaDelivered(
  chatId: string,
  messageId: string,
  clearInlineMediaUrl = false
): Promise<void> {
  try {
    // Keep tiny /api/media/transit/... path intact for multi-device sync (Phone + PC);
    // only wipe mediaUrl if an emergency inline data: fallback was stored in Firestore.
    await updateDoc(
      doc(db, 'chats', chatId, 'messages', messageId),
      clearInlineMediaUrl ? { mediaDelivered: true, mediaUrl: '' } : { mediaDelivered: true }
    );
  } catch {
    // Ignore if already delivered or offline
  }
}

export async function markChatMessagesDelivered(
  chatId: string,
  messageIds: string[]
): Promise<void> {
  if (!chatId || messageIds.length === 0) return;
  const uniqueIds = Array.from(new Set(messageIds.filter(Boolean))).slice(0, 40);
  await Promise.all(
    uniqueIds.map(async (messageId) => {
      try {
        await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), {
          mediaDelivered: true,
        });
      } catch {
        // Ignore if already delivered or offline
      }
    })
  );
}

export async function confirmIncomingThreadMessagesDelivered(
  chatId: string,
  myUid: string,
  otherUid: string
): Promise<void> {
  if (!chatId || !myUid || !otherUid) return;
  try {
    const [uA] = [myUid, otherUid].sort();
    const roleField = uA === myUid ? 'userA' : 'userB';
    const msgCol = collection(db, 'chats', chatId, 'messages');
    const qPrimary = query(
      msgCol,
      where(roleField, '==', myUid),
      orderBy('createdAt', 'desc'),
      limit(35)
    );
    const qFallback = query(msgCol, where(roleField, '==', myUid), limit(35));
    const snap = await getDocsWithIndexFallback(qPrimary, qFallback);
    const toAckIds: string[] = [];
    snap.forEach((ds) => {
      const d = ds.data();
      const msgType = String(d.type || 'text');
      if (
        d.senderId === otherUid &&
        d.mediaDelivered === false &&
        msgType !== 'image' &&
        msgType !== 'audio' &&
        msgType !== 'video'
      ) {
        toAckIds.push(ds.id);
      }
    });
    if (toAckIds.length > 0) {
      await markChatMessagesDelivered(chatId, toAckIds);
    }
  } catch {
    // Ignore offline / transient errors
  }
}

export interface ServerDeletedForAllEntry {
  chatId: string;
  messageId: string;
  senderId: string;
  deletedAtMs: number;
}

export async function fetchDeletedMessagesState(authUser: User): Promise<{
  deletedForMeIds: string[];
  deletedForAll: ServerDeletedForAllEntry[];
}> {
  try {
    const token = await authUser.getIdToken();
    const res = await fetch('/api/chats/deleted-state', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return { deletedForMeIds: [], deletedForAll: [] };
    const data = (await res.json()) as {
      deletedForMeIds?: string[];
      deletedForAll?: ServerDeletedForAllEntry[];
    };
    return {
      deletedForMeIds: Array.isArray(data.deletedForMeIds) ? data.deletedForMeIds : [],
      deletedForAll: Array.isArray(data.deletedForAll) ? data.deletedForAll : [],
    };
  } catch {
    return { deletedForMeIds: [], deletedForAll: [] };
  }
}

export async function persistDeletedForMeOnServer(
  authUser: User,
  messageIds: string[]
): Promise<void> {
  if (messageIds.length === 0) return;
  try {
    const token = await authUser.getIdToken();
    await fetch('/api/chats/delete-for-me', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ messageIds }),
    });
  } catch {
    // Local cache still guarantees deletion on this device
  }
}

export async function deleteChatMessagesForAll(params: {
  chatId: string;
  messages: ChatMessage[];
  myUid: string;
  authUser: User | null;
  isLatestInThread?: boolean;
}): Promise<{ deletedIds: string[]; deletedAtMs: number }> {
  const { chatId, messages, myUid, authUser, isLatestInThread } = params;
  const targets = messages.filter((m) => m.senderId === myUid && !m.deletedForAll);
  if (targets.length === 0) {
    return { deletedIds: [], deletedAtMs: Date.now() };
  }

  const nowMs = Date.now();
  const idToken = authUser ? await authUser.getIdToken().catch(() => '') : '';

  // 1. Clean up any temporary cloud transit media (Firebase Storage or same-origin server)
  await Promise.all(
    targets.map(async (m) => {
      if (m.mediaTransitPath) {
        await deleteObject(ref(storage, m.mediaTransitPath)).catch(() => {});
      }
      if (m.mediaUrl && m.mediaUrl.startsWith('/api/media/transit/') && idToken) {
        await fetch(m.mediaUrl, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${idToken}` },
        }).catch(() => {});
      }
    })
  );

  // 2. Try updating Firestore message docs directly when security rules permit
  const firestoreUpdates = await Promise.all(
    targets.map(async (m) => {
      try {
        await updateDoc(doc(db, 'chats', chatId, 'messages', m.id), {
          deletedForAll: true,
          deletedAtMs: nowMs,
          text: 'Mensagem apagada',
          mediaUrl: '',
          mediaTransitPath: '',
          audioDuration: '',
          videoDuration: '',
        });
        return true;
      } catch {
        return false;
      }
    })
  );

  // 3. Always record on server ledger as well (handles pending rules deployment seamlessly)
  if (idToken) {
    await fetch('/api/chats/delete-for-all', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        chatId,
        messageIds: targets.map((m) => m.id),
      }),
    }).catch(() => {});
  }

  // 4. Refresh thread preview if the latest message was erased for everyone
  if (isLatestInThread || firestoreUpdates.some(Boolean)) {
    await updateDoc(doc(db, 'chats', chatId), {
      lastMessage: 'Mensagem apagada',
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  return {
    deletedIds: targets.map((m) => m.id),
    deletedAtMs: nowMs,
  };
}

// --- REAL CALL HISTORY & INCOMING CALLS SUBSCRIPTION ---

function mapCallSessionDoc(docSnap: {
  id: string;
  data: () => Record<string, unknown>;
}): CallSessionRecord {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    callerId: String(d.callerId),
    callerName: String(d.callerName || ''),
    callerInitials: String(d.callerInitials || getInitials(String(d.callerName || 'CF'))),
    callerAvatarColor: String(d.callerAvatarColor || '#0E7A34'),
    calleeId: String(d.calleeId),
    calleeName: String(d.calleeName || ''),
    calleeInitials: String(d.calleeInitials || getInitials(String(d.calleeName || 'CF'))),
    calleeAvatarColor: String(d.calleeAvatarColor || '#0D2B3E'),
    callType: (d.callType as 'audio' | 'video') ?? 'audio',
    status: (d.status as CallSessionRecord['status']) ?? 'ended',
    offerSdp: d.offerSdp ? String(d.offerSdp) : undefined,
    answerSdp: d.answerSdp ? String(d.answerSdp) : undefined,
    durationLabel: d.durationLabel ? String(d.durationLabel) : undefined,
    timestamp: formatTimestampShort(d.createdAt as Timestamp | undefined) || 'Agora',
    createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined),
  };
}

/**
 * Lightweight listener for incoming ringing calls only.
 * Reads 0 historical call documents while idle on chats/commercial tabs.
 */
export function subscribeIncomingRingingCalls(
  uid: string,
  callback: (ringingCalls: CallSessionRecord[]) => void
): () => void {
  if (!uid) {
    callback([]);
    return () => {};
  }
  const qPrimary = query(
    collection(db, 'calls'),
    where('calleeId', '==', uid),
    where('status', '==', 'ringing'),
    limit(5)
  );
  const qFallback = query(
    collection(db, 'calls'),
    where('calleeId', '==', uid),
    limit(10)
  );

  return subscribeWithIndexFallback(
    qPrimary,
    qFallback,
    (snap) => {
      const list = snap.docs
        .map((ds) =>
          mapCallSessionDoc({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
        )
        .filter((c) => c.status === 'ringing')
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      callback(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'calls')
  );
}

/**
 * Single-call status watcher (1 doc) while an incoming ringing prompt is open.
 */
export function subscribeSingleCallStatus(
  callId: string,
  callback: (call: CallSessionRecord | null) => void
): () => void {
  if (!callId || callId === 'pending') {
    return () => {};
  }
  return onSnapshot(
    doc(db, 'calls', callId),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      callback(
        mapCallSessionDoc({ id: snap.id, data: () => snap.data() as Record<string, unknown> })
      );
    },
    () => {
      // Ignore transient permission/offline error on single call watch
    }
  );
}

export function subscribeUserCalls(
  uid: string,
  callback: (calls: CallSessionRecord[]) => void,
  limitCount = 25
): () => void {
  const qCallerPrimary = query(
    collection(db, 'calls'),
    where('callerId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(limitCount)
  );
  const qCallerFallback = query(
    collection(db, 'calls'),
    where('callerId', '==', uid),
    limit(limitCount)
  );
  const qCalleePrimary = query(
    collection(db, 'calls'),
    where('calleeId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(limitCount)
  );
  const qCalleeFallback = query(
    collection(db, 'calls'),
    where('calleeId', '==', uid),
    limit(limitCount)
  );

  let listCaller: CallSessionRecord[] = [];
  let listCallee: CallSessionRecord[] = [];

  const emit = () => {
    const map = new Map<string, CallSessionRecord>();
    for (const c of [...listCaller, ...listCallee]) {
      map.set(c.id, c);
    }
    const sorted = Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
    callback(sorted);
  };

  const unsub1 = subscribeWithIndexFallback(
    qCallerPrimary,
    qCallerFallback,
    (snap) => {
      listCaller = snap.docs.map((ds) =>
        mapCallSessionDoc({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
      );
      emit();
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'calls')
  );

  const unsub2 = subscribeWithIndexFallback(
    qCalleePrimary,
    qCalleeFallback,
    (snap) => {
      listCallee = snap.docs.map((ds) =>
        mapCallSessionDoc({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
      );
      emit();
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'calls')
  );

  return () => {
    unsub1();
    unsub2();
  };
}

const dismissedCallStorageKey = (uid: string) => `chatfi_dismissed_calls_v1_${uid}`;

export function getDismissedCallIds(uid: string): Set<string> {
  if (!uid || typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(dismissedCallStorageKey(uid));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedCallId(uid: string, callId: string): void {
  if (!uid || !callId || typeof window === 'undefined') return;
  try {
    const next = getDismissedCallIds(uid);
    next.add(callId);
    const trimmed = Array.from(next).slice(-300);
    window.localStorage.setItem(dismissedCallStorageKey(uid), JSON.stringify(trimmed));
  } catch {
    // Ignore storage restriction
  }
}

export async function deleteCallHistoryRecord(
  callId: string,
  myUid?: string
): Promise<void> {
  if (!callId.trim()) return;
  if (myUid) {
    saveDismissedCallId(myUid, callId);
  }
  try {
    await deleteDoc(doc(db, 'calls', callId));
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (code === 'permission-denied' || code === 'not-found') {
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, `calls/${callId}`);
    throw error;
  }
}

// --- REAL PRODUCTS, CONNECTIONS, ORDERS, SUB_ORDERS, PAYMENTS ---

function parseProductDocSnap(docSnap: {
  id: string;
  data: () => Record<string, unknown>;
}): Product {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    factoryId: String(d.factoryId),
    factoryName: String(d.factoryName || ''),
    name: String(d.name || ''),
    sku: String(d.sku || ''),
    category: (d.category as ProductCategory) ?? 'Calçados & Acessórios',
    subcategory: d.subcategory ? String(d.subcategory) : undefined,
    unitType:
      d.unitType === 'par' || d.unitType === 'unidade' || d.unitType === 'kit'
        ? (d.unitType as ProductUnitType)
        : undefined,
    quantityPerPack:
      typeof d.quantityPerPack === 'number' && Number.isFinite(d.quantityPerPack)
        ? Number(d.quantityPerPack)
        : undefined,
    packLabel: d.packLabel ? String(d.packLabel) : undefined,
    specsSummary: d.specsSummary ? String(d.specsSummary) : undefined,
    factoryPrice: Number(d.factoryPrice ?? 0),
    stockBoxes: Number(d.stockBoxes ?? 0),
    colorVariants: (() => {
      const parsed = sanitizeProductColorVariants(d.colorVariants);
      return parsed.length > 0 ? parsed : undefined;
    })(),
    gradeRaw: String(d.gradeRaw || ''),
    imageUrl: String(d.imageUrl || ''),
    imageUrls: Array.isArray(d.imageUrls)
      ? (d.imageUrls as unknown[])
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 10)
      : d.imageUrl
        ? [String(d.imageUrl)]
        : [],
    photoCount:
      typeof d.photoCount === 'number' && Number.isFinite(d.photoCount) && d.photoCount >= 1
        ? Math.min(10, Math.round(d.photoCount))
        : undefined,
    isSoldOutToday: Boolean(d.isSoldOutToday),
    moderationStatus: (d.moderationStatus as 'approved' | 'flagged') ?? 'approved',
    createdAt: formatTimestampShort(d.createdAt as Timestamp | undefined) || 'Agora',
  };
}

function parseConnectionDocSnap(docSnap: {
  id: string;
  data: () => Record<string, unknown>;
}): FactoryConnection {
  const d = docSnap.data();
  const rawStatus = d.approvalStatus;
  const approvalStatus: ConnectionApprovalStatus =
    rawStatus === 'pending' || rawStatus === 'approved' || rawStatus === 'rejected'
      ? rawStatus
      : 'approved';
  return {
    id: docSnap.id,
    resellerId: String(d.resellerId),
    resellerName: typeof d.resellerName === 'string' ? d.resellerName : undefined,
    resellerStorefrontName:
      typeof d.resellerStorefrontName === 'string' ? d.resellerStorefrontName : undefined,
    factoryId: String(d.factoryId),
    factoryName: String(d.factoryName || ''),
    approvalStatus,
    deliveryPolicy: {
      type: (d.deliveryPolicyType as MinimumDeliveryPolicy['type']) ?? 'pieces',
      value: Number(d.deliveryPolicyValue ?? 1),
      allowCounterPickup: Boolean(d.deliveryPolicyPickup ?? false),
      label: String(d.deliveryPolicyLabel || ''),
    },
    reviewPhotos: Boolean(d.reviewPhotos),
    paused: Boolean(d.paused),
    margins: cloneMarginsMap(d.margins as Record<string, CategoryMargin> | undefined),
    approvedProductIds: Array.isArray(d.approvedProductIds)
      ? (d.approvedProductIds as string[])
      : [],
    rejectedProductIds: Array.isArray(d.rejectedProductIds)
      ? (d.rejectedProductIds as string[])
      : [],
  };
}

/**
 * Scoped product listener: subscribes ONLY to the user's own products (plus optional
 * partner factory IDs when actively curating in the Reseller hub), instead of
 * downloading every product on the entire 500k+ platform at login.
 */
export function subscribeScopedProducts(
  uid: string,
  partnerFactoryIds: string[],
  callback: (products: Product[]) => void
): () => void {
  const qMine = query(
    collection(db, 'products'),
    where('factoryId', '==', uid),
    limit(80)
  );

  const uniqueFactories = Array.from(
    new Set(partnerFactoryIds.filter((id) => id && id !== uid))
  ).slice(0, 30);

  let mine: Product[] = [];
  const partnerBuckets = new Map<number, Product[]>();

  const emit = () => {
    const map = new Map<string, Product>();
    partnerBuckets.forEach((arr) => {
      for (const p of arr) map.set(p.id, p);
    });
    for (const p of mine) map.set(p.id, p);
    callback(Array.from(map.values()));
  };

  const unsubs: Array<() => void> = [];
  unsubs.push(
    onSnapshot(
      qMine,
      (snap) => {
        mine = snap.docs.map((ds) =>
          parseProductDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
        );
        emit();
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'products')
    )
  );

  for (let i = 0; i < uniqueFactories.length; i += 10) {
    const chunkIdx = Math.floor(i / 10);
    const chunk = uniqueFactories.slice(i, i + 10);
    const qPartners = query(
      collection(db, 'products'),
      where('factoryId', 'in', chunk),
      where('moderationStatus', '==', 'approved'),
      limit(100)
    );
    let fallbackUnsubs: Array<() => void> = [];
    const primaryUnsub = onSnapshot(
      qPartners,
      (snap) => {
        partnerBuckets.set(
          chunkIdx,
          snap.docs
            .map((ds) =>
              parseProductDocSnap({
                id: ds.id,
                data: () => ds.data() as Record<string, unknown>,
              })
            )
            .filter((p) => p.moderationStatus === 'approved')
        );
        emit();
      },
      (error) => {
        if (isMissingIndexError(error)) {
          // Pure equality-only fallback per factory never requires a composite index
          const perFactoryMap = new Map<string, Product[]>();
          const emitFallbackChunk = () => {
            const combined: Product[] = [];
            perFactoryMap.forEach((arr) => combined.push(...arr));
            partnerBuckets.set(chunkIdx, combined);
            emit();
          };
          fallbackUnsubs = chunk.map((fid) =>
            onSnapshot(
              query(
                collection(db, 'products'),
                where('factoryId', '==', fid),
                where('moderationStatus', '==', 'approved'),
                limit(60)
              ),
              (fSnap) => {
                perFactoryMap.set(
                  fid,
                  fSnap.docs
                    .map((ds) =>
                      parseProductDocSnap({
                        id: ds.id,
                        data: () => ds.data() as Record<string, unknown>,
                      })
                    )
                    .filter((p) => p.moderationStatus === 'approved')
                );
                emitFallbackChunk();
              },
              (fErr) => handleFirestoreError(fErr, OperationType.LIST, 'products')
            )
          );
          return;
        }
        handleFirestoreError(error, OperationType.LIST, 'products');
      }
    );
    unsubs.push(() => {
      primaryUnsub();
      fallbackUnsubs.forEach((u) => u());
    });
  }

  return () => unsubs.forEach((u) => u());
}

/**
 * Legacy-compatible alias now scoped to the user's own products (zero global fan-out).
 */
export function subscribeProducts(
  uid: string,
  callback: (products: Product[]) => void
): () => void {
  return subscribeScopedProducts(uid, [], callback);
}

/**
 * On-demand storefront catalog loader: fetches a single storefront's own products,
 * its approved reseller partnerships, and partner factory products (cached 2 min).
 */
export async function fetchStorefrontCatalogBundle(
  ownerUid: string,
  options?: { forceRefresh?: boolean }
): Promise<StorefrontCatalogBundle> {
  if (!ownerUid) {
    return { ownerUid: '', products: [], connections: [], fetchedAtMs: Date.now() };
  }
  if (!options?.forceRefresh) {
    const cached = getCachedStorefrontBundle(ownerUid);
    if (cached) return cached;
  }

  const productMap = new Map<string, Product>();
  const connMap = new Map<string, FactoryConnection>();
  let hadError = false;

  try {
    // Include moderationStatus == 'approved' and approvalStatus == 'approved' so Firestore list rules
    // allow EVERY signed-in user to load any commercial storefront without PERMISSION_DENIED.
    const [ownProdSnap, connSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'products'),
          where('factoryId', '==', ownerUid),
          where('moderationStatus', '==', 'approved'),
          limit(80)
        )
      ),
      getDocs(
        query(
          collection(db, 'connections'),
          where('resellerId', '==', ownerUid),
          where('approvalStatus', '==', 'approved'),
          limit(30)
        )
      ),
    ]);

    for (const ds of ownProdSnap.docs) {
      const p = parseProductDocSnap({
        id: ds.id,
        data: () => ds.data() as Record<string, unknown>,
      });
      if (p.moderationStatus === 'approved') {
        productMap.set(p.id, p);
      }
    }

    const approvedFactoryIds: string[] = [];
    for (const ds of connSnap.docs) {
      const conn = parseConnectionDocSnap({
        id: ds.id,
        data: () => ds.data() as Record<string, unknown>,
      });
      if (conn.approvalStatus === 'approved') {
        connMap.set(conn.id, conn);
        if (conn.factoryId && conn.factoryId !== ownerUid && !conn.paused) {
          approvedFactoryIds.push(conn.factoryId);
        }
      }
    }

    const uniqueFactories = Array.from(new Set(approvedFactoryIds)).slice(0, 30);
    for (let i = 0; i < uniqueFactories.length; i += 10) {
      const chunk = uniqueFactories.slice(i, i + 10);
      let chunkDocs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
      try {
        const partnerProdSnap = await getDocs(
          query(
            collection(db, 'products'),
            where('factoryId', 'in', chunk),
            where('moderationStatus', '==', 'approved'),
            limit(100)
          )
        );
        chunkDocs = partnerProdSnap.docs.map((ds) => ({
          id: ds.id,
          data: () => ds.data() as Record<string, unknown>,
        }));
      } catch (chunkErr) {
        if (isMissingIndexError(chunkErr)) {
          const perFactorySnaps = await Promise.all(
            chunk.map((fid) =>
              getDocs(
                query(
                  collection(db, 'products'),
                  where('factoryId', '==', fid),
                  where('moderationStatus', '==', 'approved'),
                  limit(60)
                )
              )
            )
          );
          for (const fSnap of perFactorySnaps) {
            for (const ds of fSnap.docs) {
              chunkDocs.push({
                id: ds.id,
                data: () => ds.data() as Record<string, unknown>,
              });
            }
          }
        } else {
          throw chunkErr;
        }
      }
      for (const ds of chunkDocs) {
        const p = parseProductDocSnap(ds);
        if (p.moderationStatus === 'approved') {
          productMap.set(p.id, p);
        }
      }
    }
  } catch (error) {
    hadError = true;
    console.warn(`[storefront] Failed loading bundle for ${ownerUid}:`, error);
  }

  const bundle: StorefrontCatalogBundle = {
    ownerUid,
    products: Array.from(productMap.values()),
    connections: Array.from(connMap.values()),
    fetchedAtMs: Date.now(),
  };
  if (!hadError) {
    setCachedStorefrontBundle(bundle);
  }
  return bundle;
}

/**
 * On-demand bounded product & storefront lookup for category browsing / directory search.
 */
export async function searchStorefrontCatalogOnDemand(params: {
  myUid: string;
  category?: ProductCategory | 'Todas' | null;
  queryText?: string;
  limitCount?: number;
}): Promise<{
  users: PublicDirectoryUser[];
  products: Product[];
  connections: FactoryConnection[];
}> {
  const limitCount = Math.min(40, Math.max(10, params.limitCount ?? 24));
  const prodMap = new Map<string, Product>();
  const connMap = new Map<string, FactoryConnection>();
  const userMap = new Map<string, PublicDirectoryUser>();

  try {
    // 1. Fetch storefronts matching optional text query (bounded)
    const dirRes = await searchPublicDirectory({
      myUid: params.myUid,
      queryText: params.queryText,
      storefrontsOnly: true,
      limitCount: 25,
    });
    for (const u of dirRes.users) userMap.set(u.uid, u);

    // 2. If a specific category is selected, fetch bounded approved products in that category
    if (params.category && params.category !== 'Todas') {
      const catSnap = await getDocsWithIndexFallback(
        query(
          collection(db, 'products'),
          where('moderationStatus', '==', 'approved'),
          where('category', '==', params.category),
          limit(limitCount)
        ),
        query(
          collection(db, 'products'),
          where('moderationStatus', '==', 'approved'),
          limit(80)
        )
      );
      const factoryIds: string[] = [];
      for (const ds of catSnap.docs) {
        const p = parseProductDocSnap({
          id: ds.id,
          data: () => ds.data() as Record<string, unknown>,
        });
        if (p.moderationStatus === 'approved') {
          prodMap.set(p.id, p);
          if (p.factoryId && p.factoryId !== params.myUid) factoryIds.push(p.factoryId);
        }
      }
      if (factoryIds.length > 0) {
        const owners = await fetchDirectoryUsersByUids(factoryIds, { excludeUid: params.myUid });
        for (const u of owners) userMap.set(u.uid, u);
      }
    }

    // 3. Hydrate bundles for the top discovered storefront owners (cached 2 min in memory)
    const storefrontUids = Array.from(userMap.values())
      .filter((u) => u.hasStorefront && !u.commercialBanned && u.uid !== params.myUid)
      .slice(0, 20)
      .map((u) => u.uid);

    const bundles = await Promise.all(
      storefrontUids.map((uid) => fetchStorefrontCatalogBundle(uid))
    );
    for (const b of bundles) {
      for (const p of b.products) prodMap.set(p.id, p);
      for (const c of b.connections) connMap.set(c.id, c);
    }
  } catch (err) {
    console.warn('[storefronts] On-demand search warning:', err);
  }

  return {
    users: Array.from(userMap.values()),
    products: Array.from(prodMap.values()),
    connections: Array.from(connMap.values()),
  };
}

const PRODUCT_GALLERY_CACHE_TTL_MS = 10 * 60 * 1000;
const productGalleryCache = new Map<string, { urls: string[]; fetchedAtMs: number }>();
const STORAGE_UNAVAILABLE_SESSION_KEY = 'chatfi_product_storage_unavailable_v1';
let productStorageUnavailable = (() => {
  try {
    return typeof window !== 'undefined' &&
      window.sessionStorage?.getItem(STORAGE_UNAVAILABLE_SESSION_KEY) === '1';
  } catch {
    return false;
  }
})();

function markProductStorageUnavailable(): void {
  productStorageUnavailable = true;
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage?.setItem(STORAGE_UNAVAILABLE_SESSION_KEY, '1');
    }
  } catch {
    // ignore storage quota errors
  }
}

function decodeDataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
    if (!match) return null;
    const mime = match[1] || 'image/jpeg';
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

async function resolveStorageOrInlineProductPhoto(
  factoryId: string,
  productId: string,
  slotIndex: number,
  rawUrl: string
): Promise<string> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 2000);
  const inlineFallback = trimmed.slice(0, 350000);
  if (
    productStorageUnavailable ||
    !appletConfig.storageBucket ||
    !trimmed.startsWith('data:image/')
  ) {
    return inlineFallback;
  }

  const blob = decodeDataUrlToBlob(trimmed);
  if (!blob) return inlineFallback;

  try {
    const ext = blob.type.includes('webp')
      ? 'webp'
      : blob.type.includes('png')
        ? 'png'
        : 'jpg';
    const fileRef = ref(
      storage,
      `product_images/${factoryId}/${productId}_p${slotIndex}_${Date.now()}.${ext}`
    );
    const uploadedUrl = await Promise.race<string>([
      (async () => {
        await uploadBytes(fileRef, blob, {
          contentType: blob.type || 'image/jpeg',
          cacheControl: 'public, max-age=31536000',
        });
        return getDownloadURL(fileRef);
      })(),
      new Promise<string>((_, reject) => {
        window.setTimeout(() => reject(new Error('storage_timeout')), 1800);
      }),
    ]);
    return uploadedUrl || inlineFallback;
  } catch {
    markProductStorageUnavailable();
    return inlineFallback;
  }
}

function splitMainAndOverflowProductPhotos(resolvedImages: string[]): {
  mainImages: string[];
  overflowEntries: Array<{ slotIndex: number; url: string }>;
} {
  const cleaned = resolvedImages.filter((u) => typeof u === 'string' && u.trim().length > 0).slice(0, 10);
  if (cleaned.length === 0) {
    return { mainImages: [], overflowEntries: [] };
  }

  // Keep as many photos as fit safely inside the 1 MB Firestore product doc (up to all 10!).
  // Because fitProductPhotosToDocBudget runs before this, all 1..10 photos fit directly on
  // products/{id}.imageUrls so every screen renders all 1..10 photos instantly with zero extra reads.
  const mainImages: string[] = [cleaned[0]];
  const overflowEntries: Array<{ slotIndex: number; url: string }> = [];
  // Account for both imageUrl and imageUrls[0] on the document.
  let estimatedChars = cleaned[0].length * 2;
  const MAX_MAIN_DOC_CHARS = 880000;

  for (let i = 1; i < cleaned.length; i += 1) {
    const url = cleaned[i];
    const isHttp = /^https?:\/\//i.test(url);
    const fitsMainSlot =
      mainImages.length < 10 &&
      (isHttp || (url.length <= 238000 && estimatedChars + url.length <= MAX_MAIN_DOC_CHARS));
    if (fitsMainSlot) {
      mainImages.push(url);
      estimatedChars += url.length;
    } else {
      overflowEntries.push({ slotIndex: i, url });
    }
  }

  return { mainImages, overflowEntries };
}

async function syncProductGalleryPhotos(
  productId: string,
  factoryId: string,
  overflowEntries: Array<{ slotIndex: number; url: string }>
): Promise<void> {
  const photosCol = collection(db, 'products', productId, 'photos');
  const existingMap = new Map<string, string>();
  try {
    const existingSnap = await getDocsFromServer(query(photosCol, limit(12))).catch(() =>
      getDocs(query(photosCol, limit(12)))
    );
    existingSnap.docs.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      existingMap.set(d.id, String(data.url || ''));
    });
  } catch {
    // proceed cleanly if collection has no docs yet
  }

  const keepIds = new Set<string>();
  const resolvedExtra: string[] = [];

  await Promise.all(
    overflowEntries.map(async ({ slotIndex, url }) => {
      const safeSlot = Math.min(10, Math.max(1, slotIndex));
      const docId = `photo_${safeSlot}`;
      keepIds.add(docId);
      if (!url) return;
      resolvedExtra.push(url);

      const prevUrl = existingMap.get(docId);
      if (prevUrl === url) return;

      const photoRef = doc(db, 'products', productId, 'photos', docId);
      try {
        if (existingMap.has(docId)) {
          await updateDoc(photoRef, {
            index: safeSlot,
            url,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(photoRef, {
            productId,
            factoryId,
            index: safeSlot,
            url,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(
          error,
          existingMap.has(docId) ? OperationType.UPDATE : OperationType.CREATE,
          `products/${productId}/photos/${docId}`
        );
      }
    })
  );

  const staleIds = Array.from(existingMap.keys()).filter((oldId) => !keepIds.has(oldId));
  if (staleIds.length > 0) {
    await Promise.all(
      staleIds.map((oldId) =>
        deleteDoc(doc(db, 'products', productId, 'photos', oldId)).catch(() => {})
      )
    );
  }

  if (resolvedExtra.length > 0) {
    productGalleryCache.set(productId, {
      urls: overflowEntries.map((e) => e.url).filter(Boolean),
      fetchedAtMs: Date.now(),
    });
  } else {
    productGalleryCache.delete(productId);
  }
}

export async function fetchProductGalleryPhotos(
  productId: string,
  expectedExtraCount = 1
): Promise<string[]> {
  if (!productId) return [];
  const cached = productGalleryCache.get(productId);
  if (
    cached &&
    cached.urls.length > 0 &&
    Date.now() - cached.fetchedAtMs < PRODUCT_GALLERY_CACHE_TTL_MS
  ) {
    return cached.urls;
  }

  const parseSnap = (snap: QuerySnapshot<DocumentData>): string[] =>
    snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          index: Number(data.index ?? 99),
          url: String(data.url || '').trim(),
        };
      })
      .filter((r) => r.url.length > 0)
      .sort((a, b) => a.index - b.index)
      .map((r) => r.url);

  try {
    const q = query(collection(db, 'products', productId, 'photos'), limit(10));
    let urls = parseSnap(await getDocs(q));
    if (urls.length < expectedExtraCount) {
      try {
        const serverUrls = parseSnap(await getDocsFromServer(q));
        if (serverUrls.length > urls.length) {
          urls = serverUrls;
        }
      } catch {
        // offline or fallback below
      }
    }
    if (urls.length > 0) {
      productGalleryCache.set(productId, { urls, fetchedAtMs: Date.now() });
      return urls;
    }
  } catch (err) {
    console.warn(`[product-gallery] list fallback for ${productId}:`, err);
  }

  // Deterministic getDoc fallback (photo_1..photo_9) in case list query hits cache/rules edge case
  try {
    const slotNums = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const snaps = await Promise.all(
      slotNums.map((n) =>
        getDoc(doc(db, 'products', productId, 'photos', `photo_${n}`)).catch(() => null)
      )
    );
    const rows = snaps
      .filter((s): s is NonNullable<typeof s> => Boolean(s && s.exists()))
      .map((s) => {
        const data = s.data() as Record<string, unknown>;
        return {
          index: Number(data.index ?? 99),
          url: String(data.url || '').trim(),
        };
      })
      .filter((r) => r.url.length > 0)
      .sort((a, b) => a.index - b.index);
    const urls = rows.map((r) => r.url);
    if (urls.length > 0) {
      productGalleryCache.set(productId, { urls, fetchedAtMs: Date.now() });
    }
    return urls;
  } catch (err) {
    console.warn(`[product-gallery] getDoc fallback failed for ${productId}:`, err);
    return [];
  }
}

export async function createRealProduct(params: {
  factoryId: string;
  factoryName: string;
  name: string;
  sku: string;
  category: ProductCategory;
  subcategory?: string;
  unitType?: ProductUnitType;
  quantityPerPack?: number;
  packLabel?: string;
  specsSummary?: string;
  factoryPrice: number;
  stockBoxes: number;
  colorVariants?: ProductColorVariant[];
  gradeRaw: string;
  imageUrl: string;
  imageUrls?: string[];
}): Promise<void> {
  const id = `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const sanitizedImages = (
    Array.isArray(params.imageUrls) && params.imageUrls.length > 0
      ? params.imageUrls
      : [params.imageUrl]
  )
    .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    .slice(0, 10)
    .map((u) => u.slice(0, 350000));

  const resolvedImages: string[] = [];
  for (let i = 0; i < sanitizedImages.length; i += 1) {
    const resolved = await resolveStorageOrInlineProductPhoto(
      params.factoryId,
      id,
      i,
      sanitizedImages[i]
    );
    if (resolved) resolvedImages.push(resolved);
  }
  if (resolvedImages.length === 0) {
    resolvedImages.push(params.imageUrl.slice(0, 350000));
  }

  const fittedImages = await fitProductPhotosToDocBudget(resolvedImages, 820000);
  const { mainImages, overflowEntries } = splitMainAndOverflowProductPhotos(fittedImages);
  const coverImage = mainImages[0] || fittedImages[0];
  const totalPhotoCount = Math.min(10, Math.max(1, fittedImages.length));

  const sanitizedColors = sanitizeProductColorVariants(params.colorVariants);
  const effectiveStockBoxes =
    sanitizedColors.length > 0
      ? sumColorVariantsStock(sanitizedColors)
      : Math.min(100000, Math.max(0, Math.round(params.stockBoxes || 0)));
  const payload: Record<string, unknown> = {
    factoryId: params.factoryId,
    factoryName: params.factoryName.slice(0, 100),
    name: params.name.slice(0, 120),
    sku: params.sku.slice(0, 40),
    category: params.category,
    factoryPrice: params.factoryPrice,
    stockBoxes: effectiveStockBoxes,
    gradeRaw: params.gradeRaw.slice(0, 200),
    imageUrl: coverImage,
    imageUrls: mainImages.length > 0 ? mainImages : [coverImage],
    photoCount: totalPhotoCount,
    isSoldOutToday: effectiveStockBoxes <= 0,
    moderationStatus: 'approved',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (sanitizedColors.length > 0) {
    payload.colorVariants = sanitizedColors;
  }
  if (params.subcategory && params.subcategory.trim()) {
    payload.subcategory = params.subcategory.trim().slice(0, 60);
  }
  if (params.unitType) {
    payload.unitType = params.unitType;
  }
  if (
    typeof params.quantityPerPack === 'number' &&
    Number.isFinite(params.quantityPerPack) &&
    params.quantityPerPack >= 1
  ) {
    payload.quantityPerPack = Math.min(10000, Math.round(params.quantityPerPack));
  }
  if (params.packLabel && params.packLabel.trim()) {
    payload.packLabel = params.packLabel.trim().slice(0, 30);
  }
  if (params.specsSummary && params.specsSummary.trim()) {
    payload.specsSummary = params.specsSummary.trim().slice(0, 240);
  }
  try {
    await setDoc(doc(db, 'products', id), payload);
    if (overflowEntries.length > 0) {
      await syncProductGalleryPhotos(id, params.factoryId, overflowEntries);
    }
    invalidateStorefrontBundleCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `products/${id}`);
  }
}

export async function updateRealProduct(
  productId: string,
  params: {
    name: string;
    sku: string;
    category: ProductCategory;
    subcategory?: string;
    unitType?: ProductUnitType;
    quantityPerPack?: number;
    packLabel?: string;
    specsSummary?: string;
    factoryPrice: number;
    stockBoxes: number;
    colorVariants?: ProductColorVariant[];
    gradeRaw: string;
    imageUrl: string;
    imageUrls?: string[];
    isSoldOutToday?: boolean;
  }
): Promise<void> {
  const safePrice = Number.isFinite(params.factoryPrice)
    ? Math.min(100000000, Math.max(0, Number(params.factoryPrice.toFixed(2))))
    : 0;
  const sanitizedColors = sanitizeProductColorVariants(params.colorVariants);
  const safeStock =
    sanitizedColors.length > 0
      ? sumColorVariantsStock(sanitizedColors)
      : Number.isFinite(params.stockBoxes)
        ? Math.min(100000, Math.max(0, Math.round(params.stockBoxes)))
        : 0;
  const safeQtyPerPack =
    typeof params.quantityPerPack === 'number' &&
    Number.isFinite(params.quantityPerPack) &&
    params.quantityPerPack >= 1
      ? Math.min(10000, Math.round(params.quantityPerPack))
      : 1;

  const sanitizedImages = (
    Array.isArray(params.imageUrls) && params.imageUrls.length > 0
      ? params.imageUrls
      : [params.imageUrl]
  )
    .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    .slice(0, 10)
    .map((u) => u.slice(0, 350000));
  const actorUid = auth.currentUser?.uid || '';

  const resolvedImages: string[] = [];
  for (let i = 0; i < sanitizedImages.length; i += 1) {
    const resolved = actorUid
      ? await resolveStorageOrInlineProductPhoto(actorUid, productId, i, sanitizedImages[i])
      : sanitizedImages[i];
    if (resolved) resolvedImages.push(resolved);
  }
  if (resolvedImages.length === 0) {
    resolvedImages.push(params.imageUrl.slice(0, 350000));
  }

  const fittedImages = await fitProductPhotosToDocBudget(resolvedImages, 820000);
  const { mainImages, overflowEntries } = splitMainAndOverflowProductPhotos(fittedImages);
  const coverImage = mainImages[0] || fittedImages[0];
  const totalPhotoCount = Math.min(10, Math.max(1, fittedImages.length));

  const payload: Record<string, unknown> = {
    name: params.name.trim().slice(0, 120),
    sku: params.sku.trim().slice(0, 40),
    category: params.category,
    subcategory: (params.subcategory ?? '').trim().slice(0, 60),
    unitType: params.unitType ?? 'unidade',
    quantityPerPack: safeQtyPerPack,
    packLabel: (params.packLabel ?? '').trim().slice(0, 30),
    specsSummary: (params.specsSummary ?? '').trim().slice(0, 240),
    factoryPrice: safePrice,
    stockBoxes: safeStock,
    colorVariants: sanitizedColors,
    gradeRaw: (params.gradeRaw.trim() || 'Único:1').slice(0, 200),
    imageUrl: coverImage,
    imageUrls: mainImages.length > 0 ? mainImages : [coverImage],
    photoCount: totalPhotoCount,
    updatedAt: serverTimestamp(),
  };

  if (typeof params.isSoldOutToday === 'boolean') {
    payload.isSoldOutToday = params.isSoldOutToday;
  }

  try {
    await updateDoc(doc(db, 'products', productId), payload);
    if (actorUid) {
      await syncProductGalleryPhotos(productId, actorUid, overflowEntries);
    } else {
      productGalleryCache.delete(productId);
    }
    invalidateStorefrontBundleCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function updateRealProductStock(
  productId: string,
  stockBoxes: number,
  isSoldOutToday: boolean,
  colorVariants?: ProductColorVariant[]
): Promise<void> {
  const sanitizedColors = Array.isArray(colorVariants)
    ? sanitizeProductColorVariants(colorVariants)
    : undefined;
  const effectiveStock =
    sanitizedColors && sanitizedColors.length > 0
      ? sumColorVariantsStock(sanitizedColors)
      : Math.min(100000, Math.max(0, Math.round(stockBoxes)));
  const payload: Record<string, unknown> = {
    stockBoxes: effectiveStock,
    isSoldOutToday: effectiveStock <= 0 ? true : isSoldOutToday,
    updatedAt: serverTimestamp(),
  };
  if (sanitizedColors !== undefined) {
    payload.colorVariants = sanitizedColors;
  }
  try {
    await updateDoc(doc(db, 'products', productId), payload);
    invalidateStorefrontBundleCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function deleteRealProduct(productId: string): Promise<void> {
  try {
    try {
      const photosSnap = await getDocs(
        query(collection(db, 'products', productId, 'photos'), limit(12))
      );
      await Promise.all(
        photosSnap.docs.map((pDoc) =>
          deleteDoc(doc(db, 'products', productId, 'photos', pDoc.id)).catch(() => {})
        )
      );
    } catch {
      // continue deleting parent product
    }
    await deleteDoc(doc(db, 'products', productId));
    productGalleryCache.delete(productId);
    invalidateStorefrontBundleCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

export interface RoleSubscriptionScope {
  includeReseller?: boolean;
  includeManufacturer?: boolean;
}

export function subscribeConnections(
  uid: string,
  callback: (connections: FactoryConnection[]) => void,
  scope?: RoleSubscriptionScope
): () => void {
  const includeReseller = scope?.includeReseller !== false;
  const includeManufacturer = scope?.includeManufacturer !== false;
  if (!uid || (!includeReseller && !includeManufacturer)) {
    callback([]);
    return () => {};
  }

  let mineAsReseller: FactoryConnection[] = [];
  let mineAsFactory: FactoryConnection[] = [];

  const emit = () => {
    const map = new Map<string, FactoryConnection>();
    for (const c of [...mineAsFactory, ...mineAsReseller]) {
      map.set(c.id, c);
    }
    callback(Array.from(map.values()));
  };

  const unsubs: Array<() => void> = [];

  if (includeReseller) {
    const qReseller = query(
      collection(db, 'connections'),
      where('resellerId', '==', uid),
      limit(60)
    );
    unsubs.push(
      onSnapshot(
        qReseller,
        (snap) => {
          mineAsReseller = snap.docs.map((ds) =>
            parseConnectionDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          emit();
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'connections')
      )
    );
  }

  if (includeManufacturer) {
    const qFactory = query(
      collection(db, 'connections'),
      where('factoryId', '==', uid),
      limit(80)
    );
    unsubs.push(
      onSnapshot(
        qFactory,
        (snap) => {
          mineAsFactory = snap.docs.map((ds) =>
            parseConnectionDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          emit();
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'connections')
      )
    );
  }

  return () => unsubs.forEach((u) => u());
}

export async function createRealFactoryConnection(params: {
  resellerId: string;
  resellerName: string;
  resellerStorefrontName: string;
  factory: PhoneLookupResult;
}): Promise<'created' | 'already_pending' | 'already_approved' | 're_requested'> {
  const connId = `conn_${params.resellerId}_${params.factory.uid}`.slice(0, 128);
  const connRef = doc(db, 'connections', connId);
  const cleanResellerName = (params.resellerName.trim() || 'Vendedor ChatFi').slice(0, 80);
  const cleanStorefrontName = (
    params.resellerStorefrontName.trim() || cleanResellerName
  ).slice(0, 80);
  const cleanFactoryName = (params.factory.displayName.trim() || 'Fabricante ChatFi').slice(0, 100);
  const safeDeliveryValue = Math.max(0, Number(params.factory.deliveryPolicy.value) || 0);

  await assertParticipantsNotBannedForBusiness({
    actorUid: params.resellerId,
    counterpartyUids: [params.factory.uid],
  });

  try {
    const existingSnap = await getDoc(connRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      const status = String(existingData.approvalStatus || 'approved');
      if (status === 'approved') {
        return 'already_approved';
      }
      if (status === 'pending') {
        return 'already_pending';
      }
      await updateDoc(connRef, {
        approvalStatus: 'pending',
        resellerName: cleanResellerName,
        resellerStorefrontName: cleanStorefrontName,
        updatedAt: serverTimestamp(),
      });
      return 're_requested';
    }

    await setDoc(connRef, {
      resellerId: params.resellerId,
      resellerName: cleanResellerName,
      resellerStorefrontName: cleanStorefrontName,
      factoryId: params.factory.uid,
      factoryName: cleanFactoryName,
      approvalStatus: 'pending',
      deliveryPolicyType: params.factory.deliveryPolicy.type,
      deliveryPolicyValue: safeDeliveryValue,
      deliveryPolicyPickup: Boolean(params.factory.deliveryPolicy.allowCounterPickup),
      deliveryPolicyLabel: (params.factory.deliveryPolicy.label || '').slice(0, 160),
      reviewPhotos: true,
      paused: false,
      margins: buildDefaultMarginsMap(),
      approvedProductIds: [],
      rejectedProductIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return 'created';
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `connections/${connId}`);
    return 'created';
  }
}

export async function respondToResellerConnection(
  connectionId: string,
  decision: 'approved' | 'rejected'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'connections', connectionId), {
      approvalStatus: decision,
      paused: decision === 'approved' ? false : true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `connections/${connectionId}`);
  }
}

export async function updateRealConnection(
  connectionId: string,
  updates: Partial<{
    approvalStatus: ConnectionApprovalStatus;
    resellerName: string;
    resellerStorefrontName: string;
    reviewPhotos: boolean;
    paused: boolean;
    margins: Record<string, CategoryMargin>;
    approvedProductIds: string[];
    rejectedProductIds: string[];
  }>
): Promise<void> {
  const sanitized: Record<string, unknown> = { ...updates };
  if (typeof updates.resellerName === 'string') {
    sanitized.resellerName = updates.resellerName.trim().slice(0, 80);
  }
  if (typeof updates.resellerStorefrontName === 'string') {
    sanitized.resellerStorefrontName = updates.resellerStorefrontName.trim().slice(0, 80);
  }
  if (updates.margins) {
    sanitized.margins = cloneMarginsMap(updates.margins);
  }
  try {
    await updateDoc(doc(db, 'connections', connectionId), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `connections/${connectionId}`);
  }
}

/**
 * Unlinks a commercial partnership between reseller and manufacturer/advertiser.
 * Strictly removes ONLY the `connections/{connectionId}` link document —
 * NEVER deletes or modifies either party's storefront (`users`, `public_directory`, or `products`).
 */
export async function unlinkFactoryConnection(connectionId: string): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Faça login para desvincular a parceria.');
  }
  if (!connectionId.trim()) return;
  try {
    await deleteDoc(doc(db, 'connections', connectionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `connections/${connectionId}`);
  }
}

/**
 * Owner-only explicit storefront deletion.
 * No storefront is ever deleted automatically (including on device switches or backup restores).
 * Only the authenticated storefront owner (`auth.currentUser.uid === params.uid`) can execute this
 * after typing the explicit Portuguese confirmation phrase `EXCLUIR VITRINE`.
 * Preserves the owner's personal ChatFi account, conversations, contacts, calls, and ratings.
 */
export async function deleteOwnStorefrontByOwner(params: {
  uid: string;
  confirmText: string;
}): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  if (!currentUid || currentUid !== params.uid) {
    throw new Error('Somente o próprio dono da vitrine pode excluí-la.');
  }
  const normalizedConfirm = params.confirmText
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (normalizedConfirm !== 'EXCLUIR VITRINE') {
    throw new Error('Digite exatamente "EXCLUIR VITRINE" para confirmar a exclusão da sua vitrine.');
  }

  const userRef = doc(db, 'users', params.uid);
  const directoryRef = doc(db, 'public_directory', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');

  try {
    await updateDoc(userRef, {
      commercialMode: 'buyer',
      manufacturerActivated: false,
      resellerActivated: false,
      hasStorefront: false,
      storefrontName: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.uid}`);
  }

  try {
    const dirSnap = await getDoc(directoryRef);
    if (dirSnap.exists()) {
      await updateDoc(directoryRef, {
        role: 'normal',
        hasStorefront: false,
        storefrontName: '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `public_directory/${params.uid}`);
  }

  // Sync phone_index entries (best-effort; personal account stays discoverable as normal user)
  try {
    const privSnap = await getDoc(privateRef);
    const privData = privSnap.exists() ? (privSnap.data() as Record<string, unknown>) : null;
    const hashes = new Set<string>();
    if (privData?.phoneHash) hashes.add(String(privData.phoneHash));
    if (privData?.virtualLine) {
      const vlHash = await computeContactLookupHash(String(privData.virtualLine).toUpperCase());
      if (vlHash) hashes.add(vlHash);
    }
    await Promise.all(
      Array.from(hashes).map(async (h) => {
        const idxRef = doc(db, 'phone_index', h);
        const idxSnap = await getDoc(idxRef).catch(() => null);
        if (idxSnap && idxSnap.exists() && String(idxSnap.data().ownerId || '') === params.uid) {
          await updateDoc(idxRef, {
            role: 'normal',
            hasStorefront: false,
            storefrontName: '',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      })
    );
  } catch {
    // Non-fatal sync
  }
}

/**
 * Explicit owner-only In-App Account & Personal Data Deletion (Google Play Data Safety & LGPD).
 * - Requires typed exact phrase "EXCLUIR CONTA".
 * - Verifies recent sign-in or password reauthentication BEFORE removing any Firestore data.
 * - Never removes active `commercial_bans` entries (commercial ban evasion remains blocked).
 */
export async function deleteOwnAccountAndData(params: {
  uid: string;
  confirmText: string;
  password?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== params.uid) {
    throw new Error('Somente o próprio titular conectado pode excluir esta conta.');
  }

  const normalizedConfirm = params.confirmText
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (normalizedConfirm !== 'EXCLUIR CONTA') {
    throw new Error('Digite exatamente "EXCLUIR CONTA" para confirmar a exclusão definitiva.');
  }

  const hasPasswordProvider = currentUser.providerData.some((p) => p.providerId === 'password');
  if (params.password && params.password.trim().length > 0 && currentUser.email) {
    try {
      const cred = EmailAuthProvider.credential(currentUser.email, params.password);
      await reauthenticateWithCredential(currentUser, cred);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        throw new Error('Senha incorreta. Confira sua senha atual para excluir a conta.');
      }
      throw new Error(
        formatUserFacingFirestoreError(
          err,
          'Não foi possível validar sua senha atual para excluir a conta.'
        )
      );
    }
  } else {
    const lastSignInMs = currentUser.metadata?.lastSignInTime
      ? Date.parse(currentUser.metadata.lastSignInTime)
      : 0;
    const isRecentSignIn =
      Number.isFinite(lastSignInMs) && lastSignInMs > 0 && Date.now() - lastSignInMs <= 4 * 60 * 1000;
    if (!isRecentSignIn) {
      if (hasPasswordProvider && currentUser.email) {
        throw new Error(
          'Por segurança, digite sua senha atual no campo abaixo para confirmar a exclusão da conta.'
        );
      }
      throw new Error(
        'Por segurança, saia e entre novamente no aplicativo antes de confirmar a exclusão definitiva da conta.'
      );
    }
  }

  const uid = currentUser.uid;
  const userRef = doc(db, 'users', uid);
  const directoryRef = doc(db, 'public_directory', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'info');
  const pushRef = doc(db, 'push_endpoints', uid);
  const identityHashesRef = doc(db, 'commercial_identity_hashes', uid);

  const [userSnap, privSnap] = await Promise.all([
    getDoc(userRef).catch(() => null),
    getDoc(privateRef).catch(() => null),
  ]);
  const userData = userSnap?.exists() ? (userSnap.data() as Record<string, unknown>) : null;
  const privData = privSnap?.exists() ? (privSnap.data() as Record<string, unknown>) : null;
  const isBanned = Boolean(userData?.commercialBanned);

  // 1. Delete owner's own catalog products & partnership connections
  const deleteQueryDocs = async (q: Query<DocumentData>) => {
    const snap = await getDocs(q).catch(() => null);
    if (!snap || snap.empty) return;
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 200) {
      const batch = writeBatch(db);
      docs.slice(i, i + 200).forEach((d) => batch.delete(d.ref));
      await batch.commit().catch(() => {});
    }
  };

  await Promise.all([
    deleteQueryDocs(query(collection(db, 'products'), where('factoryId', '==', uid))),
    deleteQueryDocs(query(collection(db, 'connections'), where('factoryId', '==', uid))),
    deleteQueryDocs(query(collection(db, 'connections'), where('resellerId', '==', uid))),
    deleteQueryDocs(collection(db, 'users', uid, 'contacts')),
    deleteQueryDocs(collection(db, 'users', uid, 'devices')),
    deleteQueryDocs(query(collection(db, 'auth_requests'), where('uid', '==', uid))),
  ]);

  // 2. Delete phone_index lookups owned by this user
  const hashes = new Set<string>();
  if (privData?.phoneHash) hashes.add(String(privData.phoneHash));
  if (userData?.phoneHash) hashes.add(String(userData.phoneHash));
  const rawVirtualLine = String(privData?.virtualLine || userData?.virtualLine || '').trim();
  if (rawVirtualLine) {
    const vlHash = await computeContactLookupHash(rawVirtualLine.toUpperCase());
    if (vlHash) hashes.add(vlHash);
  }
  await Promise.all(
    Array.from(hashes).map(async (h) => {
      const idxRef = doc(db, 'phone_index', h);
      const idxSnap = await getDoc(idxRef).catch(() => null);
      if (idxSnap?.exists() && String(idxSnap.data().ownerId || '') === uid) {
        await deleteDoc(idxRef).catch(() => {});
      }
    })
  );

  // 3. Delete CPF registry & commercial links ONLY if account is NOT commercially banned
  // (commercial_bans documents always remain preserved to prevent ban evasion)
  const cpfHash = String(privData?.cpfHash || '').trim();
  if (!isBanned && /^[a-f0-9]{64}$/.test(cpfHash)) {
    await Promise.all([
      deleteDoc(doc(db, 'cpf_registry', cpfHash)).catch(() => {}),
      deleteDoc(doc(db, 'cpf_commercial_links', `${cpfHash}_virtual`)).catch(() => {}),
      deleteDoc(doc(db, 'cpf_commercial_links', `${cpfHash}_carrier_${uid}`)).catch(() => {}),
      deleteDoc(identityHashesRef).catch(() => {}),
    ]);
  }

  // 4. Delete push endpoints, public directory, private PII, and main user profile
  await Promise.all([
    deleteDoc(pushRef).catch(() => {}),
    deleteDoc(directoryRef).catch(() => {}),
    deleteDoc(privateRef).catch(() => {}),
  ]);
  await deleteDoc(userRef);

  // 5. Purge transient server-side messaging/push state
  try {
    const idToken = await currentUser.getIdToken();
    await fetch('/api/account/cleanup', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
  } catch {
    // Non-fatal server cleanup
  }

  // 6. Delete Firebase Authentication user
  await deleteUser(currentUser);
}

function parseOrderDocSnap(docSnap: {
  id: string;
  data: () => Record<string, unknown>;
}): MixedOrder {
  const d = docSnap.data();
  const createdMs =
    timestampToMs(d.createdAt as Timestamp | undefined) ||
    (typeof d.createdAtMs === 'number' ? d.createdAtMs : undefined);
  return {
    id: docSnap.id,
    orderCode: String(d.orderCode),
    buyerId: String(d.buyerId),
    buyerName: String(d.buyerName || ''),
    resellerId: String(d.resellerId),
    storefrontName: String(d.storefrontName || ''),
    factoryIds: Array.isArray(d.factoryIds) ? (d.factoryIds as string[]) : [],
    createdAt: formatTimestampShort(d.createdAt as Timestamp | undefined) || 'Agora',
    status: (d.status as OrderStatus) ?? 'pending_inquiry',
    subOrders: [],
    discountMode: (d.discountMode as 'fixed' | 'percent') ?? 'fixed',
    discountValue: Number(d.discountValue ?? 0),
    discountAmount: Number(d.discountAmount ?? 0),
    buyerSubtotal: Number(d.buyerSubtotal ?? 0),
    buyerFinalTotal: Number(d.buyerFinalTotal ?? 0),
    factoryCostTotal: Number(d.factoryCostTotal ?? 0),
    paymentMethod:
      d.paymentMethod === 'credit_card' || d.paymentMethod === 'pix'
        ? d.paymentMethod
        : undefined,
    installments: typeof d.installments === 'number' ? d.installments : undefined,
    buyerChargedTotal: typeof d.buyerChargedTotal === 'number' ? d.buyerChargedTotal : undefined,
    gatewayFee: typeof d.gatewayFee === 'number' ? d.gatewayFee : undefined,
    platformFeeGross: typeof d.platformFeeGross === 'number' ? d.platformFeeGross : undefined,
    platformFeeNet: typeof d.platformFeeNet === 'number' ? d.platformFeeNet : undefined,
    minimumFeeApplied:
      typeof d.minimumFeeApplied === 'boolean' ? d.minimumFeeApplied : undefined,
    splitFactoryNet: typeof d.splitFactoryNet === 'number' ? d.splitFactoryNet : undefined,
    splitResellerNet: typeof d.splitResellerNet === 'number' ? d.splitResellerNet : undefined,
    asaasChargeId: d.asaasChargeId ? String(d.asaasChargeId) : undefined,
    asaasChargeStatus: d.asaasChargeStatus ? String(d.asaasChargeStatus) : undefined,
    asaasInvoiceUrl: d.asaasInvoiceUrl ? String(d.asaasInvoiceUrl) : undefined,
    asaasPixPayload: d.asaasPixPayload ? String(d.asaasPixPayload) : undefined,
    createdAtMs: createdMs,
    stockReserved: typeof d.stockReserved === 'boolean' ? d.stockReserved : undefined,
    stockRestored: typeof d.stockRestored === 'boolean' ? d.stockRestored : undefined,
    reservationExpiresAtMs:
      typeof d.reservationExpiresAtMs === 'number' ? d.reservationExpiresAtMs : undefined,
    cancelledAtMs: typeof d.cancelledAtMs === 'number' ? d.cancelledAtMs : undefined,
    cancelReason: d.cancelReason ? String(d.cancelReason) : undefined,
    cancelledByUid: d.cancelledByUid ? String(d.cancelledByUid) : undefined,
    resellerReleasePreference:
      d.resellerReleasePreference === 'after_account_release' ||
      d.resellerReleasePreference === 'upon_carrier_receipt' ||
      d.resellerReleasePreference === 'after_delivery_confirmation'
        ? (d.resellerReleasePreference as ResellerReleasePreference)
        : undefined,
    resellerReleaseNote: d.resellerReleaseNote ? String(d.resellerReleaseNote) : undefined,
    buyerReleaseOption:
      d.buyerReleaseOption === 'upon_carrier_receipt' ||
      d.buyerReleaseOption === 'upon_product_in_hand'
        ? (d.buyerReleaseOption as BuyerReleaseOption)
        : undefined,
    mutualAwarenessConfirmed:
      typeof d.mutualAwarenessConfirmed === 'boolean'
        ? d.mutualAwarenessConfirmed
        : undefined,
    resellerShareReleaseStatus:
      d.resellerShareReleaseStatus === 'awaiting_payment' ||
      d.resellerShareReleaseStatus === 'held' ||
      d.resellerShareReleaseStatus === 'released_on_receipt' ||
      d.resellerShareReleaseStatus === 'released_on_delivery'
        ? (d.resellerShareReleaseStatus as ResellerShareReleaseStatus)
        : undefined,
    resellerShareReleasedAtMs:
      typeof d.resellerShareReleasedAtMs === 'number'
        ? d.resellerShareReleasedAtMs
        : undefined,
    resellerShareReleasedByUid: d.resellerShareReleasedByUid
      ? String(d.resellerShareReleasedByUid)
      : undefined,
    orderAgreementHistory: Array.isArray(d.orderAgreementHistory)
      ? (d.orderAgreementHistory as OrderAgreementHistoryEntry[])
      : undefined,
    deliveryAddress: d.deliveryAddress ? String(d.deliveryAddress) : undefined,
    volumeMarkingNote: d.volumeMarkingNote ? String(d.volumeMarkingNote) : undefined,
    deliveryAddressSubmittedAtMs:
      typeof d.deliveryAddressSubmittedAtMs === 'number'
        ? d.deliveryAddressSubmittedAtMs
        : undefined,
    factoryDeliveryMode:
      d.factoryDeliveryMode === 'customer_address' ||
      d.factoryDeliveryMode === 'reseller_address'
        ? (d.factoryDeliveryMode as 'reseller_address' | 'customer_address')
        : undefined,
    factoryDeliveryAddress: d.factoryDeliveryAddress
      ? String(d.factoryDeliveryAddress)
      : undefined,
    factoryVolumeMarkingNote: d.factoryVolumeMarkingNote
      ? String(d.factoryVolumeMarkingNote)
      : undefined,
    factoryDeliverySubmittedAtMs:
      typeof d.factoryDeliverySubmittedAtMs === 'number'
        ? d.factoryDeliverySubmittedAtMs
        : undefined,
    factoryShippingReceiptNote: d.factoryShippingReceiptNote
      ? String(d.factoryShippingReceiptNote)
      : undefined,
    factoryShippingReceiptUrl: d.factoryShippingReceiptUrl
      ? String(d.factoryShippingReceiptUrl)
      : undefined,
    factoryShippingDispatchedAtMs:
      typeof d.factoryShippingDispatchedAtMs === 'number'
        ? d.factoryShippingDispatchedAtMs
        : undefined,
    shippingReceiptNote: d.shippingReceiptNote ? String(d.shippingReceiptNote) : undefined,
    shippingReceiptUrl: d.shippingReceiptUrl ? String(d.shippingReceiptUrl) : undefined,
    shippingDispatchedAtMs:
      typeof d.shippingDispatchedAtMs === 'number' ? d.shippingDispatchedAtMs : undefined,
    mirroredToFactoryIds: Array.isArray(d.mirroredToFactoryIds)
      ? (d.mirroredToFactoryIds as string[])
      : undefined,
  };
}

function parseSubOrderDocSnap(docSnap: {
  id: string;
  data: () => Record<string, unknown>;
}): SubOrder {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    parentOrderId: String(d.parentOrderId),
    subOrderCode: String(d.subOrderCode),
    factoryId: String(d.factoryId),
    factoryName: String(d.factoryName || ''),
    resellerId: String(d.resellerId),
    buyerId: String(d.buyerId),
    anonymousGroupLabel: String(d.anonymousGroupLabel || 'Lote A'),
    deliveryPolicyLabel: String(d.deliveryPolicyLabel || ''),
    items: Array.isArray(d.items) ? (d.items as SubOrderLineItem[]) : [],
    status: (d.status as OrderStatus) ?? 'pending_inquiry',
    factoryCost: Number(d.factoryCost ?? 0),
    buyerSubtotal: Number(d.buyerSubtotal ?? 0),
    logisticsType: (d.logisticsType as LogisticsType) ?? 'none',
    logisticsCompany: String(d.logisticsCompany || ''),
    logisticsAddress: String(d.logisticsAddress || ''),
    receiptNote: d.receiptNote ? String(d.receiptNote) : undefined,
    receiptUrl: d.receiptUrl ? String(d.receiptUrl) : undefined,
    receiptAttached: Boolean(d.receiptAttached),
    carrierDeadlineDays:
      typeof d.carrierDeadlineDays === 'number' ? d.carrierDeadlineDays : undefined,
    carrierDeadlineAtMs:
      typeof d.carrierDeadlineAtMs === 'number' ? d.carrierDeadlineAtMs : undefined,
    carrierDeadlineExtensions:
      typeof d.carrierDeadlineExtensions === 'number' ? d.carrierDeadlineExtensions : undefined,
    carrierLastExtendedAtMs:
      typeof d.carrierLastExtendedAtMs === 'number' ? d.carrierLastExtendedAtMs : undefined,
    updatedAt: formatTimestampShort(d.updatedAt as Timestamp | undefined) || 'Agora',
  };
}

export interface OrdersPaginationMeta {
  hasMore: boolean;
  oldestMs: number | null;
  isLiveServerSync: boolean;
}

export function subscribeOrdersAndSubOrders(
  uid: string,
  callback: (orders: MixedOrder[], meta?: OrdersPaginationMeta) => void,
  pageSize = 25,
  scope?: RoleSubscriptionScope
): () => void {
  const includeReseller = scope?.includeReseller !== false;
  const includeManufacturer = scope?.includeManufacturer !== false;
  const subPageSize = Math.min(80, pageSize * 2);

  let o1: MixedOrder[] = [];
  let o2: MixedOrder[] = [];
  let o3: MixedOrder[] = [];
  let s1: SubOrder[] = [];
  let s2: SubOrder[] = [];
  let s3: SubOrder[] = [];

  const readyState = {
    o1: false,
    s1: false,
    o2: !includeReseller,
    s2: !includeReseller,
    o3: !includeManufacturer,
    s3: !includeManufacturer,
  };
  const fromCacheState = {
    o1: true,
    s1: true,
    o2: false,
    s2: false,
    o3: false,
    s3: false,
  };
  if (includeReseller) {
    fromCacheState.o2 = true;
    fromCacheState.s2 = true;
  }
  if (includeManufacturer) {
    fromCacheState.o3 = true;
    fromCacheState.s3 = true;
  }

  const emit = () => {
    const allReady =
      readyState.o1 &&
      readyState.s1 &&
      readyState.o2 &&
      readyState.s2 &&
      readyState.o3 &&
      readyState.s3;
    if (!allReady) return;

    const anyFromCache =
      fromCacheState.o1 ||
      fromCacheState.s1 ||
      (includeReseller && (fromCacheState.o2 || fromCacheState.s2)) ||
      (includeManufacturer && (fromCacheState.o3 || fromCacheState.s3));

    const subMap = new Map<string, SubOrder>();
    for (const s of [...s1, ...s2, ...s3]) {
      subMap.set(s.id, s);
    }
    const orderMap = new Map<string, MixedOrder>();
    for (const o of [...o1, ...o2, ...o3]) {
      orderMap.set(o.id, {
        ...o,
        subOrders: Array.from(subMap.values()).filter((sub) => sub.parentOrderId === o.id),
      });
    }
    const sortedOrders = Array.from(orderMap.values()).sort(
      (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
    );
    const oldestMs = sortedOrders.reduce<number | null>((min, o) => {
      if (!o.createdAtMs) return min;
      return min === null ? o.createdAtMs : Math.min(min, o.createdAtMs);
    }, null);
    const hasMore =
      o1.length >= pageSize ||
      (includeReseller && o2.length >= pageSize) ||
      (includeManufacturer && o3.length >= pageSize);
    callback(sortedOrders, {
      hasMore,
      oldestMs,
      isLiveServerSync: !anyFromCache,
    });
  };

  const metaOpts = { includeMetadataChanges: true };

  const unsubs: Array<() => void> = [
    subscribeWithIndexFallback(
      query(
        collection(db, 'orders'),
        where('buyerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(pageSize)
      ),
      query(collection(db, 'orders'), where('buyerId', '==', uid), limit(pageSize)),
      (s) => {
        const nextFromCache = Boolean(s.metadata?.fromCache);
        if (readyState.o1 && fromCacheState.o1 === nextFromCache && s.docChanges().length === 0) {
          return;
        }
        o1 = s.docs.map((ds) =>
          parseOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
        );
        readyState.o1 = true;
        fromCacheState.o1 = nextFromCache;
        emit();
      },
      (e) => {
        readyState.o1 = true;
        fromCacheState.o1 = false;
        handleFirestoreError(e, OperationType.LIST, 'orders');
        emit();
      },
      metaOpts
    ),
    subscribeWithIndexFallback(
      query(
        collection(db, 'sub_orders'),
        where('buyerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(subPageSize)
      ),
      query(collection(db, 'sub_orders'), where('buyerId', '==', uid), limit(subPageSize)),
      (s) => {
        const nextFromCache = Boolean(s.metadata?.fromCache);
        if (readyState.s1 && fromCacheState.s1 === nextFromCache && s.docChanges().length === 0) {
          return;
        }
        s1 = s.docs.map((ds) =>
          parseSubOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
        );
        readyState.s1 = true;
        fromCacheState.s1 = nextFromCache;
        emit();
      },
      (e) => {
        readyState.s1 = true;
        fromCacheState.s1 = false;
        handleFirestoreError(e, OperationType.LIST, 'sub_orders');
        emit();
      },
      metaOpts
    ),
  ];

  if (includeReseller) {
    unsubs.push(
      subscribeWithIndexFallback(
        query(
          collection(db, 'orders'),
          where('resellerId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(pageSize)
        ),
        query(collection(db, 'orders'), where('resellerId', '==', uid), limit(pageSize)),
        (s) => {
          const nextFromCache = Boolean(s.metadata?.fromCache);
          if (readyState.o2 && fromCacheState.o2 === nextFromCache && s.docChanges().length === 0) {
            return;
          }
          o2 = s.docs.map((ds) =>
            parseOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          readyState.o2 = true;
          fromCacheState.o2 = nextFromCache;
          emit();
        },
        (e) => {
          readyState.o2 = true;
          fromCacheState.o2 = false;
          handleFirestoreError(e, OperationType.LIST, 'orders');
          emit();
        },
        metaOpts
      ),
      subscribeWithIndexFallback(
        query(
          collection(db, 'sub_orders'),
          where('resellerId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(subPageSize)
        ),
        query(collection(db, 'sub_orders'), where('resellerId', '==', uid), limit(subPageSize)),
        (s) => {
          const nextFromCache = Boolean(s.metadata?.fromCache);
          if (readyState.s2 && fromCacheState.s2 === nextFromCache && s.docChanges().length === 0) {
            return;
          }
          s2 = s.docs.map((ds) =>
            parseSubOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          readyState.s2 = true;
          fromCacheState.s2 = nextFromCache;
          emit();
        },
        (e) => {
          readyState.s2 = true;
          fromCacheState.s2 = false;
          handleFirestoreError(e, OperationType.LIST, 'sub_orders');
          emit();
        },
        metaOpts
      )
    );
  }

  if (includeManufacturer) {
    unsubs.push(
      subscribeWithIndexFallback(
        query(
          collection(db, 'orders'),
          where('factoryIds', 'array-contains', uid),
          orderBy('createdAt', 'desc'),
          limit(pageSize)
        ),
        query(
          collection(db, 'orders'),
          where('factoryIds', 'array-contains', uid),
          limit(pageSize)
        ),
        (s) => {
          const nextFromCache = Boolean(s.metadata?.fromCache);
          if (readyState.o3 && fromCacheState.o3 === nextFromCache && s.docChanges().length === 0) {
            return;
          }
          o3 = s.docs.map((ds) =>
            parseOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          readyState.o3 = true;
          fromCacheState.o3 = nextFromCache;
          emit();
        },
        (e) => {
          readyState.o3 = true;
          fromCacheState.o3 = false;
          handleFirestoreError(e, OperationType.LIST, 'orders');
          emit();
        },
        metaOpts
      ),
      subscribeWithIndexFallback(
        query(
          collection(db, 'sub_orders'),
          where('factoryId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(subPageSize)
        ),
        query(collection(db, 'sub_orders'), where('factoryId', '==', uid), limit(subPageSize)),
        (s) => {
          const nextFromCache = Boolean(s.metadata?.fromCache);
          if (readyState.s3 && fromCacheState.s3 === nextFromCache && s.docChanges().length === 0) {
            return;
          }
          s3 = s.docs.map((ds) =>
            parseSubOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          readyState.s3 = true;
          fromCacheState.s3 = nextFromCache;
          emit();
        },
        (e) => {
          readyState.s3 = true;
          fromCacheState.s3 = false;
          handleFirestoreError(e, OperationType.LIST, 'sub_orders');
          emit();
        },
        metaOpts
      )
    );
  }

  return () => unsubs.forEach((u) => u());
}

export async function fetchOrderByIdOnce(
  orderId: string,
  uid: string
): Promise<MixedOrder | null> {
  const cleanOrderId = orderId.trim();
  if (!cleanOrderId || !uid) return null;
  try {
    const orderRef = doc(db, 'orders', cleanOrderId);
    let snap;
    try {
      snap = await getDocFromServer(orderRef);
    } catch (serverErr) {
      const code =
        typeof serverErr === 'object' && serverErr !== null && 'code' in serverErr
          ? String((serverErr as { code?: unknown }).code || '').toLowerCase()
          : '';
      if (code.includes('permission-denied') || code.includes('not-found')) {
        return null;
      }
      snap = await getDoc(orderRef);
    }
    if (!snap.exists()) return null;
    const baseOrder = parseOrderDocSnap({
      id: snap.id,
      data: () => snap.data() as Record<string, unknown>,
    });

    const roleField: 'buyerId' | 'resellerId' | 'factoryId' | null =
      baseOrder.buyerId === uid
        ? 'buyerId'
        : baseOrder.resellerId === uid
          ? 'resellerId'
          : baseOrder.factoryIds.includes(uid)
            ? 'factoryId'
            : null;

    if (!roleField) return baseOrder;

    const subQ = query(
      collection(db, 'sub_orders'),
      where('parentOrderId', '==', cleanOrderId),
      where(roleField, '==', uid),
      limit(20)
    );
    let subSnap: QuerySnapshot<DocumentData> | null = null;
    try {
      subSnap = await getDocsFromServer(subQ);
    } catch {
      subSnap = await getDocs(subQ).catch(() => null);
    }
    const subOrders = subSnap
      ? subSnap.docs.map((ds) =>
          parseSubOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
        )
      : [];
    return {
      ...baseOrder,
      subOrders,
    };
  } catch {
    return null;
  }
}

export async function fetchOlderOrdersPage(params: {
  uid: string;
  beforeMs: number;
  pageSize?: number;
  includeReseller?: boolean;
  includeManufacturer?: boolean;
}): Promise<{ orders: MixedOrder[]; hasMore: boolean; oldestMs: number | null }> {
  const pageSize = params.pageSize ?? 25;
  if (!params.uid || !params.beforeMs) {
    return { orders: [], hasMore: false, oldestMs: null };
  }
  const includeReseller = params.includeReseller !== false;
  const includeManufacturer = params.includeManufacturer !== false;
  const cursorTs = Timestamp.fromMillis(params.beforeMs);
  const subPageSize = Math.min(80, pageSize * 2);

  const safeGet = async (q: Query<DocumentData>): Promise<QuerySnapshot<DocumentData> | null> => {
    try {
      return await getDocs(q);
    } catch (error) {
      if (isMissingIndexError(error)) return null;
      throw error;
    }
  };

  try {
    const [bO, rO, fO, bS, rS, fS] = await Promise.all([
      safeGet(
        query(
          collection(db, 'orders'),
          where('buyerId', '==', params.uid),
          orderBy('createdAt', 'desc'),
          startAfter(cursorTs),
          limit(pageSize)
        )
      ),
      includeReseller
        ? safeGet(
            query(
              collection(db, 'orders'),
              where('resellerId', '==', params.uid),
              orderBy('createdAt', 'desc'),
              startAfter(cursorTs),
              limit(pageSize)
            )
          )
        : Promise.resolve(null),
      includeManufacturer
        ? safeGet(
            query(
              collection(db, 'orders'),
              where('factoryIds', 'array-contains', params.uid),
              orderBy('createdAt', 'desc'),
              startAfter(cursorTs),
              limit(pageSize)
            )
          )
        : Promise.resolve(null),
      safeGet(
        query(
          collection(db, 'sub_orders'),
          where('buyerId', '==', params.uid),
          orderBy('createdAt', 'desc'),
          startAfter(cursorTs),
          limit(subPageSize)
        )
      ),
      includeReseller
        ? safeGet(
            query(
              collection(db, 'sub_orders'),
              where('resellerId', '==', params.uid),
              orderBy('createdAt', 'desc'),
              startAfter(cursorTs),
              limit(subPageSize)
            )
          )
        : Promise.resolve(null),
      includeManufacturer
        ? safeGet(
            query(
              collection(db, 'sub_orders'),
              where('factoryId', '==', params.uid),
              orderBy('createdAt', 'desc'),
              startAfter(cursorTs),
              limit(subPageSize)
            )
          )
        : Promise.resolve(null),
    ]);

    const subMap = new Map<string, SubOrder>();
    for (const snap of [bS, rS, fS]) {
      if (!snap) continue;
      for (const ds of snap.docs) {
        subMap.set(
          ds.id,
          parseSubOrderDocSnap({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
        );
      }
    }

    const orderMap = new Map<string, MixedOrder>();
    for (const snap of [bO, rO, fO]) {
      if (!snap) continue;
      for (const ds of snap.docs) {
        const parsed = parseOrderDocSnap({
          id: ds.id,
          data: () => ds.data() as Record<string, unknown>,
        });
        orderMap.set(parsed.id, {
          ...parsed,
          subOrders: Array.from(subMap.values()).filter((sub) => sub.parentOrderId === parsed.id),
        });
      }
    }

    const sorted = Array.from(orderMap.values()).sort(
      (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
    );
    const oldestMs = sorted.reduce<number | null>((min, o) => {
      if (!o.createdAtMs) return min;
      return min === null ? o.createdAtMs : Math.min(min, o.createdAtMs);
    }, null);
    const hasMore =
      (bO?.docs.length ?? 0) >= pageSize ||
      (rO?.docs.length ?? 0) >= pageSize ||
      (fO?.docs.length ?? 0) >= pageSize;

    return { orders: sorted, hasMore, oldestMs };
  } catch (error) {
    if (isMissingIndexError(error)) {
      return { orders: [], hasMore: false, oldestMs: null };
    }
    handleFirestoreError(error, OperationType.LIST, 'orders');
  }
}

export async function createRealMixedOrder(params: {
  orderId: string;
  orderCode: string;
  buyerId: string;
  buyerName: string;
  resellerId: string;
  storefrontName: string;
  subOrders: SubOrder[];
  buyerSubtotal: number;
  buyerFinalTotal: number;
  factoryCostTotal: number;
  paymentMethod?: 'pix' | 'credit_card';
  installments?: number;
  buyerChargedTotal?: number;
  gatewayFee?: number;
  platformFeeGross?: number;
  platformFeeNet?: number;
  minimumFeeApplied?: boolean;
  splitFactoryNet?: number;
  splitResellerNet?: number;
  resellerReleasePreference?: ResellerReleasePreference;
  resellerReleaseNote?: string;
  buyerReleaseOption?: BuyerReleaseOption;
  mutualAwarenessConfirmed?: boolean;
}): Promise<void> {
  const factoryIds = Array.from(new Set(params.subOrders.map((s) => s.factoryId)));

  // Enforce ChatFi commercial ban across buyer, reseller, and factories
  await assertParticipantsNotBannedForBusiness({
    actorUid: params.buyerId,
    counterpartyUids: [params.resellerId, ...factoryIds],
  });

  const nowMs = Date.now();
  const reservationExpiresAtMs = nowMs + 2 * 60 * 60 * 1000;

  // Aggregate requested quantities per product (and per selected color) so checkout atomically reserves stock for 2h
  const requestedByProduct = new Map<
    string,
    { qty: number; name: string; byColor: Map<string, number> }
  >();
  for (const sub of params.subOrders) {
    for (const item of sub.items) {
      if (!item.productId || item.boxesRequested <= 0) continue;
      const prev = requestedByProduct.get(item.productId) || {
        qty: 0,
        name: item.productName || 'Produto',
        byColor: new Map<string, number>(),
      };
      prev.qty += item.boxesRequested;
      if (item.productName) prev.name = item.productName;
      const colorKey = normalizeColorKey(item.selectedColor);
      if (colorKey) {
        prev.byColor.set(colorKey, (prev.byColor.get(colorKey) || 0) + item.boxesRequested);
      }
      requestedByProduct.set(item.productId, prev);
    }
  }

  try {
    const initialHistory: OrderAgreementHistoryEntry[] = [
      createAgreementHistoryEntry({
        actorUid: params.buyerId,
        actorRole: 'buyer',
        actorName: params.buyerName,
        eventType: 'order_created_terms',
        timestampMs: nowMs,
        summary: `Ciência mútua registrada: Vendedor (${getResellerReleaseOptionMeta(params.resellerReleasePreference).shortLabel}) · Cliente (${getBuyerReleaseOptionMeta(params.buyerReleaseOption).shortLabel})`,
      }),
    ];

    const orderDoc: Record<string, unknown> = {
      orderCode: params.orderCode,
      buyerId: params.buyerId,
      buyerName: params.buyerName.slice(0, 80),
      resellerId: params.resellerId,
      storefrontName: params.storefrontName.slice(0, 80),
      factoryIds,
      status: 'pending_inquiry',
      discountMode: 'fixed',
      discountValue: 0,
      discountAmount: 0,
      buyerSubtotal: params.buyerSubtotal,
      buyerFinalTotal: params.buyerFinalTotal,
      factoryCostTotal: params.factoryCostTotal,
      createdAtMs: nowMs,
      stockReserved: true,
      stockRestored: false,
      reservationExpiresAtMs,
      resellerShareReleaseStatus: 'awaiting_payment',
      mutualAwarenessConfirmed: Boolean(params.mutualAwarenessConfirmed ?? true),
      orderAgreementHistory: initialHistory,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.resellerReleasePreference) {
      orderDoc.resellerReleasePreference = params.resellerReleasePreference;
    }
    if (params.resellerReleaseNote && params.resellerReleaseNote.trim()) {
      orderDoc.resellerReleaseNote = params.resellerReleaseNote.trim().slice(0, 240);
    }
    if (params.buyerReleaseOption) {
      orderDoc.buyerReleaseOption = params.buyerReleaseOption;
    }
    if (params.paymentMethod) orderDoc.paymentMethod = params.paymentMethod;
    if (typeof params.installments === 'number') orderDoc.installments = params.installments;
    if (typeof params.buyerChargedTotal === 'number') {
      orderDoc.buyerChargedTotal = params.buyerChargedTotal;
    }
    if (typeof params.gatewayFee === 'number') orderDoc.gatewayFee = params.gatewayFee;
    if (typeof params.platformFeeGross === 'number') {
      orderDoc.platformFeeGross = params.platformFeeGross;
    }
    if (typeof params.platformFeeNet === 'number') orderDoc.platformFeeNet = params.platformFeeNet;
    if (typeof params.minimumFeeApplied === 'boolean') {
      orderDoc.minimumFeeApplied = params.minimumFeeApplied;
    }
    if (typeof params.splitFactoryNet === 'number') {
      orderDoc.splitFactoryNet = params.splitFactoryNet;
    }
    if (typeof params.splitResellerNet === 'number') {
      orderDoc.splitResellerNet = params.splitResellerNet;
    }

    await runTransaction(db, async (tx) => {
      const productUpdates: Array<{
        ref: ReturnType<typeof doc>;
        nextStock: number;
        soldOut: boolean;
        nextColorVariants?: ProductColorVariant[];
      }> = [];

      for (const [productId, reqInfo] of requestedByProduct.entries()) {
        const prodRef = doc(db, 'products', productId);
        const prodSnap = await tx.get(prodRef);
        if (!prodSnap.exists()) {
          throw new Error(`Produto "${reqInfo.name}" não está mais disponível no catálogo.`);
        }
        const pData = prodSnap.data() as Record<string, unknown>;
        const existingColors = sanitizeProductColorVariants(pData.colorVariants);
        const currentStock =
          existingColors.length > 0
            ? sumColorVariantsStock(existingColors)
            : Math.max(0, Number(pData.stockBoxes ?? 0));
        if (currentStock < reqInfo.qty) {
          throw new Error(
            `Estoque insuficiente para "${reqInfo.name}". Disponível: ${currentStock}.`
          );
        }

        let nextStock = currentStock - reqInfo.qty;
        let nextColorVariants: ProductColorVariant[] | undefined;

        if (existingColors.length > 0 && reqInfo.byColor.size > 0) {
          const adjusted = adjustColorVariantsStock(existingColors, reqInfo.byColor, 'deduct');
          if (adjusted.insufficientColor) {
            throw new Error(
              `Estoque insuficiente para "${reqInfo.name}" na cor ${adjusted.insufficientColor.name}. Disponível: ${adjusted.insufficientColor.available}.`
            );
          }
          nextColorVariants = adjusted.nextVariants;
          nextStock = adjusted.nextTotalStock;
        }

        productUpdates.push({
          ref: prodRef,
          nextStock,
          soldOut: nextStock <= 0 ? true : Boolean(pData.isSoldOutToday),
          nextColorVariants,
        });
      }

      tx.set(doc(db, 'orders', params.orderId), orderDoc);
      for (const pu of productUpdates) {
        const updatePayload: Record<string, unknown> = {
          stockBoxes: pu.nextStock,
          isSoldOutToday: pu.soldOut,
          lastStockOrderId: params.orderId,
          updatedAt: serverTimestamp(),
        };
        if (pu.nextColorVariants) {
          updatePayload.colorVariants = pu.nextColorVariants;
        }
        tx.update(pu.ref, updatePayload);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `orders/${params.orderId}`);
  }

  for (const sub of params.subOrders) {
    try {
      await setDoc(doc(db, 'sub_orders', sub.id), {
        parentOrderId: params.orderId,
        subOrderCode: sub.subOrderCode,
        factoryId: sub.factoryId,
        factoryName: sub.factoryName.slice(0, 100),
        resellerId: params.resellerId,
        buyerId: params.buyerId,
        anonymousGroupLabel: sub.anonymousGroupLabel,
        deliveryPolicyLabel: sub.deliveryPolicyLabel.slice(0, 160),
        items: sub.items,
        status: 'pending_inquiry',
        factoryCost: sub.factoryCost,
        buyerSubtotal: sub.buyerSubtotal,
        logisticsType: 'none',
        logisticsCompany: '',
        logisticsAddress: '',
        receiptAttached: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `sub_orders/${sub.id}`);
    }
  }

  // Due date +7 days formatted DD/MM/YYYY
  const due = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const dueDate = `${due.getDate().toString().padStart(2, '0')}/${(due.getMonth() + 1)
    .toString()
    .padStart(2, '0')}/${due.getFullYear()}`;

  // Dual Layer 2: Reseller <-> Buyer
  const payBuyerId = `pay_rb_${params.orderId}`;
  try {
    const payBuyerDoc: Record<string, unknown> = {
      orderId: params.orderId,
      orderCode: params.orderCode,
      layer: 'reseller_buyer',
      ownerId: params.resellerId,
      counterpartyId: params.buyerId,
      buyerId: params.buyerId,
      counterpartyName: params.buyerName.slice(0, 100),
      amount: params.buyerFinalTotal,
      costReference: params.factoryCostTotal,
      method: params.paymentMethod === 'credit_card' ? 'Cartão' : 'À vista',
      status: 'Aguardando',
      dueDate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof params.gatewayFee === 'number') payBuyerDoc.gatewayFee = params.gatewayFee;
    if (typeof params.platformFeeGross === 'number') {
      payBuyerDoc.platformFeeGross = params.platformFeeGross;
    }
    if (typeof params.platformFeeNet === 'number') {
      payBuyerDoc.platformFeeNet = params.platformFeeNet;
    }
    if (typeof params.splitResellerNet === 'number') {
      payBuyerDoc.netAmount = params.splitResellerNet;
    }
    await setDoc(doc(db, 'payments', payBuyerId), payBuyerDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `payments/${payBuyerId}`);
  }

  // Dual Layer 1: Factory <-> Reseller
  for (const sub of params.subOrders) {
    const payFactoryId = `pay_fr_${sub.id}`;
    try {
      await setDoc(doc(db, 'payments', payFactoryId), {
        orderId: params.orderId,
        orderCode: params.orderCode,
        subOrderCode: sub.subOrderCode,
        layer: 'factory_reseller',
        ownerId: sub.factoryId,
        counterpartyId: params.resellerId,
        buyerId: params.buyerId,
        counterpartyName: params.storefrontName.slice(0, 100),
        amount: sub.factoryCost,
        method: 'Notinha',
        status: 'Aguardando',
        dueDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `payments/${payFactoryId}`);
    }
  }
}

export async function updateRealOrder(
  orderId: string,
  updates: Partial<{
    status: OrderStatus;
    discountMode: 'fixed' | 'percent';
    discountValue: number;
    discountAmount: number;
    buyerSubtotal: number;
    buyerFinalTotal: number;
    factoryCostTotal: number;
    paymentMethod: 'pix' | 'credit_card';
    installments: number;
    buyerChargedTotal: number;
    gatewayFee: number;
    platformFeeGross: number;
    platformFeeNet: number;
    minimumFeeApplied: boolean;
    splitFactoryNet: number;
    splitResellerNet: number;
    stockReserved: boolean;
    asaasChargeId: string;
    asaasChargeStatus: string;
    asaasInvoiceUrl: string;
    asaasPixPayload: string;
    resellerReleasePreference: ResellerReleasePreference;
    resellerReleaseNote: string;
    buyerReleaseOption: BuyerReleaseOption;
    mutualAwarenessConfirmed: boolean;
    resellerShareReleaseStatus: ResellerShareReleaseStatus;
    resellerShareReleasedAtMs: number;
    resellerShareReleasedByUid: string;
    orderAgreementHistory: OrderAgreementHistoryEntry[];
    deliveryAddress: string;
    volumeMarkingNote: string;
    deliveryAddressSubmittedAtMs: number;
    factoryDeliveryMode: 'reseller_address' | 'customer_address';
    factoryDeliveryAddress: string;
    factoryVolumeMarkingNote: string;
    factoryDeliverySubmittedAtMs: number;
    factoryShippingReceiptNote: string;
    factoryShippingReceiptUrl: string;
    factoryShippingDispatchedAtMs: number;
    shippingReceiptNote: string;
    shippingReceiptUrl: string;
    shippingDispatchedAtMs: number;
    mirroredToFactoryIds: string[];
  }>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function updateRealSubOrder(
  subOrderId: string,
  updates: Partial<{
    items: SubOrderLineItem[];
    status: OrderStatus;
    factoryCost: number;
    buyerSubtotal: number;
    logisticsType: LogisticsType;
    logisticsCompany: string;
    logisticsAddress: string;
    receiptNote: string;
    receiptUrl: string;
    receiptAttached: boolean;
    carrierDeadlineDays: number;
    carrierDeadlineAtMs: number;
    carrierDeadlineExtensions: number;
    carrierLastExtendedAtMs: number;
  }>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'sub_orders', subOrderId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sub_orders/${subOrderId}`);
  }
}

export function subscribePayments(
  uid: string,
  callback: (payments: DualPaymentRecord[]) => void,
  limitCount = 25,
  scope?: { includeOwner?: boolean; includeCounterparty?: boolean }
): () => void {
  const includeOwner = scope?.includeOwner !== false;
  const includeCounterparty = scope?.includeCounterparty !== false;
  if (!uid || (!includeOwner && !includeCounterparty)) {
    callback([]);
    return () => {};
  }

  let p1: DualPaymentRecord[] = [];
  let p2: DualPaymentRecord[] = [];

  const emit = () => {
    const map = new Map<string, DualPaymentRecord>();
    for (const p of [...p1, ...p2]) {
      map.set(p.id, p);
    }
    callback(Array.from(map.values()));
  };

  const parse = (docSnap: { id: string; data: () => Record<string, unknown> }): DualPaymentRecord => {
    const d = docSnap.data();
    return {
      id: docSnap.id,
      orderId: String(d.orderId),
      orderCode: String(d.orderCode),
      subOrderCode: d.subOrderCode ? String(d.subOrderCode) : undefined,
      layer: (d.layer as 'factory_reseller' | 'reseller_buyer') ?? 'reseller_buyer',
      ownerId: String(d.ownerId),
      counterpartyId: String(d.counterpartyId),
      buyerId: d.buyerId ? String(d.buyerId) : undefined,
      counterpartyName: String(d.counterpartyName || ''),
      amount: Number(d.amount ?? 0),
      costReference: typeof d.costReference === 'number' ? d.costReference : undefined,
      gatewayFee: typeof d.gatewayFee === 'number' ? d.gatewayFee : undefined,
      platformFeeGross: typeof d.platformFeeGross === 'number' ? d.platformFeeGross : undefined,
      platformFeeNet: typeof d.platformFeeNet === 'number' ? d.platformFeeNet : undefined,
      netAmount: typeof d.netAmount === 'number' ? d.netAmount : undefined,
      asaasChargeId: d.asaasChargeId ? String(d.asaasChargeId) : undefined,
      asaasChargeStatus: d.asaasChargeStatus ? String(d.asaasChargeStatus) : undefined,
      method: (d.method as PaymentMethod) ?? 'À vista',
      status: (d.status as PaymentStatus) ?? 'Aguardando',
      dueDate: String(d.dueDate || ''),
      lastReminderSent: d.lastReminderSent ? String(d.lastReminderSent) : undefined,
    };
  };

  const unsubs: Array<() => void> = [];

  if (includeOwner) {
    unsubs.push(
      subscribeWithIndexFallback(
        query(
          collection(db, 'payments'),
          where('ownerId', '==', uid),
          orderBy('updatedAt', 'desc'),
          limit(limitCount)
        ),
        query(collection(db, 'payments'), where('ownerId', '==', uid), limit(limitCount)),
        (snap) => {
          p1 = snap.docs.map((ds) =>
            parse({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          emit();
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'payments')
      )
    );
  }

  if (includeCounterparty) {
    unsubs.push(
      subscribeWithIndexFallback(
        query(
          collection(db, 'payments'),
          where('counterpartyId', '==', uid),
          orderBy('updatedAt', 'desc'),
          limit(limitCount)
        ),
        query(collection(db, 'payments'), where('counterpartyId', '==', uid), limit(limitCount)),
        (snap) => {
          p2 = snap.docs.map((ds) =>
            parse({ id: ds.id, data: () => ds.data() as Record<string, unknown> })
          );
          emit();
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'payments')
      )
    );
  }

  return () => unsubs.forEach((u) => u());
}

export async function updateRealPayment(
  paymentId: string,
  updates: Partial<{
    amount: number;
    costReference: number;
    gatewayFee: number;
    platformFeeGross: number;
    platformFeeNet: number;
    netAmount: number;
    asaasChargeId: string;
    asaasChargeStatus: string;
    method: PaymentMethod;
    status: PaymentStatus;
    lastReminderSent: string;
  }>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'payments', paymentId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payments/${paymentId}`);
  }
}

export type PublicStorefrontProfileSnapshot = {
  uid: string;
  displayName: string;
  avatarUrl?: string;
  virtualLine?: string;
  commercialMode: CommercialMode;
  hasStorefront: boolean;
  storefrontName: string;
  factoryName: string;
  anchorDiscountPercent: number;
  deliveryPolicy: MinimumDeliveryPolicy;
  subscriptionStatus: SubscriptionStatus;
  ratingAverage: number;
  ratingCount: number;
  commercialBanned: boolean;
  resellerReleasePreference?: ResellerReleasePreference;
  resellerReleaseNote?: string;
  defaultCarrierDeadlineDays?: number;
};

export async function fetchPublicUserStorefront(
  uid: string,
  options?: { forceRefresh?: boolean }
): Promise<PublicStorefrontProfileSnapshot | null> {
  if (!uid) return null;
  if (!options?.forceRefresh) {
    const cached = getCachedUserStorefront<PublicStorefrontProfileSnapshot>(uid);
    if (cached) return cached;
  }
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    const commercialBanned = Boolean(d.commercialBanned);
    const subCycle = evaluateSubscriptionCycle({
      rawStatus: (d.subscriptionStatus as SubscriptionStatus) ?? 'free',
      subscriptionEndsAt: typeof d.subscriptionEndsAt === 'number' ? d.subscriptionEndsAt : 0,
      trialEndsAt: typeof d.trialEndsAt === 'number' ? d.trialEndsAt : 0,
    });
    const parsed: PublicStorefrontProfileSnapshot = {
      uid,
      displayName: String(d.displayName || ''),
      avatarUrl: d.avatarUrl ? String(d.avatarUrl) : undefined,
      virtualLine: d.virtualLine ? String(d.virtualLine) : undefined,
      commercialMode: commercialBanned
        ? 'buyer'
        : ((d.commercialMode as CommercialMode) ?? 'buyer'),
      hasStorefront: commercialBanned ? false : Boolean(d.hasStorefront),
      storefrontName: String(d.storefrontName || d.factoryName || d.displayName || ''),
      factoryName: String(d.factoryName || d.displayName || ''),
      anchorDiscountPercent: Math.min(
        80,
        Math.max(0, Math.round(Number(d.anchorDiscountPercent ?? 0) || 0))
      ),
      deliveryPolicy: {
        type: (d.deliveryPolicyType as MinimumDeliveryPolicy['type']) ?? 'pieces',
        value: Number(d.deliveryPolicyValue ?? 1),
        allowCounterPickup: Boolean(d.deliveryPolicyPickup ?? false),
        label: String(d.deliveryPolicyLabel || ''),
      },
      subscriptionStatus: subCycle.effectiveStatus,
      ratingAverage: Number(d.ratingAverage ?? 0) || 0,
      ratingCount: Math.max(0, Math.round(Number(d.ratingCount ?? 0) || 0)),
      commercialBanned,
      resellerReleasePreference:
        d.resellerReleasePreference === 'after_account_release' ||
        d.resellerReleasePreference === 'upon_carrier_receipt' ||
        d.resellerReleasePreference === 'after_delivery_confirmation'
          ? (d.resellerReleasePreference as ResellerReleasePreference)
          : undefined,
      resellerReleaseNote: d.resellerReleaseNote ? String(d.resellerReleaseNote) : undefined,
      defaultCarrierDeadlineDays:
        typeof d.defaultCarrierDeadlineDays === 'number' && d.defaultCarrierDeadlineDays >= 1
          ? Math.round(d.defaultCarrierDeadlineDays)
          : undefined,
    };
    setCachedUserStorefront(uid, parsed);
    return parsed;
  } catch {
    return null;
  }
}

// --- UNIFIED CPF + RECOVERY EMAIL AUTHENTICATION (STRICT 1 VIRTUAL LINE PER CPF) ---

export class CpfAuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'CpfAuthError';
  }
}

function formatDateTimePtBr(ts: Timestamp | undefined): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Agora';
  const d = ts.toDate();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} às ${hh}:${min}`;
}

export async function checkCpfRegistered(
  cpfRaw: string
): Promise<{ exists: boolean; virtualLine?: string }> {
  if (!isValidCpf(cpfRaw)) return { exists: false };
  const cpfHash = await hashCpfSha256(cpfRaw);
  if (!cpfHash) return { exists: false };
  const cpfRef = doc(db, 'cpf_registry', cpfHash);
  try {
    const snap = await getDocFromServer(cpfRef).catch(() => getDoc(cpfRef));
    if (!snap.exists()) return { exists: false };
    return {
      exists: true,
      virtualLine: String(snap.data().virtualLine || ''),
    };
  } catch {
    return { exists: false };
  }
}

export async function fetchOwnedCpfRegistration(
  uid: string,
  cpfRaw?: string
): Promise<{ cpfHash: string; virtualLine: string; recoveryEmail: string } | null> {
  if (!uid || !cpfRaw || !isValidCpf(cpfRaw)) return null;
  const cpfHash = await hashCpfSha256(cpfRaw);
  if (!cpfHash) return null;
  try {
    const snap = await getDocFromServer(doc(db, 'cpf_registry', cpfHash)).catch(() =>
      getDoc(doc(db, 'cpf_registry', cpfHash))
    );
    if (!snap.exists()) return null;
    const data = snap.data();
    if (String(data.ownerId || '') !== uid) return null;
    return {
      cpfHash,
      virtualLine: String(data.virtualLine || ''),
      recoveryEmail: String(data.recoveryEmail || ''),
    };
  } catch {
    return null;
  }
}

export async function registerAccountWithCpf(params: {
  name: string;
  cpfRaw: string;
  recoveryEmail: string;
  password: string;
  statusMessage?: string;
  avatarUrl?: string;
  deviceInfo?: LocalDeviceInfo;
}): Promise<{ user: User; virtualLine: string }> {
  const cleanName = params.name.trim();
  const cleanEmail = params.recoveryEmail.trim().toLowerCase();
  if (!cleanName || cleanName.length < 2) {
    throw new CpfAuthError('invalid-name', 'Informe seu nome completo para criar a conta.');
  }
  if (!isValidCpf(params.cpfRaw)) {
    throw new CpfAuthError('invalid-cpf', 'CPF inválido. Confira os 11 dígitos e tente novamente.');
  }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new CpfAuthError('invalid-email', 'Informe um e-mail de recuperação válido.');
  }
  if (params.password.length < 6) {
    throw new CpfAuthError('weak-password', 'A senha precisa ter pelo menos 6 caracteres.');
  }

  const cpfHash = await hashCpfSha256(params.cpfRaw);
  if (!cpfHash) {
    throw new CpfAuthError('invalid-cpf', 'Não foi possível validar o CPF informado.');
  }

  // Fast pre-check against server before creating Auth credential
  const cpfRef = doc(db, 'cpf_registry', cpfHash);
  const existingSnap = await getDocFromServer(cpfRef).catch(() => getDoc(cpfRef));
  if (existingSnap.exists()) {
    throw new CpfAuthError(
      'cpf-already-exists',
      'Este CPF já possui 1 Linha Virtual vinculada/ativa no ChatFi. Só é permitida 1 Linha Virtual por CPF — entre na sua conta existente ou use uma linha real de operadora.'
    );
  }

  // Create Firebase Auth user using recovery email + password
  let newUser: User;
  try {
    const credential = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
    newUser = credential.user;
    await newUser.getIdToken(true).catch(() => {});
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/email-already-in-use') {
      throw new CpfAuthError(
        'auth/email-already-in-use',
        'Este e-mail de recuperação já está vinculado a outra conta. Use outro e-mail ou entre na sua conta existente.'
      );
    }
    if (code === 'auth/operation-not-allowed') {
      throw new CpfAuthError(
        'auth/operation-not-allowed',
        'O login por E-mail/Senha ainda precisa ser ativado no Firebase Console (Authentication → Sign-in method → E-mail/senha).'
      );
    }
    if (code === 'auth/weak-password') {
      throw new CpfAuthError('weak-password', 'Escolha uma senha mais forte (mínimo 6 caracteres).');
    }
    throw err;
  }

  const virtualLine = generateVirtualLine();

  // Atomic Firestore transaction guaranteeing strictly 1 Virtual Line per CPF
  try {
    await runTransaction(db, async (tx) => {
      const txSnap = await tx.get(cpfRef);
      if (txSnap.exists()) {
        throw new CpfAuthError(
          'cpf-already-exists',
          'Este CPF já possui 1 Linha Virtual vinculada/ativa no ChatFi. Só é permitida 1 Linha Virtual por CPF — entre na sua conta existente ou use uma linha real de operadora.'
        );
      }
      tx.set(cpfRef, {
        ownerId: newUser.uid,
        virtualLine,
        recoveryEmail: cleanEmail,
        createdAt: serverTimestamp(),
      });
    });
  } catch (txErr) {
    // Roll back Auth user if CPF collision happened concurrently
    try {
      await deleteUser(newUser);
    } catch {
      await signOut(auth).catch(() => {});
    }
    if (txErr instanceof CpfAuthError) {
      throw txErr;
    }
    if (getErrorCodeString(txErr) === 'permission-denied') {
      throw new CpfAuthError(
        'cpf-already-exists',
        'Este CPF já possui 1 Linha Virtual vinculada/ativa no ChatFi. Só é permitida 1 Linha Virtual por CPF — entre na sua conta existente ou use uma linha real de operadora.'
      );
    }
    throw new CpfAuthError(
      'cpf-transaction-failed',
      'Não foi possível reservar sua Linha Virtual agora. Tente novamente.'
    );
  }

  // Save primary device BEFORE writing users/{uid} so onSnapshot unlocks directly with zero device-check race
  const resolvedDevice = params.deviceInfo ?? getOrCreateLocalDeviceInfo();
  const profilePayload = {
    uid: newUser.uid,
    email: cleanEmail,
    displayName: cleanName,
    phone: virtualLine,
    virtualLine,
    authMethod: 'cpf' as const,
    cpfHash,
    cpfVerified: true,
    statusMessage: sanitizeStatusMessage(params.statusMessage) || DEFAULT_STATUS_MESSAGE,
    avatarUrl: params.avatarUrl || '',
    primaryDevice: resolvedDevice,
  };

  try {
    await registerOrUpdateUserProfile(profilePayload);
  } catch {
    // Retry once after token propagation on mobile networks
    await newUser.getIdToken(true).catch(() => {});
    try {
      await registerOrUpdateUserProfile(profilePayload);
    } catch (retryErr) {
      throw new CpfAuthError(
        'cpf-profile-failed',
        formatUserFacingFirestoreError(
          retryErr,
          'Sua Linha Virtual foi criada, mas houve uma falha ao finalizar o perfil. Toque em Entrar com seu CPF e senha para continuar.'
        )
      );
    }
  }

  await checkCommercialBanStatus({
    uid: newUser.uid,
    cpfHash,
    virtualLine,
  });

  return { user: newUser, virtualLine };
}

export async function signInWithCpfAndPassword(
  cpfRaw: string,
  password: string
): Promise<{ user: User; virtualLine: string }> {
  if (!isValidCpf(cpfRaw)) {
    throw new CpfAuthError('invalid-cpf', 'CPF inválido. Confira os 11 dígitos digitados.');
  }
  if (!password) {
    throw new CpfAuthError('missing-password', 'Digite sua senha para entrar.');
  }

  const cpfHash = await hashCpfSha256(cpfRaw);
  const cpfDocRef = doc(db, 'cpf_registry', cpfHash);
  const snap = await getDocFromServer(cpfDocRef).catch(() => getDoc(cpfDocRef));
  if (!snap.exists()) {
    throw new CpfAuthError(
      'cpf-not-found',
      'Nenhuma conta encontrada com este CPF. Toque em "Criar Conta" para gerar sua Linha Virtual.'
    );
  }

  const data = snap.data();
  const recoveryEmail = String(data.recoveryEmail || '').trim().toLowerCase();
  const virtualLine = String(data.virtualLine || '');
  if (!recoveryEmail) {
    throw new CpfAuthError('cpf-not-found', 'Cadastro de CPF incompleto. Tente novamente.');
  }

  try {
    const credential = await signInWithEmailAndPassword(auth, recoveryEmail, password);
    const signedUser = credential.user;

    // Self-heal profile if an earlier CPF signup was interrupted right after cpf_registry reservation
    try {
      const [pubSnap, privSnap] = await Promise.all([
        getDocFromServer(doc(db, 'users', signedUser.uid)).catch(() =>
          getDoc(doc(db, 'users', signedUser.uid))
        ),
        getDocFromServer(doc(db, 'users', signedUser.uid, 'private', 'info')).catch(() =>
          getDoc(doc(db, 'users', signedUser.uid, 'private', 'info'))
        ),
      ]);
      if (!pubSnap.exists() || !privSnap.exists()) {
        await registerOrUpdateUserProfile({
          uid: signedUser.uid,
          email: recoveryEmail,
          displayName: signedUser.displayName || 'Usuário ChatFi',
          phone: virtualLine,
          virtualLine,
          authMethod: 'cpf',
          cpfHash,
          cpfVerified: true,
          primaryDevice: getOrCreateLocalDeviceInfo(),
        });
      }
    } catch {
      // Non-fatal fallback; PhoneOnboardingModal will also handle missing profile safely
    }

    return { user: signedUser, virtualLine };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/invalid-login-credentials'
    ) {
      throw new CpfAuthError(
        'wrong-password',
        'Senha incorreta para este CPF. Tente novamente ou use "Esqueci minha senha".'
      );
    }
    if (code === 'auth/too-many-requests') {
      throw new CpfAuthError(
        'too-many-requests',
        'Muitas tentativas seguidas. Aguarde alguns minutos ou redefina sua senha.'
      );
    }
    if (code === 'auth/operation-not-allowed') {
      throw new CpfAuthError(
        'auth/operation-not-allowed',
        'O provedor E-mail/Senha precisa estar ativado no Firebase Console.'
      );
    }
    throw err;
  }
}

export async function sendCpfPasswordReset(
  cpfRaw: string
): Promise<{ maskedEmail: string }> {
  if (!isValidCpf(cpfRaw)) {
    throw new CpfAuthError('invalid-cpf', 'Digite um CPF válido para recuperar sua senha.');
  }
  const cpfHash = await hashCpfSha256(cpfRaw);
  const snap = await getDoc(doc(db, 'cpf_registry', cpfHash));
  if (!snap.exists()) {
    throw new CpfAuthError(
      'cpf-not-found',
      'Nenhuma conta encontrada com este CPF no ChatFi.'
    );
  }
  const recoveryEmail = String(snap.data().recoveryEmail || '').trim().toLowerCase();
  if (!recoveryEmail) {
    throw new CpfAuthError(
      'no-recovery-email',
      'Esta conta não possui e-mail de recuperação cadastrado.'
    );
  }
  auth.languageCode = 'pt-BR';
  await sendPasswordResetEmail(auth, recoveryEmail);
  return { maskedEmail: maskEmailForDisplay(recoveryEmail) };
}

// --- CONNECTED DEVICES & REAL-TIME QR / 6-DIGIT DEVICE AUTHORIZATION ---

export async function createDeviceAuthRequest(
  uid: string,
  deviceInfo: LocalDeviceInfo
): Promise<DeviceAuthRequest> {
  const requestId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const requestToken = generateRequestToken();
  const code6 = generateSixDigitCode();
  const expiresAtMs = Date.now() + 10 * 60 * 1000; // 10 minutes validity

  try {
    await setDoc(doc(db, 'auth_requests', requestId), {
      uid,
      requestToken,
      code6,
      deviceId: deviceInfo.deviceId,
      deviceName: deviceInfo.deviceName.slice(0, 100),
      platform: deviceInfo.platform.slice(0, 60),
      status: 'pending',
      expiresAtMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auth_requests/${requestId}`);
  }

  return {
    id: requestId,
    uid,
    requestToken,
    code6,
    deviceId: deviceInfo.deviceId,
    deviceName: deviceInfo.deviceName,
    platform: deviceInfo.platform,
    status: 'pending',
    expiresAtMs,
    createdAtMs: Date.now(),
  };
}

export async function registerPrimaryDeviceForAccount(
  uid: string,
  deviceInfo: LocalDeviceInfo
): Promise<void> {
  const deviceRef = doc(db, 'users', uid, 'devices', deviceInfo.deviceId);
  const updateFields = {
    deviceName: deviceInfo.deviceName.slice(0, 100),
    platform: deviceInfo.platform.slice(0, 60),
    primary: true,
    lastActiveAt: serverTimestamp(),
  };
  try {
    let existing = await getDoc(deviceRef).catch(() => null);
    if (!existing?.exists()) {
      existing = await getDocFromServer(deviceRef).catch(() => existing);
    }
    if (existing?.exists()) {
      await updateDoc(deviceRef, updateFields);
    } else {
      try {
        await setDoc(deviceRef, {
          ownerId: uid,
          deviceId: deviceInfo.deviceId,
          ...updateFields,
          createdAt: serverTimestamp(),
        });
      } catch (setErr) {
        if (getErrorCodeString(setErr) === 'permission-denied') {
          await updateDoc(deviceRef, updateFields);
        } else {
          throw setErr;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `users/${uid}/devices/${deviceInfo.deviceId}`
    );
  }
  try {
    localStorage.setItem(`zapei_device_auth_uid_${deviceInfo.deviceId}`, uid);
  } catch {
    // ignore storage errors
  }
}

export async function ensureCurrentDeviceRegisteredSilently(
  uid: string,
  deviceInfo: LocalDeviceInfo
): Promise<void> {
  try {
    await setDoc(doc(db, 'users', uid, 'devices', deviceInfo.deviceId), {
      ownerId: uid,
      deviceId: deviceInfo.deviceId,
      deviceName: deviceInfo.deviceName.slice(0, 100),
      platform: deviceInfo.platform.slice(0, 60),
      primary: true,
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal background sync for legacy accounts
  }
}

export async function registerOrCheckCurrentDevice(
  uid: string,
  deviceInfo: LocalDeviceInfo
): Promise<
  | { authorized: true; isPrimary: boolean }
  | { authorized: false; request: DeviceAuthRequest; activeDeviceCount: number }
> {
  const devicesCol = collection(db, 'users', uid, 'devices');
  const qDevices = query(devicesCol, where('ownerId', '==', uid));
  let snap;
  try {
    snap = await getDocsFromServer(qDevices);
  } catch {
    snap = await getDocs(qDevices);
  }

  const existingDocs = snap.docs;
  const selfDoc = existingDocs.find((d) => d.id === deviceInfo.deviceId);
  const hasActivePrimaryDevice = existingDocs.some((d) => Boolean(d.data().primary));

  if (selfDoc) {
    let isPrimary = Boolean(selfDoc.data().primary);
    if (!hasActivePrimaryDevice) {
      try {
        await updateDoc(doc(db, 'users', uid, 'devices', deviceInfo.deviceId), {
          deviceName: deviceInfo.deviceName.slice(0, 100),
          platform: deviceInfo.platform.slice(0, 60),
          primary: true,
          lastActiveAt: serverTimestamp(),
        });
        isPrimary = true;
      } catch {
        // Non-fatal promotion fallback
      }
    }
    return { authorized: true, isPrimary };
  }

  // First device OR no active primary device registered yet -> promote this device directly as Aparelho Principal
  if (existingDocs.length === 0 || !hasActivePrimaryDevice) {
    await registerPrimaryDeviceForAccount(uid, deviceInfo);
    return { authorized: true, isPrimary: true };
  }

  // Another device is already active -> reuse an unexpired pending request from this same device if available
  try {
    const qPending = query(collection(db, 'auth_requests'), where('uid', '==', uid));
    const reqSnap = await getDocs(qPending);
    const now = Date.now();
    const reusable = reqSnap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          uid: String(d.uid),
          requestToken: String(d.requestToken || ''),
          code6: String(d.code6 || ''),
          deviceId: String(d.deviceId || ''),
          deviceName: String(d.deviceName || deviceInfo.deviceName),
          platform: String(d.platform || deviceInfo.platform),
          status: (d.status as DeviceAuthRequest['status']) ?? 'pending',
          approvedByDeviceId: d.approvedByDeviceId ? String(d.approvedByDeviceId) : undefined,
          expiresAtMs: Number(d.expiresAtMs || 0),
          createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined),
        };
      })
      .filter(
        (r) =>
          r.status === 'pending' &&
          r.deviceId === deviceInfo.deviceId &&
          r.expiresAtMs > now + 30_000
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];

    if (reusable) {
      return {
        authorized: false,
        request: reusable,
        activeDeviceCount: existingDocs.length,
      };
    }
  } catch {
    // Fall through and create a fresh request
  }

  // Another device is already active -> require real-time QR Code or 6-digit password approval!
  const request = await createDeviceAuthRequest(uid, deviceInfo);
  return {
    authorized: false,
    request,
    activeDeviceCount: existingDocs.length,
  };
}

export function subscribeUserDevices(
  uid: string,
  callback: (devices: ConnectedDevice[], meta: { fromCache: boolean }) => void
): () => void {
  const qDevices = query(
    collection(db, 'users', uid, 'devices'),
    where('ownerId', '==', uid)
  );
  return onSnapshot(
    qDevices,
    (snap) => {
      const list: ConnectedDevice[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const createdAtTs = d.createdAt as Timestamp | undefined;
        const lastActiveTs = d.lastActiveAt as Timestamp | undefined;
        return {
          deviceId: String(d.deviceId || docSnap.id),
          ownerId: String(d.ownerId || uid),
          deviceName: String(d.deviceName || 'Dispositivo'),
          platform: String(d.platform || 'Web'),
          primary: Boolean(d.primary),
          authorizedByDeviceId: d.authorizedByDeviceId
            ? String(d.authorizedByDeviceId)
            : undefined,
          createdAtLabel: formatDateTimePtBr(createdAtTs),
          lastActiveAtLabel: formatDateTimePtBr(lastActiveTs),
          createdAtMs: timestampToMs(createdAtTs),
          lastActiveAtMs: timestampToMs(lastActiveTs),
        };
      });
      list.sort(
        (a, b) =>
          Number(b.primary) - Number(a.primary) || b.lastActiveAtMs - a.lastActiveAtMs
      );
      callback(list, { fromCache: snap.metadata.fromCache });
    },
    (error) => {
      console.error('Connected devices listener error:', error);
    }
  );
}

export function subscribeAuthRequestById(
  requestId: string,
  callback: (request: DeviceAuthRequest | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'auth_requests', requestId),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      const d = snap.data();
      callback({
        id: snap.id,
        uid: String(d.uid),
        requestToken: String(d.requestToken || ''),
        code6: String(d.code6 || ''),
        deviceId: String(d.deviceId || ''),
        deviceName: String(d.deviceName || 'Novo Aparelho'),
        platform: String(d.platform || 'Web'),
        status: (d.status as DeviceAuthRequest['status']) ?? 'pending',
        approvedByDeviceId: d.approvedByDeviceId
          ? String(d.approvedByDeviceId)
          : undefined,
        expiresAtMs: Number(d.expiresAtMs || 0),
        createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined),
      });
    },
    (error) => {
      console.error('Auth request watch error:', error);
    }
  );
}

export function subscribePendingAuthRequestsForUser(
  uid: string,
  currentDeviceId: string,
  callback: (requests: DeviceAuthRequest[]) => void
): () => void {
  const qReqs = query(collection(db, 'auth_requests'), where('uid', '==', uid));
  return onSnapshot(
    qReqs,
    (snap) => {
      const now = Date.now();
      const sortedPending: DeviceAuthRequest[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            uid: String(d.uid),
            requestToken: String(d.requestToken || ''),
            code6: String(d.code6 || ''),
            deviceId: String(d.deviceId || ''),
            deviceName: String(d.deviceName || 'Novo Aparelho'),
            platform: String(d.platform || 'Web'),
            status: (d.status as DeviceAuthRequest['status']) ?? 'pending',
            approvedByDeviceId: d.approvedByDeviceId
              ? String(d.approvedByDeviceId)
              : undefined,
            expiresAtMs: Number(d.expiresAtMs || 0),
            createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined),
          };
        })
        .filter(
          (req) =>
            req.status === 'pending' &&
            req.deviceId !== currentDeviceId &&
            (req.expiresAtMs === 0 || req.expiresAtMs > now)
        )
        .sort((a, b) => b.createdAtMs - a.createdAtMs);

      // Deduplicate by requesting deviceId so the already-connected device only sees 1 clean prompt per new device
      const seenDevices = new Set<string>();
      const pending: DeviceAuthRequest[] = [];
      for (const req of sortedPending) {
        if (seenDevices.has(req.deviceId)) continue;
        seenDevices.add(req.deviceId);
        pending.push(req);
      }
      callback(pending);
    },
    (error) => {
      console.error('Pending auth_requests listener error:', error);
    }
  );
}

export async function approveDeviceAuthRequest(params: {
  uid: string;
  request: DeviceAuthRequest;
  approverDeviceId: string;
}): Promise<void> {
  const { uid, request, approverDeviceId } = params;
  // 1. Register the newly authorized device under users/{uid}/devices/{deviceId}
  try {
    await setDoc(doc(db, 'users', uid, 'devices', request.deviceId), {
      ownerId: uid,
      deviceId: request.deviceId,
      deviceName: request.deviceName.slice(0, 100),
      platform: request.platform.slice(0, 60),
      primary: false,
      authorizedByDeviceId: approverDeviceId.slice(0, 128),
      createdAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `users/${uid}/devices/${request.deviceId}`
    );
  }

  // 2. Mark the request as approved so the waiting device unlocks in real time
  try {
    await updateDoc(doc(db, 'auth_requests', request.id), {
      status: 'approved',
      approvedByDeviceId: approverDeviceId.slice(0, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `auth_requests/${request.id}`);
  }
}

export async function rejectDeviceAuthRequest(
  requestId: string,
  approverDeviceId: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'auth_requests', requestId), {
      status: 'rejected',
      approvedByDeviceId: approverDeviceId.slice(0, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `auth_requests/${requestId}`);
  }
}

export async function disconnectUserDevice(
  uid: string,
  targetDeviceId: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'devices', targetDeviceId));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `users/${uid}/devices/${targetDeviceId}`
    );
  }
}

/**
 * Allows an already-authenticated user to transfer Primary Device ownership to the
 * current device when their previously connected device (e.g., a PC) is powered off
 * or unavailable. Disconnects all other registered devices and removes the pending request.
 */
export async function takeOverAsPrimaryDevice(
  uid: string,
  deviceInfo: LocalDeviceInfo,
  pendingRequestId?: string
): Promise<void> {
  const devicesCol = collection(db, 'users', uid, 'devices');
  const qDevices = query(devicesCol, where('ownerId', '==', uid));
  let snap;
  try {
    snap = await getDocsFromServer(qDevices);
  } catch {
    snap = await getDocs(qDevices);
  }

  let selfExists = false;
  const deletePromises: Array<Promise<void>> = [];
  for (const d of snap.docs) {
    if (d.id === deviceInfo.deviceId) {
      selfExists = true;
    } else {
      deletePromises.push(deleteDoc(doc(db, 'users', uid, 'devices', d.id)));
    }
  }

  if (deletePromises.length > 0) {
    await Promise.all(deletePromises);
  }

  const selfRef = doc(db, 'users', uid, 'devices', deviceInfo.deviceId);
  try {
    if (selfExists) {
      await updateDoc(selfRef, {
        deviceName: deviceInfo.deviceName.slice(0, 100),
        platform: deviceInfo.platform.slice(0, 60),
        primary: true,
        lastActiveAt: serverTimestamp(),
      });
    } else {
      await setDoc(selfRef, {
        ownerId: uid,
        deviceId: deviceInfo.deviceId,
        deviceName: deviceInfo.deviceName.slice(0, 100),
        platform: deviceInfo.platform.slice(0, 60),
        primary: true,
        createdAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      selfExists ? OperationType.UPDATE : OperationType.CREATE,
      `users/${uid}/devices/${deviceInfo.deviceId}`
    );
  }

  if (pendingRequestId) {
    await deleteDoc(doc(db, 'auth_requests', pendingRequestId)).catch(() => {});
  }

  try {
    localStorage.setItem(`zapei_device_auth_uid_${deviceInfo.deviceId}`, uid);
  } catch {
    // ignore storage errors
  }
}

export async function sendDeviceTakeoverSmsCode(
  recaptchaContainerId = 'zapei-takeover-recaptcha'
): Promise<ConfirmationResult> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.phoneNumber) {
    throw new Error('Esta conta não possui um telefone verificado por SMS.');
  }

  clearPhoneRecaptcha(recaptchaContainerId);
  auth.languageCode = 'pt-BR';

  let wrapper = document.getElementById(recaptchaContainerId);
  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.id = recaptchaContainerId;
    document.body.appendChild(wrapper);
  }
  wrapper.replaceChildren();

  const freshHost = document.createElement('div');
  freshHost.id = `zapei-takeover-host-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  wrapper.appendChild(freshHost);
  activeRecaptchaHost = freshHost;

  const verifier = new RecaptchaVerifier(auth, freshHost, {
    size: 'invisible',
    'expired-callback': () => {
      clearPhoneRecaptcha(recaptchaContainerId);
    },
    'error-callback': () => {
      clearPhoneRecaptcha(recaptchaContainerId);
    },
  });
  activeRecaptchaVerifier = verifier;

  try {
    await verifier.render();
    return await reauthenticateWithPhoneNumber(
      currentUser,
      currentUser.phoneNumber,
      verifier
    );
  } catch (error) {
    clearPhoneRecaptcha(recaptchaContainerId);
    throw error;
  }
}

export async function confirmDeviceTakeoverSmsCode(
  confirmationResult: ConfirmationResult,
  smsCode: string,
  recaptchaContainerId = 'zapei-takeover-recaptcha'
): Promise<void> {
  await confirmationResult.confirm(smsCode.trim());
  clearPhoneRecaptcha(recaptchaContainerId);
}

export async function verifyCpfAccountForDeviceTakeover(params: {
  uid: string;
  cpfRaw: string;
  password: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== params.uid) {
    throw new CpfAuthError('not-signed-in', 'Sessão expirada. Entre novamente na sua conta.');
  }
  if (!isValidCpf(params.cpfRaw)) {
    throw new CpfAuthError('invalid-cpf', 'CPF inválido. Confira os 11 dígitos digitados.');
  }
  if (!params.password) {
    throw new CpfAuthError('missing-password', 'Digite a senha da sua conta para confirmar.');
  }

  const cpfHash = await hashCpfSha256(params.cpfRaw);
  const snap = await getDoc(doc(db, 'cpf_registry', cpfHash));
  if (!snap.exists()) {
    throw new CpfAuthError('cpf-not-found', 'O CPF informado não corresponde a esta conta.');
  }

  const data = snap.data();
  if (String(data.ownerId || '') !== params.uid) {
    throw new CpfAuthError(
      'cpf-mismatch',
      'Este CPF pertence a outra conta. Informe o CPF cadastrado nesta conta.'
    );
  }

  const recoveryEmail = String(data.recoveryEmail || currentUser.email || '')
    .trim()
    .toLowerCase();
  if (!recoveryEmail) {
    throw new CpfAuthError(
      'no-recovery-email',
      'Não foi possível localizar o e-mail de recuperação desta conta.'
    );
  }

  try {
    const credential = EmailAuthProvider.credential(recoveryEmail, params.password);
    await reauthenticateWithCredential(currentUser, credential);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/invalid-login-credentials'
    ) {
      throw new CpfAuthError(
        'wrong-password',
        'Senha incorreta. Tente novamente ou envie o link para seu e-mail de recuperação.'
      );
    }
    if (code === 'auth/too-many-requests') {
      throw new CpfAuthError(
        'too-many-requests',
        'Muitas tentativas seguidas. Aguarde alguns minutos ou use o link de recuperação.'
      );
    }
    throw err;
  }
}

export async function sendRecoveryEmailForSignedInCpfUser(): Promise<{
  maskedEmail: string;
}> {
  const currentUser = auth.currentUser;
  const email = currentUser?.email?.trim().toLowerCase() || '';
  if (!email) {
    throw new CpfAuthError(
      'no-recovery-email',
      'Nenhum e-mail de recuperação vinculado a esta conta.'
    );
  }
  auth.languageCode = 'pt-BR';
  await sendPasswordResetEmail(auth, email);
  return { maskedEmail: maskEmailForDisplay(email) };
}

// --- HELP CENTER & SUPPORT TICKETS (support_tickets) ---

const localSupportStorageKey = (uid: string) => `chatfi_support_tickets_v1_${uid}`;
const localSupportListeners = new Map<string, Set<() => void>>();

function getErrorCodeString(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code || '');
  }
  const msg = error instanceof Error ? error.message : String(error || '');
  return msg.toLowerCase().includes('permission') ? 'permission-denied' : '';
}

function loadLocalSupportTickets(uid: string): SupportTicket[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(localSupportStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SupportTicket[]) : [];
  } catch {
    return [];
  }
}

function saveLocalSupportTickets(uid: string, list: SupportTicket[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      localSupportStorageKey(uid),
      JSON.stringify(list.slice(0, 100))
    );
  } catch {
    // Ignore storage quota errors
  }
  const listeners = localSupportListeners.get(uid);
  if (listeners) {
    listeners.forEach((fn) => fn());
  }
}

function formatNowPtBr(): string {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

export async function createSupportTicket(params: {
  userId: string;
  userName: string;
  userVirtualLine?: string;
  userRole: CommercialMode;
  reason: SupportTicketReason;
  orderId?: string;
  orderCode?: string;
  description: string;
}): Promise<{ id: string; ticketCode: string }> {
  const ticketId = `sup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const ticketCode = `SUP-${Math.floor(1000 + Math.random() * 9000)}`;
  const cleanDescription = params.description.trim().slice(0, 2000);
  const cleanUserName = (params.userName.trim() || 'Usuário ChatFi').slice(0, 80);

  const payload: Record<string, unknown> = {
    ticketCode,
    userId: params.userId,
    userName: cleanUserName,
    userRole: params.userRole,
    reason: params.reason,
    description: cleanDescription,
    status: 'Aberto',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.userVirtualLine && params.userVirtualLine.trim()) {
    payload.userVirtualLine = params.userVirtualLine.trim().slice(0, 32);
  }
  if (params.orderId && params.orderId.trim()) {
    payload.orderId = params.orderId.trim().slice(0, 128);
  }
  if (params.orderCode && params.orderCode.trim()) {
    payload.orderCode = params.orderCode.trim().slice(0, 32);
  }

  try {
    await setDoc(doc(db, 'support_tickets', ticketId), payload);
  } catch (error) {
    const code = getErrorCodeString(error);
    if (code !== 'permission-denied') {
      handleFirestoreError(error, OperationType.CREATE, `support_tickets/${ticketId}`);
    }
    const nowLabel = formatNowPtBr();
    const localTicket: SupportTicket = {
      id: ticketId,
      ticketCode,
      userId: params.userId,
      userName: cleanUserName,
      userVirtualLine: params.userVirtualLine?.trim() || undefined,
      userRole: params.userRole,
      reason: params.reason,
      orderId: params.orderId?.trim() || undefined,
      orderCode: params.orderCode?.trim() || undefined,
      description: cleanDescription,
      status: 'Aberto',
      createdAt: nowLabel,
      updatedAt: nowLabel,
      createdAtMs: Date.now(),
    };
    const existing = loadLocalSupportTickets(params.userId);
    saveLocalSupportTickets(params.userId, [localTicket, ...existing]);
  }

  return { id: ticketId, ticketCode };
}

export function subscribeUserSupportTickets(
  uid: string,
  callback: (tickets: SupportTicket[]) => void
): () => void {
  let remoteTickets: SupportTicket[] = [];
  const emitMerged = () => {
    const localTickets = loadLocalSupportTickets(uid);
    const byId = new Map<string, SupportTicket>();
    for (const t of localTickets) byId.set(t.id, t);
    for (const t of remoteTickets) byId.set(t.id, t);
    const merged = Array.from(byId.values()).sort(
      (a, b) => b.createdAtMs - a.createdAtMs
    );
    callback(merged);
  };

  let set = localSupportListeners.get(uid);
  if (!set) {
    set = new Set();
    localSupportListeners.set(uid, set);
  }
  set.add(emitMerged);
  emitMerged();

  const qTicketsPrimary = query(
    collection(db, 'support_tickets'),
    where('userId', '==', uid),
    orderBy('createdAt', 'desc'),
    limit(25)
  );
  const qTicketsFallback = query(
    collection(db, 'support_tickets'),
    where('userId', '==', uid),
    limit(25)
  );
  const unsubRemote = subscribeWithIndexFallback(
    qTicketsPrimary,
    qTicketsFallback,
    (snap) => {
      remoteTickets = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const createdAtTs = d.createdAt as Timestamp | undefined;
        const updatedAtTs = d.updatedAt as Timestamp | undefined;
        return {
          id: docSnap.id,
          ticketCode: String(d.ticketCode || docSnap.id),
          userId: String(d.userId || uid),
          userName: String(d.userName || ''),
          userVirtualLine: d.userVirtualLine ? String(d.userVirtualLine) : undefined,
          userRole: (d.userRole as CommercialMode) ?? 'buyer',
          reason: (d.reason as SupportTicketReason) ?? 'Outros',
          orderId: d.orderId ? String(d.orderId) : undefined,
          orderCode: d.orderCode ? String(d.orderCode) : undefined,
          description: String(d.description || ''),
          status: (d.status as SupportTicketStatus) ?? 'Aberto',
          adminNote: d.adminNote ? String(d.adminNote) : undefined,
          resolvedByUid: d.resolvedByUid ? String(d.resolvedByUid) : undefined,
          createdAt: formatDateTimePtBr(createdAtTs),
          updatedAt: formatDateTimePtBr(updatedAtTs),
          createdAtMs: timestampToMs(createdAtTs),
        };
      });
      emitMerged();
    },
    (error) => {
      const code = getErrorCodeString(error);
      if (code === 'permission-denied') {
        console.warn('[support_tickets] Using local support fallback while Firestore rules are pending.');
        emitMerged();
        return;
      }
      console.warn('[support_tickets] Listener warning:', error);
    }
  );

  return () => {
    unsubRemote();
    const listeners = localSupportListeners.get(uid);
    if (listeners) {
      listeners.delete(emitMerged);
      if (listeners.size === 0) localSupportListeners.delete(uid);
    }
  };
}

export async function resolveSupportTicket(
  ticketId: string,
  userId?: string
): Promise<void> {
  if (userId) {
    const localList = loadLocalSupportTickets(userId);
    const hasLocal = localList.some((t) => t.id === ticketId);
    if (hasLocal) {
      const nowLabel = formatNowPtBr();
      saveLocalSupportTickets(
        userId,
        localList.map((t) =>
          t.id === ticketId
            ? { ...t, status: 'Resolvido', updatedAt: nowLabel }
            : t
        )
      );
    }
  }
  try {
    await updateDoc(doc(db, 'support_tickets', ticketId), {
      status: 'Resolvido',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code = getErrorCodeString(error);
    if (code === 'permission-denied' || code === 'not-found') {
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `support_tickets/${ticketId}`);
  }
}

// --- MANDATORY CPF COMMERCIAL BINDING, STAR RATINGS & EXCLUSIVE COMMERCIAL BAN ---

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return '';
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeVirtualLineSha256(virtualLine?: string): Promise<string> {
  const normalized = (virtualLine || '').trim().toUpperCase();
  if (!normalized || !isVirtualLinePrefix(normalized)) return '';
  return sha256Hex(`chatfi-vline-v1:${normalized}`);
}

export async function syncCommercialIdentityHashes(params: {
  uid: string;
  cpfHash?: string;
  phoneHash?: string;
  virtualLine?: string;
}): Promise<void> {
  if (!params.uid) return;
  const virtualLineHash = await computeVirtualLineSha256(params.virtualLine);
  const payload: Record<string, unknown> = {
    uid: params.uid,
    updatedAt: serverTimestamp(),
  };
  if (params.cpfHash && /^[a-f0-9]{64}$/.test(params.cpfHash)) {
    payload.cpfHash = params.cpfHash;
  }
  if (params.phoneHash && params.phoneHash.trim().length >= 16) {
    payload.phoneHash = params.phoneHash.trim().slice(0, 128);
  }
  if (virtualLineHash && /^[a-f0-9]{64}$/.test(virtualLineHash)) {
    payload.virtualLineHash = virtualLineHash;
  }

  const ref = doc(db, 'commercial_identity_hashes', params.uid);
  try {
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) {
      const prev = snap.data() as Record<string, unknown>;
      const cpfChanged = Boolean(payload.cpfHash && prev.cpfHash !== payload.cpfHash);
      const phoneChanged = Boolean(payload.phoneHash && prev.phoneHash !== payload.phoneHash);
      const vlineChanged = Boolean(
        payload.virtualLineHash && prev.virtualLineHash !== payload.virtualLineHash
      );
      if (!cpfChanged && !phoneChanged && !vlineChanged) {
        return;
      }
      const updatePayload: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (payload.cpfHash) updatePayload.cpfHash = payload.cpfHash;
      if (payload.phoneHash) updatePayload.phoneHash = payload.phoneHash;
      if (payload.virtualLineHash) updatePayload.virtualLineHash = payload.virtualLineHash;
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, payload);
    }
  } catch {
    // Non-blocking best-effort compliance hash sync
  }
}

export interface CommercialBanCheckResult {
  banned: boolean;
  reason?: string;
  bannedAtMs?: number;
  matchedBy?: 'uid' | 'cpf' | 'phone' | 'virtualLine';
}

export async function checkCommercialBanStatus(params: {
  uid: string;
  cpfRaw?: string;
  cpfHash?: string;
  phone?: string;
  phoneHash?: string;
  virtualLine?: string;
}): Promise<CommercialBanCheckResult> {
  const keysToCheck: Array<{ key: string; type: 'uid' | 'cpf' | 'phone' | 'virtualLine' }> = [];
  if (params.uid) {
    keysToCheck.push({ key: `uid_${params.uid}`, type: 'uid' });
  }

  let resolvedCpfHash = params.cpfHash || '';
  if (!resolvedCpfHash && params.cpfRaw && isValidCpf(params.cpfRaw)) {
    resolvedCpfHash = await hashCpfSha256(params.cpfRaw);
  }
  if (resolvedCpfHash && /^[a-f0-9]{64}$/.test(resolvedCpfHash)) {
    keysToCheck.push({ key: `cpf_${resolvedCpfHash}`, type: 'cpf' });
  }

  let resolvedPhoneHash = params.phoneHash || '';
  if (!resolvedPhoneHash && params.phone && !isVirtualLinePrefix(params.phone)) {
    resolvedPhoneHash = await computeContactLookupHash(params.phone);
  }
  if (resolvedPhoneHash) {
    keysToCheck.push({ key: `phone_${resolvedPhoneHash}`, type: 'phone' });
  }

  let resolvedVlineHash = await computeVirtualLineSha256(params.virtualLine);
  if (resolvedVlineHash) {
    keysToCheck.push({ key: `vline_${resolvedVlineHash}`, type: 'virtualLine' });
  }

  // Also inspect users/{uid} and private/info for missing CPF, phone, or virtual line hashes
  if (params.uid && (!resolvedCpfHash || !resolvedPhoneHash || !resolvedVlineHash)) {
    try {
      const [userSnap, privSnap] = await Promise.all([
        getDoc(doc(db, 'users', params.uid)).catch(() => null),
        getDoc(doc(db, 'users', params.uid, 'private', 'info')).catch(() => null),
      ]);
      const uData = userSnap?.exists() ? userSnap.data() : null;
      const pData = privSnap?.exists() ? privSnap.data() : null;

      if (!resolvedCpfHash) {
        const privCpf = pData?.cpfHash ? String(pData.cpfHash) : '';
        if (/^[a-f0-9]{64}$/.test(privCpf)) {
          resolvedCpfHash = privCpf;
          keysToCheck.push({ key: `cpf_${privCpf}`, type: 'cpf' });
        }
      }
      if (!resolvedPhoneHash) {
        const storedPhoneHash = uData?.phoneHash ? String(uData.phoneHash) : '';
        if (storedPhoneHash.length >= 16) {
          resolvedPhoneHash = storedPhoneHash;
          keysToCheck.push({ key: `phone_${storedPhoneHash}`, type: 'phone' });
        } else {
          const rawPhone = String(pData?.phone || uData?.phone || '');
          if (rawPhone && !isVirtualLinePrefix(rawPhone)) {
            const computed = await computeContactLookupHash(rawPhone);
            if (computed) {
              resolvedPhoneHash = computed;
              keysToCheck.push({ key: `phone_${computed}`, type: 'phone' });
            }
          }
        }
      }
      if (!resolvedVlineHash) {
        const rawVline = String(uData?.virtualLine || pData?.virtualLine || '');
        if (rawVline) {
          const computed = await computeVirtualLineSha256(rawVline);
          if (computed) {
            resolvedVlineHash = computed;
            keysToCheck.push({ key: `vline_${computed}`, type: 'virtualLine' });
          }
        }
      }
    } catch {
      // ignore
    }
  }

  for (const item of keysToCheck) {
    try {
      const snap = await getDoc(doc(db, 'commercial_bans', item.key));
      if (snap.exists()) {
        const d = snap.data();
        if (d.status === 'active') {
          const reason = String(
            d.reason ||
              'Restrição comercial aplicada após ocorrência de entrega. Seu uso pessoal do mensageiro segue ativo.'
          ).slice(0, 240);
          const bannedAtMs = Number(d.bannedAtMs || Date.now());
          // Sync flag onto users/{uid} and public_directory/{uid} if not yet flagged
          if (params.uid) {
            void updateDoc(doc(db, 'users', params.uid), {
              commercialBanned: true,
              commercialBanReason: reason,
              commercialBanAtMs: bannedAtMs,
              commercialMode: 'buyer',
              hasStorefront: false,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            void updateDoc(doc(db, 'public_directory', params.uid), {
              commercialBanned: true,
              role: 'normal',
              hasStorefront: false,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
          return { banned: true, reason, bannedAtMs, matchedBy: item.type };
        }
      }
    } catch {
      // Continue checking remaining keys
    }
  }

  return { banned: false };
}

export async function verifyAndBindCpfForCommercialRole(params: {
  uid: string;
  cpfRaw: string;
  phone?: string;
  phoneHash?: string;
  virtualLine?: string;
  authMethod?: 'phone' | 'cpf';
}): Promise<{ ok: boolean; cpfHash?: string; banned?: boolean; message?: string }> {
  if (!isValidCpf(params.cpfRaw)) {
    return {
      ok: false,
      message: 'CPF inválido. Confira os 11 dígitos antes de ativar o modo comercial.',
    };
  }
  const cpfHash = await hashCpfSha256(params.cpfRaw);
  if (!cpfHash || cpfHash.length !== 64) {
    return { ok: false, message: 'Não foi possível validar o CPF informado.' };
  }

  // 1. Cross-identifier ban check (CPF + phone + virtualLine + UID)
  const banStatus = await checkCommercialBanStatus({
    uid: params.uid,
    cpfHash,
    phone: params.phone,
    phoneHash: params.phoneHash,
    virtualLine: params.virtualLine,
  });
  if (banStatus.banned) {
    return {
      ok: false,
      banned: true,
      message:
        banStatus.reason ||
        'Os modos Fabricante e Vendedor estão temporariamente suspensos para este CPF/conta. Sua conta pessoal e conversas continuam funcionando normalmente.',
    };
  }

  // 2. Enforce line-type CPF policy:
  // - Real carrier phone line (verified SMS phone or real non-CFI/ZAP carrier number):
  //   NO limit per CPF! Always allowed even if the exact same CPF is already validated
  //   on a Virtual Line account or on multiple other carrier phone accounts.
  //   Bound independently via per-account cpf_commercial_links/{cpfHash}_carrier_{uid}.
  // - Virtual line account (no real carrier phone; CFI-XXXX-XXXX / authMethod === 'cpf'):
  //   Strictly 1 Virtual Line per CPF (enforced via cpf_registry/{cpfHash} +
  //   singleton cpf_commercial_links/{cpfHash}_virtual).
  const authCarrierPhone = auth.currentUser?.phoneNumber || '';
  const paramPhone = (params.phone || '').trim();
  const isRealCarrierAccount =
    hasRealCarrierPhoneNumber(authCarrierPhone) ||
    hasRealCarrierPhoneNumber(paramPhone);
  const cleanVirtualLine = (params.virtualLine || '').trim();
  const isVirtualLineAccount =
    !isRealCarrierAccount &&
    (params.authMethod === 'cpf' ||
      cleanVirtualLine.length > 0 ||
      isVirtualLinePrefix(paramPhone));
  const lineType: 'virtual' | 'carrier' = isVirtualLineAccount ? 'virtual' : 'carrier';

  const virtualLimitMessage =
    'Este CPF já possui 1 Linha Virtual vinculada/ativa no ChatFi. Só é permitida 1 Linha Virtual por CPF. Para ativar novas contas comerciais com este mesmo CPF, utilize linhas reais de operadora.';

  if (lineType === 'virtual') {
    try {
      const regRef = doc(db, 'cpf_registry', cpfHash);
      const regSnap = await getDocFromServer(regRef).catch(() => getDoc(regRef));
      if (regSnap.exists() && String(regSnap.data()?.ownerId || '') !== params.uid) {
        return {
          ok: false,
          message: virtualLimitMessage,
        };
      }
    } catch {
      // Firestore rules on cpf_commercial_links/{cpfHash}_virtual also enforce this check server-side
    }
  }

  const linkId =
    lineType === 'virtual'
      ? `${cpfHash}_virtual`
      : `${cpfHash}_carrier_${params.uid}`;
  const linkRef = doc(db, 'cpf_commercial_links', linkId);

  try {
    let linkSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
    try {
      linkSnap = await getDoc(linkRef);
      if (!linkSnap.exists()) {
        linkSnap = await getDocFromServer(linkRef).catch(() => linkSnap);
      }
    } catch (readErr) {
      if (lineType === 'virtual' && getErrorCodeString(readErr) === 'permission-denied') {
        return {
          ok: false,
          message: virtualLimitMessage,
        };
      }
      throw readErr;
    }

    if (linkSnap?.exists()) {
      const linkData = linkSnap.data() as Record<string, unknown> | undefined;
      const ownerId = String(linkData?.ownerId || '');
      if (ownerId && ownerId !== params.uid) {
        return {
          ok: false,
          message:
            lineType === 'virtual'
              ? virtualLimitMessage
              : 'Não foi possível validar o CPF para esta linha no momento. Tente novamente.',
        };
      }
      const updatePayload: Record<string, unknown> = {
        authMethod: lineType === 'virtual' ? 'cpf' : 'phone',
        updatedAt: serverTimestamp(),
      };
      if (lineType === 'virtual' && cleanVirtualLine) {
        updatePayload.virtualLine = cleanVirtualLine.slice(0, 24);
      }
      await updateDoc(linkRef, updatePayload).catch((updateErr) => {
        console.warn('Non-fatal cpf_commercial_links update warning:', updateErr);
      });
    } else {
      const linkPayload: Record<string, unknown> = {
        ownerId: params.uid,
        cpfHash,
        lineType,
        authMethod: lineType === 'virtual' ? 'cpf' : 'phone',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (lineType === 'virtual' && cleanVirtualLine) {
        linkPayload.virtualLine = cleanVirtualLine.slice(0, 24);
      }
      try {
        await setDoc(linkRef, linkPayload);
      } catch (setErr) {
        if (getErrorCodeString(setErr) === 'permission-denied') {
          if (lineType === 'virtual') {
            return {
              ok: false,
              message: virtualLimitMessage,
            };
          }
          const serverSnap = await getDocFromServer(linkRef).catch(() => null);
          if (serverSnap?.exists() && String(serverSnap.data()?.ownerId || '') === params.uid) {
            // Already bound for this carrier line account on server (cache miss)
          } else {
            throw setErr;
          }
        } else {
          throw setErr;
        }
      }
    }
  } catch (error) {
    const code = getErrorCodeString(error);
    if (code === 'permission-denied') {
      return {
        ok: false,
        message:
          lineType === 'virtual'
            ? virtualLimitMessage
            : 'Não foi possível validar o CPF para o modo comercial no momento. Tente novamente em instantes.',
      };
    }
    throw error;
  }

  // 3. Persist cpfHash into owner-only private/info, cpfVerified on users/{uid}, and non-PII identity hashes
  try {
    await updateDoc(doc(db, 'users', params.uid, 'private', 'info'), {
      cpfHash,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Non-fatal private/info cpfHash update warning:', err);
  }

  try {
    await updateDoc(doc(db, 'users', params.uid), {
      cpfVerified: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Non-fatal users cpfVerified update warning:', err);
  }

  await syncCommercialIdentityHashes({
    uid: params.uid,
    cpfHash,
    phoneHash: params.phoneHash,
    virtualLine: lineType === 'virtual' ? cleanVirtualLine || undefined : undefined,
  });

  return { ok: true, cpfHash };
}

export async function markOrderCompletedByParticipant(params: {
  orderId: string;
  subOrderId?: string;
  subOrderIds?: string[];
  actorName?: string;
  autoCompletedAfter20Days?: boolean;
}): Promise<boolean> {
  let parentUpdated = false;
  if (params.orderId) {
    try {
      const orderRef = doc(db, 'orders', params.orderId);
      const orderSnap = await getDocFromServer(orderRef).catch(() =>
        getDoc(orderRef).catch(() => null)
      );
      const existingData = orderSnap?.exists()
        ? (orderSnap.data() as Record<string, unknown>)
        : null;
      if (existingData?.status === 'completed') {
        parentUpdated = true;
      } else {
        const existingHistory = Array.isArray(existingData?.orderAgreementHistory)
          ? (existingData.orderAgreementHistory as OrderAgreementHistoryEntry[])
          : [];
        const currentRelease = existingData?.resellerShareReleaseStatus as
          | ResellerShareReleaseStatus
          | undefined;
        const nowMs = Date.now();
        const actorUid = auth.currentUser?.uid || String(existingData?.buyerId || '');
        const actorName = params.actorName || String(existingData?.buyerName || 'Cliente');
        const actorRole: 'buyer' | 'reseller' | 'manufacturer' =
          existingData?.buyerId === actorUid
            ? 'buyer'
            : existingData?.resellerId === actorUid
              ? 'reseller'
              : 'manufacturer';

        const updatePayload: Record<string, unknown> = {
          status: 'completed',
          updatedAt: serverTimestamp(),
        };

        const alreadyReleased =
          currentRelease === 'released_on_receipt' || currentRelease === 'released_on_delivery';
        if (!alreadyReleased) {
          updatePayload.resellerShareReleaseStatus = 'released_on_delivery';
          updatePayload.resellerShareReleasedAtMs = nowMs;
          if (actorUid) {
            updatePayload.resellerShareReleasedByUid = actorUid;
          }
        }

        updatePayload.orderAgreementHistory = appendAgreementHistory(
          existingHistory,
          createAgreementHistoryEntry({
            actorUid: actorUid || 'buyer',
            actorRole,
            actorName,
            eventType: 'delivery_confirmed',
            timestampMs: nowMs,
            summary: params.autoCompletedAfter20Days
              ? 'Pedido finalizado automaticamente após 20 dias do envio sem contestação do cliente.'
              : alreadyReleased
                ? 'Cliente confirmou recebimento do produto em mãos (parcela do vendedor já liberada anteriormente).'
                : 'Cliente confirmou recebimento do produto em mãos e liberou a parcela do vendedor.',
          })
        );

        try {
          await updateDoc(orderRef, updatePayload);
          parentUpdated = true;
        } catch (primaryErr) {
          const primaryCode = getErrorCodeString(primaryErr);
          if (primaryCode === 'permission-denied') {
            try {
              await updateDoc(orderRef, {
                status: 'completed',
                updatedAt: serverTimestamp(),
              });
              parentUpdated = true;
            } catch {
              parentUpdated = false;
            }
          } else {
            throw primaryErr;
          }
        }
      }
    } catch (error) {
      const code = getErrorCodeString(error);
      if (code !== 'permission-denied') {
        handleFirestoreError(error, OperationType.UPDATE, `orders/${params.orderId}`);
      }
    }
  }

  const allSubOrderIds = Array.from(
    new Set([
      ...(params.subOrderId ? [params.subOrderId] : []),
      ...(Array.isArray(params.subOrderIds) ? params.subOrderIds : []),
    ].filter((id) => typeof id === 'string' && id.trim().length > 0))
  );

  for (const subId of allSubOrderIds) {
    try {
      await updateDoc(doc(db, 'sub_orders', subId), {
        status: 'completed',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Sub-order may already be completed or managed by another participant
    }
  }

  return parentUpdated;
}

export async function purgeExpiredCancelledOrderInFirestore(params: {
  order: MixedOrder;
  myUid: string;
}): Promise<boolean> {
  const { order, myUid } = params;
  if (!order?.id || !myUid || order.status !== 'cancelled') return false;

  // 1. Delete sub_orders belonging to this cancelled order
  for (const sub of order.subOrders) {
    if (!sub?.id) continue;
    await deleteDoc(doc(db, 'sub_orders', sub.id)).catch(() => {});
  }

  // 2. Delete financial layer payments linked to this cancelled order
  await deleteDoc(doc(db, 'payments', `pay_rb_${order.id}`)).catch(() => {});
  for (const sub of order.subOrders) {
    if (!sub?.id) continue;
    await deleteDoc(doc(db, 'payments', `pay_fr_${sub.id}`)).catch(() => {});
  }

  // 3. Delete any chat messages (order_card / milestone) referencing this cancelled order in participant chats
  const otherPeers = Array.from(
    new Set(
      [order.buyerId, order.resellerId, ...(order.factoryIds || [])].filter(
        (uid): uid is string => Boolean(uid && uid !== myUid)
      )
    )
  );

  for (const peerUid of otherPeers) {
    const chatId = getDeterministicChatId(myUid, peerUid);
    const [sortedA] = [myUid, peerUid].sort();
    const userField = sortedA === myUid ? 'userA' : 'userB';
    try {
      const msgSnap = await getDocs(
        query(collection(db, 'chats', chatId, 'messages'), where(userField, '==', myUid))
      ).catch(() => null);
      if (msgSnap && !msgSnap.empty) {
        const remainingMsgs: Array<{ text: string; createdAtMs: number }> = [];
        let deletedAny = false;
        for (const msgDoc of msgSnap.docs) {
          const d = msgDoc.data() as Record<string, unknown>;
          if (String(d.orderId || '') === order.id) {
            await deleteDoc(msgDoc.ref).catch(() => {});
            deletedAny = true;
          } else if (d.deletedForAll !== true) {
            const ts = d.createdAt as { toMillis?: () => number } | undefined;
            remainingMsgs.push({
              text: String(d.text || '').trim(),
              createdAtMs: typeof ts?.toMillis === 'function' ? ts.toMillis() : 0,
            });
          }
        }
        if (deletedAny && order.orderCode) {
          const chatRef = doc(db, 'chats', chatId);
          const chatSnap = await getDoc(chatRef).catch(() => null);
          const chatData = chatSnap?.exists()
            ? (chatSnap.data() as Record<string, unknown>)
            : null;
          const currentLastMsg = String(chatData?.lastMessage || '');
          if (currentLastMsg.includes(order.orderCode)) {
            remainingMsgs.sort((a, b) => b.createdAtMs - a.createdAtMs);
            const fallbackLast = remainingMsgs[0]?.text?.slice(0, 140) || 'Conversa';
            await updateDoc(chatRef, {
              lastMessage: fallbackLast,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      }
    } catch {
      // Ignore chats the user does not have access to
    }
  }

  // 4. Delete the parent cancelled order document itself
  let parentDeleted = false;
  try {
    await deleteDoc(doc(db, 'orders', order.id));
    parentDeleted = true;
  } catch {
    parentDeleted = false;
  }
  return parentDeleted;
}

export async function deleteOrphanCancelledOrderChatMessages(params: {
  chatId: string;
  myUid: string;
  orderIds: string[];
}): Promise<number> {
  const { chatId, myUid, orderIds } = params;
  if (!chatId || !myUid || orderIds.length === 0) return 0;
  const targetSet = new Set(orderIds.filter(Boolean));
  const parts = chatId.split('__');
  const userField = parts[0] === myUid ? 'userA' : 'userB';
  let removed = 0;
  try {
    const snap = await getDocs(
      query(collection(db, 'chats', chatId, 'messages'), where(userField, '==', myUid))
    ).catch(() => null);
    if (!snap || snap.empty) return 0;
    for (const msgDoc of snap.docs) {
      const d = msgDoc.data() as Record<string, unknown>;
      const oid = String(d.orderId || '');
      if (oid && targetSet.has(oid)) {
        try {
          await deleteDoc(msgDoc.ref);
          removed += 1;
        } catch {
          // Rule blocks deleting messages for orders that still exist and are < 24h cancelled
        }
      }
    }
  } catch {
    // ignore
  }
  return removed;
}


export async function submitCommercialReview(params: {
  orderId: string;
  orderCode: string;
  subOrderId?: string;
  reviewerId: string;
  reviewerName: string;
  reviewerRole: 'buyer' | 'reseller';
  targetUid: string;
  targetName: string;
  targetRole: TargetCommercialRole;
  stars: 1 | 2 | 3 | 4 | 5;
  comment: string;
}): Promise<{ reviewId: string; ratingAverage: number; ratingCount: number }> {
  const safeStars = Math.min(5, Math.max(1, Math.round(params.stars))) as 1 | 2 | 3 | 4 | 5;
  const cleanComment = params.comment.trim().slice(0, 500);
  const reviewId = `${params.orderId}_${params.reviewerId}_${params.targetUid}_${params.targetRole}`;

  const reviewRef = doc(db, 'reviews', reviewId);
  const targetUserRef = doc(db, 'users', params.targetUid);
  const targetDirRef = doc(db, 'public_directory', params.targetUid);

  // Gather existing reviews for this targetUid to compute exact ratingAverage & ratingCount
  const existingTargetReviewsSnap = await getDocs(
    query(collection(db, 'reviews'), where('targetUid', '==', params.targetUid))
  ).catch(() => null);
  const existingReviewSnap = await getDoc(reviewRef).catch(() => null);
  const dirSnap = await getDoc(targetDirRef).catch(() => null);
  const userSnap = await getDoc(targetUserRef).catch(() => null);

  let totalStars = safeStars;
  let count = 1;
  if (existingTargetReviewsSnap) {
    const others = existingTargetReviewsSnap.docs.filter((d) => d.id !== reviewId);
    count = others.length + 1;
    totalStars =
      others.reduce((acc, d) => acc + Math.min(5, Math.max(1, Number(d.data()?.stars || 0))), 0) +
      safeStars;
  }
  const ratingAverage = Math.round((totalStars / count) * 10) / 10;

  const reviewPayload: Record<string, unknown> = {
    orderId: params.orderId,
    orderCode: params.orderCode.slice(0, 32),
    subOrderId: (params.subOrderId || '').slice(0, 128),
    reviewerId: params.reviewerId,
    reviewerName: (params.reviewerName.trim() || 'Participante ChatFi').slice(0, 80),
    reviewerRole: params.reviewerRole,
    targetUid: params.targetUid,
    targetName: (params.targetName.trim() || 'Loja ChatFi').slice(0, 80),
    targetRole: params.targetRole,
    stars: safeStars,
    comment: cleanComment,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingReviewSnap?.exists()) {
      await updateDoc(reviewRef, {
        stars: safeStars,
        comment: cleanComment,
        reviewerName: reviewPayload.reviewerName,
        targetName: reviewPayload.targetName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(reviewRef, {
        ...reviewPayload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      existingReviewSnap?.exists() ? OperationType.UPDATE : OperationType.CREATE,
      `reviews/${reviewId}`
    );
  }

  const aggregateUpdates: Array<Promise<unknown>> = [];
  if (userSnap?.exists()) {
    aggregateUpdates.push(
      updateDoc(targetUserRef, {
        ratingAverage,
        ratingCount: count,
        lastRatingReviewId: reviewId,
        updatedAt: serverTimestamp(),
      }).catch(() => {})
    );
  }
  if (dirSnap?.exists()) {
    aggregateUpdates.push(
      updateDoc(targetDirRef, {
        ratingAverage,
        ratingCount: count,
        lastRatingReviewId: reviewId,
        updatedAt: serverTimestamp(),
      }).catch(() => {})
    );
  }
  if (aggregateUpdates.length > 0) {
    await Promise.all(aggregateUpdates);
  }

  return { reviewId, ratingAverage, ratingCount: count };
}

function mapDocToCommercialReview(
  id: string,
  d: Record<string, unknown>
): CommercialReview {
  const createdAtTs = d.createdAt as Timestamp | undefined;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;
  return {
    id,
    orderId: String(d.orderId || ''),
    orderCode: String(d.orderCode || ''),
    subOrderId: d.subOrderId ? String(d.subOrderId) : undefined,
    reviewerId: String(d.reviewerId || ''),
    reviewerName: String(d.reviewerName || 'Participante ChatFi'),
    reviewerRole: d.reviewerRole === 'reseller' ? 'reseller' : 'buyer',
    targetUid: String(d.targetUid || ''),
    targetName: String(d.targetName || ''),
    targetRole: d.targetRole === 'manufacturer' ? 'manufacturer' : 'reseller',
    stars: Math.min(5, Math.max(1, Math.round(Number(d.stars || 5)))) as 1 | 2 | 3 | 4 | 5,
    comment: String(d.comment || ''),
    createdAt: formatDateTimePtBr(createdAtTs),
    updatedAt: formatDateTimePtBr(updatedAtTs),
    createdAtMs: timestampToMs(createdAtTs),
  };
}

export function subscribeReviewsForTarget(
  targetUid: string,
  callback: (reviews: CommercialReview[]) => void,
  limitCount = 30
): () => void {
  if (!targetUid) {
    callback([]);
    return () => {};
  }
  const qPrimary = query(
    collection(db, 'reviews'),
    where('targetUid', '==', targetUid),
    orderBy('createdAt', 'desc'),
    limit(limitCount)
  );
  const qFallback = query(
    collection(db, 'reviews'),
    where('targetUid', '==', targetUid),
    limit(limitCount)
  );
  return subscribeWithIndexFallback(
    qPrimary,
    qFallback,
    (snap) => {
      const list = snap.docs
        .map((docSnap) => mapDocToCommercialReview(docSnap.id, docSnap.data()))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      callback(list);
    },
    () => callback([])
  );
}

export function subscribeMyWrittenReviews(
  reviewerUid: string,
  callback: (reviews: CommercialReview[]) => void,
  limitCount = 100
): () => void {
  if (!reviewerUid) {
    callback([]);
    return () => {};
  }
  const qPrimary = query(
    collection(db, 'reviews'),
    where('reviewerId', '==', reviewerUid),
    orderBy('createdAt', 'desc'),
    limit(limitCount)
  );
  const qFallback = query(
    collection(db, 'reviews'),
    where('reviewerId', '==', reviewerUid),
    limit(limitCount)
  );
  return subscribeWithIndexFallback(
    qPrimary,
    qFallback,
    (snap) => {
      const list = snap.docs
        .map((docSnap) => mapDocToCommercialReview(docSnap.id, docSnap.data()))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      callback(list);
    },
    () => callback([])
  );
}

export async function submitDeliveryBadFaithReport(params: {
  orderId: string;
  orderCode: string;
  subOrderId?: string;
  subOrderCode?: string;
  reporterId: string;
  reporterName: string;
  reporterVirtualLine?: string;
  reporterRole: 'buyer' | 'reseller';
  reportedUid: string;
  reportedName: string;
  reportedRole: TargetCommercialRole;
  reason: string;
  description: string;
}): Promise<{ reportId: string; reportCode: string; ticketCode: string }> {
  const reportId = `rep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const reportCode = `OCO-${Math.floor(1000 + Math.random() * 9000)}`;
  const cleanReason = params.reason.trim().slice(0, 120);
  const cleanDescription = params.description.trim().slice(0, 2000);

  // Create linked Support Ticket first
  const ticketRes = await createSupportTicket({
    userId: params.reporterId,
    userName: params.reporterName,
    userVirtualLine: params.reporterVirtualLine,
    userRole: params.reporterRole,
    reason: 'Ocorrência de Entrega / Má-fé',
    orderId: params.orderId,
    orderCode: params.orderCode,
    description: `[${reportCode}] Ocorrência contra ${
      params.reportedRole === 'manufacturer' ? 'Fabricante' : 'Vendedor'
    } (${params.reportedName}) — Motivo: ${cleanReason}. Relato: ${cleanDescription}`,
  });

  const payload: Record<string, unknown> = {
    reportCode,
    orderId: params.orderId,
    orderCode: params.orderCode.slice(0, 32),
    subOrderId: (params.subOrderId || '').slice(0, 128),
    subOrderCode: (params.subOrderCode || '').slice(0, 32),
    ticketId: ticketRes.id,
    ticketCode: ticketRes.ticketCode,
    reporterId: params.reporterId,
    reporterName: (params.reporterName.trim() || 'Usuário ChatFi').slice(0, 80),
    reporterRole: params.reporterRole,
    reportedUid: params.reportedUid,
    reportedName: (params.reportedName.trim() || 'Vendedor ChatFi').slice(0, 80),
    reportedRole: params.reportedRole,
    reason: cleanReason,
    description: cleanDescription,
    status: 'Aberto',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'delivery_reports', reportId), payload);
  return { reportId, reportCode, ticketCode: ticketRes.ticketCode };
}

function mapDocToDeliveryReport(
  id: string,
  d: Record<string, unknown>
): DeliveryReport {
  const createdAtTs = d.createdAt as Timestamp | undefined;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;
  return {
    id,
    reportCode: String(d.reportCode || id),
    orderId: String(d.orderId || ''),
    orderCode: String(d.orderCode || ''),
    subOrderId: d.subOrderId ? String(d.subOrderId) : undefined,
    subOrderCode: d.subOrderCode ? String(d.subOrderCode) : undefined,
    ticketId: d.ticketId ? String(d.ticketId) : undefined,
    ticketCode: d.ticketCode ? String(d.ticketCode) : undefined,
    reporterId: String(d.reporterId || ''),
    reporterName: String(d.reporterName || ''),
    reporterRole: d.reporterRole === 'reseller' ? 'reseller' : 'buyer',
    reportedUid: String(d.reportedUid || ''),
    reportedName: String(d.reportedName || ''),
    reportedRole: d.reportedRole === 'manufacturer' ? 'manufacturer' : 'reseller',
    reason: String(d.reason || ''),
    description: String(d.description || ''),
    status: (d.status as DeliveryReportStatus) ?? 'Aberto',
    resolvedByUid: d.resolvedByUid ? String(d.resolvedByUid) : undefined,
    resolutionNote: d.resolutionNote ? String(d.resolutionNote) : undefined,
    createdAt: formatDateTimePtBr(createdAtTs),
    updatedAt: formatDateTimePtBr(updatedAtTs),
    createdAtMs: timestampToMs(createdAtTs),
  };
}

export function subscribeDeliveryReports(
  uid: string,
  isAdminUser: boolean,
  callback: (reports: DeliveryReport[]) => void
): () => void {
  if (!uid) {
    callback([]);
    return () => {};
  }

  if (isAdminUser) {
    return onSnapshot(
      query(collection(db, 'delivery_reports'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((docSnap) => mapDocToDeliveryReport(docSnap.id, docSnap.data()))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        callback(list);
      },
      () => callback([])
    );
  }

  let asReporter: DeliveryReport[] = [];
  let asReported: DeliveryReport[] = [];
  const emitMerged = () => {
    const byId = new Map<string, DeliveryReport>();
    for (const r of asReporter) byId.set(r.id, r);
    for (const r of asReported) byId.set(r.id, r);
    callback(Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs));
  };

  const u1 = onSnapshot(
    query(collection(db, 'delivery_reports'), where('reporterId', '==', uid), limit(25)),
    (snap) => {
      asReporter = snap.docs.map((docSnap) => mapDocToDeliveryReport(docSnap.id, docSnap.data()));
      emitMerged();
    },
    () => {}
  );
  const u2 = onSnapshot(
    query(collection(db, 'delivery_reports'), where('reportedUid', '==', uid), limit(25)),
    (snap) => {
      asReported = snap.docs.map((docSnap) => mapDocToDeliveryReport(docSnap.id, docSnap.data()));
      emitMerged();
    },
    () => {}
  );

  return () => {
    u1();
    u2();
  };
}

export function subscribeAllSupportTicketsForAdmin(
  enabled: boolean,
  callback: (tickets: SupportTicket[]) => void
): () => void {
  if (!enabled) {
    callback([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'support_tickets'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      const list = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const createdAtTs = d.createdAt as Timestamp | undefined;
          const updatedAtTs = d.updatedAt as Timestamp | undefined;
          return {
            id: docSnap.id,
            ticketCode: String(d.ticketCode || docSnap.id),
            userId: String(d.userId || ''),
            userName: String(d.userName || ''),
            userVirtualLine: d.userVirtualLine ? String(d.userVirtualLine) : undefined,
            userRole: (d.userRole as CommercialMode) ?? 'buyer',
            reason: (d.reason as SupportTicketReason) ?? 'Outros',
            orderId: d.orderId ? String(d.orderId) : undefined,
            orderCode: d.orderCode ? String(d.orderCode) : undefined,
            description: String(d.description || ''),
            status: (d.status as SupportTicketStatus) ?? 'Aberto',
            adminNote: d.adminNote ? String(d.adminNote) : undefined,
            resolvedByUid: d.resolvedByUid ? String(d.resolvedByUid) : undefined,
            createdAt: formatDateTimePtBr(createdAtTs),
            updatedAt: formatDateTimePtBr(updatedAtTs),
            createdAtMs: timestampToMs(createdAtTs),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      callback(list);
    },
    () => callback([])
  );
}

export function subscribeCommercialBansForAdmin(
  enabled: boolean,
  callback: (bans: CommercialBanRecord[]) => void
): () => void {
  if (!enabled) {
    callback([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'commercial_bans'), limit(60)),
    (snap) => {
      const list: CommercialBanRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const createdAtTs = d.createdAt as Timestamp | undefined;
        const updatedAtTs = d.updatedAt as Timestamp | undefined;
        return {
          banKey: String(d.banKey || docSnap.id),
          identifierType:
            (d.identifierType as CommercialBanRecord['identifierType']) ?? 'uid',
          targetUid: String(d.targetUid || ''),
          targetName: String(d.targetName || ''),
          cpfHash: d.cpfHash ? String(d.cpfHash) : undefined,
          phoneHash: d.phoneHash ? String(d.phoneHash) : undefined,
          virtualLineHash: d.virtualLineHash ? String(d.virtualLineHash) : undefined,
          status: d.status === 'lifted' ? 'lifted' : 'active',
          reason: String(d.reason || ''),
          reportId: d.reportId ? String(d.reportId) : undefined,
          ticketId: d.ticketId ? String(d.ticketId) : undefined,
          orderCode: d.orderCode ? String(d.orderCode) : undefined,
          bannedByUid: String(d.bannedByUid || ''),
          bannedAtMs: Number(d.bannedAtMs || 0),
          liftedAtMs: d.liftedAtMs ? Number(d.liftedAtMs) : undefined,
          liftedByUid: d.liftedByUid ? String(d.liftedByUid) : undefined,
          liftNote: d.liftNote ? String(d.liftNote) : undefined,
          createdAt: formatDateTimePtBr(createdAtTs),
          updatedAt: formatDateTimePtBr(updatedAtTs),
        };
      });
      callback(list.sort((a, b) => b.bannedAtMs - a.bannedAtMs));
    },
    () => callback([])
  );
}

export async function updateDeliveryReportStatus(params: {
  reportId: string;
  status: DeliveryReportStatus;
  adminUid: string;
  resolutionNote?: string;
}): Promise<void> {
  await updateDoc(doc(db, 'delivery_reports', params.reportId), {
    status: params.status,
    resolvedByUid: params.adminUid,
    resolutionNote: (params.resolutionNote || '').trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  });
}

export async function banUserCommercialRoles(params: {
  targetUid: string;
  targetName: string;
  reason: string;
  adminUid: string;
  reportId?: string;
  ticketId?: string;
  orderCode?: string;
}): Promise<void> {
  const nowMs = Date.now();
  const cleanReason = params.reason.trim().slice(0, 240);
  const cleanName = (params.targetName.trim() || 'Usuário ChatFi').slice(0, 80);

  // Fetch non-PII identity hashes so ban follows UID + CPF + real phone + virtual line
  let cpfHash = '';
  let phoneHash = '';
  let virtualLineHash = '';
  try {
    const idSnap = await getDoc(doc(db, 'commercial_identity_hashes', params.targetUid));
    if (idSnap.exists()) {
      const d = idSnap.data();
      if (typeof d.cpfHash === 'string' && /^[a-f0-9]{64}$/.test(d.cpfHash)) cpfHash = d.cpfHash;
      if (typeof d.phoneHash === 'string' && d.phoneHash.length >= 16) phoneHash = d.phoneHash;
      if (typeof d.virtualLineHash === 'string' && /^[a-f0-9]{64}$/.test(d.virtualLineHash)) {
        virtualLineHash = d.virtualLineHash;
      }
    }
  } catch {
    // Continue to profile/private fallback below
  }

  // Fallback: read users/{uid}, users/{uid}/private/info, and public_directory/{uid}
  // so buyers or users without commercial_identity_hashes still get CPF + phone + virtual line locked
  if (!cpfHash || !phoneHash || !virtualLineHash) {
    try {
      const [userSnap, privSnap, pubSnap] = await Promise.all([
        getDoc(doc(db, 'users', params.targetUid)).catch(() => null),
        getDoc(doc(db, 'users', params.targetUid, 'private', 'info')).catch(() => null),
        getDoc(doc(db, 'public_directory', params.targetUid)).catch(() => null),
      ]);
      const uData = userSnap?.exists() ? userSnap.data() : null;
      const pData = privSnap?.exists() ? privSnap.data() : null;
      const pubData = pubSnap?.exists() ? pubSnap.data() : null;

      if (!cpfHash) {
        const privCpf = pData?.cpfHash ? String(pData.cpfHash) : '';
        if (/^[a-f0-9]{64}$/.test(privCpf)) {
          cpfHash = privCpf;
        }
      }
      if (!phoneHash) {
        const storedHash = uData?.phoneHash ? String(uData.phoneHash) : '';
        if (storedHash.length >= 16) {
          phoneHash = storedHash;
        } else {
          const rawPhone = String(pData?.phone || uData?.phone || '');
          if (rawPhone && !isVirtualLinePrefix(rawPhone)) {
            const computed = await computeContactLookupHash(rawPhone);
            if (computed) phoneHash = computed;
          }
        }
      }
      if (!virtualLineHash) {
        const rawVline = String(
          uData?.virtualLine || pData?.virtualLine || pubData?.virtualLine || ''
        );
        if (rawVline) {
          const computed = await computeVirtualLineSha256(rawVline);
          if (computed) virtualLineHash = computed;
        }
      }
    } catch {
      // Proceed with whatever identifiers were resolved
    }
  }

  const identifiers: Array<{
    banKey: string;
    identifierType: 'uid' | 'cpf' | 'phone' | 'virtualLine';
  }> = [{ banKey: `uid_${params.targetUid}`, identifierType: 'uid' }];
  if (cpfHash) identifiers.push({ banKey: `cpf_${cpfHash}`, identifierType: 'cpf' });
  if (phoneHash) identifiers.push({ banKey: `phone_${phoneHash}`, identifierType: 'phone' });
  if (virtualLineHash) {
    identifiers.push({ banKey: `vline_${virtualLineHash}`, identifierType: 'virtualLine' });
  }

  for (const ident of identifiers) {
    const banRef = doc(db, 'commercial_bans', ident.banKey);
    const existing = await getDoc(banRef).catch(() => null);
    const payload: Record<string, unknown> = {
      banKey: ident.banKey,
      identifierType: ident.identifierType,
      targetUid: params.targetUid,
      targetName: cleanName,
      status: 'active',
      reason: cleanReason,
      bannedByUid: params.adminUid,
      bannedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    };
    if (cpfHash) payload.cpfHash = cpfHash;
    if (phoneHash) payload.phoneHash = phoneHash;
    if (virtualLineHash) payload.virtualLineHash = virtualLineHash;
    if (params.reportId) payload.reportId = params.reportId.slice(0, 128);
    if (params.ticketId) payload.ticketId = params.ticketId.slice(0, 128);
    if (params.orderCode) payload.orderCode = params.orderCode.slice(0, 32);

    if (existing?.exists()) {
      await updateDoc(banRef, payload);
    } else {
      await setDoc(banRef, { ...payload, createdAt: serverTimestamp() });
    }
  }

  // Suspend ONLY commercial modes & storefront while keeping personal account/chat active
  await updateDoc(doc(db, 'users', params.targetUid), {
    commercialBanned: true,
    commercialBanReason: cleanReason,
    commercialBanAtMs: nowMs,
    commercialMode: 'buyer',
    hasStorefront: false,
    updatedAt: serverTimestamp(),
  });

  const dirSnap = await getDoc(doc(db, 'public_directory', params.targetUid)).catch(() => null);
  if (dirSnap?.exists()) {
    await updateDoc(doc(db, 'public_directory', params.targetUid), {
      commercialBanned: true,
      role: 'normal',
      hasStorefront: false,
      updatedAt: serverTimestamp(),
    });
  }

  if (params.reportId) {
    await updateDeliveryReportStatus({
      reportId: params.reportId,
      status: 'Banido',
      adminUid: params.adminUid,
      resolutionNote: `Bloqueio comercial aplicado: ${cleanReason}`.slice(0, 500),
    });
  }
  if (params.ticketId) {
    await updateDoc(doc(db, 'support_tickets', params.ticketId), {
      status: 'Em análise',
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

export async function liftCommercialBan(params: {
  targetUid: string;
  adminUid: string;
  liftNote: string;
  reportId?: string;
  ticketId?: string;
}): Promise<void> {
  const nowMs = Date.now();
  const cleanNote = (params.liftNote.trim() || 'Liberado após apuração pelo Suporte ChatFi.').slice(
    0,
    500
  );

  // Lift all ban keys belonging to this targetUid (UID, CPF hash, phone hash, virtual line hash)
  const bansSnap = await getDocs(
    query(collection(db, 'commercial_bans'), where('targetUid', '==', params.targetUid))
  );
  for (const banDoc of bansSnap.docs) {
    await updateDoc(banDoc.ref, {
      status: 'lifted',
      liftedAtMs: nowMs,
      liftedByUid: params.adminUid,
      liftNote: cleanNote,
      updatedAt: serverTimestamp(),
    });
  }

  await updateDoc(doc(db, 'users', params.targetUid), {
    commercialBanned: false,
    commercialBanReason: '',
    commercialBanAtMs: 0,
    updatedAt: serverTimestamp(),
  });

  const dirSnap = await getDoc(doc(db, 'public_directory', params.targetUid)).catch(() => null);
  if (dirSnap?.exists()) {
    await updateDoc(doc(db, 'public_directory', params.targetUid), {
      commercialBanned: false,
      updatedAt: serverTimestamp(),
    });
  }

  if (params.reportId) {
    await updateDeliveryReportStatus({
      reportId: params.reportId,
      status: 'Resolvido',
      adminUid: params.adminUid,
      resolutionNote: cleanNote,
    }).catch(() => {});
  }
  if (params.ticketId) {
    await updateDoc(doc(db, 'support_tickets', params.ticketId), {
      status: 'Resolvido',
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

// --- VALIDAÇÃO DE BLOQUEIO COMERCIAL GLOBAL PARA NEGÓCIOS NO CHATFI ---

export async function assertParticipantsNotBannedForBusiness(params: {
  actorUid: string;
  counterpartyUids: string[];
}): Promise<void> {
  const actorUid = (params.actorUid || '').trim();
  if (actorUid) {
    const actorBan = await checkCommercialBanStatus({ uid: actorUid });
    if (actorBan.banned) {
      throw new Error(
        'Sua conta (CPF, telefone ou número virtual) está bloqueada para realizar negócios no ChatFi.'
      );
    }
    const actorUserSnap = await getDoc(doc(db, 'users', actorUid)).catch(() => null);
    if (actorUserSnap?.exists() && actorUserSnap.data()?.commercialBanned === true) {
      throw new Error(
        'Sua conta (CPF, telefone ou número virtual) está bloqueada para realizar negócios no ChatFi.'
      );
    }
  }

  const distinctCounterparties = Array.from(
    new Set(
      params.counterpartyUids
        .map((u) => (u || '').trim())
        .filter((u) => Boolean(u) && u !== actorUid)
    )
  );

  for (const uid of distinctCounterparties) {
    const [banSnap, pubSnap] = await Promise.all([
      getDoc(doc(db, 'commercial_bans', `uid_${uid}`)).catch(() => null),
      getDoc(doc(db, 'public_directory', uid)).catch(() => null),
    ]);
    if (
      (banSnap?.exists() && banSnap.data()?.status === 'active') ||
      (pubSnap?.exists() && pubSnap.data()?.commercialBanned === true)
    ) {
      throw new Error(
        'Este participante está bloqueado para realizar negócios no ChatFi.'
      );
    }
  }
}

// --- CENTRAL DE CONTROLE ADMINISTRATIVA (SUPORTE-CHATFI / CFI-6178-2601) ---

export async function checkFirestoreAdminMembership(uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) return false;
    const d = snap.data();
    return d?.active !== false;
  } catch {
    return false;
  }
}

async function ensureAdminProfileExists(signedUser: User, email: string): Promise<void> {
  const [pubSnap, privSnap] = await Promise.all([
    getDocFromServer(doc(db, 'users', signedUser.uid)).catch(() =>
      getDoc(doc(db, 'users', signedUser.uid))
    ),
    getDocFromServer(doc(db, 'users', signedUser.uid, 'private', 'info')).catch(() =>
      getDoc(doc(db, 'users', signedUser.uid, 'private', 'info'))
    ),
  ]);
  if (pubSnap.exists() && privSnap.exists()) return;

  const isOfficialSupportEmail = email.trim().toLowerCase() === OFFICIAL_SUPPORT_EMAIL.toLowerCase();
  const virtualLine = isOfficialSupportEmail
    ? OFFICIAL_SUPPORT_VIRTUAL_LINE
    : generateVirtualLine();
  const displayName = isOfficialSupportEmail
    ? OFFICIAL_SUPPORT_NAME
    : signedUser.displayName?.trim() || 'Administrador ChatFi';

  await registerOrUpdateUserProfile({
    uid: signedUser.uid,
    email: email.trim().toLowerCase(),
    displayName,
    phone: virtualLine,
    virtualLine,
    authMethod: 'cpf',
    cpfVerified: true,
    primaryDevice: getOrCreateLocalDeviceInfo(),
  });
}

export async function signInSupportAdminWithPassword(
  identifierRaw: string,
  password: string
): Promise<{ user: User; email: string }> {
  const candidateEmails = resolveAdminLoginCandidates(identifierRaw);
  if (candidateEmails.length === 0) {
    throw new CpfAuthError(
      'invalid-admin',
      'Identificador administrativo não autorizado. Use SUPORTE-CHATFI, CFI-6178-2601 ou um e-mail administrativo autorizado.'
    );
  }
  if (!password || password.length < 6) {
    throw new CpfAuthError('missing-password', 'Digite a senha administrativa (mínimo 6 caracteres).');
  }

  let lastAuthErr: unknown = null;
  for (const email of candidateEmails) {
    try {
      const credential = await signInWithEmailAndPassword(auth, email, password);
      const signedUser = credential.user;
      await ensureAdminProfileExists(signedUser, email).catch(() => {});
      return { user: signedUser, email };
    } catch (err) {
      lastAuthErr = err;
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const isRetryableCredError =
        code === 'auth/wrong-password' ||
        code === 'auth/invalid-credential' ||
        code === 'auth/invalid-login-credentials' ||
        code === 'auth/user-not-found';
      if (!isRetryableCredError) {
        break;
      }
    }
  }

  const lastCode =
    typeof lastAuthErr === 'object' && lastAuthErr !== null && 'code' in lastAuthErr
      ? String((lastAuthErr as { code?: unknown }).code)
      : '';
  if (
    lastCode === 'auth/wrong-password' ||
    lastCode === 'auth/invalid-credential' ||
    lastCode === 'auth/invalid-login-credentials' ||
    lastCode === 'auth/user-not-found'
  ) {
    throw new CpfAuthError(
      'wrong-password',
      'Credenciais administrativas inválidas. Confira a senha ou utilize "Entrar com Google (Admin)".'
    );
  }
  throw new CpfAuthError(
    'auth-failed',
    'Não foi possível autenticar o acesso administrativo. Tente novamente ou entre com Google.'
  );
}

export async function signInSupportAdminWithGoogle(): Promise<{ user: User; email: string }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  const signedUser = result.user;
  const email = (signedUser.email || '').trim().toLowerCase();
  const inAdminsCollection = await checkFirestoreAdminMembership(signedUser.uid);
  const authorized = isSupportAdminEmail(email) || inAdminsCollection;

  if (!authorized) {
    await signOut(auth).catch(() => {});
    throw new CpfAuthError(
      'unauthorized-admin',
      'Esta conta Google não tem permissão administrativa na Central de Controle do ChatFi.'
    );
  }

  await ensureAdminProfileExists(signedUser, email).catch(() => {});
  return { user: signedUser, email };
}

export function subscribeAllUsersForAdmin(
  enabled: boolean,
  callback: (users: AdminUserAccount[]) => void
): () => void {
  if (!enabled) {
    callback([]);
    return () => {};
  }

  const mapSnapshot = (snap: {
    docs: Array<{ id: string; data: () => Record<string, unknown> }>;
  }): AdminUserAccount[] => {
    const nowMs = Date.now();
    return snap.docs
      .map((docSnap): AdminUserAccount => {
        const d = docSnap.data();
        const createdAtTs = d.createdAt as Timestamp | undefined;
        const updatedAtTs = d.updatedAt as Timestamp | undefined;
        const trialEndsAt = typeof d.trialEndsAt === 'number' ? d.trialEndsAt : 0;
        const subscriptionEndsAt =
          typeof d.subscriptionEndsAt === 'number' ? d.subscriptionEndsAt : 0;
        const lastPlanPaymentAt =
          typeof d.lastPlanPaymentAt === 'number' ? d.lastPlanPaymentAt : 0;
        const rawSub = (d.subscriptionStatus as SubscriptionStatus) ?? 'free';
        const cycle = evaluateSubscriptionCycle({
          rawStatus: rawSub,
          subscriptionEndsAt,
          trialEndsAt,
          nowMs,
        });
        const name = String(d.displayName || 'Usuário ChatFi');
        return {
          uid: docSnap.id,
          name,
          initials: String(d.initials || getInitials(name)),
          avatarBg: String(d.avatarColor || '#0E7A34'),
          avatarUrl: d.avatarUrl ? String(d.avatarUrl) : undefined,
          virtualLine: d.virtualLine ? String(d.virtualLine) : undefined,
          authMethod:
            d.authMethod === 'cpf' || d.authMethod === 'phone' ? d.authMethod : undefined,
          cpfVerified: Boolean(d.cpfVerified),
          commercialMode: (d.commercialMode as CommercialMode) ?? 'buyer',
          manufacturerActivated: Boolean(d.manufacturerActivated),
          resellerActivated: Boolean(d.resellerActivated),
          hasStorefront: Boolean(d.hasStorefront),
          storefrontName: String(d.storefrontName || ''),
          factoryName: String(d.factoryName || ''),
          subscriptionStatus: cycle.effectiveStatus,
          rawSubscriptionStatus: rawSub,
          trialEndsAt,
          trialDaysLeft: rawSub === 'trial' ? cycle.daysLeft : 0,
          subscriptionEndsAt,
          lastPlanPaymentAt,
          planDaysLeft: cycle.daysLeft,
          planDueToday: cycle.isDueToday,
          ratingAverage: typeof d.ratingAverage === 'number' ? d.ratingAverage : 0,
          ratingCount: typeof d.ratingCount === 'number' ? d.ratingCount : 0,
          commercialBanned: Boolean(d.commercialBanned),
          commercialBanReason: d.commercialBanReason ? String(d.commercialBanReason) : undefined,
          commercialBanAtMs:
            typeof d.commercialBanAtMs === 'number' ? d.commercialBanAtMs : undefined,
          asaasWalletId: d.asaasWalletId ? String(d.asaasWalletId) : undefined,
          isOnline: Boolean(d.isOnline),
          lastSeenAt: typeof d.lastSeenAt === 'number' ? d.lastSeenAt : 0,
          createdAt: formatDateTimePtBr(createdAtTs),
          updatedAt: formatDateTimePtBr(updatedAtTs),
          createdAtMs: timestampToMs(createdAtTs),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  };

  let activeUnsub: (() => void) | null = null;
  let disposed = false;

  const subscribeFilteredFallback = () => {
    if (disposed) return;
    const filteredQuery = query(
      collection(db, 'users'),
      where('commercialMode', 'in', ['buyer', 'manufacturer', 'reseller']),
      limit(60)
    );
    activeUnsub = onSnapshot(
      filteredQuery,
      (snap) => {
        if (!disposed) callback(mapSnapshot(snap));
      },
      (fallbackErr) => {
        console.warn('[admin/users] Fallback listener warning:', fallbackErr);
        if (!disposed) callback([]);
      }
    );
  };

  activeUnsub = onSnapshot(
    query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      if (!disposed) callback(mapSnapshot(snap));
    },
    (error) => {
      console.warn('[admin/users] Switching to commercialMode-filtered listener:', error);
      if (activeUnsub) {
        activeUnsub();
        activeUnsub = null;
      }
      subscribeFilteredFallback();
    }
  );

  return () => {
    disposed = true;
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };
}

export interface AdminPrivateContactInfo {
  phone?: string;
  email?: string;
  virtualLine?: string;
}

export interface AdminPrivateContactsFetchResult {
  contacts: Record<string, AdminPrivateContactInfo>;
  permissionDeniedCount: number;
}

const adminPrivateContactCache = new Map<string, AdminPrivateContactInfo>();

/**
 * Synchronous read from the in-memory session cache (0 Firestore reads).
 */
export function getCachedAdminUserPrivateContacts(
  uids: string[]
): Record<string, AdminPrivateContactInfo> {
  const cachedMap: Record<string, AdminPrivateContactInfo> = {};
  for (const rawId of uids) {
    const uid = rawId.trim();
    if (!uid) continue;
    const hit = adminPrivateContactCache.get(uid);
    if (hit) {
      cachedMap[uid] = hit;
    }
  }
  return cachedMap;
}

/**
 * Admin-only lightweight on-demand reader for `users/{uid}/private/info`.
 * Caches each UID in memory for the current session so phone numbers are only
 * fetched when the admin clicks "Ver número" (or opens a chat with that user).
 */
export async function fetchAdminUserPrivateContacts(
  uids: string[],
  options?: { forceRefresh?: boolean }
): Promise<AdminPrivateContactsFetchResult> {
  const uniqueUids = Array.from(new Set(uids.map((id) => id.trim()).filter(Boolean)));
  if (options?.forceRefresh) {
    for (const uid of uniqueUids) {
      adminPrivateContactCache.delete(uid);
    }
  }
  const missing = uniqueUids.filter((uid) => !adminPrivateContactCache.has(uid));

  const readBatch = async (targetUids: string[]): Promise<string[]> => {
    const deniedUids: string[] = [];
    const BATCH_SIZE = 15;
    for (let i = 0; i < targetUids.length; i += BATCH_SIZE) {
      const batch = targetUids.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (uid) => {
          try {
            const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
            if (snap.exists()) {
              const d = snap.data();
              const rawPhone = typeof d.phone === 'string' ? d.phone.trim() : '';
              const rawEmail = typeof d.email === 'string' ? d.email.trim() : '';
              const rawVline = typeof d.virtualLine === 'string' ? d.virtualLine.trim() : '';
              adminPrivateContactCache.set(uid, {
                phone: rawPhone || undefined,
                email: rawEmail || undefined,
                virtualLine: rawVline || undefined,
              });
            } else {
              adminPrivateContactCache.set(uid, {});
            }
          } catch (err) {
            const code = getErrorCodeString(err);
            if (code === 'permission-denied') {
              deniedUids.push(uid);
            }
          }
        })
      );
    }
    return deniedUids;
  };

  let denied = await readBatch(missing);
  if (denied.length > 0 && auth.currentUser) {
    // Refresh token once in case rules or auth session just updated
    try {
      await auth.currentUser.getIdToken(true);
      denied = await readBatch(denied);
    } catch {
      // Keep denied count
    }
  }

  const contacts: Record<string, AdminPrivateContactInfo> = {};
  for (const uid of uniqueUids) {
    const cached = adminPrivateContactCache.get(uid);
    if (cached) {
      contacts[uid] = cached;
    }
  }
  return { contacts, permissionDeniedCount: denied.length };
}

export function subscribeAllOrdersForAdmin(
  enabled: boolean,
  callback: (orders: MixedOrder[]) => void
): () => void {
  if (!enabled) {
    callback([]);
    return () => {};
  }
  let allOrders: MixedOrder[] = [];
  let allSubs: SubOrder[] = [];

  const emit = () => {
    const subsByParent = new Map<string, SubOrder[]>();
    for (const sub of allSubs) {
      const arr = subsByParent.get(sub.parentOrderId) || [];
      arr.push(sub);
      subsByParent.set(sub.parentOrderId, arr);
    }
    const merged = allOrders
      .map((o) => ({
        ...o,
        subOrders: subsByParent.get(o.id) || [],
      }))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    callback(merged);
  };

  const uOrders = onSnapshot(
    query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      allOrders = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const createdAtTs = d.createdAt as Timestamp | undefined;
        return {
          id: docSnap.id,
          orderCode: String(d.orderCode || docSnap.id),
          buyerId: String(d.buyerId || ''),
          buyerName: String(d.buyerName || ''),
          resellerId: String(d.resellerId || ''),
          storefrontName: String(d.storefrontName || ''),
          factoryIds: Array.isArray(d.factoryIds) ? (d.factoryIds as string[]) : [],
          createdAt: formatDateTimePtBr(createdAtTs),
          status: (d.status as OrderStatus) ?? 'pending_inquiry',
          subOrders: [],
          discountMode: (d.discountMode as 'fixed' | 'percent') ?? 'fixed',
          discountValue: Number(d.discountValue ?? 0),
          discountAmount: Number(d.discountAmount ?? 0),
          buyerSubtotal: Number(d.buyerSubtotal ?? 0),
          buyerFinalTotal: Number(d.buyerFinalTotal ?? 0),
          factoryCostTotal: Number(d.factoryCostTotal ?? 0),
          paymentMethod:
            d.paymentMethod === 'credit_card' || d.paymentMethod === 'pix'
              ? d.paymentMethod
              : undefined,
          installments: typeof d.installments === 'number' ? d.installments : undefined,
          buyerChargedTotal:
            typeof d.buyerChargedTotal === 'number' ? d.buyerChargedTotal : undefined,
          gatewayFee: typeof d.gatewayFee === 'number' ? d.gatewayFee : undefined,
          platformFeeGross:
            typeof d.platformFeeGross === 'number' ? d.platformFeeGross : undefined,
          platformFeeNet: typeof d.platformFeeNet === 'number' ? d.platformFeeNet : undefined,
          minimumFeeApplied:
            typeof d.minimumFeeApplied === 'boolean' ? d.minimumFeeApplied : undefined,
          splitFactoryNet: typeof d.splitFactoryNet === 'number' ? d.splitFactoryNet : undefined,
          splitResellerNet:
            typeof d.splitResellerNet === 'number' ? d.splitResellerNet : undefined,
          asaasChargeId: d.asaasChargeId ? String(d.asaasChargeId) : undefined,
          asaasChargeStatus: d.asaasChargeStatus ? String(d.asaasChargeStatus) : undefined,
          asaasInvoiceUrl: d.asaasInvoiceUrl ? String(d.asaasInvoiceUrl) : undefined,
          asaasPixPayload: d.asaasPixPayload ? String(d.asaasPixPayload) : undefined,
          createdAtMs:
            typeof d.createdAtMs === 'number' ? d.createdAtMs : timestampToMs(createdAtTs),
          stockReserved: typeof d.stockReserved === 'boolean' ? d.stockReserved : undefined,
          stockRestored: typeof d.stockRestored === 'boolean' ? d.stockRestored : undefined,
          cancelledAtMs: typeof d.cancelledAtMs === 'number' ? d.cancelledAtMs : undefined,
          cancelReason: d.cancelReason ? String(d.cancelReason) : undefined,
          cancelledByUid: d.cancelledByUid ? String(d.cancelledByUid) : undefined,
          resellerShareReleaseStatus:
            d.resellerShareReleaseStatus === 'awaiting_payment' ||
            d.resellerShareReleaseStatus === 'held' ||
            d.resellerShareReleaseStatus === 'released_on_receipt' ||
            d.resellerShareReleaseStatus === 'released_on_delivery'
              ? (d.resellerShareReleaseStatus as ResellerShareReleaseStatus)
              : undefined,
          orderAgreementHistory: Array.isArray(d.orderAgreementHistory)
            ? (d.orderAgreementHistory as OrderAgreementHistoryEntry[])
            : undefined,
          deliveryAddress: d.deliveryAddress ? String(d.deliveryAddress) : undefined,
          volumeMarkingNote: d.volumeMarkingNote ? String(d.volumeMarkingNote) : undefined,
          deliveryAddressSubmittedAtMs:
            typeof d.deliveryAddressSubmittedAtMs === 'number'
              ? d.deliveryAddressSubmittedAtMs
              : undefined,
          factoryDeliveryMode:
            d.factoryDeliveryMode === 'customer_address' ||
            d.factoryDeliveryMode === 'reseller_address'
              ? (d.factoryDeliveryMode as 'reseller_address' | 'customer_address')
              : undefined,
          factoryDeliveryAddress: d.factoryDeliveryAddress
            ? String(d.factoryDeliveryAddress)
            : undefined,
          factoryVolumeMarkingNote: d.factoryVolumeMarkingNote
            ? String(d.factoryVolumeMarkingNote)
            : undefined,
          factoryDeliverySubmittedAtMs:
            typeof d.factoryDeliverySubmittedAtMs === 'number'
              ? d.factoryDeliverySubmittedAtMs
              : undefined,
          factoryShippingReceiptNote: d.factoryShippingReceiptNote
            ? String(d.factoryShippingReceiptNote)
            : undefined,
          factoryShippingReceiptUrl: d.factoryShippingReceiptUrl
            ? String(d.factoryShippingReceiptUrl)
            : undefined,
          factoryShippingDispatchedAtMs:
            typeof d.factoryShippingDispatchedAtMs === 'number'
              ? d.factoryShippingDispatchedAtMs
              : undefined,
          shippingReceiptNote: d.shippingReceiptNote ? String(d.shippingReceiptNote) : undefined,
          shippingReceiptUrl: d.shippingReceiptUrl ? String(d.shippingReceiptUrl) : undefined,
          shippingDispatchedAtMs:
            typeof d.shippingDispatchedAtMs === 'number' ? d.shippingDispatchedAtMs : undefined,
        };
      });
      emit();
    },
    (error) => {
      console.warn('[admin/orders] Listener warning:', error);
      allOrders = [];
      emit();
    }
  );

  const uSubs = onSnapshot(
    query(collection(db, 'sub_orders'), limit(100)),
    (snap) => {
      allSubs = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          parentOrderId: String(d.parentOrderId || ''),
          subOrderCode: String(d.subOrderCode || docSnap.id),
          factoryId: String(d.factoryId || ''),
          factoryName: String(d.factoryName || ''),
          resellerId: String(d.resellerId || ''),
          buyerId: String(d.buyerId || ''),
          anonymousGroupLabel: String(d.anonymousGroupLabel || ''),
          deliveryPolicyLabel: String(d.deliveryPolicyLabel || ''),
          items: Array.isArray(d.items) ? (d.items as SubOrderLineItem[]) : [],
          status: (d.status as OrderStatus) ?? 'pending_inquiry',
          factoryCost: Number(d.factoryCost ?? 0),
          buyerSubtotal: Number(d.buyerSubtotal ?? 0),
          logisticsType: (d.logisticsType as LogisticsType) ?? 'none',
          logisticsCompany: String(d.logisticsCompany || ''),
          logisticsAddress: String(d.logisticsAddress || ''),
          receiptNote: d.receiptNote ? String(d.receiptNote) : undefined,
          receiptUrl: d.receiptUrl ? String(d.receiptUrl) : undefined,
          receiptAttached: Boolean(d.receiptAttached),
          updatedAt: formatTimestampShort(d.updatedAt as Timestamp | undefined) || 'Agora',
        };
      });
      emit();
    },
    () => {
      allSubs = [];
      emit();
    }
  );

  return () => {
    uOrders();
    uSubs();
  };
}

export function subscribeAllPaymentsForAdmin(
  enabled: boolean,
  callback: (payments: DualPaymentRecord[]) => void
): () => void {
  if (!enabled) {
    callback([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, 'payments'), limit(60)),
    (snap) => {
      const list: DualPaymentRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          orderId: String(d.orderId || ''),
          orderCode: String(d.orderCode || ''),
          subOrderCode: d.subOrderCode ? String(d.subOrderCode) : undefined,
          layer: (d.layer as 'factory_reseller' | 'reseller_buyer') ?? 'reseller_buyer',
          ownerId: String(d.ownerId || ''),
          counterpartyId: String(d.counterpartyId || ''),
          buyerId: d.buyerId ? String(d.buyerId) : undefined,
          counterpartyName: String(d.counterpartyName || ''),
          amount: Number(d.amount ?? 0),
          costReference: typeof d.costReference === 'number' ? d.costReference : undefined,
          gatewayFee: typeof d.gatewayFee === 'number' ? d.gatewayFee : undefined,
          platformFeeGross:
            typeof d.platformFeeGross === 'number' ? d.platformFeeGross : undefined,
          platformFeeNet: typeof d.platformFeeNet === 'number' ? d.platformFeeNet : undefined,
          netAmount: typeof d.netAmount === 'number' ? d.netAmount : undefined,
          asaasChargeId: d.asaasChargeId ? String(d.asaasChargeId) : undefined,
          asaasChargeStatus: d.asaasChargeStatus ? String(d.asaasChargeStatus) : undefined,
          method: (d.method as PaymentMethod) ?? 'À vista',
          status: (d.status as PaymentStatus) ?? 'Aguardando',
          dueDate: String(d.dueDate || ''),
          lastReminderSent: d.lastReminderSent ? String(d.lastReminderSent) : undefined,
        };
      });
      callback(list);
    },
    (error) => {
      console.warn('[admin/payments] Listener warning:', error);
      callback([]);
    }
  );
}

export async function persistExpiredSubscriptionStatus(uid: string): Promise<void> {
  if (!uid) return;
  try {
    // Storefront protection: only updates subscriptionStatus to 'expired'; NEVER deletes or wipes any storefront.
    await updateDoc(doc(db, 'users', uid), {
      subscriptionStatus: 'expired',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Best-effort sync; client-side evaluation already enforces expired status immediately
  }
}

export async function updateUserPlanByAdmin(params: {
  targetUid: string;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: number;
  subscriptionEndsAt?: number;
  lastPlanPaymentAt?: number;
}): Promise<void> {
  try {
    const patch: Record<string, unknown> = {
      subscriptionStatus: params.subscriptionStatus,
      trialEndsAt: Math.max(0, Math.floor(params.trialEndsAt)),
      updatedAt: serverTimestamp(),
    };
    if (params.subscriptionEndsAt !== undefined) {
      patch.subscriptionEndsAt = Math.max(0, Math.floor(params.subscriptionEndsAt));
    }
    if (params.lastPlanPaymentAt !== undefined) {
      patch.lastPlanPaymentAt = Math.max(0, Math.floor(params.lastPlanPaymentAt));
    }
    await updateDoc(doc(db, 'users', params.targetUid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.targetUid}`);
  }
}

export async function updateSupportTicketByAdmin(params: {
  ticketId: string;
  status: SupportTicketStatus;
  adminUid: string;
  adminNote?: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'support_tickets', params.ticketId), {
      status: params.status,
      adminNote: (params.adminNote || '').trim().slice(0, 500),
      resolvedByUid: params.adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `support_tickets/${params.ticketId}`);
  }
}





