import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Briefcase,
  Check,
  CheckSquare,
  Clock,
  Eraser,
  Factory,
  FileText,
  Link2,
  ListPlus,
  Loader2,
  Lock,
  LockOpen,
  LogOut,
  MessageSquare,
  Mic,
  Moon,
  MoreVertical,
  Phone,
  Pin,
  PinOff,
  Search,
  Settings,
  Shield,
  Star,
  Store,
  Sun,
  Trash2,
  User as UserIcon,
  UserPlus,
  Users,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  approveDeviceAuthRequest,
  auth,
  banUserCommercialRoles,
  checkCommercialBanStatus,
  checkFirestoreAdminMembership,
  confirmDeviceTakeoverSmsCode,
  createDeviceAuthRequest,
  createRealFactoryConnection,
  createRealMixedOrder,
  createRealProduct,
  createSupportTicket,
  db,
  deleteCallHistoryRecord,
  confirmIncomingThreadMessagesDelivered,
  deleteChatMessagesForAll,
  deleteOrphanCancelledOrderChatMessages,
  deleteOwnAccountAndData,
  deleteOwnStorefrontByOwner,
  deletePhonebookContact,
  disconnectUserDevice,
  ensureCurrentDeviceRegisteredSilently,
  fetchDeletedMessagesState,
  fetchDirectoryUsersByUids,
  fetchOlderChatMessages,
  fetchOlderOrdersPage,
  fetchOrderByIdOnce,
  fetchPublicUserStorefront,
  fetchStorefrontCatalogBundle,
  fetchUserProfileOnce,
  formatUserFacingFirestoreError,
  getDeterministicChatId,
  getDismissedCallIds,
  liftCommercialBan,
  lookupRegisteredUserByPhone,
  markChatMessagesDelivered,
  markContactInvited,
  markOrderCompletedByParticipant,
  persistDeletedForMeOnServer,
  persistExpiredSubscriptionStatus,
  purgeExpiredCancelledOrderInFirestore,
  registerOrCheckCurrentDevice,
  registerOrUpdateUserProfile,
  rejectDeviceAuthRequest,
  respondToResellerConnection,
  resyncAllPhonebookContacts,
  resolveSupportTicket,
  saveRealContactToPhonebook,
  searchPublicDirectory,
  searchStorefrontCatalogOnDemand,
  sendDeviceTakeoverSmsCode,
  sendMirroredOrderCardOnce,
  sendOrderUpdateCardOnce,
  sendRealChatMessage,
  type OrderChatMilestone,
  sendRecoveryEmailForSignedInCpfUser,
  signOutFirebase,
  submitCommercialReview,
  submitDeliveryBadFaithReport,
  subscribeAllOrdersForAdmin,
  subscribeAllPaymentsForAdmin,
  subscribeAllSupportTicketsForAdmin,
  subscribeAllUsersForAdmin,
  subscribeAuthRequestById,
  subscribeChatMessages,
  subscribeCommercialBansForAdmin,
  subscribeConnections,
  subscribeDeliveryReports,
  subscribeFirebaseAuth,
  subscribeIncomingRingingCalls,
  subscribeMyWrittenReviews,
  subscribeOrdersAndSubOrders,
  subscribePayments,
  subscribePendingAuthRequestsForUser,
  subscribeReviewsForTarget,
  subscribeScopedProducts,
  subscribeSingleCallStatus,
  subscribeSingleDirectoryUser,
  subscribeUserCalls,
  subscribeUserChats,
  subscribeUserContacts,
  subscribeUserDevices,
  subscribeUserProfile,
  subscribeUserSupportTickets,
  syncCommercialIdentityHashes,
  syncPublicDirectoryEntry,
  takeOverAsPrimaryDevice,
  unlinkFactoryConnection,
  updateDeliveryReportStatus,
  updateRealConnection,
  updateRealOrder,
  updateRealPayment,
  updateRealProduct,
  updateRealProductStock,
  updateRealSubOrder,
  updateSupportTicketByAdmin,
  updateUserPlanByAdmin,
  updateUserPresenceHeartbeat,
  updateUserPresencePrivacy,
  verifyAndBindCpfForCommercialRole,
  verifyCpfAccountForDeviceTakeover,
  deleteRealProduct,
  fetchAdminUserPrivateContacts,
  type PublicDirectoryUser,
} from './lib/firebase';
import { buildStorefrontItemCountMap } from './lib/storefrontVisibility';
import {
  DEFAULT_STATUS_MESSAGE,
  getContactPresenceDisplay,
  isUserEffectivelyOnline,
  sanitizeStatusMessage,
} from './lib/presenceUtils';
import {
  getOrCreateLocalDeviceInfo,
  isVirtualLineFormat,
  isVirtualLinePrefix,
} from './lib/cpfAndDeviceUtils';
import {
  computeNext30DayTrialEndMs,
  evaluateSubscriptionCycle,
  formatPlanDatePtBr,
} from './lib/subscriptionPlanUtils';
import {
  deleteLocalPhonebookContact,
  markLocalPhonebookContactInvited,
  mergePhonebookContacts,
  readLocalPhonebookContacts,
  upsertLocalPhonebookBatch,
} from './lib/localContactsStore';
import {
  answerRealIncomingCall,
  installAudioUnlockListeners,
  playMessageNotificationSound,
  queryMediaPermissionSnapshot,
  startRealOutgoingCall,
  updateRealCallStatus,
  type RealWebRTCSessionHandle,
  type VideoQualityMode,
} from './lib/webrtcService';
import {
  enableRealBackgroundCallPush,
  invalidateServerPushAvatarCache,
  syncActiveChatPresence,
  syncExistingPushSubscriptionWithRetry,
  triggerRemoteCallPush,
} from './lib/pushService';
import {
  formatPacketTimeLabel,
  installConnectivitySyncListeners,
  isDeviceOnline,
  packetToChatMessage,
  removeOutboxPackets,
  sendOrQueueMessage,
  subscribeOutbox,
  type ZapeiMessagePacket,
} from './lib/messageTransport';
import {
  checkPeerReachability,
  refreshPresenceSubscriptions,
  sendChatActivity,
  setPresenceSubscribedPeers,
  setRealtimeBlockedUids,
  startRealtimeClient,
  subscribeHiddenPresenceUids,
  subscribePeerChatActivityMap,
  updateActiveChatWs,
  updateLivePresenceState,
  type PeerChatActivity,
} from './lib/realtimeClient';
import {
  getCachedLocalChatMessagesSync,
  purgeLocalMessagesByOrderIds,
  subscribeLocalChatMessages,
  subscribeLocalChatThreads,
  upsertLocalChatMessagesBatch,
} from './lib/localChatStore';
import {
  deleteLocalMediaItems,
  formatBytesPtBr,
  getLocalMedia,
  getLocalMediaByChat,
} from './lib/localMediaCache';
import {
  DEFAULT_CHAT_PREFS,
  fetchServerChatPrefs,
  hashChatLockPin,
  loadLocalChatPrefs,
  pickNewerChatPrefs,
  saveLocalChatPrefs,
  saveServerChatPrefs,
  verifyChatLockPin,
} from './lib/chatPreferences';
import {
  cleanupServerTransitMedia,
  IMAGE_JPEG_QUALITY,
  MAX_IMAGE_WIDTH,
  sendGroupMediaWithTransitBridge,
  sendMediaWithTransitBridge,
} from './lib/mediaTransitService';
import {
  createGroupPoll,
  deleteChatGroup,
  deleteGroupMessagesForAll,
  fetchOlderGroupMessages,
  isGroupChatId,
  leaveGroup,
  sendGroupMessage,
  subscribeGroupDetails,
  subscribeGroupInvitesByInviter,
  subscribeGroupMembers,
  subscribeGroupMessages,
  subscribeGroupPolls,
  subscribeMyGroups,
  subscribeMyPendingGroupInvites,
} from './lib/groupService';
import {
  clearCachedOrdersSnapshot,
  readCachedCallsSnapshot,
  readCachedDirectoryPeers,
  readCachedOrdersSnapshot,
  writeCachedCallsSnapshot,
  writeCachedDirectoryPeers,
  writeCachedOrdersSnapshot,
} from './lib/lightweightCache';
import {
  clearPendingSharedPayloads,
  getPendingSharedPayloads,
  type StoredSharedPayload,
} from './lib/shareTargetInbox';
import {
  authorizeAllZapeiResourcesOnce,
  getPolicyConsentRecord,
  savePolicyConsentRecord,
  type PolicyConsentRecord,
} from './lib/policyConsent';
import { formatBRL, getInitials } from './lib/gradeParser';
import type { MainCategoryId } from './lib/categories';
import {
  APPEARANCE_EVENT,
  readAppearancePrefs,
  toggleThemeMode,
  type ThemeMode,
} from './lib/appearancePrefs';
import { BACK_PRIORITY, useSystemBackHandler } from './lib/backNavigation';
import { PushActivationBanner } from './components/PushNotificationsCard';
import { adjustColorVariantsStock, normalizeColorKey } from './lib/colorVariants';
import { calculateOrderSplit } from './lib/splitCalculator';
import {
  CANCELLED_ORDER_RETENTION_MS,
  canCancelUnpaidOrder,
  cancelOrderAndReleaseStock,
  confirmOrderDeliveryOnServer,
  createAsaasSplitCharge,
  fetchAsaasOrderStatus,
  fetchCancelledOrderOverrides,
  fetchDeliveryOrderOverrides,
  fetchPaidOrderOverrides,
  fetchResellerShippingProfile,
  getOrderReservationDeadlineMs,
  AsaasChargeError,
  isAsaasChargePaid,
  isAsaasSplitDisabledMessage,
  isCancelledOrderExpired24h,
  isOrderPaid,
  isOrderStockConfirmedStatus,
  isRealPixCopyPastePayload,
  purgeCancelledOrderOnServer,
  saveResellerShippingProfile,
  submitOrderDeliveryDetails,
  submitOrderFactoryDeliveryDetails,
  submitOrderShippingProof,
  type AsaasOrderStatusResult,
  type CancelledOrderOverride,
  type CancelOrderResult,
  type CreateAsaasChargeResult,
  type DeliveryOrderOverride,
  type OrderCancelReason,
  type PaidOrderOverride,
  type ResellerShippingProfile,
} from './lib/asaasService';
import {
  isSupportAdminIdentity,
  OFFICIAL_SUPPORT_NAME,
  OFFICIAL_SUPPORT_UID,
  OFFICIAL_SUPPORT_VIRTUAL_LINE,
} from './lib/supportConfig';
import {
  blobToDataUrl,
  compressImageFileToBlob,
  dataUrlToBlob,
  formatPhoneDisplay,
  normalizePhoneDigits,
} from './lib/phoneUtils';
import {
  appendAgreementHistory,
  createAgreementHistoryEntry,
  getBuyerReleaseOptionMeta,
  getResellerReleaseOptionMeta,
} from './lib/orderAgreement';
import type {
  AdminUserAccount,
  BuyerReleaseOption,
  CallSessionRecord,
  CategoryMargin,
  ChatGroup,
  ChatMessage,
  ChatThreadSummary,
  CommercialBanRecord,
  CommercialMode,
  CommercialReview,
  ConnectedDevice,
  ConnectionApprovalStatus,
  Contact,
  DeliveryReport,
  DeviceAuthRequest,
  DualPaymentRecord,
  FactoryConnection,
  FavoriteGrade,
  GroupInvite,
  GroupMember,
  GroupPoll,
  LogisticsType,
  MinimumDeliveryPolicy,
  MixedOrder,
  OrderSplitBreakdown,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductCategory,
  ResellerReleasePreference,
  SplitPaymentMethod,
  SubOrder,
  SupportTicket,
  TargetCommercialRole,
  UserChatPreferences,
  UserProfile,
} from './types/zapei';
import { ActiveCallModal, type ActiveCallUIState } from './components/ActiveCallModal';
const AdminControlCenterView = lazy(() =>
  import('./components/AdminControlCenterView').then((m) => ({
    default: m.AdminControlCenterView,
  }))
);
import {
  AvatarLightboxModal,
  type AvatarPreviewTarget,
} from './components/AvatarLightboxModal';
import { CallsView } from './components/CallsView';
import { ChatFiLogo } from './components/ChatFiLogo';
import {
  AddToListModal,
  ChatActionConfirmModal,
  ChatLockPinModal,
  ChatShortcutModal,
  ContactInfoModal,
  type ContactDetailsTarget,
} from './components/ChatActionsModals';
import {
  AsaasChargeModal,
  toAsaasChargeModalData,
  type AsaasChargeModalData,
} from './components/AsaasChargeModal';
import { OrderDetailsModal } from './components/OrderDetailsModal';
import {
  ChatThreadView,
  type ActiveChatPeer,
  type ForwardTarget,
} from './components/ChatThreadView';
import { ContactsView, type ConversationPeerOption } from './components/ContactsView';
import { DeviceApprovalModal } from './components/DeviceApprovalModal';
import { DeviceAuthorizationGate } from './components/DeviceAuthorizationGate';
import {
  HelpCenterModal,
  type HelpCenterContext,
} from './components/HelpCenterModal';
import { ManufacturerPanel } from './components/ManufacturerPanel';
import { PhoneOnboardingModal } from './components/PhoneOnboardingModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  PublicStorefrontView,
  type PublicStorefrontOwner,
} from './components/PublicStorefrontView';
import { ResellerPanel } from './components/ResellerPanel';
import {
  StarReviewModal,
  type ReviewModalTarget,
} from './components/RatingAndReportModal';
import { SettingsView } from './components/SettingsView';
import {
  ShareTargetModal,
  type PreparedShareItem,
  type ShareTargetRecipient,
} from './components/ShareTargetModal';
import {
  BillingManageModal,
  CommercialTrialModal,
} from './components/SubscriptionModals';
import { TermsAndPermissionsModal } from './components/TermsAndPermissionsModal';
import {
  CreateGroupModal,
  GroupInfoModal,
  GroupInvitesModal,
} from './components/GroupModals';

type MainTab = 'chats' | 'calls' | 'contacts' | 'commercial' | 'admin' | 'settings';

const NAV_SESSION_KEY = 'chatfi_nav_state_v1';
const VALID_MAIN_TABS = new Set<MainTab>([
  'chats',
  'calls',
  'contacts',
  'commercial',
  'admin',
  'settings',
]);

interface PersistedNavState {
  uid: string;
  activeTab: MainTab;
  selectedPeer: ActiveChatPeer | null;
  selectedGroupId: string | null;
  activeStorefrontOwner: PublicStorefrontOwner | null;
  activeStorefrontInitialTab: 'catalog' | 'cart' | 'orders';
  savedAtMs: number;
}

function readPersistedNavState(uid: string): PersistedNavState | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.sessionStorage.getItem(NAV_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedNavState>;
    if (!parsed || parsed.uid !== uid) return null;
    const tab = parsed.activeTab && VALID_MAIN_TABS.has(parsed.activeTab) ? parsed.activeTab : 'chats';
    const sfTab =
      parsed.activeStorefrontInitialTab === 'cart' || parsed.activeStorefrontInitialTab === 'orders'
        ? parsed.activeStorefrontInitialTab
        : 'catalog';
    return {
      uid,
      activeTab: tab,
      selectedPeer:
        parsed.selectedPeer && typeof parsed.selectedPeer === 'object' && parsed.selectedPeer.uid
          ? parsed.selectedPeer
          : null,
      selectedGroupId: typeof parsed.selectedGroupId === 'string' ? parsed.selectedGroupId : null,
      activeStorefrontOwner:
        parsed.activeStorefrontOwner &&
        typeof parsed.activeStorefrontOwner === 'object' &&
        parsed.activeStorefrontOwner.uid
          ? parsed.activeStorefrontOwner
          : null,
      activeStorefrontInitialTab: sfTab,
      savedAtMs: typeof parsed.savedAtMs === 'number' ? parsed.savedAtMs : Date.now(),
    };
  } catch {
    return null;
  }
}

function writePersistedNavState(state: PersistedNavState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(NAV_SESSION_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota / restricted context errors
  }
}

function clearPersistedNavState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(NAV_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export default function App() {
  // Real Firebase Auth & Profile State
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileRetryTick, setProfileRetryTick] = useState(0);
  const [bootSlow, setBootSlow] = useState(false);

  // Connected Devices & Primary Session Authorization State
  const localDeviceInfo = useMemo(() => getOrCreateLocalDeviceInfo(), []);
  const [deviceAuthState, setDeviceAuthState] = useState<
    'idle' | 'checking' | 'authorized' | 'pending_approval'
  >('idle');
  const [activeAuthRequest, setActiveAuthRequest] = useState<DeviceAuthRequest | null>(null);
  const [regeneratingAuthReq, setRegeneratingAuthReq] = useState(false);
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDevice[]>([]);
  const [pendingIncomingAuthRequests, setPendingIncomingAuthRequests] = useState<
    DeviceAuthRequest[]
  >([]);
  const hasSeenSelfInDevicesRef = useRef(false);
  const checkedDeviceUidRef = useRef<string | null>(null);
  const lastAuthUidRef = useRef<string | null>(null);
  const ensuredDeviceSelfRef = useRef<string | null>(null);
  const [pendingSharedPayloads, setPendingSharedPayloads] = useState<StoredSharedPayload[]>([]);

  // Navigation & UI Modals
  const [activeTab, setActiveTab] = useState<MainTab>('chats');
  const [chatSearch, setChatSearch] = useState('');
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [trialPromptRole, setTrialPromptRole] = useState<
    Extract<CommercialMode, 'manufacturer' | 'reseller'> | null
  >(null);
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [activeStorefrontOwner, setActiveStorefrontOwner] =
    useState<PublicStorefrontOwner | null>(null);
  const [activeStorefrontInitialTab, setActiveStorefrontInitialTab] = useState<
    'catalog' | 'cart' | 'orders'
  >('catalog');
  const [toastMessage, setToastMessage] = useState('');

  // Real-time Firestore + Local Phonebook Collections
  const [remoteContacts, setRemoteContacts] = useState<Contact[]>([]);
  const [localContacts, setLocalContacts] = useState<Contact[]>([]);
  const contacts = useMemo(
    () => mergePhonebookContacts(remoteContacts, localContacts),
    [remoteContacts, localContacts]
  );
  const [directoryUsers, setDirectoryUsers] = useState<PublicDirectoryUser[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryHasMore, setDirectoryHasMore] = useState(false);
  const directorySearchCursorRef = useRef<{
    queryText: string;
    category: ProductCategory | 'Todas' | null;
    storefrontsOnly: boolean;
    nextCursorNameLower: string | null;
  } | null>(null);
  const hydratedDirectoryUidsRef = useRef<Set<string>>(new Set());
  const hydratedStorefrontBundleUidsRef = useRef<Set<string>>(new Set());
  const inFlightStorefrontBundleUidsRef = useRef<Set<string>>(new Set());
  const contactsStorefrontsLoadedUidRef = useRef<string | null>(null);
  const [chats, setChats] = useState<ChatThreadSummary[]>([]);
  const [calls, setCalls] = useState<CallSessionRecord[]>([]);
  const [incomingRingingCalls, setIncomingRingingCalls] = useState<CallSessionRecord[]>([]);
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set());
  const [ownProducts, setOwnProducts] = useState<Product[]>([]);
  const [onDemandProducts, setOnDemandProducts] = useState<Product[]>([]);
  const products = useMemo(() => {
    if (onDemandProducts.length === 0) return ownProducts;
    if (ownProducts.length === 0) return onDemandProducts;
    const map = new Map<string, Product>();
    for (const p of onDemandProducts) map.set(p.id, p);
    for (const p of ownProducts) map.set(p.id, p);
    return Array.from(map.values());
  }, [ownProducts, onDemandProducts]);
  const [ownConnections, setOwnConnections] = useState<FactoryConnection[]>([]);
  const [onDemandConnections, setOnDemandConnections] = useState<FactoryConnection[]>([]);
  const connections = useMemo(() => {
    if (onDemandConnections.length === 0) return ownConnections;
    if (ownConnections.length === 0) return onDemandConnections;
    const map = new Map<string, FactoryConnection>();
    for (const c of onDemandConnections) map.set(c.id, c);
    for (const c of ownConnections) map.set(c.id, c);
    return Array.from(map.values());
  }, [ownConnections, onDemandConnections]);
  const [orders, setOrders] = useState<MixedOrder[]>([]);
  const [olderOrders, setOlderOrders] = useState<MixedOrder[]>([]);
  const olderOrdersCountRef = useRef(0);
  olderOrdersCountRef.current = olderOrders.length;
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [ordersOldestMs, setOrdersOldestMs] = useState<number | null>(null);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [ordersLiveSyncedUid, setOrdersLiveSyncedUid] = useState<string | null>(null);
  const ordersLiveSyncedUidRef = useRef<string | null>(null);
  const [deletedOrderIds, setDeletedOrderIds] = useState<Set<string>>(() => new Set());
  const checkedMissingOrderIdsRef = useRef<Set<string>>(new Set());
  const reconciledConfirmedOrdersRef = useRef<Set<string>>(new Set());
  const [inspectedOrderId, setInspectedOrderId] = useState<string | null>(null);
  const [chatOrderModalCharge, setChatOrderModalCharge] =
    useState<AsaasChargeModalData | null>(null);
  const [localCancelledOrders, setLocalCancelledOrders] = useState<
    Record<string, CancelledOrderOverride>
  >({});
  const [localPaidOrders, setLocalPaidOrders] = useState<
    Record<string, PaidOrderOverride>
  >({});
  const [paidOverridesReadyUid, setPaidOverridesReadyUid] = useState<string | null>(null);
  const syncedPaidFirestoreIdsRef = useRef<Set<string>>(new Set());
  const [localDeliveryOrders, setLocalDeliveryOrders] = useState<
    Record<string, DeliveryOrderOverride>
  >({});
  const [resellerShippingProfile, setResellerShippingProfile] =
    useState<ResellerShippingProfile | null>(null);
  const syncedDeliveryFirestoreIdsRef = useRef<Set<string>>(new Set());
  const [payments, setPayments] = useState<DualPaymentRecord[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [writtenReviews, setWrittenReviews] = useState<CommercialReview[]>([]);
  const [chatReviewTarget, setChatReviewTarget] = useState<ReviewModalTarget | null>(null);
  const [receivedReviews, setReceivedReviews] = useState<CommercialReview[]>([]);
  const [deliveryReports, setDeliveryReports] = useState<DeliveryReport[]>([]);
  const [adminTickets, setAdminTickets] = useState<SupportTicket[]>([]);
  const [commercialBans, setCommercialBans] = useState<CommercialBanRecord[]>([]);
  const [isFirestoreAdmin, setIsFirestoreAdmin] = useState(false);
  const [adminUsers, setAdminUsers] = useState<AdminUserAccount[]>([]);
  const [adminOrders, setAdminOrders] = useState<MixedOrder[]>([]);
  const [adminPayments, setAdminPayments] = useState<DualPaymentRecord[]>([]);
  const autoOpenedAdminUidRef = useRef<string | null>(null);
  const [navRestoredUid, setNavRestoredUid] = useState<string | null>(null);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [helpModalContext, setHelpModalContext] = useState<HelpCenterContext | null>(null);
  const [chatPrefilledDraft, setChatPrefilledDraft] = useState<{
    id: string;
    peerUid: string;
    text: string;
    basePrefix?: string;
    orderCode?: string;
    participantLabel?: string;
    quickReasons?: string[];
  } | null>(null);

  // Active Chat Thread & Messages
  const [selectedPeer, setSelectedPeer] = useState<ActiveChatPeer | null>(null);
  const [activeMessages, setActiveMessages] = useState<ChatMessage[]>([]);
  const [olderChatMessages, setOlderChatMessages] = useState<ChatMessage[]>([]);
  const [olderChatLoadedId, setOlderChatLoadedId] = useState<string | null>(null);
  const olderChatLoadedIdRef = useRef<string | null>(null);
  olderChatLoadedIdRef.current = olderChatLoadedId;
  const [activeChatHasMore, setActiveChatHasMore] = useState(false);
  const [activeChatOldestMs, setActiveChatOldestMs] = useState<number | null>(null);
  const [loadingOlderChatMessages, setLoadingOlderChatMessages] = useState(false);
  const [activeChatLoadedId, setActiveChatLoadedId] = useState<string | null>(null);
  const chatMessagesCacheRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const [localThreads, setLocalThreads] = useState<ChatThreadSummary[]>([]);
  const [localActiveMessages, setLocalActiveMessages] = useState<ChatMessage[]>([]);
  const [localActiveChatId, setLocalActiveChatId] = useState<string | null>(null);
  const [deletedForMeIds, setDeletedForMeIds] = useState<Set<string>>(() => new Set());
  const [deletedForAllMap, setDeletedForAllMap] = useState<Map<string, number>>(() => new Map());
  const [peerActivityMap, setPeerActivityMap] = useState<Map<string, PeerChatActivity>>(
    () => new Map()
  );
  const [hiddenPresenceUids, setHiddenPresenceUids] = useState<Set<string>>(() => new Set());

  // ChatFi Groups & Mandatory-Acceptance Invites State
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [pendingGroupInvites, setPendingGroupInvites] = useState<GroupInvite[]>([]);
  const [sentGroupInvites, setSentGroupInvites] = useState<GroupInvite[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<ChatGroup | null>(null);
  const [activeGroupMembers, setActiveGroupMembers] = useState<GroupMember[]>([]);
  const [activeGroupMessages, setActiveGroupMessages] = useState<ChatMessage[]>([]);
  const [olderGroupMessages, setOlderGroupMessages] = useState<ChatMessage[]>([]);
  const [olderGroupLoadedId, setOlderGroupLoadedId] = useState<string | null>(null);
  const olderGroupLoadedIdRef = useRef<string | null>(null);
  olderGroupLoadedIdRef.current = olderGroupLoadedId;
  const [activeGroupHasMore, setActiveGroupHasMore] = useState(false);
  const [activeGroupOldestMs, setActiveGroupOldestMs] = useState<number | null>(null);
  const [loadingOlderGroupMessages, setLoadingOlderGroupMessages] = useState(false);
  const [activeGroupLoadedId, setActiveGroupLoadedId] = useState<string | null>(null);
  const groupMessagesCacheRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const [activeGroupPollsById, setActiveGroupPollsById] = useState<Record<string, GroupPoll>>({});
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [showGroupInvitesModal, setShowGroupInvitesModal] = useState(false);
  const [showGroupInfoModal, setShowGroupInfoModal] = useState(false);
  const [leaveGroupConfirmTarget, setLeaveGroupConfirmTarget] = useState<ChatGroup | null>(null);
  const [leavingGroupBusy, setLeavingGroupBusy] = useState(false);
  const [deleteGroupConfirmTarget, setDeleteGroupConfirmTarget] = useState<ChatGroup | null>(null);
  const [deletingGroupBusy, setDeletingGroupBusy] = useState(false);

  // WhatsApp-style Chat Organization, Selection Mode & Privacy State
  const [chatPrefs, setChatPrefs] = useState<UserChatPreferences>(() => ({
    ...DEFAULT_CHAT_PREFS,
  }));
  const [chatListFilter, setChatListFilter] = useState<string>('all');
  const [lockedFolderUnlocked, setLockedFolderUnlocked] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<Set<string>>(() => new Set());
  const [showChatListMenu, setShowChatListMenu] = useState(false);
  const [contactModalTarget, setContactModalTarget] = useState<ContactDetailsTarget | null>(null);
  const [shortcutModalTarget, setShortcutModalTarget] = useState<{
    chatId: string;
    peerUid: string;
    peerName: string;
  } | null>(null);
  const [lockPinModal, setLockPinModal] = useState<{
    mode: 'create_and_lock' | 'verify_unlock' | 'verify_to_remove';
    chatIds: string[];
    targetLabel?: string;
    onAfterUnlock?: () => void;
  } | null>(null);
  const [addToListTarget, setAddToListTarget] = useState<{
    chatIds: string[];
    title: string;
  } | null>(null);
  const [chatConfirmModal, setChatConfirmModal] = useState<{
    kind: 'clear' | 'delete_chat' | 'block' | 'unblock';
    chatIds: string[];
    peerUids: string[];
    targetName?: string;
  } | null>(null);
  const chatRowLongPressTimerRef = useRef<number | null>(null);
  const chatRowSuppressClickRef = useRef<boolean>(false);

  // Real WebRTC Call State
  const [activeCall, setActiveCall] = useState<ActiveCallUIState | null>(null);
  const webrtcHandleRef = useRef<RealWebRTCSessionHandle | null>(null);
  const stealthCallTimersRef = useRef<number[]>([]);
  const ignoredCallIdsRef = useRef<Set<string>>(new Set());
  const seenCallIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedInitialCallsRef = useRef(false);

  // Real Closed-App / Locked-Screen Web Push Sync Trackers
  const autoPushPromptedRef = useRef(false);
  const processedWakeCallIdsRef = useRef<Set<string>>(new Set());
  const lastPushSyncMsRef = useRef<number>(0);

  // Terms of Responsibility, Privacy Policy & One-Time Permissions Consent State
  const [policyConsent, setPolicyConsent] = useState<PolicyConsentRecord | null>(null);
  const [policyCheckedUid, setPolicyCheckedUid] = useState<string | null>(null);
  const [showPoliciesModal, setShowPoliciesModal] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<AvatarPreviewTarget | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readAppearancePrefs().theme);

  useEffect(() => {
    const syncAppearance = () => {
      setThemeMode(readAppearancePrefs().theme);
    };
    window.addEventListener(APPEARANCE_EVENT, syncAppearance);
    window.addEventListener('storage', syncAppearance);
    return () => {
      window.removeEventListener(APPEARANCE_EVENT, syncAppearance);
      window.removeEventListener('storage', syncAppearance);
    };
  }, []);

  // WhatsApp-style in-app incoming message notification banner & live chime trackers
  const [incomingMsgBanner, setIncomingMsgBanner] = useState<{
    senderId: string;
    senderName: string;
    initials: string;
    avatarBg: string;
    avatarUrl?: string;
    preview: string;
  } | null>(null);
  const seenChatSigRef = useRef<Map<string, string>>(new Map());
  const chatsSubStartedAtRef = useRef<number>(0);
  const chatsHydratedRef = useRef(false);
  const chatsLiveSnapshotReceivedRef = useRef(false);
  const seenGroupSigRef = useRef<Map<string, string>>(new Map());
  const groupsHydratedRef = useRef(false);
  const seenActiveMsgIdsRef = useRef<Set<string>>(new Set());
  const activeChatHydratedRef = useRef(false);
  const activeChatOpenedAtRef = useRef<number>(0);
  const lastIncomingChimeKeyRef = useRef<{ key: string; at: number }>({
    key: '',
    at: 0,
  });
  const incomingBannerTimerRef = useRef<number | null>(null);

  const showIncomingMsgBanner = useCallback(
    (payload: {
      senderId: string;
      senderName: string;
      initials: string;
      avatarBg: string;
      avatarUrl?: string;
      preview: string;
    }) => {
      setIncomingMsgBanner(payload);
      if (incomingBannerTimerRef.current) {
        window.clearTimeout(incomingBannerTimerRef.current);
      }
      incomingBannerTimerRef.current = window.setTimeout(() => {
        setIncomingMsgBanner((curr) =>
          curr && curr.senderId === payload.senderId && curr.preview === payload.preview
            ? null
            : curr
        );
      }, 5500);
    },
    []
  );

  // Smart Offline Mode & Local Outbox Queue State (Phase 1 Mesh-Ready Transport)
  const [isOnline, setIsOnline] = useState<boolean>(() => isDeviceOnline());
  const [outboxPackets, setOutboxPackets] = useState<ZapeiMessagePacket[]>([]);
  const authUserRef = useRef<User | null>(null);
  authUserRef.current = authUser;
  const expiringOrderAttemptRef = useRef<Map<string, number>>(new Map());

  // Unlock mobile browser audio on first touch/click so incoming calls & messages always ring loudly
  useEffect(() => {
    return installAudioUnlockListeners();
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? '' : curr));
    }, 4000);
  }, []);

  // Subscribe to persistent offline outbox + automatic online/offline sync listeners
  useEffect(() => {
    const unsubOutbox = subscribeOutbox(setOutboxPackets);
    const unsubConnectivity = installConnectivitySyncListeners({
      getAuthUser: () => authUserRef.current,
      onOnlineStatusChange: (online) => {
        setIsOnline(online);
      },
      onOutboxFlushed: (sentCount) => {
        showToast(
          sentCount === 1
            ? 'Sinal restaurado! 1 mensagem pendente enviada.'
            : `Sinal restaurado! ${sentCount} mensagens pendentes enviadas.`
        );
      },
    });
    return () => {
      unsubOutbox();
      unsubConnectivity();
    };
  }, [showToast]);

  // Also trigger outbox flush as soon as authUser finishes restoring session while online
  useEffect(() => {
    if (!authUser || !isOnline) return;
    if (outboxPackets.some((p) => p.senderId === authUser.uid && p.deliveryStatus === 'pending')) {
      void import('./lib/messageTransport').then(({ flushOfflineOutbox }) => {
        void flushOfflineOutbox(authUser).then(({ sentCount }) => {
          if (sentCount > 0) {
            showToast(
              sentCount === 1
                ? '1 mensagem pendente sincronizada.'
                : `${sentCount} mensagens pendentes sincronizadas.`
            );
          }
        });
      });
    }
  }, [authUser, isOnline, outboxPackets, showToast]);

  // 1. Subscribe to Firebase Auth (keep already-connected session completely intact on token refreshes)
  useEffect(() => {
    let authSettled = false;
    const authSafetyTimer = window.setTimeout(() => {
      if (!authSettled) {
        authSettled = true;
        setAuthReady(true);
        if (auth.currentUser) {
          lastAuthUidRef.current = auth.currentUser.uid;
          setAuthUser(auth.currentUser);
        } else {
          setProfileLoaded(true);
        }
      }
    }, 5000);

    const unsub = subscribeFirebaseAuth((user) => {
      authSettled = true;
      window.clearTimeout(authSafetyTimer);
      setAuthReady(true);
      if (!user) {
        lastAuthUidRef.current = null;
        ensuredDeviceSelfRef.current = null;
        setAuthUser(null);
        setProfile(null);
        setProfileLoaded(true);
        setDeviceAuthState('idle');
        setActiveAuthRequest(null);
        setConnectedDevices([]);
        setPendingIncomingAuthRequests([]);
        hasSeenSelfInDevicesRef.current = false;
        checkedDeviceUidRef.current = null;
        setRemoteContacts([]);
        setLocalContacts([]);
        setChats([]);
        setDeletedForMeIds(new Set());
        setDeletedForAllMap(new Map());
        setCalls([]);
        setIncomingRingingCalls([]);
        setOwnProducts([]);
        setOnDemandProducts([]);
        setOwnConnections([]);
        setOnDemandConnections([]);
        setOrders([]);
        setOlderOrders([]);
        setOrdersHasMore(false);
        setOrdersOldestMs(null);
        setDirectoryUsers([]);
        setDirectoryHasMore(false);
        directorySearchCursorRef.current = null;
        hydratedDirectoryUidsRef.current.clear();
        hydratedStorefrontBundleUidsRef.current.clear();
        inFlightStorefrontBundleUidsRef.current.clear();
        contactsStorefrontsLoadedUidRef.current = null;
        setLocalCancelledOrders({});
        setPayments([]);
        setSupportTickets([]);
        setWrittenReviews([]);
        setReceivedReviews([]);
        setDeliveryReports([]);
        setAdminTickets([]);
        setCommercialBans([]);
        setHelpModalOpen(false);
        setHelpModalContext(null);
        setChatPrefilledDraft(null);
        setSelectedPeer(null);
        setActiveMessages([]);
        setOlderChatMessages([]);
        setOlderChatLoadedId(null);
        setActiveChatHasMore(false);
        setActiveChatOldestMs(null);
        setLocalThreads([]);
        setLocalActiveMessages([]);
        setHiddenPresenceUids(new Set());
        setGroups([]);
        setPendingGroupInvites([]);
        setSentGroupInvites([]);
        setSelectedGroupId(null);
        setActiveGroup(null);
        setActiveGroupMembers([]);
        setActiveGroupMessages([]);
        setOlderGroupMessages([]);
        setOlderGroupLoadedId(null);
        setActiveGroupHasMore(false);
        setActiveGroupOldestMs(null);
        setActiveGroupPollsById({});
        setShowCreateGroupModal(false);
        setShowGroupInvitesModal(false);
        setShowGroupInfoModal(false);
        setLeaveGroupConfirmTarget(null);
        setDeleteGroupConfirmTarget(null);
        setActiveStorefrontOwner(null);
        autoOpenedAdminUidRef.current = null;
        setNavRestoredUid(null);
        clearPersistedNavState();
        expiringOrderAttemptRef.current.clear();
        stealthCallTimersRef.current.forEach((tid) => window.clearTimeout(tid));
        stealthCallTimersRef.current = [];
        webrtcHandleRef.current?.cleanup();
        webrtcHandleRef.current = null;
        setActiveCall(null);
      } else {
        const isDifferentUser = lastAuthUidRef.current !== user.uid;
        lastAuthUidRef.current = user.uid;
        setAuthUser(user);
        if (isDifferentUser) {
          // Hydrate cached profile immediately if available on this device while live Firestore sync runs
          let hydratedFromCache = false;
          try {
            const raw = localStorage.getItem(`chatfi_profile_cache_v1_${user.uid}`);
            if (raw) {
              const parsed = JSON.parse(raw) as UserProfile;
              if (parsed && parsed.uid === user.uid && parsed.name) {
                setProfile(parsed);
                setProfileLoaded(true);
                hydratedFromCache = true;
              }
            }
          } catch {
            // ignore storage errors
          }
          if (!hydratedFromCache) {
            setProfileLoaded(false);
          }
        }
      }
    });
    return () => {
      window.clearTimeout(authSafetyTimer);
      unsub();
    };
  }, []);

  const authUid = authUser?.uid ?? null;
  const profileUid = profile?.uid ?? null;

  // 1b. Restore user's last active tab/chat/group/storefront from sessionStorage if the browser reloaded
  useEffect(() => {
    if (!authUid) {
      setNavRestoredUid(null);
      return;
    }
    const saved = readPersistedNavState(authUid);
    if (saved) {
      // Prevent admin auto-landing from overriding the screen the user was actually on
      autoOpenedAdminUidRef.current = authUid;
      setActiveTab(saved.activeTab);
      setActiveStorefrontInitialTab(saved.activeStorefrontInitialTab);
      setActiveStorefrontOwner(saved.activeStorefrontOwner);
      const localPrefs = loadLocalChatPrefs(authUid);
      if (saved.selectedGroupId && !localPrefs.lockedChatIds.includes(saved.selectedGroupId)) {
        setSelectedGroupId(saved.selectedGroupId);
      }
      if (
        saved.selectedPeer &&
        !localPrefs.lockedChatIds.includes(getDeterministicChatId(authUid, saved.selectedPeer.uid))
      ) {
        setSelectedPeer(saved.selectedPeer);
      }
    }
    setNavRestoredUid(authUid);
  }, [authUid]);

  // 1c. Persist current navigation route in sessionStorage so any browser tab discard/reload stays on the same page
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized' || navRestoredUid !== authUid) {
      return;
    }
    writePersistedNavState({
      uid: authUid,
      activeTab,
      selectedPeer,
      selectedGroupId,
      activeStorefrontOwner,
      activeStorefrontInitialTab,
      savedAtMs: Date.now(),
    });
  }, [
    navRestoredUid,
    authUid,
    profileUid,
    deviceAuthState,
    activeTab,
    selectedPeer,
    selectedGroupId,
    activeStorefrontOwner,
    activeStorefrontInitialTab,
  ]);

  // 2. Subscribe to User Profile (keyed strictly by authUid so token refreshes never re-subscribe)
  useEffect(() => {
    if (!authUid) return undefined;
    return subscribeUserProfile(authUid, authUserRef.current?.email || '', (loaded) => {
      if (loaded) {
        setProfile(loaded);
        try {
          localStorage.setItem(`chatfi_profile_cache_v1_${authUid}`, JSON.stringify(loaded));
        } catch {
          // ignore storage quota errors
        }
      } else {
        setProfile(null);
      }
      setProfileLoaded(true);
    });
  }, [authUid, profileRetryTick]);

  // 2b. Track if the initial "Conectando ao ChatFi..." splash takes too long so the user can retry or switch account
  const isBootingSplash = !authReady || (Boolean(authUser) && !profileLoaded);
  useEffect(() => {
    if (!isBootingSplash) {
      setBootSlow(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setBootSlow(true), 6000);
    return () => window.clearTimeout(timer);
  }, [isBootingSplash, profileRetryTick]);

  // 2a. Connected Devices Gate: already-authorized devices unlock IMMEDIATELY with zero checking screen;
  // only brand-new devices check Firestore once and request QR Code or 6-digit password approval.
  useEffect(() => {
    if (!authUid || !profileUid) return undefined;
    if (checkedDeviceUidRef.current === authUid) {
      return undefined;
    }

    let cancelled = false;
    let settled = false;
    checkedDeviceUidRef.current = authUid;
    hasSeenSelfInDevicesRef.current = false;
    const localAuthCacheKey = `zapei_device_auth_uid_${localDeviceInfo.deviceId}`;

    // If this device is already authorized for this account, keep it 100% intact immediately (online or offline).
    try {
      if (localStorage.getItem(localAuthCacheKey) === authUid) {
        settled = true;
        setActiveAuthRequest(null);
        setDeviceAuthState('authorized');
        return undefined;
      }
    } catch {
      // ignore storage errors
    }

    setDeviceAuthState('checking');

    let timeoutId: number | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = window.setTimeout(() => {
        reject(new Error('device-check-timeout'));
      }, 8000);
    });

    void Promise.race([
      registerOrCheckCurrentDevice(authUid, localDeviceInfo),
      timeoutPromise,
    ])
      .then((res) => {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        if (cancelled) return;
        settled = true;
        if (res.authorized) {
          try {
            localStorage.setItem(localAuthCacheKey, authUid);
          } catch {
            // ignore
          }
          setActiveAuthRequest(null);
          setDeviceAuthState('authorized');
        } else {
          setActiveAuthRequest(res.request);
          setDeviceAuthState('pending_approval');
        }
      })
      .catch((err) => {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        console.error('Device registration check failed:', err);
        if (cancelled) return;
        settled = true;
        // Fallback for offline/slow startup so the loading gate never freezes indefinitely
        try {
          if (localStorage.getItem(localAuthCacheKey) === authUid) {
            setDeviceAuthState('authorized');
            return;
          }
        } catch {
          // ignore
        }
        setDeviceAuthState('authorized');
      });

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      if (!settled) {
        checkedDeviceUidRef.current = null;
      }
    };
  }, [authUid, profileUid, localDeviceInfo]);

  // 2a-ii. Real-time watch on activeAuthRequest while this new device waits for approval
  useEffect(() => {
    if (deviceAuthState !== 'pending_approval' || !activeAuthRequest || !authUid) {
      return undefined;
    }
    const localAuthCacheKey = `zapei_device_auth_uid_${localDeviceInfo.deviceId}`;
    return subscribeAuthRequestById(activeAuthRequest.id, (updated) => {
      if (!updated) return;
      setActiveAuthRequest(updated);
      if (updated.status === 'approved') {
        try {
          localStorage.setItem(localAuthCacheKey, authUid);
        } catch {
          // ignore
        }
        setDeviceAuthState('authorized');
        setActiveAuthRequest(null);
        showToast('Acesso liberado pelo aparelho principal! Bem-vindo ao ChatFi.');
      }
    });
  }, [deviceAuthState, activeAuthRequest?.id, authUid, localDeviceInfo.deviceId, showToast]);

  // 2a-iii. Passive real-time Connected Devices list (never writes or refreshes the active device;
  // only revokes if the server explicitly confirms this device was manually disconnected elsewhere)
  useEffect(() => {
    if (!authUid || deviceAuthState !== 'authorized') return undefined;
    const localAuthCacheKey = `zapei_device_auth_uid_${localDeviceInfo.deviceId}`;

    return subscribeUserDevices(authUid, (devices, { fromCache }) => {
      setConnectedDevices(devices);
      if (fromCache) return;

      const stillPresent = devices.some((d) => d.deviceId === localDeviceInfo.deviceId);
      if (stillPresent) {
        hasSeenSelfInDevicesRef.current = true;
        return;
      }

      if (devices.length === 0) {
        // Legacy account with no devices recorded yet: register silently once in background
        if (ensuredDeviceSelfRef.current !== authUid) {
          ensuredDeviceSelfRef.current = authUid;
          void ensureCurrentDeviceRegisteredSilently(authUid, localDeviceInfo);
        }
        return;
      }

      // Server confirms other active devices exist and this device was explicitly removed
      hasSeenSelfInDevicesRef.current = false;
      try {
        localStorage.removeItem(localAuthCacheKey);
      } catch {
        // ignore
      }
      showToast('Este aparelho foi desconectado remotamente.');
      void signOutFirebase();
    });
  }, [authUid, deviceAuthState, localDeviceInfo, showToast]);

  // 2a-iv. Passive real-time listener on already-authorized devices: opens the 2-option modal
  // (QR Code or Password) ONLY when another device attempts to connect to this same account/number
  useEffect(() => {
    if (!authUid || deviceAuthState !== 'authorized') return undefined;
    return subscribePendingAuthRequestsForUser(
      authUid,
      localDeviceInfo.deviceId,
      (pending) => {
        setPendingIncomingAuthRequests(pending);
      }
    );
  }, [authUid, deviceAuthState, localDeviceInfo.deviceId]);

  const handleApproveIncomingDevice = useCallback(
    async (req: DeviceAuthRequest) => {
      if (!authUid) return;
      await approveDeviceAuthRequest({
        uid: authUid,
        request: req,
        approverDeviceId: localDeviceInfo.deviceId,
      });
      showToast(`Acesso autorizado para ${req.deviceName}.`);
    },
    [authUid, localDeviceInfo.deviceId, showToast]
  );

  const handleRejectIncomingDevice = useCallback(
    async (req: DeviceAuthRequest) => {
      await rejectDeviceAuthRequest(req.id, localDeviceInfo.deviceId);
      showToast(`Solicitação de ${req.deviceName} recusada.`);
    },
    [localDeviceInfo.deviceId, showToast]
  );

  // 2b. Sync existing browser/PWA Web Push subscription with ChatFi server on login & app resume
  useEffect(() => {
    if (!authUid || deviceAuthState !== 'authorized') return undefined;
    const runSync = (force = false) => {
      const currentUser = authUserRef.current;
      if (!currentUser) return;
      const now = Date.now();
      if (!force && now - lastPushSyncMsRef.current < 45000) return;
      lastPushSyncMsRef.current = now;
      void syncExistingPushSubscriptionWithRetry(currentUser).catch(() => {});
    };
    const clearBadge = () => {
      try {
        const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
        if (typeof nav.clearAppBadge === 'function') {
          void nav.clearAppBadge().catch(() => {});
        }
      } catch {
        // Ignore on unsupported browsers
      }
    };
    runSync(true);
    clearBadge();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        runSync(false);
        clearBadge();
      }
    };
    const onFocus = () => runSync(false);
    const onOnline = () => runSync(true);
    const onAppInstalled = () => {
      runSync(true);
      const currentUser = authUserRef.current;
      if (
        currentUser &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'default'
      ) {
        void enableRealBackgroundCallPush(currentUser).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    window.addEventListener('appinstalled', onAppInstalled);

    // For accounts that already accepted Terms previously, silently trigger native OS notification
    // permission on first click (iOS WebKit requires a real click gesture, not touchend) so background push activates seamlessly.
    const onFirstInteraction = () => {
      if (autoPushPromptedRef.current) return;
      const currentUser = authUserRef.current;
      if (!currentUser) return;
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      if (Notification.permission !== 'default') {
        autoPushPromptedRef.current = true;
        return;
      }
      autoPushPromptedRef.current = true;
      void enableRealBackgroundCallPush(currentUser)
        .then(() => {
          if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            autoPushPromptedRef.current = false;
          }
        })
        .catch(() => {
          if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            autoPushPromptedRef.current = false;
          }
        });
    };

    if (
      policyConsent &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default' &&
      !autoPushPromptedRef.current
    ) {
      window.addEventListener('click', onFirstInteraction, { capture: true });
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('click', onFirstInteraction, { capture: true });
    };
  }, [authUid, deviceAuthState, policyConsent]);

  // 3. Subscribe to all real Firestore collections once authenticated, registered & device authorized
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return undefined;
    const uid = authUid;
    chatsSubStartedAtRef.current = Date.now();
    chatsHydratedRef.current = false;
    chatsLiveSnapshotReceivedRef.current = false;
    seenChatSigRef.current.clear();
    groupsHydratedRef.current = false;
    seenGroupSigRef.current.clear();
    setDismissedCallIds(getDismissedCallIds(uid));
    setLocalContacts(readLocalPhonebookContacts(uid));

    // Hydrate last-known full chat list, peer avatars, orders, and calls immediately from local cache
    const chatsCacheKey = `chatfi_chats_cache_v1_${uid}`;
    const dirCacheKey = `chatfi_dir_cache_v1_${uid}`;
    try {
      const rawChats = localStorage.getItem(chatsCacheKey);
      if (rawChats) {
        const parsedChats = JSON.parse(rawChats) as ChatThreadSummary[];
        if (Array.isArray(parsedChats) && parsedChats.length > 0) {
          setChats(parsedChats);
        }
      }
    } catch {
      // ignore invalid cache
    }
    try {
      const rawDir = localStorage.getItem(dirCacheKey);
      if (rawDir) {
        const parsedDir = JSON.parse(rawDir) as PublicDirectoryUser[];
        if (Array.isArray(parsedDir) && parsedDir.length > 0) {
          setDirectoryUsers(parsedDir);
          for (const u of parsedDir) {
            if (u?.uid) hydratedDirectoryUidsRef.current.add(u.uid);
          }
        }
      }
    } catch {
      // ignore invalid cache
    }
    void readCachedDirectoryPeers().then((idbPeers) => {
      if (idbPeers.length === 0) return;
      for (const u of idbPeers) {
        if (u?.uid) hydratedDirectoryUidsRef.current.add(u.uid);
      }
      setDirectoryUsers((prev) => {
        const map = new Map<string, PublicDirectoryUser>();
        for (const u of idbPeers) map.set(u.uid, u);
        for (const u of prev) map.set(u.uid, { ...map.get(u.uid), ...u });
        return Array.from(map.values());
      });
    });

    const cachedCalls = readCachedCallsSnapshot<CallSessionRecord>(uid);
    if (cachedCalls.length > 0) {
      setCalls(cachedCalls);
    }

    ordersLiveSyncedUidRef.current = null;
    setOrdersLiveSyncedUid(null);
    setDeletedOrderIds(new Set());
    checkedMissingOrderIdsRef.current.clear();
    reconciledConfirmedOrdersRef.current.clear();

    void readCachedOrdersSnapshot(uid).then((cachedOrders) => {
      // Never overwrite live Firestore state (including an empty [] list after deletions) with stale cache
      if (ordersLiveSyncedUidRef.current === uid) return;
      if (cachedOrders.length > 0) {
        setOrders((prev) => {
          if (ordersLiveSyncedUidRef.current === uid) return prev;
          return prev.length > 0 ? prev : cachedOrders;
        });
      }
    });

    const unsubs = [
      subscribeUserContacts(uid, setRemoteContacts),
      subscribeUserChats(uid, (nextChats) => {
        chatsLiveSnapshotReceivedRef.current = true;
        setChats(nextChats);
        try {
          localStorage.setItem(chatsCacheKey, JSON.stringify(nextChats.slice(0, 100)));
        } catch {
          // ignore quota exceeded
        }
      }),
      subscribeLocalChatThreads(uid, setLocalThreads),
      subscribeMyGroups(uid, setGroups),
      subscribeMyPendingGroupInvites(uid, setPendingGroupInvites),
      subscribeGroupInvitesByInviter(uid, setSentGroupInvites),
      subscribeIncomingRingingCalls(uid, setIncomingRingingCalls),
    ];

    const storageKey = `chatfi_cancelled_orders_v1_${uid}`;
    const retentionCutoffNow = Date.now();
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, CancelledOrderOverride>;
        if (parsed && typeof parsed === 'object') {
          const fresh: Record<string, CancelledOrderOverride> = {};
          let prunedAny = false;
          for (const [oid, ov] of Object.entries(parsed)) {
            const cancelledMs = typeof ov?.cancelledAtMs === 'number' ? ov.cancelledAtMs : 0;
            if (cancelledMs > 0 && retentionCutoffNow - cancelledMs >= CANCELLED_ORDER_RETENTION_MS) {
              prunedAny = true;
              continue;
            }
            fresh[oid] = ov;
          }
          setLocalCancelledOrders(fresh);
          if (prunedAny) {
            if (Object.keys(fresh).length === 0) {
              localStorage.removeItem(storageKey);
            } else {
              localStorage.setItem(storageKey, JSON.stringify(fresh));
            }
          }
        }
      }
    } catch {
      // ignore invalid cache
    }
    void fetchCancelledOrderOverrides().then((overrides) => {
      const nowMs = Date.now();
      setLocalCancelledOrders((prev) => {
        const next: Record<string, CancelledOrderOverride> = {};
        for (const [oid, ov] of Object.entries(prev)) {
          const cancelledMs = typeof ov?.cancelledAtMs === 'number' ? ov.cancelledAtMs : 0;
          if (cancelledMs > 0 && nowMs - cancelledMs >= CANCELLED_ORDER_RETENTION_MS) continue;
          next[oid] = ov;
        }
        for (const ov of overrides) {
          const cancelledMs = typeof ov?.cancelledAtMs === 'number' ? ov.cancelledAtMs : 0;
          if (cancelledMs > 0 && nowMs - cancelledMs >= CANCELLED_ORDER_RETENTION_MS) continue;
          next[ov.orderId] = ov;
        }
        try {
          if (Object.keys(next).length === 0) {
            localStorage.removeItem(storageKey);
          } else {
            localStorage.setItem(storageKey, JSON.stringify(next));
          }
        } catch {
          // ignore storage quota
        }
        return next;
      });
    });

    const paidStorageKey = `chatfi_paid_orders_v1_${uid}`;
    try {
      const rawPaid = localStorage.getItem(paidStorageKey);
      if (rawPaid) {
        const parsedPaid = JSON.parse(rawPaid) as Record<string, PaidOrderOverride>;
        if (parsedPaid && typeof parsedPaid === 'object') {
          setLocalPaidOrders(parsedPaid);
        }
      }
    } catch {
      // ignore invalid cache
    }
    setPaidOverridesReadyUid(null);
    void fetchPaidOrderOverrides()
      .then((paidOverrides) => {
        if (paidOverrides.length === 0) return;
        setLocalPaidOrders((prev) => {
          const next = { ...prev };
          for (const ov of paidOverrides) {
            next[ov.orderId] = ov;
          }
          try {
            localStorage.setItem(paidStorageKey, JSON.stringify(next));
          } catch {
            // ignore storage quota
          }
          return next;
        });
      })
      .catch(() => {})
      .finally(() => {
        setPaidOverridesReadyUid(uid);
      });

    const deliveryStorageKey = `chatfi_delivery_orders_v1_${uid}`;
    try {
      const rawDelivery = localStorage.getItem(deliveryStorageKey);
      if (rawDelivery) {
        const parsedDelivery = JSON.parse(rawDelivery) as Record<string, DeliveryOrderOverride>;
        if (parsedDelivery && typeof parsedDelivery === 'object') {
          setLocalDeliveryOrders(parsedDelivery);
        }
      }
    } catch {
      // ignore invalid cache
    }
    void fetchDeliveryOrderOverrides().then((deliveryOverrides) => {
      if (deliveryOverrides.length === 0) return;
      setLocalDeliveryOrders((prev) => {
        const next = { ...prev };
        for (const ov of deliveryOverrides) {
          const cur = next[ov.orderId];
          const prevCustomerTs = cur?.deliveryAddressSubmittedAtMs || 0;
          const nextCustomerTs = ov.deliveryAddressSubmittedAtMs || 0;
          const prevFactoryTs = cur?.factoryDeliverySubmittedAtMs || 0;
          const nextFactoryTs = ov.factoryDeliverySubmittedAtMs || 0;
          const prevFactoryProofTs = cur?.factoryShippingDispatchedAtMs || 0;
          const nextFactoryProofTs = ov.factoryShippingDispatchedAtMs || 0;
          const prevCustomerProofTs = cur?.shippingDispatchedAtMs || 0;
          const nextCustomerProofTs = ov.shippingDispatchedAtMs || 0;
          const prevCompletedTs = cur?.completedAtMs || 0;
          const nextCompletedTs = ov.completedAtMs || 0;
          if (!cur) {
            next[ov.orderId] = ov;
          } else if (
            nextCustomerTs >= prevCustomerTs ||
            nextFactoryTs >= prevFactoryTs ||
            nextFactoryProofTs >= prevFactoryProofTs ||
            nextCustomerProofTs >= prevCustomerProofTs ||
            nextCompletedTs >= prevCompletedTs ||
            (ov.factoryDeliveryAddress && !cur.factoryDeliveryAddress) ||
            (ov.factoryShippingReceiptUrl && !cur.factoryShippingReceiptUrl) ||
            (ov.shippingReceiptUrl && !cur.shippingReceiptUrl) ||
            (ov.customerCompleted && !cur.customerCompleted)
          ) {
            next[ov.orderId] = {
              ...cur,
              ...ov,
              deliveryAddress:
                nextCustomerTs >= prevCustomerTs
                  ? ov.deliveryAddress ?? cur.deliveryAddress
                  : cur.deliveryAddress,
              volumeMarkingNote:
                nextCustomerTs >= prevCustomerTs
                  ? ov.volumeMarkingNote ?? cur.volumeMarkingNote
                  : cur.volumeMarkingNote,
              deliveryAddressSubmittedAtMs: Math.max(prevCustomerTs, nextCustomerTs) || undefined,
              factoryDeliveryMode:
                nextFactoryTs >= prevFactoryTs
                  ? ov.factoryDeliveryMode ?? cur.factoryDeliveryMode
                  : cur.factoryDeliveryMode,
              factoryDeliveryAddress:
                nextFactoryTs >= prevFactoryTs
                  ? ov.factoryDeliveryAddress ?? cur.factoryDeliveryAddress
                  : cur.factoryDeliveryAddress,
              factoryVolumeMarkingNote:
                nextFactoryTs >= prevFactoryTs
                  ? ov.factoryVolumeMarkingNote ?? cur.factoryVolumeMarkingNote
                  : cur.factoryVolumeMarkingNote,
              factoryDeliverySubmittedAtMs: Math.max(prevFactoryTs, nextFactoryTs) || undefined,
              factoryShippingReceiptNote:
                nextFactoryProofTs >= prevFactoryProofTs
                  ? ov.factoryShippingReceiptNote ?? cur.factoryShippingReceiptNote
                  : cur.factoryShippingReceiptNote,
              factoryShippingReceiptUrl:
                nextFactoryProofTs >= prevFactoryProofTs
                  ? ov.factoryShippingReceiptUrl ?? cur.factoryShippingReceiptUrl
                  : cur.factoryShippingReceiptUrl,
              factoryShippingDispatchedAtMs:
                Math.max(prevFactoryProofTs, nextFactoryProofTs) || undefined,
              shippingReceiptNote:
                nextCustomerProofTs >= prevCustomerProofTs
                  ? ov.shippingReceiptNote ?? cur.shippingReceiptNote
                  : cur.shippingReceiptNote,
              shippingReceiptUrl:
                nextCustomerProofTs >= prevCustomerProofTs
                  ? ov.shippingReceiptUrl ?? cur.shippingReceiptUrl
                  : cur.shippingReceiptUrl,
              shippingDispatchedAtMs:
                Math.max(prevCustomerProofTs, nextCustomerProofTs) || undefined,
              customerDispatched: Boolean(ov.customerDispatched || cur.customerDispatched),
              customerCompleted: Boolean(ov.customerCompleted || cur.customerCompleted),
              completedAtMs: Math.max(prevCompletedTs, nextCompletedTs) || undefined,
              completedByUid: ov.completedByUid || cur.completedByUid,
              resellerShareReleaseStatus:
                ov.resellerShareReleaseStatus || cur.resellerShareReleaseStatus,
              resellerShareReleasedAtMs:
                ov.resellerShareReleasedAtMs || cur.resellerShareReleasedAtMs,
              resellerShareReleasedByUid:
                ov.resellerShareReleasedByUid || cur.resellerShareReleasedByUid,
            };
          }
        }
        try {
          localStorage.setItem(deliveryStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota
        }
        return next;
      });
    });

    const resellerShippingKey = `chatfi_reseller_shipping_v1_${uid}`;
    try {
      const rawShipping = localStorage.getItem(resellerShippingKey);
      if (rawShipping) {
        const parsedShipping = JSON.parse(rawShipping) as ResellerShippingProfile;
        if (parsedShipping && typeof parsedShipping === 'object') {
          setResellerShippingProfile(parsedShipping);
        }
      } else {
        setResellerShippingProfile(null);
      }
    } catch {
      setResellerShippingProfile(null);
    }
    void fetchResellerShippingProfile().then((srvShipping) => {
      if (!srvShipping) return;
      setResellerShippingProfile(srvShipping);
      try {
        localStorage.setItem(resellerShippingKey, JSON.stringify(srvShipping));
      } catch {
        // ignore storage quota
      }
    });

    const deletedMeKey = `chatfi_deleted_for_me_v1_${uid}`;
    try {
      const rawDel = localStorage.getItem(deletedMeKey);
      if (rawDel) {
        const parsedDel = JSON.parse(rawDel) as unknown;
        if (Array.isArray(parsedDel)) {
          setDeletedForMeIds(new Set(parsedDel.filter((v): v is string => typeof v === 'string')));
        }
      }
    } catch {
      // ignore invalid deletion cache
    }
    let lastDeletionSyncMs = 0;
    const syncServerDeletions = (force = false) => {
      const curUser = authUserRef.current;
      if (!curUser) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const now = Date.now();
      if (!force && now - lastDeletionSyncMs < 15_000) return;
      lastDeletionSyncMs = now;
      void fetchDeletedMessagesState(curUser).then(({ deletedForMeIds: srvMe, deletedForAll }) => {
        if (srvMe.length > 0) {
          setDeletedForMeIds((prev) => {
            const next = new Set(prev);
            for (const id of srvMe) next.add(id);
            try {
              localStorage.setItem(deletedMeKey, JSON.stringify(Array.from(next).slice(-5000)));
            } catch {
              // ignore storage quota
            }
            return next;
          });
        }
        if (deletedForAll.length > 0) {
          setDeletedForAllMap((prev) => {
            const next = new Map(prev);
            for (const entry of deletedForAll) {
              next.set(`${entry.chatId}__${entry.messageId}`, entry.deletedAtMs);
            }
            return next;
          });
        }
      });
    };
    syncServerDeletions(true);
    // Battery-friendly 60s foreground sync (paused completely when hidden, refreshed lightly on return)
    const deletionPollId = window.setInterval(() => syncServerDeletions(false), 60_000);

    // Load per-user chat organization preferences (local cache + server sync)
    const localPrefs = loadLocalChatPrefs(uid);
    setChatPrefs(localPrefs);
    setRealtimeBlockedUids(localPrefs.blockedUids);
    const curAuth = authUserRef.current;
    if (curAuth) {
      void fetchServerChatPrefs(curAuth).then((srvPrefs) => {
        if (!srvPrefs) return;
        const localNow = loadLocalChatPrefs(uid);
        const srvEmpty =
          (srvPrefs.updatedAtMs || 0) === 0 &&
          (localNow.blockedUids.length > 0 || (localNow.updatedAtMs || 0) > 0);
        const winner = srvEmpty ? localNow : pickNewerChatPrefs(localNow, srvPrefs);
        setChatPrefs(winner);
        setRealtimeBlockedUids(winner.blockedUids);
        saveLocalChatPrefs(uid, winner);
        if (srvEmpty || (winner.updatedAtMs || 0) > (srvPrefs.updatedAtMs || 0)) {
          void saveServerChatPrefs(curAuth, winner);
        }
      });
    }

    const onVisibilityRelock = () => {
      if (document.visibilityState === 'hidden') {
        setLockedFolderUnlocked(false);
      } else {
        syncServerDeletions(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityRelock);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityRelock);
      window.clearInterval(deletionPollId);
      unsubs.forEach((u) => u());
    };
  }, [authUid, profileUid, deviceAuthState]);

  // 3a-admin. Verify Firestore /admins/{uid} membership for the authenticated account
  useEffect(() => {
    if (!authUid) {
      setIsFirestoreAdmin(false);
      autoOpenedAdminUidRef.current = null;
      return undefined;
    }
    let cancelled = false;
    void checkFirestoreAdminMembership(authUid).then((isMember) => {
      if (!cancelled) setIsFirestoreAdmin(isMember);
    });
    return () => {
      cancelled = true;
    };
  }, [authUid]);

  const isSupportAdmin = isSupportAdminIdentity({
    uid: authUser?.uid || profile?.uid,
    authEmail: authUser?.email,
    email: profile?.email,
    virtualLine: profile?.virtualLine,
    isFirestoreAdmin,
  });

  // Automatically open Central de Controle upon fresh login for authorized SUPORTE-CHATFI / admin accounts
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized' || navRestoredUid !== authUid) return;
    if (isSupportAdmin && autoOpenedAdminUidRef.current !== authUid) {
      autoOpenedAdminUidRef.current = authUid;
      setActiveTab('admin');
    }
  }, [authUid, profileUid, deviceAuthState, isSupportAdmin, navRestoredUid]);

  // Keep Central de Controle completely inaccessible to regular users
  useEffect(() => {
    if (!isSupportAdmin && activeTab === 'admin') {
      setActiveTab('chats');
    }
  }, [isSupportAdmin, activeTab]);

  // 3a-scoped. Role & screen-scoped Firestore listeners (avoids unnecessary reads on inactive screens/roles)
  const isManufacturerRole = Boolean(
    profile?.manufacturerActivated || profile?.commercialMode === 'manufacturer'
  );
  const isResellerRole = Boolean(
    profile?.resellerActivated || profile?.commercialMode === 'reseller'
  );
  const isCommercialAny = isManufacturerRole || isResellerRole;

  const mergeDirectoryUsers = useCallback(
    (incoming: PublicDirectoryUser[]) => {
      if (incoming.length === 0) return;
      for (const u of incoming) {
        if (u?.uid) hydratedDirectoryUidsRef.current.add(u.uid);
      }
      setDirectoryUsers((prev) => {
        const map = new Map<string, PublicDirectoryUser>();
        for (const u of prev) map.set(u.uid, u);
        for (const u of incoming) {
          if (!u?.uid) continue;
          const existing = map.get(u.uid);
          map.set(
            u.uid,
            existing ? { ...existing, ...u, avatarUrl: u.avatarUrl ?? existing.avatarUrl } : u
          );
        }
        const next = Array.from(map.values());
        if (authUid) {
          try {
            const compactDir = next.slice(0, 140).map((u) => ({
              ...u,
              avatarUrl: u.avatarUrl && u.avatarUrl.length <= 65000 ? u.avatarUrl : undefined,
            }));
            localStorage.setItem(`chatfi_dir_cache_v1_${authUid}`, JSON.stringify(compactDir));
          } catch {
            // ignore quota exceeded
          }
        }
        return next;
      });
    },
    [authUid]
  );

  const mergeCatalogBundleIntoState = useCallback(
    (bundle: { products: Product[]; connections: FactoryConnection[] }) => {
      if (bundle.products.length > 0) {
        setOnDemandProducts((prev) => {
          const map = new Map<string, Product>();
          for (const p of prev) map.set(p.id, p);
          for (const p of bundle.products) map.set(p.id, p);
          return Array.from(map.values());
        });
      }
      if (bundle.connections.length > 0) {
        setOnDemandConnections((prev) => {
          const map = new Map<string, FactoryConnection>();
          for (const c of prev) map.set(c.id, c);
          for (const c of bundle.connections) map.set(c.id, c);
          return Array.from(map.values());
        });
      }
    },
    []
  );

  // Orders listener: paginated (25 recent + older on demand) and synced authoritatively with live Firestore state
  const effectiveIncludeReseller = isResellerRole || isCommercialAny;
  const effectiveIncludeManufacturer = isManufacturerRole || isCommercialAny;

  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return undefined;
    const uid = authUid;
    return subscribeOrdersAndSubOrders(
      uid,
      (nextOrders, meta) => {
        setOrders(nextOrders);
        if (olderOrdersCountRef.current === 0) {
          setOrdersHasMore(Boolean(meta?.hasMore));
          setOrdersOldestMs(meta?.oldestMs ?? null);
        }

        if (meta?.isLiveServerSync) {
          ordersLiveSyncedUidRef.current = uid;
          setOrdersLiveSyncedUid(uid);
          if (nextOrders.length === 0) {
            void clearCachedOrdersSnapshot(uid);
          } else {
            void writeCachedOrdersSnapshot(uid, nextOrders);
          }

          const liveIds = new Set(nextOrders.map((o) => o.id));
          if (liveIds.size > 0) {
            setDeletedOrderIds((prev) => {
              let changed = false;
              const next = new Set(prev);
              for (const id of liveIds) {
                if (next.delete(id)) changed = true;
              }
              return changed ? next : prev;
            });
          }

          // Reconcile olderOrders against Firestore deletions
          if (!meta.hasMore) {
            setOlderOrders((prev) => (prev.length > 0 ? [] : prev));
          } else if (meta.oldestMs) {
            const windowFloor = meta.oldestMs;
            setOlderOrders((prev) => {
              if (prev.length === 0) return prev;
              const filtered = prev.filter(
                (o) => liveIds.has(o.id) || (o.createdAtMs || 0) < windowFloor
              );
              return filtered.length === prev.length ? prev : filtered;
            });
          }

          // When live Firestore confirms zero active orders, clear stale local overrides so deleted orders never linger
          if (nextOrders.length === 0 && !meta.hasMore) {
            setLocalCancelledOrders((prev) => (Object.keys(prev).length > 0 ? {} : prev));
            setLocalPaidOrders((prev) => (Object.keys(prev).length > 0 ? {} : prev));
            setLocalDeliveryOrders((prev) => (Object.keys(prev).length > 0 ? {} : prev));
            try {
              localStorage.removeItem(`chatfi_cancelled_orders_v1_${uid}`);
              localStorage.removeItem(`chatfi_paid_orders_v1_${uid}`);
              localStorage.removeItem(`chatfi_delivery_orders_v1_${uid}`);
            } catch {
              // ignore storage errors
            }
          }
        }
      },
      25,
      {
        includeReseller: effectiveIncludeReseller,
        includeManufacturer: effectiveIncludeManufacturer,
      }
    );
  }, [
    authUid,
    profileUid,
    deviceAuthState,
    effectiveIncludeReseller,
    effectiveIncludeManufacturer,
  ]);

  const handleLoadMoreOrders = useCallback(async () => {
    if (!authUid || loadingMoreOrders || !ordersHasMore || !ordersOldestMs) return;
    setLoadingMoreOrders(true);
    try {
      const res = await fetchOlderOrdersPage({
        uid: authUid,
        beforeMs: ordersOldestMs,
        pageSize: 25,
        includeReseller: effectiveIncludeReseller,
        includeManufacturer: effectiveIncludeManufacturer,
      });
      if (res.orders.length > 0) {
        setOlderOrders((prev) => {
          const map = new Map<string, MixedOrder>();
          for (const o of prev) map.set(o.id, o);
          for (const o of res.orders) map.set(o.id, o);
          return Array.from(map.values()).sort(
            (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
          );
        });
      }
      setOrdersHasMore(res.hasMore);
      if (res.oldestMs) setOrdersOldestMs(res.oldestMs);
    } finally {
      setLoadingMoreOrders(false);
    }
  }, [
    authUid,
    loadingMoreOrders,
    ordersHasMore,
    ordersOldestMs,
    effectiveIncludeReseller,
    effectiveIncludeManufacturer,
  ]);

  const handleEnsureOrderLoaded = useCallback(
    (orderId: string) => {
      const cleanId = orderId.trim();
      if (!cleanId || !authUid || ordersLiveSyncedUidRef.current !== authUid) return;
      if (checkedMissingOrderIdsRef.current.has(cleanId)) return;
      checkedMissingOrderIdsRef.current.add(cleanId);
      void fetchOrderByIdOnce(cleanId, authUid).then((fetched) => {
        if (fetched) {
          setOlderOrders((prev) => {
            if (prev.some((o) => o.id === fetched.id)) return prev;
            return [fetched, ...prev].sort(
              (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
            );
          });
        } else {
          setDeletedOrderIds((prev) => {
            if (prev.has(cleanId)) return prev;
            const next = new Set(prev);
            next.add(cleanId);
            return next;
          });
          setLocalCancelledOrders((prev) => {
            if (!prev[cleanId]) return prev;
            const next = { ...prev };
            delete next[cleanId];
            return next;
          });
          setLocalPaidOrders((prev) => {
            if (!prev[cleanId]) return prev;
            const next = { ...prev };
            delete next[cleanId];
            return next;
          });
          setLocalDeliveryOrders((prev) => {
            if (!prev[cleanId]) return prev;
            const next = { ...prev };
            delete next[cleanId];
            return next;
          });
        }
      });
    },
    [authUid]
  );

  const handleSearchDirectory = useCallback(
    async (params: {
      queryText: string;
      category: MainCategoryId | 'Todas' | null;
      storefrontsOnly: boolean;
    }) => {
      if (!authUid) return;
      setDirectoryLoading(true);
      try {
        const cleanQuery = params.queryText.trim();
        const needsCatalogSearch =
          params.storefrontsOnly || (params.category !== null && params.category !== 'Todas');
        const [dirRes, catRes] = await Promise.all([
          searchPublicDirectory({
            myUid: authUid,
            queryText: cleanQuery,
            storefrontsOnly: params.storefrontsOnly,
            limitCount: 25,
          }),
          needsCatalogSearch
            ? searchStorefrontCatalogOnDemand({
                myUid: authUid,
                category: params.category as ProductCategory | 'Todas' | null,
                queryText: cleanQuery,
                limitCount: 24,
              })
            : Promise.resolve(null),
        ]);
        const mergedUsers = [...dirRes.users, ...(catRes?.users || [])];
        if (mergedUsers.length > 0) {
          mergeDirectoryUsers(mergedUsers);
        }
        if (catRes) {
          mergeCatalogBundleIntoState({
            products: catRes.products,
            connections: catRes.connections,
          });
          for (const u of catRes.users) {
            if (u.hasStorefront && !u.commercialBanned) {
              hydratedStorefrontBundleUidsRef.current.add(u.uid);
            }
          }
        }
        setDirectoryHasMore(dirRes.hasMore);
        directorySearchCursorRef.current = {
          queryText: cleanQuery,
          category: (params.category as ProductCategory | 'Todas' | null) ?? null,
          storefrontsOnly: params.storefrontsOnly,
          nextCursorNameLower: dirRes.nextCursorNameLower,
        };
      } finally {
        setDirectoryLoading(false);
      }
    },
    [authUid, mergeDirectoryUsers, mergeCatalogBundleIntoState]
  );

  const handleLoadMoreDirectory = useCallback(async () => {
    const cursor = directorySearchCursorRef.current;
    if (!authUid || directoryLoading || !cursor?.nextCursorNameLower) return;
    setDirectoryLoading(true);
    try {
      const res = await searchPublicDirectory({
        myUid: authUid,
        queryText: cursor.queryText,
        storefrontsOnly: cursor.storefrontsOnly,
        limitCount: 25,
        cursorNameLower: cursor.nextCursorNameLower,
      });
      if (res.users.length > 0) {
        mergeDirectoryUsers(res.users);
        const storefrontUids = res.users
          .filter(
            (u) =>
              u.hasStorefront &&
              !u.commercialBanned &&
              !hydratedStorefrontBundleUidsRef.current.has(u.uid) &&
              !inFlightStorefrontBundleUidsRef.current.has(u.uid)
          )
          .slice(0, 16)
          .map((u) => u.uid);
        if (storefrontUids.length > 0) {
          for (const u of storefrontUids) inFlightStorefrontBundleUidsRef.current.add(u);
          void Promise.all(
            storefrontUids.map((uid) =>
              fetchStorefrontCatalogBundle(uid)
                .then((b) => {
                  hydratedStorefrontBundleUidsRef.current.add(uid);
                  mergeCatalogBundleIntoState(b);
                })
                .catch(() => {})
                .finally(() => {
                  inFlightStorefrontBundleUidsRef.current.delete(uid);
                })
            )
          );
        }
      }
      setDirectoryHasMore(res.hasMore);
      directorySearchCursorRef.current = {
        ...cursor,
        nextCursorNameLower: res.nextCursorNameLower,
      };
    } finally {
      setDirectoryLoading(false);
    }
  }, [authUid, directoryLoading, mergeDirectoryUsers, mergeCatalogBundleIntoState]);

  // Lazy contacts/storefront directory discovery when opening the Contacts tab (once per session, regardless of cached chat peers)
  useEffect(() => {
    if (
      !authUid ||
      !profileUid ||
      deviceAuthState !== 'authorized' ||
      activeTab !== 'contacts'
    ) {
      return;
    }
    if (contactsStorefrontsLoadedUidRef.current === authUid) {
      return;
    }
    contactsStorefrontsLoadedUidRef.current = authUid;
    const requestedUid = authUid;
    setDirectoryLoading(true);
    void searchPublicDirectory({
      myUid: requestedUid,
      storefrontsOnly: true,
      limitCount: 25,
    })
      .then((res) => {
        if (authUserRef.current?.uid !== requestedUid) return;
        if (res.users.length > 0) mergeDirectoryUsers(res.users);
        setDirectoryHasMore(res.hasMore);
        directorySearchCursorRef.current = {
          queryText: '',
          category: null,
          storefrontsOnly: true,
          nextCursorNameLower: res.nextCursorNameLower,
        };
      })
      .catch(() => {
        if (contactsStorefrontsLoadedUidRef.current === requestedUid) {
          contactsStorefrontsLoadedUidRef.current = null;
        }
      })
      .finally(() => {
        if (authUserRef.current?.uid === requestedUid) {
          setDirectoryLoading(false);
        }
      });
  }, [authUid, profileUid, deviceAuthState, activeTab, mergeDirectoryUsers]);

  // Bounded storefront catalog hydration for visible chat peers, saved contacts, and discovered storefronts
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') {
      return;
    }
    const dirMap = new Map<string, PublicDirectoryUser>();
    for (const u of directoryUsers) dirMap.set(u.uid, u);

    const candidateStorefrontUids = new Set<string>();
    // 1. Active chat peers with storefront flag (so Vitrine badges show immediately on Chats tab & headers)
    for (const c of chats) {
      if (!c.otherUid || c.otherUid === authUid) continue;
      const dir = dirMap.get(c.otherUid);
      if (dir?.hasStorefront && !dir.commercialBanned) {
        candidateStorefrontUids.add(c.otherUid);
      }
    }
    // 2. Saved ChatFi contacts with storefront flag
    for (const ct of contacts) {
      if (!ct.onZapei || !ct.matchedUid || ct.matchedUid === authUid) continue;
      const dir = dirMap.get(ct.matchedUid);
      if ((ct.hasStorefront || dir?.hasStorefront) && !dir?.commercialBanned) {
        candidateStorefrontUids.add(ct.matchedUid);
      }
    }
    // 3. Discovered directory storefronts when viewing Contacts tab
    if (activeTab === 'contacts') {
      for (const u of directoryUsers) {
        if (u.uid !== authUid && u.hasStorefront && !u.commercialBanned) {
          candidateStorefrontUids.add(u.uid);
        }
      }
    }
    // 4. Own reseller storefront bundle if not currently subscribed to partner factories
    if (
      isResellerRole &&
      !profile?.commercialBanned &&
      profile?.hasStorefront &&
      activeTab !== 'commercial' &&
      activeTab !== 'settings'
    ) {
      candidateStorefrontUids.add(authUid);
    }

    const pendingBundles: string[] = [];
    candidateStorefrontUids.forEach((uid) => {
      if (
        pendingBundles.length < 20 &&
        !hydratedStorefrontBundleUidsRef.current.has(uid) &&
        !inFlightStorefrontBundleUidsRef.current.has(uid)
      ) {
        inFlightStorefrontBundleUidsRef.current.add(uid);
        pendingBundles.push(uid);
      }
    });
    if (pendingBundles.length === 0) return;

    const requestedUid = authUid;
    void Promise.all(
      pendingBundles.map((uid) =>
        fetchStorefrontCatalogBundle(uid)
          .then((bundle) => {
            if (authUserRef.current?.uid !== requestedUid) return;
            hydratedStorefrontBundleUidsRef.current.add(uid);
            mergeCatalogBundleIntoState(bundle);
          })
          .catch(() => {})
          .finally(() => {
            inFlightStorefrontBundleUidsRef.current.delete(uid);
          })
      )
    );
  }, [
    authUid,
    profileUid,
    deviceAuthState,
    activeTab,
    chats,
    contacts,
    directoryUsers,
    isResellerRole,
    profile?.commercialBanned,
    profile?.hasStorefront,
    mergeCatalogBundleIntoState,
  ]);

  // Connections listener: attached ONLY when account has commercial roles (0 listeners for pure buyers)
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return undefined;
    if (!isCommercialAny) {
      setOwnConnections([]);
      return undefined;
    }
    return subscribeConnections(authUid, setOwnConnections, {
      includeReseller: isResellerRole,
      includeManufacturer: isManufacturerRole,
    });
  }, [authUid, profileUid, deviceAuthState, isCommercialAny, isResellerRole, isManufacturerRole]);

  // Scoped products listener: own products + partner factories (bounded) only for commercial roles
  const approvedPartnerFactoryIdsKey = useMemo(() => {
    if (!authUid || !isResellerRole) return '';
    return Array.from(
      new Set(
        ownConnections
          .filter(
            (c) =>
              c.resellerId === authUid &&
              c.approvalStatus === 'approved' &&
              !c.paused &&
              c.factoryId &&
              c.factoryId !== authUid
          )
          .map((c) => c.factoryId)
      )
    )
      .sort()
      .join('|');
  }, [authUid, isResellerRole, ownConnections]);

  const shouldSubscribePartnerCatalog =
    isResellerRole &&
    (activeTab === 'commercial' ||
      activeTab === 'settings' ||
      activeStorefrontOwner?.uid === authUid);

  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return undefined;
    if (!isCommercialAny) {
      setOwnProducts([]);
      return undefined;
    }
    const partnerIds = shouldSubscribePartnerCatalog
      ? approvedPartnerFactoryIdsKey.split('|').filter(Boolean)
      : [];
    return subscribeScopedProducts(authUid, partnerIds, setOwnProducts);
  }, [
    authUid,
    profileUid,
    deviceAuthState,
    isCommercialAny,
    shouldSubscribePartnerCatalog,
    approvedPartnerFactoryIdsKey,
  ]);

  // Payments listener: attached ONLY for commercial accounts or while the user has non-terminal active orders
  const hasActiveNonTerminalOrders = useMemo(
    () => orders.some((o) => o.status !== 'cancelled' && o.status !== 'completed'),
    [orders]
  );

  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return undefined;
    if (!isCommercialAny && !hasActiveNonTerminalOrders) {
      setPayments([]);
      return undefined;
    }
    return subscribePayments(authUid, setPayments, 25, {
      includeOwner: isCommercialAny,
      includeCounterparty: true,
    });
  }, [authUid, profileUid, deviceAuthState, isCommercialAny, hasActiveNonTerminalOrders]);

  // Call history listener: full call history runs ONLY when viewing the Calls tab (incoming ringing stays live globally)
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized' || activeTab !== 'calls') {
      return undefined;
    }
    return subscribeUserCalls(
      authUid,
      (nextCalls) => {
        setCalls(nextCalls);
        writeCachedCallsSnapshot(authUid, nextCalls);
      },
      25
    );
  }, [authUid, profileUid, deviceAuthState, activeTab]);

  const hasRateableOrCompletedOrder = useMemo(
    () =>
      orders.some(
        (o) =>
          o.status === 'dispatched' ||
          o.status === 'completed' ||
          Boolean(o.shippingReceiptUrl?.trim()) ||
          Boolean(o.factoryShippingReceiptUrl?.trim()) ||
          o.subOrders.some((s) => s.status === 'dispatched' || s.status === 'completed')
      ) ||
      olderOrders.some(
        (o) => o.status === 'dispatched' || o.status === 'completed'
      ) ||
      Object.values(localDeliveryOrders).some((ov) =>
        Boolean(ov.customerDispatched || ov.customerCompleted || ov.shippingReceiptUrl)
      ),
    [orders, olderOrders, localDeliveryOrders]
  );

  // Hydrate cached written reviews immediately per authenticated user
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') {
      setWrittenReviews([]);
      return;
    }
    try {
      const raw = localStorage.getItem(`chatfi_written_reviews_v1_${authUid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setWrittenReviews(parsed as CommercialReview[]);
        }
      }
    } catch {
      // ignore localStorage read errors
    }
  }, [authUid, profileUid, deviceAuthState]);

  // My written reviews listener: active in Commercial Hub, Storefront, or whenever user has dispatched/completed orders in Chats/Details
  useEffect(() => {
    if (
      !authUid ||
      !profileUid ||
      deviceAuthState !== 'authorized' ||
      (activeTab !== 'commercial' &&
        !activeStorefrontOwner &&
        !hasRateableOrCompletedOrder &&
        !inspectedOrderId)
    ) {
      return undefined;
    }
    return subscribeMyWrittenReviews(
      authUid,
      (list) => {
        setWrittenReviews(list);
        try {
          localStorage.setItem(`chatfi_written_reviews_v1_${authUid}`, JSON.stringify(list));
        } catch {
          // ignore localStorage quota errors
        }
      },
      100
    );
  }, [
    authUid,
    profileUid,
    deviceAuthState,
    activeTab,
    activeStorefrontOwner,
    hasRateableOrCompletedOrder,
    inspectedOrderId,
  ]);

  // Received reviews listener: attached ONLY when viewing Commercial Hub or own storefront overlay
  useEffect(() => {
    if (
      !authUid ||
      !profileUid ||
      deviceAuthState !== 'authorized' ||
      (activeTab !== 'commercial' && activeStorefrontOwner?.uid !== authUid)
    ) {
      return undefined;
    }
    return subscribeReviewsForTarget(authUid, setReceivedReviews);
  }, [authUid, profileUid, deviceAuthState, activeTab, activeStorefrontOwner]);

  // Support tickets listener: attached ONLY when viewing Settings or Help Center modal
  useEffect(() => {
    if (
      !authUid ||
      !profileUid ||
      deviceAuthState !== 'authorized' ||
      (activeTab !== 'settings' && !helpModalOpen)
    ) {
      return undefined;
    }
    return subscribeUserSupportTickets(authUid, setSupportTickets);
  }, [authUid, profileUid, deviceAuthState, activeTab, helpModalOpen]);

  // On-demand peer hydration: resolve missing display names/avatars for current chats, contacts & groups
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return;
    const candidateUids = new Set<string>();
    for (const c of chats) {
      if (c.otherUid && c.otherUid !== authUid) candidateUids.add(c.otherUid);
    }
    for (const ct of contacts) {
      if (ct.matchedUid && ct.matchedUid !== authUid) candidateUids.add(ct.matchedUid);
    }
    const missing: string[] = [];
    candidateUids.forEach((uid) => {
      if (!hydratedDirectoryUidsRef.current.has(uid)) {
        hydratedDirectoryUidsRef.current.add(uid);
        missing.push(uid);
      }
    });
    if (missing.length === 0) return;
    void fetchDirectoryUsersByUids(missing.slice(0, 60), { excludeUid: authUid }).then((fetched) => {
      if (fetched.length > 0) mergeDirectoryUsers(fetched);
    });
  }, [authUid, profileUid, deviceAuthState, chats, contacts, mergeDirectoryUsers]);

  // 3b. Delivery bad-faith reports & Support/Admin Central de Controle subscriptions (scoped cleanly)
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized') return undefined;
    const unsubs: Array<() => void> = [];
    const needsDeliveryReports =
      isSupportAdmin ||
      activeTab === 'commercial' ||
      activeTab === 'settings' ||
      helpModalOpen ||
      Boolean(activeStorefrontOwner);
    if (needsDeliveryReports) {
      unsubs.push(subscribeDeliveryReports(authUid, isSupportAdmin, setDeliveryReports));
    }
    if (isSupportAdmin) {
      unsubs.push(subscribeAllSupportTicketsForAdmin(true, setAdminTickets));
    }
    return () => unsubs.forEach((u) => u());
  }, [
    authUid,
    profileUid,
    deviceAuthState,
    isSupportAdmin,
    activeTab,
    helpModalOpen,
    activeStorefrontOwner,
  ]);

  // 3b-ii. Subscribe heavy platform-wide admin collections ONLY while viewing Central de Controle (or Help for bans)
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized' || !isSupportAdmin) {
      return undefined;
    }
    const unsubs: Array<() => void> = [];
    if (activeTab === 'admin') {
      unsubs.push(
        subscribeAllUsersForAdmin(true, setAdminUsers),
        subscribeAllOrdersForAdmin(true, setAdminOrders),
        subscribeAllPaymentsForAdmin(true, setAdminPayments)
      );
    }
    if (activeTab === 'admin' || helpModalOpen) {
      unsubs.push(subscribeCommercialBansForAdmin(true, setCommercialBans));
    }
    return () => unsubs.forEach((u) => u());
  }, [authUid, profileUid, deviceAuthState, isSupportAdmin, activeTab, helpModalOpen]);

  // 3c. Cross-identifier commercial ban enforcement (UID, CPF hash, phone hash, virtualLine)
  // Blocks ONLY Manufacturer & Reseller access/panels while preserving personal chat/calls/shopping.
  useEffect(() => {
    if (!profile?.uid || deviceAuthState !== 'authorized') return;
    void syncCommercialIdentityHashes({
      uid: profile.uid,
      phoneHash: profile.phoneHash || undefined,
      virtualLine: profile.virtualLine || undefined,
    });
    void checkCommercialBanStatus({
      uid: profile.uid,
      phone: profile.phone,
      phoneHash: profile.phoneHash,
      virtualLine: profile.virtualLine,
    });
  }, [
    profile?.uid,
    profile?.phone,
    profile?.phoneHash,
    profile?.virtualLine,
    deviceAuthState,
  ]);

  useEffect(() => {
    if (profile?.commercialBanned && activeTab === 'commercial') {
      setActiveTab('settings');
    }
  }, [profile?.commercialBanned, activeTab]);

  // 3d. Zero-cost client-side 30-day plan lifecycle monitor:
  // - Detects exact due day (alerts user to renew before next-day expiration)
  // - Automatically persists 'expired' on the day AFTER due date WITHOUT deleting any storefront
  const [planClockTick, setPlanClockTick] = useState(() => Date.now());
  const [dismissedPlanBannerKey, setDismissedPlanBannerKey] = useState<string | null>(null);
  const persistedExpiryKeyRef = useRef<string>('');
  const shownDueTodayToastKeyRef = useRef<string>('');

  useEffect(() => {
    const refreshClock = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setPlanClockTick(Date.now());
      }
    };
    const timer = window.setInterval(refreshClock, 15 * 60 * 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setPlanClockTick(Date.now());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const currentPlanCycle = useMemo(() => {
    if (!profile) return null;
    return evaluateSubscriptionCycle({
      rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
      subscriptionEndsAt: profile.subscriptionEndsAt,
      trialEndsAt: profile.trialEndsAt,
      nowMs: planClockTick,
    });
  }, [
    profile?.rawSubscriptionStatus,
    profile?.subscriptionStatus,
    profile?.subscriptionEndsAt,
    profile?.trialEndsAt,
    planClockTick,
  ]);

  useEffect(() => {
    if (!profile?.uid || !currentPlanCycle || deviceAuthState !== 'authorized') return;
    const hasCommercialRole = Boolean(
      profile.manufacturerActivated || profile.resellerActivated || profile.commercialMode !== 'buyer'
    );

    if (currentPlanCycle.needsPersistExpiration) {
      const expireKey = `${profile.uid}:${currentPlanCycle.rawStatus}:${currentPlanCycle.endsAt}`;
      if (persistedExpiryKeyRef.current !== expireKey) {
        persistedExpiryKeyRef.current = expireKey;
        void persistExpiredSubscriptionStatus(profile.uid)
          .then(() => {
            if (hasCommercialRole && !profile.commercialBanned) {
              showToast(
                'Seu plano comercial expirou. Sua vitrine foi pausada (nada foi apagado) — renove para reativar por +30 dias.'
              );
            }
          })
          .catch(() => {
            persistedExpiryKeyRef.current = '';
          });
      }
      return;
    }

    if (hasCommercialRole && !profile.commercialBanned && currentPlanCycle.isDueToday) {
      const dueKey = `${profile.uid}:${currentPlanCycle.effectiveStatus}:${currentPlanCycle.endsAt}`;
      if (shownDueTodayToastKeyRef.current !== dueKey) {
        shownDueTodayToastKeyRef.current = dueKey;
        showToast(
          `Atenção: seu plano comercial vence hoje (${formatPlanDatePtBr(currentPlanCycle.endsAt)}) e expira amanhã. Renove para adicionar +30 dias.`
        );
      }
    }
  }, [
    profile?.uid,
    profile?.manufacturerActivated,
    profile?.resellerActivated,
    profile?.commercialMode,
    profile?.commercialBanned,
    currentPlanCycle,
    deviceAuthState,
    showToast,
  ]);

  const recordLocalCancelledOrder = useCallback(
    (override: CancelledOrderOverride) => {
      setLocalCancelledOrders((prev) => {
        const next = { ...prev, [override.orderId]: override };
        if (authUid) {
          try {
            localStorage.setItem(`chatfi_cancelled_orders_v1_${authUid}`, JSON.stringify(next));
          } catch {
            // ignore storage quota
          }
        }
        return next;
      });
    },
    [authUid]
  );

  const recordLocalPaidOrder = useCallback(
    (ov: PaidOrderOverride) => {
      setLocalPaidOrders((prev) => {
        const next = { ...prev, [ov.orderId]: ov };
        if (authUid) {
          try {
            localStorage.setItem(`chatfi_paid_orders_v1_${authUid}`, JSON.stringify(next));
          } catch {
            // ignore storage quota
          }
        }
        return next;
      });
    },
    [authUid]
  );

  const persistDeliveryOverridesLocalStorage = useCallback(
    (uid: string, nextMap: Record<string, DeliveryOrderOverride>) => {
      const storageKey = `chatfi_delivery_orders_v1_${uid}`;
      try {
        localStorage.setItem(storageKey, JSON.stringify(nextMap));
      } catch {
        // If base64 receipt images exceed localStorage ~5MB quota, keep full images on the 8 most recent entries
        try {
          const sortedEntries = Object.entries(nextMap).sort(
            ([, a], [, b]) =>
              Math.max(
                b.shippingDispatchedAtMs || 0,
                b.factoryShippingDispatchedAtMs || 0,
                b.deliveryAddressSubmittedAtMs || 0,
                b.factoryDeliverySubmittedAtMs || 0
              ) -
              Math.max(
                a.shippingDispatchedAtMs || 0,
                a.factoryShippingDispatchedAtMs || 0,
                a.deliveryAddressSubmittedAtMs || 0,
                a.factoryDeliverySubmittedAtMs || 0
              )
          );
          const trimmed: Record<string, DeliveryOrderOverride> = {};
          sortedEntries.forEach(([key, val], idx) => {
            if (idx < 8) {
              trimmed[key] = val;
            } else {
              trimmed[key] = {
                ...val,
                shippingReceiptUrl: undefined,
                factoryShippingReceiptUrl: undefined,
              };
            }
          });
          localStorage.setItem(storageKey, JSON.stringify(trimmed));
        } catch {
          // ignore storage quota
        }
      }
    },
    []
  );

  const recordLocalDeliveryOrder = useCallback(
    (ov: DeliveryOrderOverride) => {
      setLocalDeliveryOrders((prev) => {
        const current = prev[ov.orderId] || { orderId: ov.orderId };
        const cleanPatch = Object.fromEntries(
          Object.entries(ov).filter(([, value]) => value !== undefined)
        ) as Partial<DeliveryOrderOverride>;
        const merged: DeliveryOrderOverride = {
          ...current,
          ...cleanPatch,
          orderId: ov.orderId,
        };
        const next = { ...prev, [ov.orderId]: merged };
        if (authUid) {
          persistDeliveryOverridesLocalStorage(authUid, next);
        }
        return next;
      });
    },
    [authUid, persistDeliveryOverridesLocalStorage]
  );

  const lastDeliverySyncMsRef = useRef<number>(0);
  const refreshDeliveryOverridesNow = useCallback(
    (force = false) => {
      if (!authUid) return;
      const now = Date.now();
      if (!force && now - lastDeliverySyncMsRef.current < 6_000) return;
      lastDeliverySyncMsRef.current = now;
      void fetchDeliveryOrderOverrides().then((deliveryOverrides) => {
        if (deliveryOverrides.length === 0) return;
        setLocalDeliveryOrders((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const ov of deliveryOverrides) {
            const prevOv = next[ov.orderId];
            if (
              !prevOv ||
              prevOv.deliveryAddress !== ov.deliveryAddress ||
              prevOv.volumeMarkingNote !== ov.volumeMarkingNote ||
              (ov.deliveryAddressSubmittedAtMs || 0) > (prevOv.deliveryAddressSubmittedAtMs || 0) ||
              prevOv.factoryDeliveryMode !== ov.factoryDeliveryMode ||
              prevOv.factoryDeliveryAddress !== ov.factoryDeliveryAddress ||
              prevOv.factoryVolumeMarkingNote !== ov.factoryVolumeMarkingNote ||
              (ov.factoryDeliverySubmittedAtMs || 0) > (prevOv.factoryDeliverySubmittedAtMs || 0) ||
              prevOv.factoryShippingReceiptUrl !== ov.factoryShippingReceiptUrl ||
              prevOv.factoryShippingReceiptNote !== ov.factoryShippingReceiptNote ||
              (ov.factoryShippingDispatchedAtMs || 0) > (prevOv.factoryShippingDispatchedAtMs || 0) ||
              prevOv.shippingReceiptUrl !== ov.shippingReceiptUrl ||
              prevOv.shippingReceiptNote !== ov.shippingReceiptNote ||
              (ov.shippingDispatchedAtMs || 0) > (prevOv.shippingDispatchedAtMs || 0) ||
              Boolean(ov.customerDispatched) !== Boolean(prevOv.customerDispatched) ||
              Boolean(ov.customerCompleted) !== Boolean(prevOv.customerCompleted) ||
              (ov.completedAtMs || 0) > (prevOv.completedAtMs || 0)
            ) {
              next[ov.orderId] = {
                ...(prevOv || { orderId: ov.orderId }),
                ...ov,
                factoryShippingReceiptUrl:
                  ov.factoryShippingReceiptUrl || prevOv?.factoryShippingReceiptUrl,
                shippingReceiptUrl: ov.shippingReceiptUrl || prevOv?.shippingReceiptUrl,
                customerDispatched: Boolean(ov.customerDispatched || prevOv?.customerDispatched),
                customerCompleted: Boolean(ov.customerCompleted || prevOv?.customerCompleted),
                completedAtMs:
                  Math.max(ov.completedAtMs || 0, prevOv?.completedAtMs || 0) || undefined,
              };
              changed = true;
            }
          }
          if (!changed) return prev;
          persistDeliveryOverridesLocalStorage(authUid, next);
          return next;
        });
      });
    },
    [authUid, persistDeliveryOverridesLocalStorage]
  );

  // Sync delivery overrides promptly when inspecting an order or when an order transitions to dispatched
  const dispatchedMissingProofKey = useMemo(() => {
    const fromOrders = orders
      .filter((o) => {
        if (o.status === 'cancelled') return false;
        const hasPartner = o.factoryIds.some((fid) => fid && fid !== o.resellerId);
        const subDispatchedMissingUrl = o.subOrders.some(
          (s) => (s.status === 'dispatched' || s.status === 'completed') && !s.receiptUrl
        );
        const orderMissingUrl =
          (o.status === 'dispatched' || o.status === 'completed') && !o.shippingReceiptUrl;
        const partnerMissingUrl =
          hasPartner && subDispatchedMissingUrl && !o.factoryShippingReceiptUrl;
        return (
          (orderMissingUrl || partnerMissingUrl) &&
          !localDeliveryOrders[o.id]?.shippingReceiptUrl &&
          !localDeliveryOrders[o.id]?.factoryShippingReceiptUrl
        );
      })
      .map((o) => `${o.id}:${o.status}`);
    const fromActiveChat = activeMessages
      .filter((m) => {
        if (m.type !== 'order_card' || !m.orderId) return false;
        const label = `${m.orderStatusLabel || ''} ${m.text || ''}`.toLowerCase();
        const looksDispatched =
          label.includes('enviad') || label.includes('comprovante');
        if (!looksDispatched) return false;
        return (
          !localDeliveryOrders[m.orderId]?.shippingReceiptUrl &&
          !localDeliveryOrders[m.orderId]?.factoryShippingReceiptUrl
        );
      })
      .map((m) => `msg:${m.orderId}`);
    return Array.from(new Set([...fromOrders, ...fromActiveChat])).join(',');
  }, [orders, activeMessages, localDeliveryOrders]);

  useEffect(() => {
    if (!authUid) return;
    if (inspectedOrderId || dispatchedMissingProofKey) {
      refreshDeliveryOverridesNow(false);
    }
  }, [authUid, inspectedOrderId, dispatchedMissingProofKey, refreshDeliveryOverridesNow]);

  // Real-time lightweight sync for webhook-confirmed payments & delivery details (0 Asaas API calls;
  // reads our server RAM cache only when the tab is visible and an active order awaits payment/delivery)
  const lastPaidSyncMsRef = useRef<number>(0);
  useEffect(() => {
    if (!authUid) return;
    const hasPendingAsaasOrder = orders.some(
      (o) =>
        o.status !== 'cancelled' &&
        o.status !== 'completed' &&
        isOrderStockConfirmedStatus(o) &&
        !isOrderPaid(o) &&
        !localPaidOrders[o.id]
    );
    const hasAwaitingDeliveryOrder = orders.some((o) => {
      if (o.status === 'cancelled') return false;
      const hasPartnerFactory = o.factoryIds.some((fid) => fid && fid !== o.resellerId);
      const missingCustomer = o.status !== 'completed' && (!o.deliveryAddress || !o.volumeMarkingNote);
      const missingFactory =
        o.status !== 'completed' &&
        hasPartnerFactory &&
        (!o.factoryDeliveryAddress || !o.factoryVolumeMarkingNote);
      const missingProof =
        (hasPartnerFactory && !o.factoryShippingReceiptUrl) || !o.shippingReceiptUrl;
      const awaitingCompletion =
        o.status === 'dispatched' && !localDeliveryOrders[o.id]?.customerCompleted;
      return missingCustomer || missingFactory || missingProof || awaitingCompletion;
    });
    const hasAdminAwaitingSync =
      activeTab === 'admin' &&
      isSupportAdmin &&
      adminOrders.some((ao) => ao.status !== 'cancelled' && ao.status !== 'completed');
    if (!hasPendingAsaasOrder && !hasAwaitingDeliveryOrder && !hasAdminAwaitingSync) return;
    const syncOrderOverrides = (force = false) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastPaidSyncMsRef.current < 5_000) return;
      lastPaidSyncMsRef.current = now;
      if (hasPendingAsaasOrder) {
        void fetchPaidOrderOverrides().then((paidOverrides) => {
          if (paidOverrides.length === 0) return;
          setLocalPaidOrders((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const ov of paidOverrides) {
              if (!next[ov.orderId] || next[ov.orderId].asaasStatus !== ov.asaasStatus) {
                next[ov.orderId] = ov;
                changed = true;
              }
            }
            if (!changed) return prev;
            try {
              localStorage.setItem(`chatfi_paid_orders_v1_${authUid}`, JSON.stringify(next));
            } catch {
              // ignore storage quota
            }
            return next;
          });
        });
      }
      if (hasAwaitingDeliveryOrder || hasAdminAwaitingSync) {
        refreshDeliveryOverridesNow(true);
      }
    };

    // Sync immediately when viewing an active chat, commercial panel, or order modal
    syncOrderOverrides(false);

    const handleVisibilityOrFocus = () => syncOrderOverrides(false);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    // While visible with a confirmed order awaiting payment (especially on the advertiser screen),
    // check our own server webhook ledger every 10s (0 Asaas API calls; stops immediately once paid)
    const intervalId = hasPendingAsaasOrder
      ? window.setInterval(() => {
          syncOrderOverrides(false);
        }, 10_000)
      : null;

    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [
    authUid,
    orders,
    adminOrders,
    isSupportAdmin,
    localPaidOrders,
    localDeliveryOrders,
    refreshDeliveryOverridesNow,
    activeChatLoadedId,
    activeTab,
    inspectedOrderId,
    activeMessages.length,
  ]);

  // Persist webhook-confirmed paid status back to Firestore orders/payments once so all 3 parties stay permanently synced
  useEffect(() => {
    if (
      !profile?.uid ||
      ordersLiveSyncedUid !== profile.uid ||
      Object.keys(localPaidOrders).length === 0
    ) {
      return;
    }
    for (const order of orders) {
      const paidOv = localPaidOrders[order.id];
      if (!paidOv) continue;
      if (order.status === 'cancelled') continue;
      if (syncedPaidFirestoreIdsRef.current.has(order.id)) continue;

      const isBuyerOrReseller =
        profile.uid === order.buyerId || profile.uid === order.resellerId;
      const isFactoryParticipant = order.factoryIds.includes(profile.uid);
      if (!isBuyerOrReseller && !isFactoryParticipant) continue;

      if (isBuyerOrReseller && !isAsaasChargePaid(order.asaasChargeStatus)) {
        syncedPaidFirestoreIdsRef.current.add(order.id);
        const shouldMarkHeld =
          !order.resellerShareReleaseStatus ||
          order.resellerShareReleaseStatus === 'awaiting_payment';
        void updateRealOrder(order.id, {
          ...(paidOv.chargeId ? { asaasChargeId: paidOv.chargeId } : {}),
          asaasChargeStatus: paidOv.asaasStatus || 'CONFIRMED',
          ...(shouldMarkHeld ? { resellerShareReleaseStatus: 'held' } : {}),
        }).catch(() => {
          // Keep order.id marked for this session so a rejected write never enters an optimistic-write/rollback pulse loop
        });
        void updateRealPayment(`pay_rb_${order.id}`, {
          ...(profile.uid === order.resellerId ? { status: 'Quitado' as const } : {}),
          ...(paidOv.chargeId ? { asaasChargeId: paidOv.chargeId } : {}),
          asaasChargeStatus: paidOv.asaasStatus || 'CONFIRMED',
        }).catch(() => {});
        if (profile.uid === order.resellerId) {
          const paidMethod = order.paymentMethod === 'credit_card' ? 'Cartão' : 'À vista';
          for (const sub of order.subOrders) {
            void updateRealPayment(`pay_fr_${sub.id}`, {
              ...(sub.factoryId === profile.uid
                ? { status: 'Quitado' as const, method: paidMethod as 'Cartão' | 'À vista' }
                : {}),
              ...(paidOv.chargeId ? { asaasChargeId: paidOv.chargeId } : {}),
              asaasChargeStatus: paidOv.asaasStatus || 'CONFIRMED',
            }).catch(() => {});
          }
        }
      } else if (isFactoryParticipant) {
        syncedPaidFirestoreIdsRef.current.add(order.id);
        const paidMethod = order.paymentMethod === 'credit_card' ? 'Cartão' : 'À vista';
        for (const sub of order.subOrders) {
          if (sub.factoryId !== profile.uid) continue;
          void updateRealPayment(`pay_fr_${sub.id}`, {
            status: 'Quitado' as const,
            method: paidMethod as 'Cartão' | 'À vista',
            ...(paidOv.chargeId ? { asaasChargeId: paidOv.chargeId } : {}),
            asaasChargeStatus: paidOv.asaasStatus || 'CONFIRMED',
          }).catch(() => {});
        }
      }
    }
  }, [profile?.uid, ordersLiveSyncedUid, orders, localPaidOrders]);

  // Persist locally/server-saved delivery details back to Firestore if the live rules allow it
  useEffect(() => {
    if (
      !profile?.uid ||
      ordersLiveSyncedUid !== profile.uid ||
      Object.keys(localDeliveryOrders).length === 0
    ) {
      return;
    }
    for (const order of orders) {
      const delOv = localDeliveryOrders[order.id];
      if (!delOv) continue;
      if (order.status === 'cancelled' || order.status === 'completed') continue;

      const needsCustomerSync =
        profile.uid === order.buyerId &&
        Boolean(delOv.deliveryAddress?.trim() && delOv.volumeMarkingNote?.trim()) &&
        (!order.deliveryAddress?.trim() || !order.volumeMarkingNote?.trim());

      const needsFactorySync =
        profile.uid === order.resellerId &&
        Boolean(delOv.factoryDeliveryAddress?.trim() && delOv.factoryVolumeMarkingNote?.trim()) &&
        (!order.factoryDeliveryAddress?.trim() || !order.factoryVolumeMarkingNote?.trim());

      if (!needsCustomerSync && !needsFactorySync) continue;
      const syncKey = `${order.id}__${needsCustomerSync ? 'c' : ''}${needsFactorySync ? 'f' : ''}`;
      if (syncedDeliveryFirestoreIdsRef.current.has(syncKey)) continue;
      syncedDeliveryFirestoreIdsRef.current.add(syncKey);

      void updateRealOrder(order.id, {
        ...(needsCustomerSync
          ? {
              deliveryAddress: delOv.deliveryAddress,
              volumeMarkingNote: delOv.volumeMarkingNote,
              deliveryAddressSubmittedAtMs: delOv.deliveryAddressSubmittedAtMs || Date.now(),
            }
          : {}),
        ...(needsFactorySync
          ? {
              factoryDeliveryMode: delOv.factoryDeliveryMode || 'reseller_address',
              factoryDeliveryAddress: delOv.factoryDeliveryAddress,
              factoryVolumeMarkingNote: delOv.factoryVolumeMarkingNote,
              factoryDeliverySubmittedAtMs: delOv.factoryDeliverySubmittedAtMs || Date.now(),
            }
          : {}),
      }).catch(() => {
        // Ignore until live firestore.rules are published; server ledger already holds it
      });
    }
  }, [profile?.uid, ordersLiveSyncedUid, orders, localDeliveryOrders]);

  const [retentionClockMs, setRetentionClockMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setRetentionClockMs(Date.now());
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const expiredCancelledOrderIds = useMemo(() => {
    const expired = new Set<string>();
    const checkOrder = (o: MixedOrder) => {
      if (localPaidOrders[o.id]) return;
      const ov = localCancelledOrders[o.id];
      const candidate: MixedOrder =
        ov && o.status !== 'cancelled' && !isOrderPaid(o)
          ? {
              ...o,
              status: 'cancelled',
              cancelledAtMs: ov.cancelledAtMs || o.cancelledAtMs,
            }
          : o;
      if (isCancelledOrderExpired24h(candidate, retentionClockMs)) {
        expired.add(o.id);
      }
    };
    for (const o of orders) checkOrder(o);
    for (const o of olderOrders) checkOrder(o);
    for (const o of adminOrders) checkOrder(o);
    for (const [oid, ov] of Object.entries(localCancelledOrders)) {
      if (localPaidOrders[oid]) continue;
      if (
        typeof ov?.cancelledAtMs === 'number' &&
        ov.cancelledAtMs > 0 &&
        retentionClockMs - ov.cancelledAtMs >= CANCELLED_ORDER_RETENTION_MS
      ) {
        expired.add(oid);
      }
    }
    return expired;
  }, [orders, olderOrders, adminOrders, localCancelledOrders, localPaidOrders, retentionClockMs]);

  const effectiveOrders = useMemo(() => {
    const combinedOrders = (() => {
      if (olderOrders.length === 0) return orders;
      const map = new Map<string, MixedOrder>();
      for (const o of olderOrders) map.set(o.id, o);
      for (const o of orders) map.set(o.id, o);
      return Array.from(map.values()).sort(
        (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
      );
    })();
    const uid = profile?.uid;
    const paidOrderIdsFromPayments = new Set<string>();
    for (const p of payments) {
      if (p.status === 'Quitado' || isAsaasChargePaid(p.asaasChargeStatus)) {
        paidOrderIdsFromPayments.add(p.orderId);
      }
    }
    return combinedOrders
      .map((o) => {
        const ov = localCancelledOrders[o.id];
        const paidOv = localPaidOrders[o.id];
        const paidFromPayment = paidOrderIdsFromPayments.has(o.id);
        const isOrderPaidKnown =
          Boolean(paidOv) ||
          paidFromPayment ||
          isAsaasChargePaid(o.asaasChargeStatus) ||
          o.resellerShareReleaseStatus === 'held' ||
          o.resellerShareReleaseStatus === 'released_on_receipt' ||
          o.resellerShareReleaseStatus === 'released_on_delivery' ||
          o.status === 'logistics_sent' ||
          o.status === 'dispatched' ||
          o.status === 'completed';

        if (
          ov &&
          !(o.status === 'cancelled' && o.stockRestored) &&
          !isOrderPaidKnown
        ) {
          return {
            ...o,
            status: 'cancelled' as const,
            stockRestored: true,
            cancelledAtMs: ov.cancelledAtMs || o.cancelledAtMs || Date.now(),
            cancelReason: ov.cancelReason || o.cancelReason,
            asaasChargeStatus: ov.asaasChargeStatus || o.asaasChargeStatus || 'CANCELLED',
            subOrders: o.subOrders.map((s) => ({ ...s, status: 'cancelled' as const })),
          };
        }
        let nextOrder = o;
        if (
          (paidOv || paidFromPayment) &&
          o.status !== 'cancelled' &&
          !isAsaasChargePaid(o.asaasChargeStatus)
        ) {
          nextOrder = {
            ...nextOrder,
            asaasChargeId: paidOv?.chargeId || nextOrder.asaasChargeId,
            asaasChargeStatus: paidOv?.asaasStatus || 'CONFIRMED',
          };
        }
        const delOv = localDeliveryOrders[o.id];
        if (delOv && o.status !== 'cancelled') {
          const shouldApplyCustomer =
            Boolean(delOv.deliveryAddress?.trim()) &&
            (!nextOrder.deliveryAddress?.trim() ||
              !nextOrder.volumeMarkingNote?.trim() ||
              (delOv.deliveryAddressSubmittedAtMs || 0) >
                (nextOrder.deliveryAddressSubmittedAtMs || 0));
          const shouldApplyFactory =
            Boolean(delOv.factoryDeliveryAddress?.trim()) &&
            (!nextOrder.factoryDeliveryAddress?.trim() ||
              !nextOrder.factoryVolumeMarkingNote?.trim() ||
              (delOv.factoryDeliverySubmittedAtMs || 0) >
                (nextOrder.factoryDeliverySubmittedAtMs || 0));
          const shouldApplyFactoryProof =
            Boolean(delOv.factoryShippingReceiptUrl?.trim()) &&
            (!nextOrder.factoryShippingReceiptUrl?.trim() ||
              (delOv.factoryShippingDispatchedAtMs || 0) >
                (nextOrder.factoryShippingDispatchedAtMs || 0));
          const shouldApplyCustomerProof =
            (Boolean(delOv.shippingReceiptUrl?.trim()) &&
              (!nextOrder.shippingReceiptUrl?.trim() ||
                (delOv.shippingDispatchedAtMs || 0) >
                  (nextOrder.shippingDispatchedAtMs || 0))) ||
            (Boolean(delOv.customerDispatched) &&
              nextOrder.status !== 'dispatched' &&
              nextOrder.status !== 'completed');
          const shouldApplyCompletion =
            Boolean(delOv.customerCompleted) && nextOrder.status !== 'completed';

          if (
            shouldApplyCustomer ||
            shouldApplyFactory ||
            shouldApplyFactoryProof ||
            shouldApplyCustomerProof ||
            shouldApplyCompletion
          ) {
            nextOrder = {
              ...nextOrder,
              ...(shouldApplyCustomer
                ? {
                    deliveryAddress: delOv.deliveryAddress,
                    volumeMarkingNote: delOv.volumeMarkingNote,
                    deliveryAddressSubmittedAtMs: delOv.deliveryAddressSubmittedAtMs,
                  }
                : {}),
              ...(shouldApplyFactory
                ? {
                    factoryDeliveryMode: delOv.factoryDeliveryMode,
                    factoryDeliveryAddress: delOv.factoryDeliveryAddress,
                    factoryVolumeMarkingNote: delOv.factoryVolumeMarkingNote,
                    factoryDeliverySubmittedAtMs: delOv.factoryDeliverySubmittedAtMs,
                  }
                : {}),
              ...(shouldApplyFactoryProof
                ? {
                    factoryShippingReceiptNote: delOv.factoryShippingReceiptNote,
                    factoryShippingReceiptUrl: delOv.factoryShippingReceiptUrl,
                    factoryShippingDispatchedAtMs: delOv.factoryShippingDispatchedAtMs,
                  }
                : {}),
              ...(shouldApplyCustomerProof
                ? {
                    ...(delOv.shippingReceiptNote
                      ? { shippingReceiptNote: delOv.shippingReceiptNote }
                      : {}),
                    ...(delOv.shippingReceiptUrl
                      ? { shippingReceiptUrl: delOv.shippingReceiptUrl }
                      : {}),
                    ...(delOv.shippingDispatchedAtMs
                      ? { shippingDispatchedAtMs: delOv.shippingDispatchedAtMs }
                      : {}),
                    ...(delOv.customerDispatched &&
                    nextOrder.status !== 'dispatched' &&
                    nextOrder.status !== 'completed'
                      ? { status: 'dispatched' as const }
                      : {}),
                  }
                : {}),
              ...(shouldApplyCompletion
                ? {
                    status: 'completed' as const,
                    ...(delOv.resellerShareReleaseStatus
                      ? {
                          resellerShareReleaseStatus:
                            delOv.resellerShareReleaseStatus as MixedOrder['resellerShareReleaseStatus'],
                        }
                      : {}),
                    ...(delOv.resellerShareReleasedAtMs
                      ? { resellerShareReleasedAtMs: delOv.resellerShareReleasedAtMs }
                      : {}),
                    ...(delOv.resellerShareReleasedByUid
                      ? { resellerShareReleasedByUid: delOv.resellerShareReleasedByUid }
                      : {}),
                    subOrders: nextOrder.subOrders.map((s) =>
                      s.status === 'cancelled' ? s : { ...s, status: 'completed' as const }
                    ),
                  }
                : {}),
            };
          }
        }

        // Enforce strict client-side address & proof isolation:
        // 1) A partner advertiser who is neither buyer nor reseller never sees customer address
        //    (and in reseller_address mode never sees customer-leg receipt).
        if (
          uid &&
          nextOrder.factoryIds.includes(uid) &&
          nextOrder.resellerId !== uid &&
          nextOrder.buyerId !== uid
        ) {
          nextOrder = {
            ...nextOrder,
            deliveryAddress: undefined,
            volumeMarkingNote: undefined,
            deliveryAddressSubmittedAtMs: undefined,
            ...(nextOrder.factoryDeliveryMode !== 'customer_address'
              ? {
                  shippingReceiptNote: undefined,
                  shippingReceiptUrl: undefined,
                  shippingDispatchedAtMs: undefined,
                }
              : {}),
          };
        }

        // 2) When reseller chose an address different from the customer's address, the final buyer
        //    never sees the advertiser->reseller shipping proof until the reseller dispatches leg 2.
        const orderHasPartnerFactory = nextOrder.factoryIds.some(
          (fid) => fid && fid !== nextOrder.resellerId
        );
        if (
          uid &&
          nextOrder.buyerId === uid &&
          nextOrder.resellerId !== uid &&
          orderHasPartnerFactory &&
          nextOrder.factoryDeliveryMode !== 'customer_address'
        ) {
          const customerLegDone =
            nextOrder.status === 'dispatched' || nextOrder.status === 'completed';
          nextOrder = {
            ...nextOrder,
            factoryShippingReceiptNote: undefined,
            factoryShippingReceiptUrl: undefined,
            factoryShippingDispatchedAtMs: undefined,
            subOrders: nextOrder.subOrders.map((sub) => ({
              ...sub,
              receiptNote: undefined,
              receiptUrl: undefined,
              receiptAttached: false,
              status:
                sub.status === 'dispatched' && !customerLegDone
                  ? ('logistics_sent' as const)
                  : sub.status,
            })),
          };
        }

        if (
          nextOrder.status !== 'cancelled' &&
          nextOrder.status !== 'completed' &&
          nextOrder.status !== 'dispatched' &&
          Boolean(nextOrder.shippingReceiptUrl?.trim() || nextOrder.shippingDispatchedAtMs)
        ) {
          nextOrder = {
            ...nextOrder,
            status: 'dispatched' as const,
          };
        }

        return nextOrder;
      })
      .filter(
        (o) =>
          !deletedOrderIds.has(o.id) &&
          !expiredCancelledOrderIds.has(o.id) &&
          !isCancelledOrderExpired24h(o, retentionClockMs)
      );
  }, [
    orders,
    olderOrders,
    payments,
    localCancelledOrders,
    localPaidOrders,
    localDeliveryOrders,
    profile?.uid,
    deletedOrderIds,
    expiredCancelledOrderIds,
    retentionClockMs,
  ]);

  const effectivePayments = useMemo(() => {
    const orderById = new Map(effectiveOrders.map((o) => [o.id, o]));
    const paidOrderIds = new Set<string>(Object.keys(localPaidOrders));
    for (const o of effectiveOrders) {
      if (o.status !== 'cancelled' && isOrderPaid(o)) {
        paidOrderIds.add(o.id);
      }
    }
    for (const p of payments) {
      if (p.status === 'Quitado' || isAsaasChargePaid(p.asaasChargeStatus)) {
        paidOrderIds.add(p.orderId);
      }
    }

    return payments
      .filter(
        (p) =>
          p.status === 'Quitado' ||
          (!deletedOrderIds.has(p.orderId) && !expiredCancelledOrderIds.has(p.orderId))
      )
      .map((p) => {
        const ov = localCancelledOrders[p.orderId];
        const isPaid = paidOrderIds.has(p.orderId);
        if (ov && p.status !== 'Cancelado' && !isPaid) {
          return {
            ...p,
            status: 'Cancelado' as const,
            asaasChargeStatus: ov.asaasChargeStatus || p.asaasChargeStatus || 'CANCELLED',
          };
        }
        const paidOv = localPaidOrders[p.orderId];
        const linkedOrder = orderById.get(p.orderId);
        if (isPaid && p.status !== 'Cancelado') {
          const nextMethod =
            p.method === 'Notinha' &&
            (linkedOrder?.paymentMethod === 'pix' ||
              linkedOrder?.paymentMethod === 'credit_card' ||
              Boolean(paidOv) ||
              Boolean(linkedOrder?.asaasChargeId))
              ? linkedOrder?.paymentMethod === 'credit_card'
                ? ('Cartão' as const)
                : ('À vista' as const)
              : p.method;
          if (p.status !== 'Quitado' || nextMethod !== p.method || paidOv) {
            return {
              ...p,
              status: 'Quitado' as const,
              method: nextMethod,
              asaasChargeId: paidOv?.chargeId || linkedOrder?.asaasChargeId || p.asaasChargeId,
              asaasChargeStatus:
                paidOv?.asaasStatus ||
                linkedOrder?.asaasChargeStatus ||
                p.asaasChargeStatus ||
                'CONFIRMED',
            };
          }
        }
        return p;
      });
  }, [
    payments,
    effectiveOrders,
    localCancelledOrders,
    localPaidOrders,
    deletedOrderIds,
    expiredCancelledOrderIds,
  ]);

  const effectiveAdminOrders = useMemo(() => {
    const paidFromAdminPayments = new Set<string>();
    for (const p of adminPayments) {
      if (p.status === 'Quitado' || isAsaasChargePaid(p.asaasChargeStatus)) {
        paidFromAdminPayments.add(p.orderId);
      }
    }
    for (const p of payments) {
      if (p.status === 'Quitado' || isAsaasChargePaid(p.asaasChargeStatus)) {
        paidFromAdminPayments.add(p.orderId);
      }
    }

    return adminOrders
      .map((o) => {
        const ov = localCancelledOrders[o.id];
        const paidOv = localPaidOrders[o.id];
        const paidFromPayment = paidFromAdminPayments.has(o.id);
        const isOrderPaidKnown =
          Boolean(paidOv) ||
          paidFromPayment ||
          isAsaasChargePaid(o.asaasChargeStatus) ||
          o.resellerShareReleaseStatus === 'held' ||
          o.resellerShareReleaseStatus === 'released_on_receipt' ||
          o.resellerShareReleaseStatus === 'released_on_delivery' ||
          o.status === 'logistics_sent' ||
          o.status === 'dispatched' ||
          o.status === 'completed';

        if (
          ov &&
          !(o.status === 'cancelled' && o.stockRestored) &&
          !isOrderPaidKnown
        ) {
          return {
            ...o,
            status: 'cancelled' as const,
            stockRestored: true,
            cancelledAtMs: ov.cancelledAtMs || o.cancelledAtMs || Date.now(),
            cancelReason: ov.cancelReason || o.cancelReason,
            asaasChargeStatus: ov.asaasChargeStatus || o.asaasChargeStatus || 'CANCELLED',
            subOrders: o.subOrders.map((s) => ({ ...s, status: 'cancelled' as const })),
          };
        }

        let nextOrder = o;
        if (
          (paidOv || paidFromPayment) &&
          nextOrder.status !== 'cancelled' &&
          !isAsaasChargePaid(nextOrder.asaasChargeStatus)
        ) {
          nextOrder = {
            ...nextOrder,
            asaasChargeId: paidOv?.chargeId || nextOrder.asaasChargeId,
            asaasChargeStatus: paidOv?.asaasStatus || 'CONFIRMED',
          };
        }

        const delOv = localDeliveryOrders[o.id];
        if (delOv && nextOrder.status !== 'cancelled') {
          const shouldApplyCustomer =
            Boolean(delOv.deliveryAddress?.trim()) &&
            (!nextOrder.deliveryAddress?.trim() ||
              !nextOrder.volumeMarkingNote?.trim() ||
              (delOv.deliveryAddressSubmittedAtMs || 0) >
                (nextOrder.deliveryAddressSubmittedAtMs || 0));
          const shouldApplyFactory =
            Boolean(delOv.factoryDeliveryAddress?.trim()) &&
            (!nextOrder.factoryDeliveryAddress?.trim() ||
              !nextOrder.factoryVolumeMarkingNote?.trim() ||
              (delOv.factoryDeliverySubmittedAtMs || 0) >
                (nextOrder.factoryDeliverySubmittedAtMs || 0));
          const shouldApplyFactoryProof =
            Boolean(delOv.factoryShippingReceiptUrl?.trim()) &&
            (!nextOrder.factoryShippingReceiptUrl?.trim() ||
              (delOv.factoryShippingDispatchedAtMs || 0) >
                (nextOrder.factoryShippingDispatchedAtMs || 0));
          const shouldApplyCustomerProof =
            (Boolean(delOv.shippingReceiptUrl?.trim()) &&
              (!nextOrder.shippingReceiptUrl?.trim() ||
                (delOv.shippingDispatchedAtMs || 0) >
                  (nextOrder.shippingDispatchedAtMs || 0))) ||
            (Boolean(delOv.customerDispatched) &&
              nextOrder.status !== 'dispatched' &&
              nextOrder.status !== 'completed');
          const shouldApplyCompletion =
            Boolean(delOv.customerCompleted) && nextOrder.status !== 'completed';

          if (
            shouldApplyCustomer ||
            shouldApplyFactory ||
            shouldApplyFactoryProof ||
            shouldApplyCustomerProof ||
            shouldApplyCompletion
          ) {
            nextOrder = {
              ...nextOrder,
              ...(shouldApplyCustomer
                ? {
                    deliveryAddress: delOv.deliveryAddress,
                    volumeMarkingNote: delOv.volumeMarkingNote,
                    deliveryAddressSubmittedAtMs: delOv.deliveryAddressSubmittedAtMs,
                  }
                : {}),
              ...(shouldApplyFactory
                ? {
                    factoryDeliveryMode: delOv.factoryDeliveryMode,
                    factoryDeliveryAddress: delOv.factoryDeliveryAddress,
                    factoryVolumeMarkingNote: delOv.factoryVolumeMarkingNote,
                    factoryDeliverySubmittedAtMs: delOv.factoryDeliverySubmittedAtMs,
                  }
                : {}),
              ...(shouldApplyFactoryProof
                ? {
                    factoryShippingReceiptNote: delOv.factoryShippingReceiptNote,
                    factoryShippingReceiptUrl: delOv.factoryShippingReceiptUrl,
                    factoryShippingDispatchedAtMs: delOv.factoryShippingDispatchedAtMs,
                  }
                : {}),
              ...(shouldApplyCustomerProof
                ? {
                    ...(delOv.shippingReceiptNote
                      ? { shippingReceiptNote: delOv.shippingReceiptNote }
                      : {}),
                    ...(delOv.shippingReceiptUrl
                      ? { shippingReceiptUrl: delOv.shippingReceiptUrl }
                      : {}),
                    ...(delOv.shippingDispatchedAtMs
                      ? { shippingDispatchedAtMs: delOv.shippingDispatchedAtMs }
                      : {}),
                    ...(delOv.customerDispatched &&
                    nextOrder.status !== 'dispatched' &&
                    nextOrder.status !== 'completed'
                      ? { status: 'dispatched' as const }
                      : {}),
                  }
                : {}),
              ...(shouldApplyCompletion
                ? {
                    status: 'completed' as const,
                    ...(delOv.resellerShareReleaseStatus
                      ? {
                          resellerShareReleaseStatus:
                            delOv.resellerShareReleaseStatus as MixedOrder['resellerShareReleaseStatus'],
                        }
                      : {}),
                    ...(delOv.resellerShareReleasedAtMs
                      ? { resellerShareReleasedAtMs: delOv.resellerShareReleasedAtMs }
                      : {}),
                    ...(delOv.resellerShareReleasedByUid
                      ? { resellerShareReleasedByUid: delOv.resellerShareReleasedByUid }
                      : {}),
                    subOrders: nextOrder.subOrders.map((s) =>
                      s.status === 'cancelled' ? s : { ...s, status: 'completed' as const }
                    ),
                  }
                : {}),
            };
          }
        }

        const hasDispatchedEvidence =
          Boolean(nextOrder.shippingReceiptUrl?.trim() || nextOrder.shippingDispatchedAtMs) ||
          Boolean(
            nextOrder.factoryShippingReceiptUrl?.trim() ||
              nextOrder.factoryShippingDispatchedAtMs
          ) ||
          nextOrder.subOrders.some(
            (s) => s.status === 'dispatched' || s.receiptAttached || Boolean(s.receiptUrl?.trim())
          );

        if (
          nextOrder.status !== 'cancelled' &&
          nextOrder.status !== 'completed' &&
          nextOrder.status !== 'dispatched' &&
          hasDispatchedEvidence
        ) {
          nextOrder = {
            ...nextOrder,
            status: 'dispatched' as const,
          };
        }

        return nextOrder;
      })
      .filter(
        (o) =>
          !deletedOrderIds.has(o.id) &&
          !expiredCancelledOrderIds.has(o.id) &&
          !isCancelledOrderExpired24h(o, retentionClockMs)
      );
  }, [
    adminOrders,
    adminPayments,
    payments,
    localCancelledOrders,
    localPaidOrders,
    localDeliveryOrders,
    deletedOrderIds,
    expiredCancelledOrderIds,
    retentionClockMs,
  ]);

  const effectiveAdminPayments = useMemo(() => {
    const adminOrderById = new Map(effectiveAdminOrders.map((o) => [o.id, o]));
    const paidOrderIds = new Set<string>(Object.keys(localPaidOrders));
    for (const o of effectiveAdminOrders) {
      if (o.status !== 'cancelled' && isOrderPaid(o)) {
        paidOrderIds.add(o.id);
      }
    }
    for (const p of adminPayments) {
      if (p.status === 'Quitado' || isAsaasChargePaid(p.asaasChargeStatus)) {
        paidOrderIds.add(p.orderId);
      }
    }

    return adminPayments
      .filter(
        (p) =>
          p.status === 'Quitado' ||
          (!deletedOrderIds.has(p.orderId) && !expiredCancelledOrderIds.has(p.orderId))
      )
      .map((p) => {
        const ov = localCancelledOrders[p.orderId];
        const isPaid = paidOrderIds.has(p.orderId);
        if (ov && p.status !== 'Cancelado' && !isPaid) {
          return {
            ...p,
            status: 'Cancelado' as const,
            asaasChargeStatus: ov.asaasChargeStatus || p.asaasChargeStatus || 'CANCELLED',
          };
        }
        const paidOv = localPaidOrders[p.orderId];
        const linkedOrder = adminOrderById.get(p.orderId);
        if (isPaid && p.status !== 'Cancelado') {
          const nextMethod =
            p.method === 'Notinha' &&
            (linkedOrder?.paymentMethod === 'pix' ||
              linkedOrder?.paymentMethod === 'credit_card' ||
              Boolean(paidOv) ||
              Boolean(linkedOrder?.asaasChargeId))
              ? linkedOrder?.paymentMethod === 'credit_card'
                ? ('Cartão' as const)
                : ('À vista' as const)
              : p.method;
          if (p.status !== 'Quitado' || nextMethod !== p.method || paidOv) {
            return {
              ...p,
              status: 'Quitado' as const,
              method: nextMethod,
              asaasChargeId: paidOv?.chargeId || linkedOrder?.asaasChargeId || p.asaasChargeId,
              asaasChargeStatus:
                paidOv?.asaasStatus ||
                linkedOrder?.asaasChargeStatus ||
                p.asaasChargeStatus ||
                'CONFIRMED',
            };
          }
        }
        return p;
      });
  }, [
    adminPayments,
    effectiveAdminOrders,
    localCancelledOrders,
    localPaidOrders,
    deletedOrderIds,
    expiredCancelledOrderIds,
  ]);

  // Automatic 24-hour hard-delete sweep for cancelled (unpaid) orders:
  // Permanently removes every trace across Firestore (orders, sub_orders, payments, chat messages),
  // server Asaas ledger, local IndexedDB chat store, and browser caches.
  const purgedCancelledOrdersRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const uid = profile?.uid;
    if (!uid || ordersLiveSyncedUid !== uid || paidOverridesReadyUid !== uid) return;

    const candidatesMap = new Map<string, MixedOrder>();
    for (const o of orders) candidatesMap.set(o.id, o);
    for (const o of olderOrders) {
      if (!candidatesMap.has(o.id)) candidatesMap.set(o.id, o);
    }
    for (const o of adminOrders) {
      if (!candidatesMap.has(o.id)) candidatesMap.set(o.id, o);
    }

    const toPurge: MixedOrder[] = [];
    for (const o of candidatesMap.values()) {
      if (purgedCancelledOrdersRef.current.has(o.id)) continue;
      if (localPaidOrders[o.id]) continue;
      if (isCancelledOrderExpired24h(o, retentionClockMs)) {
        toPurge.push(o);
      }
    }

    const staleLocalOverrides: CancelledOrderOverride[] = [];
    for (const [oid, ov] of Object.entries(localCancelledOrders)) {
      if (candidatesMap.has(oid) || localPaidOrders[oid]) continue;
      if (
        typeof ov?.cancelledAtMs === 'number' &&
        ov.cancelledAtMs > 0 &&
        retentionClockMs - ov.cancelledAtMs >= CANCELLED_ORDER_RETENTION_MS
      ) {
        staleLocalOverrides.push(ov);
      }
    }

    if (toPurge.length === 0 && staleLocalOverrides.length === 0) return;

    const cancelledStorageKey = `chatfi_cancelled_orders_v1_${uid}`;
    const deliveryStorageKey = `chatfi_delivery_orders_v1_${uid}`;

    if (staleLocalOverrides.length > 0) {
      const staleIds = staleLocalOverrides.map((ov) => ov.orderId);
      const staleCodes = staleLocalOverrides
        .map((ov) => ov.orderCode)
        .filter((c): c is string => Boolean(c));
      setLocalCancelledOrders((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const oid of staleIds) {
          if (next[oid]) {
            delete next[oid];
            changed = true;
          }
        }
        if (changed) {
          try {
            if (Object.keys(next).length === 0) {
              localStorage.removeItem(cancelledStorageKey);
            } else {
              localStorage.setItem(cancelledStorageKey, JSON.stringify(next));
            }
          } catch {
            // ignore storage errors
          }
        }
        return changed ? next : prev;
      });
      void purgeLocalMessagesByOrderIds(uid, staleIds, staleCodes).catch(() => {});
      for (const oid of staleIds) {
        void purgeCancelledOrderOnServer(oid).catch(() => {});
      }
    }

    for (const order of toPurge) {
      purgedCancelledOrdersRef.current.add(order.id);
      void (async () => {
        try {
          await Promise.allSettled([
            purgeExpiredCancelledOrderInFirestore({ order, myUid: uid }),
            purgeCancelledOrderOnServer(order.id),
            purgeLocalMessagesByOrderIds(
              uid,
              [order.id],
              order.orderCode ? [order.orderCode] : []
            ),
          ]);
        } finally {
          setDeletedOrderIds((prev) => {
            if (prev.has(order.id)) return prev;
            const next = new Set(prev);
            next.add(order.id);
            return next;
          });
          setOrders((prev) => {
            const next = prev.filter((item) => item.id !== order.id);
            if (next.length !== prev.length) {
              if (next.length === 0) {
                void clearCachedOrdersSnapshot(uid);
              } else {
                void writeCachedOrdersSnapshot(uid, next);
              }
            }
            return next.length === prev.length ? prev : next;
          });
          setOlderOrders((prev) => {
            const next = prev.filter((item) => item.id !== order.id);
            return next.length === prev.length ? prev : next;
          });
          setAdminOrders((prev) => {
            const next = prev.filter((item) => item.id !== order.id);
            return next.length === prev.length ? prev : next;
          });
          setPayments((prev) => {
            const next = prev.filter(
              (p) => p.status === 'Quitado' || p.orderId !== order.id
            );
            return next.length === prev.length ? prev : next;
          });
          setAdminPayments((prev) => {
            const next = prev.filter(
              (p) => p.status === 'Quitado' || p.orderId !== order.id
            );
            return next.length === prev.length ? prev : next;
          });
          setActiveMessages((prev) => {
            const next = prev.filter((m) => m.orderId !== order.id);
            return next.length === prev.length ? prev : next;
          });
          setOlderChatMessages((prev) => {
            const next = prev.filter((m) => m.orderId !== order.id);
            return next.length === prev.length ? prev : next;
          });
          for (const [cid, list] of chatMessagesCacheRef.current.entries()) {
            const filtered = list.filter((m) => m.orderId !== order.id);
            if (filtered.length !== list.length) {
              chatMessagesCacheRef.current.set(cid, filtered);
            }
          }
          setLocalCancelledOrders((prev) => {
            if (!prev[order.id]) return prev;
            const next = { ...prev };
            delete next[order.id];
            try {
              if (Object.keys(next).length === 0) {
                localStorage.removeItem(cancelledStorageKey);
              } else {
                localStorage.setItem(cancelledStorageKey, JSON.stringify(next));
              }
            } catch {
              // ignore storage errors
            }
            return next;
          });
          setLocalDeliveryOrders((prev) => {
            if (!prev[order.id]) return prev;
            const next = { ...prev };
            delete next[order.id];
            try {
              if (Object.keys(next).length === 0) {
                localStorage.removeItem(deliveryStorageKey);
              } else {
                localStorage.setItem(deliveryStorageKey, JSON.stringify(next));
              }
            } catch {
              // ignore storage errors
            }
            return next;
          });
        }
      })();
    }
  }, [
    profile?.uid,
    ordersLiveSyncedUid,
    paidOverridesReadyUid,
    orders,
    olderOrders,
    adminOrders,
    localCancelledOrders,
    localPaidOrders,
    retentionClockMs,
  ]);

  // Also hard-delete orphaned chat messages linked to cancelled orders that were already purged by another participant
  const purgedOrphanChatOrderIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const uid = profile?.uid;
    if (!uid || !activeChatLoadedId) return;
    if (deletedOrderIds.size === 0 && expiredCancelledOrderIds.size === 0) return;

    const orphanOrderIds = new Set<string>();
    const orphanOrderCodes = new Set<string>();
    const scanMessages = (list: ChatMessage[]) => {
      for (const m of list) {
        if (!m.orderId) continue;
        if (!deletedOrderIds.has(m.orderId) && !expiredCancelledOrderIds.has(m.orderId)) {
          continue;
        }
        const dedupKey = `${activeChatLoadedId}::${m.orderId}`;
        if (purgedOrphanChatOrderIdsRef.current.has(dedupKey)) continue;
        purgedOrphanChatOrderIdsRef.current.add(dedupKey);
        orphanOrderIds.add(m.orderId);
        if (m.orderCode) orphanOrderCodes.add(m.orderCode);
      }
    };
    scanMessages(activeMessages);
    if (localActiveChatId === activeChatLoadedId) {
      scanMessages(localActiveMessages);
    }

    if (orphanOrderIds.size === 0) return;
    const idsList = Array.from(orphanOrderIds);
    const codesList = Array.from(orphanOrderCodes);
    void Promise.allSettled([
      deleteOrphanCancelledOrderChatMessages({
        chatId: activeChatLoadedId,
        myUid: uid,
        orderIds: idsList,
      }),
      purgeLocalMessagesByOrderIds(uid, idsList, codesList),
    ]);
  }, [
    profile?.uid,
    activeChatLoadedId,
    activeMessages,
    localActiveChatId,
    localActiveMessages,
    deletedOrderIds,
    expiredCancelledOrderIds,
  ]);

  // 3a. Ensure every logged-in user (including accounts created earlier) is findable by name or Virtual Line
  const syncedDirectoryKeyRef = useRef<string>('');
  useEffect(() => {
    if (!profile?.uid || !profile.name.trim() || deviceAuthState !== 'authorized') return;
    const syncKey = `${profile.uid}|${profile.name}|${profile.virtualLine || ''}|${profile.statusMessage}|${profile.showOnlineStatus}|${profile.showLastSeen}|${profile.hasStorefront}|${profile.storefrontName}|${profile.avatarUrl ? profile.avatarUrl.length : 0}`;
    if (syncedDirectoryKeyRef.current === syncKey) return;
    syncedDirectoryKeyRef.current = syncKey;
    void syncPublicDirectoryEntry(profile).catch(() => {});
  }, [profile, deviceAuthState]);

  // 3a-ii. WhatsApp-style real-time presence heartbeat ("online" / "visto por último às HH:mm")
  // Writes only to `public_directory/{uid}` so the local session stays 100% calm and never flickers.
  const showOnlineSetting = profile?.showOnlineStatus !== false;
  const showLastSeenSetting = profile?.showLastSeen !== false;
  useEffect(() => {
    if (!authUid || !profileUid || deviceAuthState !== 'authorized' || !isOnline) {
      return undefined;
    }
    let lastPublishedAtMs = 0;
    let lastPublishedOnline: boolean | null = null;
    const publish = (onlineNow: boolean, force = false) => {
      const now = Date.now();
      // Avoid redundant writes on rapid focus/visibility flips while always allowing offline transition
      if (
        !force &&
        lastPublishedOnline === onlineNow &&
        now - lastPublishedAtMs < 60_000
      ) {
        return;
      }
      lastPublishedOnline = onlineNow;
      lastPublishedAtMs = now;
      void updateUserPresenceHeartbeat(authUid, {
        isOnline: onlineNow,
        showOnlineStatus: showOnlineSetting,
        showLastSeen: showLastSeenSetting,
      });
    };

    const isVisible =
      typeof document === 'undefined' || document.visibilityState === 'visible';
    publish(isVisible, true);

    // Low-frequency heartbeat (every 5 minutes) to preserve Firestore daily write quota
    const intervalId =
      showOnlineSetting || showLastSeenSetting
        ? window.setInterval(() => {
            if (document.visibilityState === 'visible') {
              publish(true, true);
            }
          }, 300_000)
        : null;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        publish(true);
      } else {
        publish(false);
      }
    };

    const handlePageHide = () => {
      publish(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      if (intervalId !== null) window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [authUid, profileUid, deviceAuthState, isOnline, showOnlineSetting, showLastSeenSetting]);

  // 3b. Automatically re-check saved contacts that weren't on ChatFi yet (only on Contacts tab, throttled every 12h)
  const autoResyncedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!profile?.uid || activeTab !== 'contacts' || contacts.length === 0) return;
    if (autoResyncedUidRef.current === profile.uid) return;
    const pending = contacts.filter((c) => !c.onZapei);
    autoResyncedUidRef.current = profile.uid;
    if (pending.length === 0) return;
    const storageKey = `chatfi_contacts_resync_at_v1_${profile.uid}`;
    try {
      const lastRun = Number(localStorage.getItem(storageKey) || '0');
      if (lastRun > 0 && Date.now() - lastRun < 12 * 60 * 60 * 1000) return;
      localStorage.setItem(storageKey, String(Date.now()));
    } catch {
      // ignore storage errors
    }
    void resyncAllPhonebookContacts(profile.uid, pending).catch(() => {});
  }, [profile?.uid, activeTab, contacts]);

  // 4. Subscribe to live messages of the selected chat peer (35 recent + older on demand) + live presence of that 1 peer
  useEffect(() => {
    if (!authUser || !selectedPeer) {
      setActiveMessages([]);
      setOlderChatMessages([]);
      setOlderChatLoadedId(null);
      setActiveChatHasMore(false);
      setActiveChatOldestMs(null);
      setLocalActiveMessages([]);
      setLocalActiveChatId(null);
      setActiveChatLoadedId(null);
      seenActiveMsgIdsRef.current.clear();
      activeChatHydratedRef.current = false;
      activeChatOpenedAtRef.current = 0;
      return undefined;
    }
    const chatId = getDeterministicChatId(authUser.uid, selectedPeer.uid);
    const peerUid = selectedPeer.uid;
    const peerName = selectedPeer.name;
    const cachedCloud = chatMessagesCacheRef.current.get(chatId);
    const cachedLocal = getCachedLocalChatMessagesSync(authUser.uid, chatId);
    const buildMsgListSig = (list: ChatMessage[]) =>
      list
        .map(
          (m) =>
            `${m.id}|${m.createdAtMs || 0}|${m.deliveryStatus || ''}|${m.mediaDelivered ? 1 : 0}|${m.deletedForAll ? 1 : 0}|${m.orderStatusLabel || ''}|${m.text || ''}`
        )
        .join('~');

    // Seed immediately from in-memory caches so opening a chat renders once cleanly on frame 1
    // without wiping local history and re-inserting it milliseconds later.
    setActiveMessages(cachedCloud || []);
    setOlderChatMessages([]);
    setOlderChatLoadedId(null);
    setActiveChatHasMore(false);
    setActiveChatOldestMs(null);
    setLocalActiveMessages(cachedLocal);
    setLocalActiveChatId(cachedLocal.length > 0 ? chatId : null);
    setActiveChatLoadedId(cachedCloud ? chatId : null);
    seenActiveMsgIdsRef.current.clear();
    activeChatHydratedRef.current = false;
    activeChatOpenedAtRef.current = Date.now();

    let hasEmittedCloud = Boolean(cachedCloud);
    let lastCloudSig = cachedCloud ? buildMsgListSig(cachedCloud) : '';
    let lastLocalSig = cachedLocal.length > 0 ? buildMsgListSig(cachedLocal) : '';
    let cancelled = false;
    const unsubFirestore = subscribeChatMessages(
      chatId,
      authUser.uid,
      (msgs, meta) => {
        if (cancelled) return;
        const nextSig = buildMsgListSig(msgs);
        chatMessagesCacheRef.current.set(chatId, msgs);
        setActiveChatLoadedId(chatId);
        if (olderChatLoadedIdRef.current !== chatId) {
          setActiveChatHasMore(Boolean(meta?.hasMore));
          setActiveChatOldestMs(meta?.oldestMs ?? null);
        }
        if (!hasEmittedCloud || nextSig !== lastCloudSig) {
          hasEmittedCloud = true;
          lastCloudSig = nextSig;
          setActiveMessages(msgs);
        }
        // Keep local IndexedDB store synced with cloud messages without emitting redundant loops
        if (msgs.length > 0) {
          void upsertLocalChatMessagesBatch(
            authUser.uid,
            msgs.map((m) => ({
              ownerUid: authUser.uid,
              message: m,
              createdAtMs: m.createdAtMs || Date.now(),
              otherUid: peerUid,
              otherName: peerName,
            }))
          ).catch(() => {});
        }
      },
      35
    );
    const unsubLocal = subscribeLocalChatMessages(authUser.uid, chatId, (localMsgs) => {
      if (cancelled) return;
      const nextLocalSig = buildMsgListSig(localMsgs);
      setLocalActiveChatId(chatId);
      if (nextLocalSig !== lastLocalSig) {
        lastLocalSig = nextLocalSig;
        setLocalActiveMessages(localMsgs);
      }
    });
    const unsubPeerDir =
      peerUid !== OFFICIAL_SUPPORT_UID
        ? subscribeSingleDirectoryUser(peerUid, (u) => {
            if (!cancelled && u) mergeDirectoryUsers([u]);
          })
        : () => {};
    return () => {
      cancelled = true;
      unsubFirestore();
      unsubLocal();
      unsubPeerDir();
    };
  }, [authUser, selectedPeer?.uid, mergeDirectoryUsers]);

  const handleLoadOlderChatMessages = useCallback(async () => {
    if (
      !authUser ||
      !selectedPeer ||
      loadingOlderChatMessages ||
      !activeChatHasMore ||
      !activeChatOldestMs
    ) {
      return;
    }
    const chatId = getDeterministicChatId(authUser.uid, selectedPeer.uid);
    setLoadingOlderChatMessages(true);
    try {
      const res = await fetchOlderChatMessages({
        chatId,
        uid: authUser.uid,
        beforeMs: activeChatOldestMs,
        pageSize: 35,
      });
      if (res.messages.length > 0) {
        setOlderChatMessages((prev) => {
          const base = olderChatLoadedIdRef.current === chatId ? prev : [];
          const map = new Map<string, ChatMessage>();
          for (const m of res.messages) map.set(m.id, m);
          for (const m of base) map.set(m.id, m);
          return Array.from(map.values()).sort(
            (a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)
          );
        });
        setOlderChatLoadedId(chatId);
        void upsertLocalChatMessagesBatch(
          authUser.uid,
          res.messages.map((m) => ({
            ownerUid: authUser.uid,
            message: m,
            createdAtMs: m.createdAtMs || Date.now(),
            otherUid: selectedPeer.uid,
            otherName: selectedPeer.name,
          }))
        ).catch(() => {});
      }
      setActiveChatHasMore(res.hasMore);
      if (res.oldestMs) setActiveChatOldestMs(res.oldestMs);
    } finally {
      setLoadingOlderChatMessages(false);
    }
  }, [
    authUser,
    selectedPeer,
    loadingOlderChatMessages,
    activeChatHasMore,
    activeChatOldestMs,
  ]);

  // 4-grp. Subscribe to live group details, members, messages (35 recent + older on demand), and polls when a group is open
  useEffect(() => {
    if (!authUser || !selectedGroupId) {
      setActiveGroup(null);
      setActiveGroupMembers([]);
      setActiveGroupMessages([]);
      setOlderGroupMessages([]);
      setOlderGroupLoadedId(null);
      setActiveGroupHasMore(false);
      setActiveGroupOldestMs(null);
      setActiveGroupLoadedId(null);
      setActiveGroupPollsById({});
      return undefined;
    }
    const groupId = selectedGroupId;
    const cachedGrp = groupMessagesCacheRef.current.get(groupId);
    setActiveGroupMessages(cachedGrp || []);
    setOlderGroupMessages([]);
    setOlderGroupLoadedId(null);
    setActiveGroupHasMore(false);
    setActiveGroupOldestMs(null);
    setActiveGroupLoadedId(cachedGrp ? groupId : null);
    setActiveGroupPollsById({});
    seenActiveMsgIdsRef.current.clear();
    activeChatHydratedRef.current = false;
    activeChatOpenedAtRef.current = Date.now();
    let hadGroup = false;
    let cancelled = false;
    const unsubDetails = subscribeGroupDetails(groupId, (grp) => {
      setActiveGroup(grp);
      if (grp) {
        hadGroup = true;
        if (!grp.memberIds.includes(authUser.uid)) {
          setSelectedGroupId(null);
          setShowGroupInfoModal(false);
          setLeaveGroupConfirmTarget(null);
          setDeleteGroupConfirmTarget(null);
          showToast('Você não participa mais deste grupo.');
        }
      } else if (hadGroup) {
        setSelectedGroupId(null);
        setShowGroupInfoModal(false);
        setLeaveGroupConfirmTarget(null);
        setDeleteGroupConfirmTarget(null);
        showToast('Este grupo foi excluído.');
      }
    });
    const unsubMembers = subscribeGroupMembers(groupId, setActiveGroupMembers);
    const unsubMsgs = subscribeGroupMessages(
      groupId,
      (msgs, meta) => {
        if (cancelled) return;
        groupMessagesCacheRef.current.set(groupId, msgs);
        setActiveGroupMessages(msgs);
        setActiveGroupLoadedId(groupId);
        if (olderGroupLoadedIdRef.current !== groupId) {
          setActiveGroupHasMore(Boolean(meta?.hasMore));
          setActiveGroupOldestMs(meta?.oldestMs ?? null);
        }
      },
      () => {
        showToast(
          'Atualize e publique o arquivo firestore.rules no Console do Firebase para liberar a leitura das mensagens do grupo.'
        );
      },
      35
    );
    const unsubPolls = subscribeGroupPolls(groupId, setActiveGroupPollsById);
    return () => {
      cancelled = true;
      unsubDetails();
      unsubMembers();
      unsubMsgs();
      unsubPolls();
    };
  }, [authUser, selectedGroupId, showToast]);

  const handleLoadOlderGroupMessages = useCallback(async () => {
    if (
      !authUser ||
      !selectedGroupId ||
      loadingOlderGroupMessages ||
      !activeGroupHasMore ||
      !activeGroupOldestMs
    ) {
      return;
    }
    const groupId = selectedGroupId;
    setLoadingOlderGroupMessages(true);
    try {
      const res = await fetchOlderGroupMessages({
        groupId,
        beforeMs: activeGroupOldestMs,
        pageSize: 35,
      });
      if (res.messages.length > 0) {
        setOlderGroupMessages((prev) => {
          const base = olderGroupLoadedIdRef.current === groupId ? prev : [];
          const map = new Map<string, ChatMessage>();
          for (const m of res.messages) map.set(m.id, m);
          for (const m of base) map.set(m.id, m);
          return Array.from(map.values()).sort(
            (a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)
          );
        });
        setOlderGroupLoadedId(groupId);
      }
      setActiveGroupHasMore(res.hasMore);
      if (res.oldestMs) setActiveGroupOldestMs(res.oldestMs);
    } finally {
      setLoadingOlderGroupMessages(false);
    }
  }, [
    authUser,
    selectedGroupId,
    loadingOlderGroupMessages,
    activeGroupHasMore,
    activeGroupOldestMs,
  ]);

  // 4a. Inform server & Service Worker when the user is actively viewing a specific conversation or group
  // so messages from that conversation never pop OS notifications while open on screen.
  const activeOpenPeerId =
    activeTab === 'chats' ? selectedGroupId || selectedPeer?.uid || null : null;
  const activeOpenPeerIdRef = useRef<string | null>(null);
  activeOpenPeerIdRef.current = activeOpenPeerId;

  useEffect(() => {
    if (!authUser) {
      void syncActiveChatPresence(null, null, false);
      return undefined;
    }

    const isActivelyFocused = () =>
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      (typeof document.hasFocus !== 'function' || document.hasFocus());

    const syncNow = (forceClear = false) => {
      const visible = !forceClear && isActivelyFocused();
      void syncActiveChatPresence(authUser, visible ? activeOpenPeerId : null, visible);
    };

    let heartbeatId: number | null = null;
    const stopHeartbeat = () => {
      if (heartbeatId !== null) {
        window.clearInterval(heartbeatId);
        heartbeatId = null;
      }
    };
    const startHeartbeat = () => {
      if (!activeOpenPeerId || heartbeatId !== null) return;
      if (!isActivelyFocused()) return;
      // 12s foreground heartbeat matches 22s server Apple-TTL so locking the phone never swallows alerts
      heartbeatId = window.setInterval(() => {
        if (isActivelyFocused()) {
          void syncActiveChatPresence(authUser, activeOpenPeerId, true);
        } else {
          stopHeartbeat();
          void syncActiveChatPresence(authUser, null, false);
        }
      }, 12_000);
    };

    syncNow(false);
    startHeartbeat();

    const handleVisibilityChange = () => {
      if (isActivelyFocused()) {
        syncNow(false);
        startHeartbeat();
      } else {
        stopHeartbeat();
        syncNow(true);
      }
    };
    const handleFocus = () => {
      if (isActivelyFocused()) {
        syncNow(false);
        startHeartbeat();
      }
    };
    const handleBlur = () => {
      stopHeartbeat();
      syncNow(true);
    };
    const handlePageHide = () => {
      stopHeartbeat();
      syncNow(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      stopHeartbeat();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      if (activeOpenPeerId) {
        void syncActiveChatPresence(authUser, null, false);
      }
    };
  }, [authUser, activeOpenPeerId]);

  // 4a-ii. Connect lightweight WebSocket client for zero-DB-cost typing / recording / presence masking
  useEffect(() => {
    const activeAuth =
      authUser && deviceAuthState === 'authorized' && isOnline ? authUser : null;
    startRealtimeClient(activeAuth);
    const unsubActivity = subscribePeerChatActivityMap(setPeerActivityMap);
    const unsubHidden = subscribeHiddenPresenceUids(setHiddenPresenceUids);
    return () => {
      unsubActivity();
      unsubHidden();
    };
  }, [authUser, deviceAuthState, isOnline]);

  useEffect(() => {
    if (!authUser || deviceAuthState !== 'authorized') return;
    const uidSet = new Set<string>();
    for (const c of chats) if (c.otherUid) uidSet.add(c.otherUid);
    for (const c of localThreads) if (c.otherUid) uidSet.add(c.otherUid);
    for (const ct of contacts) if (ct.matchedUid) uidSet.add(ct.matchedUid);
    for (const d of directoryUsers) if (d.uid) uidSet.add(d.uid);
    if (selectedPeer?.uid) uidSet.add(selectedPeer.uid);
    if (uidSet.size > 0) {
      setPresenceSubscribedPeers(Array.from(uidSet));
    }
  }, [authUser, deviceAuthState, chats, localThreads, contacts, directoryUsers, selectedPeer?.uid]);

  useEffect(() => {
    if (!authUser || deviceAuthState !== 'authorized') return;
    const isVisible =
      typeof document === 'undefined' || document.visibilityState === 'visible';
    updateLivePresenceState({
      isOnline: isVisible && isOnline,
      showOnlineStatus: showOnlineSetting,
      showLastSeen: showLastSeenSetting,
    });
  }, [authUser, deviceAuthState, isOnline, showOnlineSetting, showLastSeenSetting]);

  useEffect(() => {
    if (!authUser || deviceAuthState !== 'authorized') {
      updateActiveChatWs(null);
      return;
    }
    updateActiveChatWs(activeOpenPeerId);
  }, [authUser, deviceAuthState, activeOpenPeerId]);

  useEffect(() => {
    if (!authUser || deviceAuthState !== 'authorized' || !isOnline) return undefined;
    const peerUid =
      selectedPeer?.uid && selectedPeer.uid !== OFFICIAL_SUPPORT_UID ? selectedPeer.uid : null;

    let lastRefreshMs = 0;
    const refreshNow = (force = false) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastRefreshMs < 15_000) return;
      lastRefreshMs = now;
      refreshPresenceSubscriptions();
      if (peerUid) {
        void checkPeerReachability(peerUid, authUser, true);
      }
    };

    refreshNow(true);

    let intervalId: number | null = null;
    const stopPoll = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const startPoll = () => {
      if (!peerUid || intervalId !== null) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      // 60s foreground reachability check (paused completely while tab is hidden)
      intervalId = window.setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void checkPeerReachability(peerUid, authUser, true);
        } else {
          stopPoll();
        }
      }, 60_000);
    };

    startPoll();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshNow(false);
        startPoll();
      } else {
        stopPoll();
      }
    };
    const onFocus = () => refreshNow(false);

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopPoll();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [authUser, deviceAuthState, isOnline, selectedPeer?.uid]);

  // 4b. WhatsApp-style incoming text/audio/photo message chime & floating banner across ALL chats
  useEffect(() => {
    if (!profile) {
      seenChatSigRef.current.clear();
      chatsHydratedRef.current = false;
      return;
    }

    const isBootWindow = Date.now() - chatsSubStartedAtRef.current < 2500;
    if (!chatsHydratedRef.current) {
      for (const c of chats) {
        seenChatSigRef.current.set(c.id, `${c.lastSenderId || ''}|${c.lastMessage || ''}`);
      }
      if (chatsLiveSnapshotReceivedRef.current && (chats.length > 0 || !isBootWindow)) {
        chatsHydratedRef.current = true;
      }
      return;
    }

    const nowMs = Date.now();
    let newestIncoming: ChatThreadSummary | null = null;
    for (const c of chats) {
      const sig = `${c.lastSenderId || ''}|${c.lastMessage || ''}`;
      const prevSig = seenChatSigRef.current.get(c.id);
      seenChatSigRef.current.set(c.id, sig);

      const isBrandNewChatAfterBoot = prevSig === undefined && !isBootWindow;
      const isUpdatedExistingChat = prevSig !== undefined && prevSig !== sig;
      const isRecentMessage =
        c.updatedAtMs === 0 || nowMs - c.updatedAtMs < 120_000;

      if (
        (isBrandNewChatAfterBoot || isUpdatedExistingChat) &&
        isRecentMessage &&
        c.lastSenderId &&
        c.lastSenderId !== profile.uid &&
        c.lastMessage &&
        !chatPrefs.blockedUids.includes(c.otherUid)
      ) {
        if (!newestIncoming || c.updatedAtMs >= newestIncoming.updatedAtMs) {
          newestIncoming = c;
        }
      }
    }

    // Confirm delivery (2 blue ticks) for unblocked incoming threads received by this client
    const localBlockedSet = new Set(loadLocalChatPrefs(profile.uid).blockedUids);
    for (const c of chats) {
      if (
        c.lastSenderId &&
        c.lastSenderId !== profile.uid &&
        !chatPrefs.blockedUids.includes(c.otherUid) &&
        !localBlockedSet.has(c.otherUid)
      ) {
        const ackSig = `ack:${c.id}:${c.lastSenderId}:${c.updatedAtMs}:${c.lastMessage}`;
        if (seenChatSigRef.current.get(ackSig) !== '1') {
          seenChatSigRef.current.set(ackSig, '1');
          void confirmIncomingThreadMessagesDelivered(c.id, profile.uid, c.otherUid);
        }
      }
    }

    if (newestIncoming) {
      const isBlockedSender = chatPrefs.blockedUids.includes(newestIncoming.otherUid);
      const isMutedThread = chatPrefs.mutedChatIds.includes(newestIncoming.id);
      const isLockedThread = chatPrefs.lockedChatIds.includes(newestIncoming.id);

      const viewingSameChat =
        activeTab === 'chats' && selectedPeer?.uid === newestIncoming.otherUid;
      if (!viewingSameChat && !isBlockedSender) {
        updateChatPrefs((prev) =>
          prev.unreadChatIds.includes(newestIncoming!.id)
            ? prev
            : { ...prev, unreadChatIds: [...prev.unreadChatIds, newestIncoming!.id] }
        );
      }

      if (!isBlockedSender && !isMutedThread) {
        const chimeKey = `${newestIncoming.otherUid}|${newestIncoming.lastMessage}`;
        const alreadyChimed =
          lastIncomingChimeKeyRef.current.key === chimeKey &&
          nowMs - lastIncomingChimeKeyRef.current.at < 2000;

        if (!alreadyChimed) {
          lastIncomingChimeKeyRef.current = { key: chimeKey, at: nowMs };
          const lowerPreview = (newestIncoming.lastMessage || '').toLowerCase();
          const isIncomingAudio =
            lowerPreview.startsWith('mensagem de voz') ||
            lowerPreview.startsWith('áudio') ||
            lowerPreview.startsWith('audio') ||
            newestIncoming.lastMessage.startsWith('🎤');
          playMessageNotificationSound(isIncomingAudio ? 'audio' : 'text');
        }

        if (!viewingSameChat) {
          const contactMatch = contacts.find((ct) => ct.matchedUid === newestIncoming.otherUid);
          const dirMatch = directoryUsers.find((u) => u.uid === newestIncoming.otherUid);
          const rawSenderName = isLockedThread
            ? 'Conversa trancada'
            : contactMatch?.name || dirMatch?.displayName || newestIncoming.otherName || 'Nova mensagem';
          const senderName =
            rawSenderName
              .replace(/\b(?:from|de|via|no)\s+chatfi\b/gi, '')
              .replace(/^\s*chatfi\s*[:·—-]\s*/i, '')
              .replace(/\s*[:·—-]\s*chatfi\s*$/i, '')
              .trim() || 'Nova mensagem';
          const rawPreview = isLockedThread ? 'Nova mensagem recebida' : newestIncoming.lastMessage;
          let cleanPreview = rawPreview
            .replace(/^\s*(?:from|de|via)\s+chatfi\s*[:·—-]?\s*/i, '')
            .replace(/\s*(?:[-—·|]\s*)?(?:from|de|via)\s+chatfi\s*$/i, '')
            .trim();
          if (
            senderName &&
            cleanPreview.toLowerCase().startsWith(`${senderName.toLowerCase()}:`)
          ) {
            cleanPreview = cleanPreview.slice(senderName.length + 1).trim();
          }
          cleanPreview = cleanPreview || 'Nova mensagem';
          showIncomingMsgBanner({
            senderId: newestIncoming.otherUid,
            senderName,
            initials: isLockedThread ? '🔒' : getInitials(senderName),
            avatarBg: contactMatch?.avatarBg || dirMatch?.avatarColor || '#0E7A34',
            avatarUrl: isLockedThread ? undefined : dirMatch?.avatarUrl,
            preview: cleanPreview,
          });
        }
      }
    }
  }, [chats, profile, activeTab, selectedPeer?.uid, contacts, directoryUsers, showIncomingMsgBanner, chatPrefs.blockedUids, chatPrefs.mutedChatIds, chatPrefs.lockedChatIds]);

  // 4b-grp. Clean incoming group message chime, unread indicator & floating banner
  useEffect(() => {
    if (!profile) {
      seenGroupSigRef.current.clear();
      groupsHydratedRef.current = false;
      return;
    }

    const isBootWindow = Date.now() - chatsSubStartedAtRef.current < 2500;
    if (!groupsHydratedRef.current) {
      for (const g of groups) {
        seenGroupSigRef.current.set(g.groupId, `${g.lastSenderId || ''}|${g.lastMessage || ''}`);
      }
      if (groups.length > 0 || !isBootWindow) {
        groupsHydratedRef.current = true;
      }
      return;
    }

    const nowMs = Date.now();
    let newestIncomingGroup: ChatGroup | null = null;
    for (const g of groups) {
      const sig = `${g.lastSenderId || ''}|${g.lastMessage || ''}`;
      const prevSig = seenGroupSigRef.current.get(g.groupId);
      seenGroupSigRef.current.set(g.groupId, sig);

      const isBrandNew = prevSig === undefined && !isBootWindow;
      const isUpdated = prevSig !== undefined && prevSig !== sig;
      const isRecent = g.updatedAtMs === 0 || nowMs - g.updatedAtMs < 120_000;

      if (
        (isBrandNew || isUpdated) &&
        isRecent &&
        g.lastSenderId &&
        g.lastSenderId !== profile.uid &&
        g.lastMessage &&
        !chatPrefs.blockedUids.includes(g.lastSenderId)
      ) {
        if (!newestIncomingGroup || g.updatedAtMs >= newestIncomingGroup.updatedAtMs) {
          newestIncomingGroup = g;
        }
      }
    }

    if (newestIncomingGroup) {
      const isMutedGroup = chatPrefs.mutedChatIds.includes(newestIncomingGroup.groupId);
      const isLockedGroup = chatPrefs.lockedChatIds.includes(newestIncomingGroup.groupId);
      const viewingSameGroup =
        activeTab === 'chats' && selectedGroupId === newestIncomingGroup.groupId;

      if (!viewingSameGroup) {
        updateChatPrefs((prev) =>
          prev.unreadChatIds.includes(newestIncomingGroup!.groupId)
            ? prev
            : { ...prev, unreadChatIds: [...prev.unreadChatIds, newestIncomingGroup!.groupId] }
        );
      }

      if (!isMutedGroup) {
        const chimeKey = `${newestIncomingGroup.groupId}|${newestIncomingGroup.lastMessage}`;
        const alreadyChimed =
          lastIncomingChimeKeyRef.current.key === chimeKey &&
          nowMs - lastIncomingChimeKeyRef.current.at < 2000;
        if (!alreadyChimed) {
          lastIncomingChimeKeyRef.current = { key: chimeKey, at: nowMs };
          const lower = (newestIncomingGroup.lastMessage || '').toLowerCase();
          const isAudio = lower.includes('🎤') || lower.includes('áudio') || lower.includes('mensagem de voz');
          playMessageNotificationSound(isAudio ? 'audio' : 'text');
        }

        if (!viewingSameGroup) {
          showIncomingMsgBanner({
            senderId: newestIncomingGroup.groupId,
            senderName: isLockedGroup ? 'Conversa trancada' : newestIncomingGroup.name,
            initials: isLockedGroup ? '🔒' : getInitials(newestIncomingGroup.name),
            avatarBg: newestIncomingGroup.avatarColor || '#0E7A34',
            preview: isLockedGroup
              ? 'Nova mensagem no grupo'
              : newestIncomingGroup.lastMessage || 'Nova mensagem no grupo',
          });
        }
      }
    }
  }, [
    groups,
    profile,
    activeTab,
    selectedGroupId,
    chatPrefs.blockedUids,
    chatPrefs.mutedChatIds,
    chatPrefs.lockedChatIds,
    showIncomingMsgBanner,
  ]);

  // 4c. Chime ONLY when a genuinely new message arrives from another user inside the open chat
  // and confirm delivery for unblocked incoming text/order/billing messages
  useEffect(() => {
    if (!profile || !selectedPeer) return;
    const activeChatId = getDeterministicChatId(profile.uid, selectedPeer.uid);
    const localBlockedActiveSet = new Set(loadLocalChatPrefs(profile.uid).blockedUids);
    const pendingTextAckIds = activeMessages
      .filter(
        (m) =>
          m.senderId !== profile.uid &&
          !chatPrefs.blockedUids.includes(m.senderId) &&
          !localBlockedActiveSet.has(m.senderId) &&
          m.mediaDelivered === false &&
          m.type !== 'image' &&
          m.type !== 'audio' &&
          m.type !== 'video'
      )
      .map((m) => m.id);
    if (pendingTextAckIds.length > 0) {
      void markChatMessagesDelivered(activeChatId, pendingTextAckIds);
    }

    if (!activeChatHydratedRef.current) {
      for (const m of activeMessages) seenActiveMsgIdsRef.current.add(m.id);
      if (activeMessages.length > 0 || Date.now() - activeChatOpenedAtRef.current > 1200) {
        activeChatHydratedRef.current = true;
      }
      return;
    }
    const nowMs = Date.now();
    // Skip chime during the first 1.2s after switching/opening a conversation so hydration never chimes
    const inOpenSettlingWindow = nowMs - activeChatOpenedAtRef.current < 1200;
    let newPeerKind: 'text' | 'audio' | null = null;
    let newPeerChimeKey = '';
    for (const m of activeMessages) {
      if (!seenActiveMsgIdsRef.current.has(m.id)) {
        seenActiveMsgIdsRef.current.add(m.id);
        if (
          !inOpenSettlingWindow &&
          m.senderId !== profile.uid &&
          !chatPrefs.blockedUids.includes(m.senderId)
        ) {
          newPeerKind = m.type === 'audio' ? 'audio' : 'text';
          newPeerChimeKey = `${m.senderId}|${m.text || ''}`;
        }
      }
    }
    if (newPeerKind) {
      const alreadyChimed =
        lastIncomingChimeKeyRef.current.key === newPeerChimeKey &&
        nowMs - lastIncomingChimeKeyRef.current.at < 2000;
      if (!alreadyChimed) {
        lastIncomingChimeKeyRef.current = { key: newPeerChimeKey, at: nowMs };
        playMessageNotificationSound(newPeerKind);
      }
    }
  }, [activeMessages, profile, selectedPeer, chatPrefs.blockedUids]);

  // 5. Listen for real incoming WebRTC calls from Firestore (scoped lightweight ringing listener + calls tab history)
  useEffect(() => {
    if (!profile) return;

    const allCallMap = new Map<string, CallSessionRecord>();
    for (const c of calls) allCallMap.set(c.id, c);
    for (const c of incomingRingingCalls) allCallMap.set(c.id, c);
    const allKnownCalls = Array.from(allCallMap.values());

    // If an incoming call modal is currently ringing, check if caller ended/cancelled it
    if (activeCall && activeCall.direction === 'incoming' && activeCall.status === 'ringing') {
      const liveDoc = allKnownCalls.find((c) => c.id === activeCall.callId);
      if (liveDoc && liveDoc.status !== 'ringing') {
        setActiveCall(null);
      }
      return;
    }

    if (activeCall) {
      for (const c of allKnownCalls) seenCallIdsRef.current.add(c.id);
      return;
    }

    const now = Date.now();
    const isInitialLoad = !hasLoadedInitialCallsRef.current;
    const incoming = allKnownCalls.find((c) => {
      if (
        c.calleeId !== profile.uid ||
        c.status !== 'ringing' ||
        !c.offerSdp ||
        ignoredCallIdsRef.current.has(c.id) ||
        chatPrefs.blockedUids.includes(c.callerId)
      ) {
        return false;
      }
      // Any call arriving LIVE after initial load is ALWAYS valid (immune to phone clock skew)
      const isLiveNewCall = !isInitialLoad && !seenCallIdsRef.current.has(c.id);
      if (isLiveNewCall) return true;
      // On initial load, accept recent calls (generous 10-minute tolerance for clock skew)
      return c.createdAtMs === 0 || Math.abs(now - c.createdAtMs) < 10 * 60 * 1000;
    });

    for (const c of allKnownCalls) {
      seenCallIdsRef.current.add(c.id);
    }
    if (allKnownCalls.length > 0 || !isInitialLoad) {
      hasLoadedInitialCallsRef.current = true;
    }

    if (incoming) {
      const callerDir = directoryUsers.find((u) => u.uid === incoming.callerId);
      setActiveCall({
        callId: incoming.id,
        direction: 'incoming',
        callType: incoming.callType,
        peerId: incoming.callerId,
        peerName: incoming.callerName,
        peerInitials: incoming.callerInitials,
        peerAvatarColor: incoming.callerAvatarColor,
        peerAvatarUrl: callerDir?.avatarUrl,
        status: 'ringing',
        offerSdp: incoming.offerSdp,
        localStream: null,
        remoteStream: null,
      });

      // If the browser tab is open in the background, also fire an OS notification with vibration
      if (
        typeof document !== 'undefined' &&
        document.hidden &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        'serviceWorker' in navigator
      ) {
        const cleanCallerTitle =
          (incoming.callerName || '')
            .replace(/\b(?:from|de|via|no)\s+chatfi\b/gi, '')
            .replace(/^\s*chatfi\s*[:·—-]\s*/i, '')
            .replace(/\s*[:·—-]\s*chatfi\s*$/i, '')
            .trim() || 'Ligação recebida';
        const callerNotificationIcon =
          callerDir?.avatarUrl && !callerDir.avatarUrl.toLowerCase().startsWith('data:image/svg')
            ? callerDir.avatarUrl
            : '/pwa-192x192.png';
        void navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(cleanCallerTitle, {
              body:
                incoming.callType === 'video'
                  ? '📹 Chamada de vídeo'
                  : '📞 Chamada de voz',
              icon: callerNotificationIcon,
              tag: `zapei-call-${incoming.id}`,
              requireInteraction: true,
              data: {
                type: 'incoming_call',
                callId: incoming.id,
                url: `/?incomingCall=${encodeURIComponent(incoming.id)}`,
              },
            })
          )
          .catch(() => {});
      }
    }
  }, [incomingRingingCalls, calls, profile, activeCall, directoryUsers, chatPrefs.blockedUids]);

  // 5b. Watch the single incoming call document while ringing so caller cancellation closes modal immediately
  useEffect(() => {
    if (
      !activeCall ||
      activeCall.direction !== 'incoming' ||
      activeCall.status !== 'ringing' ||
      !activeCall.callId ||
      activeCall.callId === 'pending'
    ) {
      return undefined;
    }
    return subscribeSingleCallStatus(activeCall.callId, (liveCall) => {
      if (liveCall && liveCall.status !== 'ringing') {
        setActiveCall(null);
      }
    });
  }, [activeCall?.callId, activeCall?.direction, activeCall?.status]);

  // Helper: persist full profile updates cleanly
  const persistProfileUpdate = useCallback(
    async (
      overrides: Partial<UserProfile> & {
        cpfHash?: string;
        cpfVerified?: boolean;
        virtualLine?: string;
        authMethod?: 'phone' | 'cpf';
      }
    ) => {
      if (!authUser) return;
      const base = profile;
      await registerOrUpdateUserProfile({
        uid: authUser.uid,
        email: authUser.email || base?.email || '',
        displayName: overrides.name ?? base?.name ?? authUser.displayName ?? 'Usuário ChatFi',
        phone: overrides.phone ?? base?.phone ?? '',
        virtualLine: overrides.virtualLine ?? base?.virtualLine,
        authMethod: overrides.authMethod ?? base?.authMethod,
        cpfHash: overrides.cpfHash,
        cpfVerified: overrides.cpfVerified ?? base?.cpfVerified,
        statusMessage: sanitizeStatusMessage(
          overrides.statusMessage ?? base?.statusMessage ?? DEFAULT_STATUS_MESSAGE
        ),
        showOnlineStatus: overrides.showOnlineStatus ?? base?.showOnlineStatus ?? true,
        showLastSeen: overrides.showLastSeen ?? base?.showLastSeen ?? true,
        avatarColor: overrides.avatarBg ?? base?.avatarBg ?? '#0E7A34',
        avatarUrl: overrides.avatarUrl ?? base?.avatarUrl ?? '',
        commercialMode: overrides.commercialMode ?? base?.commercialMode ?? 'buyer',
        manufacturerActivated:
          overrides.manufacturerActivated ?? base?.manufacturerActivated ?? false,
        resellerActivated: overrides.resellerActivated ?? base?.resellerActivated ?? false,
        storefrontName:
          overrides.storefrontName ?? base?.storefrontName ?? `Vitrine ${base?.name ?? ''}`,
        storefrontPrivacy: overrides.storefrontPrivacy ?? base?.storefrontPrivacy ?? 'open',
        factoryName: overrides.factoryName ?? base?.factoryName ?? base?.name ?? '',
        asaasWalletId: overrides.asaasWalletId ?? base?.asaasWalletId ?? '',
        anchorDiscountPercent:
          overrides.anchorDiscountPercent ?? base?.anchorDiscountPercent ?? 0,
        factoryPolicy: overrides.factoryPolicy ?? base?.factoryPolicy,
        subscriptionStatus: overrides.subscriptionStatus ?? base?.subscriptionStatus ?? 'free',
        trialEndsAt: overrides.trialEndsAt ?? base?.trialEndsAt ?? 0,
        subscriptionEndsAt: overrides.subscriptionEndsAt ?? base?.subscriptionEndsAt,
        lastPlanPaymentAt: overrides.lastPlanPaymentAt ?? base?.lastPlanPaymentAt,
        favoriteGrades: overrides.favoriteGrades ?? base?.favoriteGrades,
        resellerReleasePreference:
          overrides.resellerReleasePreference ?? base?.resellerReleasePreference,
        resellerReleaseNote:
          overrides.resellerReleaseNote !== undefined
            ? overrides.resellerReleaseNote
            : base?.resellerReleaseNote,
        defaultCarrierDeadlineDays:
          overrides.defaultCarrierDeadlineDays ?? base?.defaultCarrierDeadlineDays,
        deliveryAddress:
          overrides.deliveryAddress !== undefined
            ? overrides.deliveryAddress
            : base?.deliveryAddress,
      });
      if (overrides.avatarUrl !== undefined && overrides.avatarUrl !== base?.avatarUrl) {
        void invalidateServerPushAvatarCache(authUser);
      }
    },
    [authUser, profile]
  );

  // --- REAL WEBRTC CALL HANDLERS ---

  const handleStartCall = useCallback(
    async (
      peer: {
        uid: string;
        name: string;
        initials: string;
        avatarBg: string;
        avatarUrl?: string;
      },
      callType: 'audio' | 'video'
    ) => {
      if (!profile) return;
      stealthCallTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      stealthCallTimersRef.current = [];
      webrtcHandleRef.current?.cleanup();
      webrtcHandleRef.current = null;
      const livePhoto =
        peer.avatarUrl || directoryUsers.find((u) => u.uid === peer.uid)?.avatarUrl;

      setActiveCall({
        callId: 'pending',
        direction: 'outgoing',
        callType,
        peerId: peer.uid,
        peerName: peer.name,
        peerInitials: peer.initials,
        peerAvatarColor: peer.avatarBg || '#0D2B3E',
        peerAvatarUrl: livePhoto,
        status: 'connecting',
        localStream: null,
        remoteStream: null,
      });

      const reach = await checkPeerReachability(peer.uid, authUser, true);
      if (!reach.reachable) {
        // Stealth block: behave as if recipient is unreachable/offline without notifying them
        const tRing = window.setTimeout(() => {
          setActiveCall((prev) =>
            prev && prev.callId === 'pending' && prev.peerId === peer.uid
              ? { ...prev, status: 'ringing' }
              : prev
          );
        }, 900);
        const tEnd = window.setTimeout(() => {
          stealthCallTimersRef.current = [];
          setActiveCall((prev) =>
            prev && prev.callId === 'pending' && prev.peerId === peer.uid ? null : prev
          );
          showToast('Chamada não atendida.');
        }, 18_000);
        stealthCallTimersRef.current = [tRing, tEnd];
        return;
      }

      try {
        const handle = await startRealOutgoingCall({
          db,
          callerId: profile.uid,
          callerName: profile.name,
          callerInitials: profile.initials,
          callerAvatarColor: profile.avatarBg,
          calleeId: peer.uid,
          calleeName: peer.name,
          calleeInitials: peer.initials,
          calleeAvatarColor: peer.avatarBg || '#0D2B3E',
          callType,
          onRemoteStream: (stream) => {
            setActiveCall((prev) => (prev ? { ...prev, remoteStream: stream } : null));
          },
          onNetworkHealthChange: (networkHealth) => {
            setActiveCall((prev) => (prev ? { ...prev, networkHealth } : null));
          },
          onStatusChange: (status) => {
            if (status === 'ended' || status === 'declined' || status === 'missed') {
              webrtcHandleRef.current?.cleanup();
              webrtcHandleRef.current = null;
              setActiveCall(null);
              showToast(
                status === 'declined'
                  ? `${peer.name} recusou a chamada.`
                  : 'Chamada encerrada.'
              );
            } else {
              setActiveCall((prev) => (prev ? { ...prev, status } : null));
            }
          },
        });

        webrtcHandleRef.current = handle;
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                callId: handle.callId,
                status: 'ringing',
                localStream: handle.localStream,
                remoteStream: handle.remoteStream,
              }
            : null
        );

        // Wake up the callee's closed/locked device via real high-priority Web Push
        if (authUser) {
          void triggerRemoteCallPush(authUser, {
            calleeId: peer.uid,
            callId: handle.callId,
            callerName: profile.name,
            callerAvatarUrl: profile.avatarUrl,
            callType,
            event: 'ringing',
          }).then((pushResult) => {
            setActiveCall((prev) =>
              prev && prev.callId === handle.callId
                ? { ...prev, remotePushDelivered: pushResult.sent > 0 }
                : prev
            );
          });
        }
      } catch (err) {
        const isPermission =
          err instanceof DOMException &&
          (err.name === 'NotAllowedError' || err.name === 'NotFoundError');
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                status: 'ended',
                errorMessage: isPermission
                  ? `Permissão de ${callType === 'video' ? 'câmera e microfone' : 'microfone'} desativada neste aparelho. Autorize em Configurações > Privacidade e Permissões.`
                  : 'Não foi possível iniciar a chamada. Verifique sua conexão e tente novamente.',
              }
            : null
        );
      }
    },
    [authUser, profile, showToast, directoryUsers]
  );

  const handleAcceptIncomingCall = useCallback(async () => {
    if (!profile || !activeCall || !activeCall.offerSdp) return;
    setActiveCall((prev) => (prev ? { ...prev, status: 'connecting' } : null));

    if (authUser && activeCall.callId !== 'pending') {
      void triggerRemoteCallPush(authUser, {
        calleeId: profile.uid,
        callId: activeCall.callId,
        callerName: activeCall.peerName,
        callType: activeCall.callType,
        event: 'cancelled',
      });
    }

    try {
      const handle = await answerRealIncomingCall({
        db,
        callId: activeCall.callId,
        callerId: activeCall.peerId,
        calleeId: profile.uid,
        callType: activeCall.callType,
        offerSdp: activeCall.offerSdp,
        onRemoteStream: (stream) => {
          setActiveCall((prev) => (prev ? { ...prev, remoteStream: stream } : null));
        },
        onNetworkHealthChange: (networkHealth) => {
          setActiveCall((prev) => (prev ? { ...prev, networkHealth } : null));
        },
        onStatusChange: (status) => {
          if (status === 'ended' || status === 'declined' || status === 'missed') {
            webrtcHandleRef.current?.cleanup();
            webrtcHandleRef.current = null;
            setActiveCall(null);
            showToast('Chamada encerrada.');
          }
        },
      });

      webrtcHandleRef.current = handle;
      setActiveCall((prev) =>
        prev
          ? {
              ...prev,
              status: 'active',
              localStream: handle.localStream,
              remoteStream: handle.remoteStream,
            }
          : null
      );
    } catch {
      setActiveCall((prev) =>
        prev
          ? {
              ...prev,
              errorMessage:
                'Não foi possível acessar o microfone/câmera para atender a chamada.',
            }
          : null
      );
    }
  }, [authUser, profile, activeCall, showToast]);

  const handleDeclineIncomingCall = useCallback(async () => {
    if (!activeCall) return;
    ignoredCallIdsRef.current.add(activeCall.callId);
    const id = activeCall.callId;
    const callType = activeCall.callType;
    const peerName = activeCall.peerName;
    setActiveCall(null);
    if (id !== 'pending') {
      await updateRealCallStatus(db, id, 'declined', '00:00');
      if (authUser && profile) {
        void triggerRemoteCallPush(authUser, {
          calleeId: profile.uid,
          callId: id,
          callerName: peerName,
          callType,
          event: 'cancelled',
        });
      }
    }
  }, [activeCall, authUser, profile]);

  const handleEndCall = useCallback(
    async (durationLabel: string) => {
      stealthCallTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      stealthCallTimersRef.current = [];
      if (!activeCall) return;
      const callId = activeCall.callId;
      const terminalStatus =
        activeCall.status === 'ringing' || activeCall.status === 'connecting'
          ? 'missed'
          : 'ended';
      ignoredCallIdsRef.current.add(callId);
      webrtcHandleRef.current?.cleanup();
      webrtcHandleRef.current = null;
      setActiveCall(null);
      if (callId !== 'pending') {
        await updateRealCallStatus(db, callId, terminalStatus, durationLabel);
        // Dismiss the ringing notification on the callee's locked device if caller hung up before answer
        if (
          authUser &&
          profile &&
          activeCall.direction === 'outgoing' &&
          terminalStatus === 'missed'
        ) {
          void triggerRemoteCallPush(authUser, {
            calleeId: activeCall.peerId,
            callId,
            callerName: profile.name,
            callType: activeCall.callType,
            event: 'cancelled',
          });
        }
      }
    },
    [activeCall, authUser, profile]
  );

  const handleSwitchCamera = useCallback(async () => {
    const handle = webrtcHandleRef.current;
    if (!handle) return;
    const updatedStream = await handle.switchCamera();
    if (updatedStream) {
      setActiveCall((prev) => (prev ? { ...prev, localStream: updatedStream } : null));
    } else {
      showToast('Não foi possível alternar a câmera neste aparelho.');
    }
  }, [showToast]);

  // --- CHAT PREFERENCES & CONVERSATION ACTIONS ---

  const updateChatPrefs = useCallback(
    (updater: (prev: UserChatPreferences) => UserChatPreferences) => {
      setChatPrefs((prev) => {
        const next: UserChatPreferences = {
          ...updater(prev),
          updatedAtMs: Date.now(),
        };
        if (authUid) {
          saveLocalChatPrefs(authUid, next);
        }
        const curAuth = authUserRef.current;
        if (curAuth) {
          void saveServerChatPrefs(curAuth, next);
        }
        return next;
      });
    },
    [authUid]
  );

  useEffect(() => {
    setRealtimeBlockedUids(chatPrefs.blockedUids);
  }, [chatPrefs.blockedUids]);

  // --- CHAT & STOREFRONT NAVIGATION HANDLERS ---

  const openChatWithPeerDirect = useCallback(
    async (peer: ActiveChatPeer) => {
      const dirEntry = directoryUsers.find((u) => u.uid === peer.uid);
      const adminEntry = isSupportAdmin
        ? adminUsers.find((u) => u.uid === peer.uid)
        : undefined;
      const contactEntry = contacts.find((c) => c.matchedUid === peer.uid);
      const livePhoto = peer.avatarUrl || dirEntry?.avatarUrl || adminEntry?.avatarUrl;
      const resolvedVirtualLine =
        peer.virtualLine || dirEntry?.virtualLine || adminEntry?.virtualLine;
      const resolvedPhone =
        peer.phone || contactEntry?.phone || resolvedVirtualLine;
      if (profile?.uid) {
        const cId = getDeterministicChatId(profile.uid, peer.uid);
        if (chatPrefs.unreadChatIds.includes(cId)) {
          updateChatPrefs((prev) => ({
            ...prev,
            unreadChatIds: prev.unreadChatIds.filter((id) => id !== cId),
          }));
        }
      }
      setSelectedGroupId(null);
      setSelectedPeer({
        ...peer,
        avatarUrl: livePhoto,
        phone: resolvedPhone,
        virtualLine: resolvedVirtualLine,
        hasStorefront: peer.hasStorefront && !dirEntry?.commercialBanned,
        ratingAverage: peer.ratingAverage ?? dirEntry?.ratingAverage ?? adminEntry?.ratingAverage,
        ratingCount: peer.ratingCount ?? dirEntry?.ratingCount ?? adminEntry?.ratingCount,
      });
      setActiveTab('chats');
      if (peer.uid === OFFICIAL_SUPPORT_UID) return;
      void checkPeerReachability(peer.uid, authUserRef.current, true);
      // Refresh live storefront & profile info for this peer
      const live = await fetchPublicUserStorefront(peer.uid);
      if (live) {
        setSelectedPeer((curr) =>
          curr && curr.uid === peer.uid
            ? {
                ...curr,
                avatarUrl: curr.avatarUrl || live.avatarUrl,
                virtualLine: curr.virtualLine || live.virtualLine,
                phone: curr.phone || live.virtualLine,
                hasStorefront:
                  live.hasStorefront &&
                  live.subscriptionStatus !== 'expired' &&
                  !live.commercialBanned,
                storefrontName: live.storefrontName,
                role: live.commercialBanned
                  ? 'normal'
                  : live.commercialMode === 'manufacturer'
                    ? 'manufacturer'
                    : live.commercialMode === 'reseller'
                      ? 'reseller'
                      : 'normal',
                deliveryPolicyLabel: live.deliveryPolicy.label,
                ratingAverage: live.ratingAverage,
                ratingCount: live.ratingCount,
              }
            : curr
        );
      }
      if (
        ((live &&
          live.hasStorefront &&
          live.subscriptionStatus !== 'expired' &&
          !live.commercialBanned) ||
          (!live && peer.hasStorefront)) &&
        !hydratedStorefrontBundleUidsRef.current.has(peer.uid) &&
        !inFlightStorefrontBundleUidsRef.current.has(peer.uid)
      ) {
        inFlightStorefrontBundleUidsRef.current.add(peer.uid);
        void fetchStorefrontCatalogBundle(peer.uid)
          .then((bundle) => {
            hydratedStorefrontBundleUidsRef.current.add(peer.uid);
            mergeCatalogBundleIntoState(bundle);
          })
          .catch(() => {})
          .finally(() => {
            inFlightStorefrontBundleUidsRef.current.delete(peer.uid);
          });
      }
      // For authenticated admins, hydrate real phone from session-cached users/{uid}/private/info
      if (isSupportAdmin && (!resolvedPhone || isVirtualLinePrefix(resolvedPhone))) {
        const { contacts: privMap } = await fetchAdminUserPrivateContacts([peer.uid]);
        const priv = privMap[peer.uid];
        if (priv) {
          const rawPrivPhone = (priv.phone || '').trim();
          const privIsVline = isVirtualLinePrefix(rawPrivPhone);
          const realPhone =
            rawPrivPhone && !privIsVline ? formatPhoneDisplay(rawPrivPhone) : undefined;
          const privVline =
            priv.virtualLine || (privIsVline ? rawPrivPhone.toUpperCase() : undefined);
          if (realPhone || privVline) {
            setSelectedPeer((curr) =>
              curr && curr.uid === peer.uid
                ? {
                    ...curr,
                    phone: realPhone || curr.phone || privVline,
                    virtualLine: curr.virtualLine || privVline,
                  }
                : curr
            );
          }
        }
      }
    },
    [
      directoryUsers,
      adminUsers,
      isSupportAdmin,
      contacts,
      mergeCatalogBundleIntoState,
      profile?.uid,
      chatPrefs.unreadChatIds,
      updateChatPrefs,
    ]
  );

  const openChatWithPeer = useCallback(
    async (peer: ActiveChatPeer) => {
      if (profile?.uid) {
        const cId = getDeterministicChatId(profile.uid, peer.uid);
        if (chatPrefs.lockedChatIds.includes(cId) && !lockedFolderUnlocked) {
          setLockPinModal({
            mode: 'verify_unlock',
            chatIds: [cId],
            targetLabel: peer.name,
            onAfterUnlock: () => {
              setLockedFolderUnlocked(true);
              void openChatWithPeerDirect(peer);
            },
          });
          return;
        }
      }
      await openChatWithPeerDirect(peer);
    },
    [profile?.uid, chatPrefs.lockedChatIds, lockedFolderUnlocked, openChatWithPeerDirect]
  );

  const openGroupDirect = useCallback(
    (groupId: string) => {
      setSelectedPeer(null);
      setSelectedGroupId(groupId);
      setActiveTab('chats');
      if (chatPrefs.unreadChatIds.includes(groupId)) {
        updateChatPrefs((prev) => ({
          ...prev,
          unreadChatIds: prev.unreadChatIds.filter((id) => id !== groupId),
        }));
      }
    },
    [chatPrefs.unreadChatIds, updateChatPrefs]
  );

  const openGroupChat = useCallback(
    (groupId: string, groupName?: string) => {
      if (chatPrefs.lockedChatIds.includes(groupId) && !lockedFolderUnlocked) {
        setLockPinModal({
          mode: 'verify_unlock',
          chatIds: [groupId],
          targetLabel: groupName || 'Grupo',
          onAfterUnlock: () => {
            setLockedFolderUnlocked(true);
            openGroupDirect(groupId);
          },
        });
        return;
      }
      openGroupDirect(groupId);
    },
    [chatPrefs.lockedChatIds, lockedFolderUnlocked, openGroupDirect]
  );

  const effectiveDirectoryUsers = useMemo(() => {
    const blockedSet = new Set(chatPrefs.blockedUids);
    return directoryUsers.map((u) => {
      if (!hiddenPresenceUids.has(u.uid) && !blockedSet.has(u.uid)) return u;
      return {
        ...u,
        isOnline: false,
        lastSeenAt: 0,
        showOnlineStatus: false,
        showLastSeen: false,
      };
    });
  }, [directoryUsers, hiddenPresenceUids, chatPrefs.blockedUids]);

  const directoryByUid = useMemo(() => {
    const map = new Map<string, PublicDirectoryUser>();
    for (const u of effectiveDirectoryUsers) {
      map.set(u.uid, u);
    }
    return map;
  }, [effectiveDirectoryUsers]);

  const storefrontItemCountByUid = useMemo(() => {
    const seen = new Set<string>();
    const users: Array<{
      uid: string;
      role?: 'normal' | 'reseller' | 'manufacturer';
      commercialMode?: 'buyer' | 'reseller' | 'manufacturer';
    }> = [];
    for (const u of effectiveDirectoryUsers) {
      seen.add(u.uid);
      users.push({
        uid: u.uid,
        role:
          u.role === 'normal' && u.hasStorefront && !u.commercialBanned
            ? 'manufacturer'
            : u.role,
      });
    }
    for (const ct of contacts) {
      if (ct.matchedUid && !seen.has(ct.matchedUid)) {
        seen.add(ct.matchedUid);
        users.push({
          uid: ct.matchedUid,
          role:
            ct.role === 'normal' && ct.hasStorefront
              ? 'manufacturer'
              : ct.role,
        });
      }
    }
    if (profile) {
      users.push({
        uid: profile.uid,
        commercialMode: profile.commercialMode,
      });
    }
    return buildStorefrontItemCountMap({
      products,
      connections,
      users,
    });
  }, [effectiveDirectoryUsers, contacts, profile, products, connections]);

  const ownStorefrontItemCount = useMemo(
    () => (profile ? storefrontItemCountByUid.get(profile.uid) ?? 0 : 0),
    [profile, storefrontItemCountByUid]
  );

  const hasLiveStorefront = useCallback(
    (
      uid: string | undefined,
      rawHasStorefront: boolean | undefined,
      commercialBanned?: boolean
    ): boolean => {
      if (!uid || !rawHasStorefront || commercialBanned) return false;
      return (storefrontItemCountByUid.get(uid) ?? 0) > 0;
    },
    [storefrontItemCountByUid]
  );

  const openContactDetailsForUid = useCallback(
    (peerUid: string, fallbackName?: string) => {
      if (!profile) return;
      const contactMatch = contacts.find((c) => c.matchedUid === peerUid);
      const dir = directoryByUid.get(peerUid);
      const adminEntry = isSupportAdmin
        ? adminUsers.find((u) => u.uid === peerUid)
        : undefined;
      const displayName =
        contactMatch?.name || dir?.displayName || adminEntry?.name || fallbackName || 'Contato';
      const presence = getContactPresenceDisplay(dir, {
        fallback: contactMatch?.storefrontName || dir?.storefrontName || '',
      });
      const initialPhone =
        contactMatch?.phone ||
        (selectedPeer?.uid === peerUid ? selectedPeer.phone : undefined);
      const initialVline =
        dir?.virtualLine ||
        adminEntry?.virtualLine ||
        (selectedPeer?.uid === peerUid ? selectedPeer.virtualLine : undefined);
      setContactModalTarget({
        uid: peerUid,
        chatId: getDeterministicChatId(profile.uid, peerUid),
        name: displayName,
        initials: getInitials(displayName),
        avatarBg: contactMatch?.avatarBg || dir?.avatarColor || adminEntry?.avatarBg || '#0E7A34',
        avatarUrl:
          dir?.avatarUrl ||
          adminEntry?.avatarUrl ||
          (selectedPeer?.uid === peerUid ? selectedPeer.avatarUrl : undefined),
        phone: initialPhone,
        virtualLine: initialVline,
        statusMessage: dir?.statusMessage,
        presenceLabel: presence.label,
        isOnline: presence.isOnline,
        role:
          contactMatch?.role ||
          (dir?.commercialBanned ? 'normal' : dir?.role) ||
          'normal',
        hasStorefront: hasLiveStorefront(
          peerUid,
          Boolean(contactMatch?.hasStorefront || dir?.hasStorefront),
          dir?.commercialBanned
        ),
        storefrontName: contactMatch?.storefrontName || dir?.storefrontName,
        deliveryPolicyLabel: contactMatch?.deliveryPolicyLabel || dir?.deliveryPolicyLabel,
        ratingAverage: dir?.ratingAverage ?? adminEntry?.ratingAverage,
        ratingCount: dir?.ratingCount ?? adminEntry?.ratingCount,
        isSavedContact: Boolean(contactMatch),
      });
      if (isSupportAdmin && (!initialPhone || isVirtualLinePrefix(initialPhone))) {
        void fetchAdminUserPrivateContacts([peerUid]).then(({ contacts: privMap }) => {
          const priv = privMap[peerUid];
          if (!priv) return;
          const rawPrivPhone = (priv.phone || '').trim();
          const privIsVline = isVirtualLinePrefix(rawPrivPhone);
          const realPhone =
            rawPrivPhone && !privIsVline ? formatPhoneDisplay(rawPrivPhone) : undefined;
          const privVline =
            priv.virtualLine || (privIsVline ? rawPrivPhone.toUpperCase() : undefined);
          if (realPhone || privVline) {
            setContactModalTarget((curr) =>
              curr && curr.uid === peerUid
                ? {
                    ...curr,
                    phone: realPhone || curr.phone || privVline,
                    virtualLine: curr.virtualLine || privVline,
                  }
                : curr
            );
          }
        });
      }
    },
    [profile, contacts, directoryByUid, isSupportAdmin, adminUsers, selectedPeer]
  );

  const toggleChatSelection = useCallback((chatId: string) => {
    setSelectedChatIds((prev) => {
      const next = new Set(prev);
      if (next.has(chatId)) next.delete(chatId);
      else next.add(chatId);
      return next;
    });
  }, []);

  const exitChatSelection = useCallback(() => {
    setSelectedChatIds(new Set());
    setShowChatListMenu(false);
  }, []);

  const toggleIdsInPrefList = useCallback(
    (key: 'pinnedChatIds' | 'archivedChatIds' | 'mutedChatIds' | 'favoriteChatIds' | 'unreadChatIds', ids: string[], labels: { added: string; removed: string }) => {
      if (ids.length === 0) return;
      const current = chatPrefs[key];
      const allPresent = ids.every((id) => current.includes(id));
      updateChatPrefs((prev) => {
        const set = new Set(prev[key]);
        if (allPresent) {
          for (const id of ids) set.delete(id);
        } else {
          for (const id of ids) set.add(id);
        }
        return { ...prev, [key]: Array.from(set) };
      });
      showToast(allPresent ? labels.removed : labels.added);
      exitChatSelection();
    },
    [chatPrefs, updateChatPrefs, showToast, exitChatSelection]
  );

  const handleRequestToggleLockChats = useCallback(
    (ids: string[], label?: string) => {
      if (ids.length === 0) return;
      setShowChatListMenu(false);
      const allLocked = ids.every((id) => chatPrefs.lockedChatIds.includes(id));
      if (allLocked) {
        if (chatPrefs.lockPinHash && !lockedFolderUnlocked) {
          setLockPinModal({
            mode: 'verify_to_remove',
            chatIds: ids,
            targetLabel: label,
          });
        } else {
          updateChatPrefs((prev) => ({
            ...prev,
            lockedChatIds: prev.lockedChatIds.filter((id) => !ids.includes(id)),
          }));
          showToast(ids.length === 1 ? 'Conversa destrancada.' : `${ids.length} conversas destrancadas.`);
          exitChatSelection();
        }
        return;
      }

      if (!chatPrefs.lockPinHash) {
        setLockPinModal({
          mode: 'create_and_lock',
          chatIds: ids,
          targetLabel: label,
        });
        return;
      }

      updateChatPrefs((prev) => ({
        ...prev,
        lockedChatIds: Array.from(new Set([...prev.lockedChatIds, ...ids])),
        archivedChatIds: prev.archivedChatIds.filter((id) => !ids.includes(id)),
      }));
      showToast(ids.length === 1 ? 'Conversa trancada com senha.' : `${ids.length} conversas trancadas.`);
      if (selectedPeer && profile && ids.includes(getDeterministicChatId(profile.uid, selectedPeer.uid))) {
        setSelectedPeer(null);
      }
      if (selectedGroupId && ids.includes(selectedGroupId)) {
        setSelectedGroupId(null);
      }
      exitChatSelection();
    },
    [chatPrefs.lockedChatIds, chatPrefs.lockPinHash, lockedFolderUnlocked, updateChatPrefs, showToast, exitChatSelection, selectedPeer, selectedGroupId, profile]
  );

  const handleExecuteClearOrDeleteChats = useCallback(
    async (
      kind: 'clear' | 'delete_chat',
      chatIds: string[],
      deleteLocalMedia: boolean
    ) => {
      if (!profile || chatIds.length === 0) return;
      const nowMs = Date.now();
      const activeChatId =
        selectedGroupId ||
        (selectedPeer ? getDeterministicChatId(profile.uid, selectedPeer.uid) : null);

      for (const chatId of chatIds) {
        const matchingOutbox = outboxPackets
          .filter((p) => p.chatId === chatId)
          .map((p) => p.id);
        if (matchingOutbox.length > 0) {
          await removeOutboxPackets(matchingOutbox).catch(() => {});
        }
        if (deleteLocalMedia) {
          const mediaItems = await getLocalMediaByChat(chatId).catch(() => []);
          if (mediaItems.length > 0) {
            await deleteLocalMediaItems(mediaItems.map((m) => m.messageId)).catch(() => {});
          }
        }
      }

      // Compute cutoff strictly above existing loaded messages if clearing active chat or group
      const maxActiveMsgMs =
        activeChatId && chatIds.includes(activeChatId)
          ? (selectedGroupId ? activeGroupMessages : activeMessages).reduce(
              (mx, m) => Math.max(mx, m.createdAtMs || 0),
              0
            )
          : 0;
      const cutoffBase = Math.max(nowMs, maxActiveMsgMs + 1);

      updateChatPrefs((prev) => {
        const nextCleared = { ...prev.clearedAtByChatId };
        const nextHidden = { ...prev.hiddenChatIds };
        const nextUnread = new Set(prev.unreadChatIds);
        const nextPinned = new Set(prev.pinnedChatIds);
        const nextArchived = new Set(prev.archivedChatIds);

        for (const cId of chatIds) {
          const thread = chats.find((c) => c.id === cId);
          const groupThread = groups.find((g) => g.groupId === cId);
          const cutoff = Math.max(
            cutoffBase,
            (thread?.updatedAtMs || groupThread?.updatedAtMs || 0) + 1
          );
          nextCleared[cId] = cutoff;
          nextUnread.delete(cId);
          if (kind === 'delete_chat') {
            nextHidden[cId] = cutoff;
            nextPinned.delete(cId);
            nextArchived.delete(cId);
          }
        }

        return {
          ...prev,
          clearedAtByChatId: nextCleared,
          hiddenChatIds: nextHidden,
          unreadChatIds: Array.from(nextUnread),
          pinnedChatIds: Array.from(nextPinned),
          archivedChatIds: Array.from(nextArchived),
        };
      });

      if (kind === 'delete_chat' && activeChatId && chatIds.includes(activeChatId)) {
        if (selectedGroupId) setSelectedGroupId(null);
        else setSelectedPeer(null);
      }
      exitChatSelection();
      showToast(
        kind === 'clear'
          ? chatIds.length === 1
            ? 'Conversa limpa neste aparelho.'
            : `${chatIds.length} conversas limpas.`
          : chatIds.length === 1
            ? 'Conversa apagada da lista.'
            : `${chatIds.length} conversas apagadas.`
      );
    },
    [profile, selectedPeer, selectedGroupId, outboxPackets, activeMessages, activeGroupMessages, chats, groups, updateChatPrefs, exitChatSelection, showToast]
  );

  const handleExecuteBlockToggle = useCallback(
    (peerUids: string[], mode: 'block' | 'unblock') => {
      if (peerUids.length === 0) return;
      const nowMs = Date.now();
      updateChatPrefs((prev) => {
        const set = new Set(prev.blockedUids);
        const nextBlockedAt = { ...(prev.blockedAtByUid || {}) };
        for (const uid of peerUids) {
          if (mode === 'block') {
            set.add(uid);
            // Compute clock-skew-safe cutoff from known messages/threads so messages sent right after
            // blocking can never slip under a skewed local device clock.
            const chatTs = chats.find((c) => c.otherUid === uid)?.updatedAtMs || 0;
            const localTs = localThreads.find((c) => c.otherUid === uid)?.updatedAtMs || 0;
            const activeTs =
              selectedPeer?.uid === uid
                ? activeMessages.reduce((mx, m) => Math.max(mx, m.createdAtMs || 0), 0)
                : 0;
            const maxKnownTs = Math.max(chatTs, localTs, activeTs);
            nextBlockedAt[uid] = maxKnownTs > 0 ? Math.min(nowMs, maxKnownTs) + 1 : 1;
            sendChatActivity(uid, 'idle', authUserRef.current);
          } else {
            set.delete(uid);
            delete nextBlockedAt[uid];
          }
        }
        return {
          ...prev,
          blockedUids: Array.from(set),
          blockedAtByUid: nextBlockedAt,
        };
      });
      exitChatSelection();
      showToast(
        mode === 'block'
          ? peerUids.length === 1
            ? 'Contato bloqueado.'
            : `${peerUids.length} contatos bloqueados.`
          : peerUids.length === 1
            ? 'Contato desbloqueado.'
            : `${peerUids.length} contatos desbloqueados.`
      );
    },
    [updateChatPrefs, exitChatSelection, showToast, chats, localThreads, selectedPeer?.uid, activeMessages]
  );

  const openHelpCenter = useCallback((ctx?: HelpCenterContext) => {
    setHelpModalContext(ctx ?? null);
    setHelpModalOpen(true);
  }, []);

  const handleOpenOfficialSupportChat = useCallback(
    (prefillMessage: string) => {
      setActiveStorefrontOwner(null);
      setChatPrefilledDraft({
        id: `sup_${Date.now()}`,
        peerUid: OFFICIAL_SUPPORT_UID,
        text: prefillMessage,
      });
      void openChatWithPeer({
        uid: OFFICIAL_SUPPORT_UID,
        name: OFFICIAL_SUPPORT_NAME,
        initials: 'CF',
        avatarBg: '#0D2B3E',
        phone: OFFICIAL_SUPPORT_VIRTUAL_LINE,
        role: 'normal',
        hasStorefront: false,
        deliveryPolicyLabel: `Linha Virtual Oficial: ${OFFICIAL_SUPPORT_VIRTUAL_LINE}`,
      });
    },
    [openChatWithPeer]
  );

  // 6. Handle closed-app / locked-screen wake-up via Web Push deep link or Service Worker postMessage
  const processPushWakeAction = useCallback(
    async (params: {
      callId?: string;
      callAction?: string;
      openChatUid?: string;
      openGroupId?: string;
    }) => {
      if (!profile) return;

      if (params.callId) {
        const dedupeKey = `${params.callId}:${params.callAction || 'open'}`;
        if (processedWakeCallIdsRef.current.has(dedupeKey)) return;
        processedWakeCallIdsRef.current.add(dedupeKey);

        if (params.callAction === 'decline') {
          ignoredCallIdsRef.current.add(params.callId);
          setActiveCall(null);
          await updateRealCallStatus(db, params.callId, 'declined', '00:00');
          if (authUser) {
            void triggerRemoteCallPush(authUser, {
              calleeId: profile.uid,
              callId: params.callId,
              callerName: 'Contato',
              callType: 'audio',
              event: 'cancelled',
            });
          }
          showToast('Chamada recusada.');
          return;
        }

        try {
          const snap = await getDoc(doc(db, 'calls', params.callId));
          if (!snap.exists()) {
            showToast('Esta chamada já foi encerrada.');
            return;
          }
          const d = snap.data();
          if (
            d.calleeId !== profile.uid ||
            d.status !== 'ringing' ||
            !d.offerSdp ||
            chatPrefs.blockedUids.includes(String(d.callerId || ''))
          ) {
            showToast('Esta chamada já foi encerrada.');
            return;
          }

          // Only stop server lock-screen push pulses once the user explicitly tapped a notification action (not on passive background ping)
          if (authUser && params.callAction === 'answer') {
            void triggerRemoteCallPush(authUser, {
              calleeId: profile.uid,
              callId: params.callId,
              callerName: String(d.callerName || 'Contato'),
              callType: d.callType === 'video' ? 'video' : 'audio',
              event: 'cancelled',
            });
          }

          const callType: 'audio' | 'video' = d.callType === 'video' ? 'video' : 'audio';
          const callerId = String(d.callerId || '');
          const callerName = String(d.callerName || 'Contato');
          const callerInitials = String(d.callerInitials || getInitials(callerName));
          const callerAvatarColor = String(d.callerAvatarColor || '#0E7A34');
          const offerSdp = String(d.offerSdp);

          let canAutoAnswer = false;
          if (params.callAction === 'answer') {
            const perms = await queryMediaPermissionSnapshot();
            canAutoAnswer =
              perms.mic === 'granted' && (callType === 'audio' || perms.cam === 'granted');
          }

          setActiveCall({
            callId: params.callId,
            direction: 'incoming',
            callType,
            peerId: callerId,
            peerName: callerName,
            peerInitials: callerInitials,
            peerAvatarColor: callerAvatarColor,
            status: canAutoAnswer ? 'connecting' : 'ringing',
            offerSdp,
            localStream: null,
            remoteStream: null,
          });

          if (canAutoAnswer) {
            try {
              const handle = await answerRealIncomingCall({
                db,
                callId: params.callId,
                callerId,
                calleeId: profile.uid,
                callType,
                offerSdp,
                onRemoteStream: (stream) => {
                  setActiveCall((prev) => (prev ? { ...prev, remoteStream: stream } : null));
                },
                onNetworkHealthChange: (networkHealth) => {
                  setActiveCall((prev) => (prev ? { ...prev, networkHealth } : null));
                },
                onStatusChange: (status) => {
                  if (status === 'ended' || status === 'declined' || status === 'missed') {
                    webrtcHandleRef.current?.cleanup();
                    webrtcHandleRef.current = null;
                    setActiveCall(null);
                    showToast('Chamada encerrada.');
                  }
                },
              });
              webrtcHandleRef.current = handle;
              setActiveCall((prev) =>
                prev
                  ? {
                      ...prev,
                      status: 'active',
                      localStream: handle.localStream,
                      remoteStream: handle.remoteStream,
                    }
                  : null
              );
            } catch {
              // If browser requires a fresh tap after cold-start to release mic/cam, keep the ringing UI ready
              setActiveCall((prev) =>
                prev ? { ...prev, status: 'ringing' } : null
              );
            }
          }
        } catch {
          showToast('Não foi possível recuperar os dados da chamada.');
        }
        return;
      }

      if (params.openGroupId) {
        const localGrp = groups.find((g) => g.groupId === params.openGroupId);
        if (localGrp) {
          openGroupChat(localGrp.groupId, localGrp.name);
        } else {
          try {
            const grpSnap = await getDoc(doc(db, 'groups', params.openGroupId));
            if (grpSnap.exists()) {
              const gData = grpSnap.data();
              const members = Array.isArray(gData.memberIds) ? gData.memberIds : [];
              if (members.includes(profile.uid)) {
                openGroupChat(params.openGroupId, String(gData.name || 'Grupo'));
              }
            }
          } catch {
            // ignore inaccessible group deep link
          }
        }
        return;
      }

      if (params.openChatUid) {
        if (isGroupChatId(params.openChatUid)) {
          openGroupChat(params.openChatUid);
          return;
        }
        const matched = contacts.find((c) => c.matchedUid === params.openChatUid);
        if (matched) {
          void openChatWithPeer({
            uid: params.openChatUid,
            name: matched.name,
            initials: matched.initials,
            avatarBg: matched.avatarBg,
            phone: matched.phone,
            role: matched.role,
            hasStorefront: matched.hasStorefront,
            storefrontName: matched.storefrontName,
            deliveryPolicyLabel: matched.deliveryPolicyLabel,
          });
        } else {
          const live = await fetchPublicUserStorefront(params.openChatUid);
          if (live) {
            void openChatWithPeer({
              uid: live.uid,
              name: live.displayName,
              initials: getInitials(live.displayName),
              avatarBg: '#0E7A34',
              role: live.commercialBanned
                ? 'normal'
                : live.commercialMode === 'manufacturer'
                  ? 'manufacturer'
                  : live.commercialMode === 'reseller'
                    ? 'reseller'
                    : 'normal',
              hasStorefront:
                live.hasStorefront &&
                live.subscriptionStatus !== 'expired' &&
                !live.commercialBanned,
              storefrontName: live.storefrontName,
              deliveryPolicyLabel: live.deliveryPolicy.label,
              ratingAverage: live.ratingAverage,
              ratingCount: live.ratingCount,
            });
          }
        }
      }
    },
    [authUser, profile, contacts, groups, openChatWithPeer, openGroupChat, showToast]
  );

  // Check URL query parameters when app is cold-launched from a push notification or WhatsApp Share Target
  const loadPendingSharedInbox = useCallback(async () => {
    const items = await getPendingSharedPayloads();
    if (items.length > 0) {
      setPendingSharedPayloads(items);
    }
  }, []);

  useEffect(() => {
    if (!profile || deviceAuthState !== 'authorized') return;
    const params = new URLSearchParams(window.location.search);
    const incomingCall = params.get('incomingCall') || undefined;
    const callAction = params.get('callAction') || undefined;
    const openChatUid = params.get('openChat') || undefined;
    const openGroupId = params.get('openGroup') || undefined;
    const isSharedLaunch = params.get('shared') === '1';

    if (incomingCall || openChatUid || openGroupId || isSharedLaunch) {
      window.history.replaceState(window.history.state || {}, '', '/');
    }
    if (incomingCall || openChatUid || openGroupId) {
      void processPushWakeAction({
        callId: incomingCall,
        callAction,
        openChatUid,
        openGroupId,
      });
    }
    // Always check IndexedDB share inbox on authorized startup (covers WhatsApp Share Target)
    void loadPendingSharedInbox();
  }, [profile, deviceAuthState, processPushWakeAction, loadPendingSharedInbox]);

  // Load persisted Terms & Privacy consent record for this user/device
  useEffect(() => {
    if (!profile?.uid) {
      setPolicyConsent(null);
      setPolicyCheckedUid(null);
      return;
    }
    setPolicyConsent(getPolicyConsentRecord(profile.uid));
    setPolicyCheckedUid(profile.uid);
  }, [profile?.uid]);

  const handleAcceptPolicyAndAuthorize = useCallback(async () => {
    if (!profile?.uid) return;
    const saved = savePolicyConsentRecord(profile.uid);
    setPolicyConsent(saved);
    setPolicyCheckedUid(profile.uid);

    await authorizeAllZapeiResourcesOnce(authUser);
    setShowPoliciesModal(false);
    showToast('Termos aceitos. Tudo pronto para usar o ChatFi.');
  }, [profile?.uid, authUser, showToast]);

  // Listen for Service Worker notificationclick actions & WhatsApp Web Share Target pings
  useEffect(() => {
    if (!profile || !('serviceWorker' in navigator)) return undefined;
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        payload?: {
          kind?: string;
          callId?: string;
          senderId?: string;
          senderName?: string;
          groupId?: string;
          body?: string;
          messageType?: 'text' | 'audio' | 'image' | 'video';
          action?: string;
        };
      };
      if (msg?.type === 'ZAPEI_SHARED_MEDIA_READY') {
        void loadPendingSharedInbox();
        return;
      }
      if (msg?.type === 'CHATFI_PUSH_SUBSCRIPTION_CHANGED') {
        const currentUser = authUserRef.current;
        if (currentUser) {
          void syncExistingPushSubscriptionWithRetry(currentUser).catch(() => {});
        }
        return;
      }
      if (msg?.type === 'ZAPEI_INCOMING_CALL_PING' && msg.payload?.callId) {
        void processPushWakeAction({ callId: msg.payload.callId });
        return;
      }
      if (msg?.type === 'ZAPEI_INCOMING_MESSAGE_PING' && msg.payload) {
        const activeMatchId = msg.payload.groupId || msg.payload.senderId;
        const isMutedGroup =
          msg.payload.groupId && chatPrefs.mutedChatIds.includes(msg.payload.groupId);
        if (
          !isMutedGroup &&
          msg.payload.senderId !== profile.uid &&
          activeMatchId !== activeOpenPeerIdRef.current
        ) {
          playMessageNotificationSound(
            msg.payload.messageType === 'audio' ? 'audio' : 'text'
          );
        }
        return;
      }
      if (msg?.type !== 'ZAPEI_PUSH_ACTION' || !msg.payload) return;
      if (msg.payload.kind === 'incoming_call' && msg.payload.callId) {
        void processPushWakeAction({
          callId: msg.payload.callId,
          callAction: msg.payload.action,
        });
      } else if (msg.payload.kind === 'new_message' && msg.payload.groupId) {
        void processPushWakeAction({ openGroupId: msg.payload.groupId });
      } else if (msg.payload.kind === 'new_message' && msg.payload.senderId) {
        void processPushWakeAction({ openChatUid: msg.payload.senderId });
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [profile, processPushWakeAction, loadPendingSharedInbox, chatPrefs.mutedChatIds]);

  const shareTargetRecipients = useMemo<ShareTargetRecipient[]>(() => {
    if (!profile) return [];
    const byUid = new Map<string, ShareTargetRecipient>();

    // 1. Recent conversations first
    for (const c of chats) {
      if (!c.otherUid || c.otherUid === profile.uid) continue;
      const contactMatch = contacts.find((ct) => ct.matchedUid === c.otherUid);
      const dirMatch = directoryUsers.find((u) => u.uid === c.otherUid);
      const name = contactMatch?.name || dirMatch?.displayName || c.otherName || 'Contato';
      byUid.set(c.otherUid, {
        uid: c.otherUid,
        name,
        subtitle: dirMatch?.virtualLine || contactMatch?.phone || 'Conversa recente',
        initials: getInitials(name),
        avatarBg: contactMatch?.avatarBg || dirMatch?.avatarColor || '#0E7A34',
        avatarUrl: dirMatch?.avatarUrl,
      });
    }

    // 2. Registered contacts in user's phonebook
    for (const ct of contacts) {
      if (!ct.matchedUid || ct.matchedUid === profile.uid || byUid.has(ct.matchedUid)) continue;
      const dirMatch = directoryUsers.find((u) => u.uid === ct.matchedUid);
      byUid.set(ct.matchedUid, {
        uid: ct.matchedUid,
        name: ct.name,
        subtitle: dirMatch?.virtualLine || ct.phone || 'Contato ChatFi',
        initials: ct.initials || getInitials(ct.name),
        avatarBg: ct.avatarBg || dirMatch?.avatarColor || '#0E7A34',
        avatarUrl: dirMatch?.avatarUrl,
      });
    }

    return Array.from(byUid.values());
  }, [chats, contacts, directoryUsers, profile]);

  const handleDismissSharedPayloads = useCallback(async () => {
    const ids = pendingSharedPayloads.map((p) => p.id);
    setPendingSharedPayloads([]);
    await clearPendingSharedPayloads(ids);
  }, [pendingSharedPayloads]);

  // Track previous main tabs so Android Back (◀) returns to the previous visited tab and then 'chats'
  const tabHistoryRef = useRef<MainTab[]>([]);
  const prevActiveTabRef = useRef<MainTab>(activeTab);
  const poppingTabBackRef = useRef(false);

  useEffect(() => {
    const prev = prevActiveTabRef.current;
    prevActiveTabRef.current = activeTab;
    if (poppingTabBackRef.current) {
      poppingTabBackRef.current = false;
      return;
    }
    if (activeTab === 'chats') {
      tabHistoryRef.current = [];
      return;
    }
    if (prev !== activeTab) {
      tabHistoryRef.current = [
        ...tabHistoryRef.current.filter((t) => t !== prev && t !== activeTab),
        prev,
      ].slice(-6);
    }
  }, [activeTab]);

  // Android system Back arrow (◀) & browser Back navigation across all app layers
  useSystemBackHandler(
    activeTab === 'chats' && !selectedPeer && !selectedGroupId && chatSearch.trim().length > 0,
    () => setChatSearch(''),
    BACK_PRIORITY.SEARCH
  );
  useSystemBackHandler(
    activeTab !== 'chats',
    () => {
      const nextBackTab = tabHistoryRef.current.pop() || 'chats';
      poppingTabBackRef.current = true;
      setActiveTab(nextBackTab);
    },
    BACK_PRIORITY.TAB,
    activeTab
  );
  useSystemBackHandler(
    Boolean(selectedPeer),
    () => setSelectedPeer(null),
    BACK_PRIORITY.SCREEN,
    selectedPeer?.uid || ''
  );
  useSystemBackHandler(
    Boolean(selectedGroupId),
    () => setSelectedGroupId(null),
    BACK_PRIORITY.SCREEN,
    selectedGroupId || ''
  );
  useSystemBackHandler(
    Boolean(activeStorefrontOwner),
    () => setActiveStorefrontOwner(null),
    BACK_PRIORITY.SCREEN + 2,
    activeStorefrontOwner?.uid || ''
  );
  useSystemBackHandler(
    showEditProfile,
    () => setShowEditProfile(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(trialPromptRole),
    () => setTrialPromptRole(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    showBillingModal,
    () => setShowBillingModal(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    showPoliciesModal,
    () => setShowPoliciesModal(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    helpModalOpen,
    () => setHelpModalOpen(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    showCreateGroupModal,
    () => setShowCreateGroupModal(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    showGroupInvitesModal,
    () => setShowGroupInvitesModal(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    showGroupInfoModal,
    () => setShowGroupInfoModal(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(leaveGroupConfirmTarget),
    () => setLeaveGroupConfirmTarget(null),
    BACK_PRIORITY.MODAL + 1
  );
  useSystemBackHandler(
    Boolean(deleteGroupConfirmTarget),
    () => setDeleteGroupConfirmTarget(null),
    BACK_PRIORITY.MODAL + 1
  );
  useSystemBackHandler(
    pendingSharedPayloads.length > 0,
    () => {
      void handleDismissSharedPayloads();
    },
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    showChatListMenu,
    () => setShowChatListMenu(false),
    BACK_PRIORITY.DRAWER + 1
  );
  useSystemBackHandler(
    activeTab === 'chats' && !selectedPeer && !selectedGroupId && selectedChatIds.size > 0,
    exitChatSelection,
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    activeTab === 'chats' &&
      !selectedPeer &&
      !selectedGroupId &&
      (chatListFilter === 'archived' || chatListFilter === 'locked'),
    () => setChatListFilter('all'),
    BACK_PRIORITY.SEARCH
  );
  useSystemBackHandler(
    Boolean(contactModalTarget),
    () => setContactModalTarget(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(shortcutModalTarget),
    () => setShortcutModalTarget(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(lockPinModal),
    () => setLockPinModal(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(addToListTarget),
    () => setAddToListTarget(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(chatConfirmModal),
    () => setChatConfirmModal(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(avatarPreview),
    () => setAvatarPreview(null),
    BACK_PRIORITY.LIGHTBOX
  );

  const handleSendSharedContent = useCallback(
    async (params: {
      recipients: ShareTargetRecipient[];
      items: PreparedShareItem[];
      textMessage: string;
      caption: string;
      onProgress?: (current: number, total: number) => void;
    }) => {
      if (!profile || !authUser) return;
      const { recipients, items, textMessage, caption, onProgress } = params;

      const totalOps =
        recipients.length * (items.length + (textMessage ? 1 : 0));
      let completedOps = 0;

      // Pre-compress shared images once before sending to 1 or multiple recipients
      const preparedBlobs = await Promise.all(
        items.map(async (item) => {
          if (item.kind === 'image') {
            try {
              const imgFile = new File([item.blob], item.name, {
                type: item.mimeType || 'image/jpeg',
              });
              const compressed = await compressImageFileToBlob(
                imgFile,
                MAX_IMAGE_WIDTH,
                IMAGE_JPEG_QUALITY
              );
              return { item, blob: compressed.blob, mimeType: compressed.mimeType };
            } catch {
              return { item, blob: item.blob, mimeType: item.mimeType || 'image/jpeg' };
            }
          }
          return { item, blob: item.blob, mimeType: item.mimeType };
        })
      );

      for (const target of recipients) {
        for (let idx = 0; idx < preparedBlobs.length; idx += 1) {
          const { item, blob, mimeType } = preparedBlobs[idx];
          completedOps += 1;
          onProgress?.(completedOps, Math.max(1, totalOps));

          if (!isOnline) {
            if (
              (item.kind === 'image' || item.kind === 'audio' || item.kind === 'pdf') &&
              blob.size <= 330 * 1024
            ) {
              const dataUrl = await blobToDataUrl(blob);
              const isPdfItem = item.kind === 'pdf';
              const resolvedOfflineType: 'image' | 'audio' =
                item.kind === 'audio' ? 'audio' : 'image';
              await sendOrQueueMessage(
                {
                  senderId: profile.uid,
                  senderName: profile.name,
                  senderAvatarUrl: profile.avatarUrl,
                  recipientId: target.uid,
                  recipientName: target.name,
                  type: resolvedOfflineType,
                  text:
                    item.kind === 'audio'
                      ? `Mensagem de voz (${item.durationLabel || '0:00'})`
                      : isPdfItem
                        ? item.name || 'Documento.pdf'
                        : (idx === 0 && caption) || 'Foto',
                  mediaUrl: dataUrl,
                  mediaMimeType: isPdfItem ? 'application/pdf' : mimeType,
                  audioDuration: item.kind === 'audio' ? item.durationLabel || '0:00' : undefined,
                  pushPreviewText:
                    item.kind === 'audio'
                      ? `Áudio (${item.durationLabel || '0:00'})`
                      : isPdfItem
                        ? `PDF: ${item.name || 'Documento.pdf'}`
                        : caption || 'Foto',
                  pushMessageType: resolvedOfflineType,
                },
                authUser
              );
            } else {
              throw new Error(
                'Sem conexão para enviar arquivos grandes compartilhados. Conecte-se à internet e tente novamente.'
              );
            }
          } else {
            const isPdfItem = item.kind === 'pdf';
            const resolvedOnlineType: 'image' | 'audio' | 'video' =
              item.kind === 'pdf' ? 'image' : item.kind;
            await sendMediaWithTransitBridge({
              myUid: profile.uid,
              myName: profile.name,
              myAvatarUrl: profile.avatarUrl,
              recipientId: target.uid,
              recipientName: target.name,
              mediaType: resolvedOnlineType,
              blob,
              mimeType: isPdfItem ? 'application/pdf' : mimeType,
              durationLabel:
                item.kind === 'audio'
                  ? item.durationLabel || '0:00'
                  : item.kind === 'video'
                    ? item.durationLabel || undefined
                    : undefined,
              caption: isPdfItem
                ? item.name || 'Documento.pdf'
                : item.kind === 'image' || item.kind === 'video'
                  ? idx === 0
                    ? caption || (item.kind === 'image' ? 'Foto' : undefined)
                    : item.kind === 'image'
                      ? 'Foto'
                      : undefined
                  : undefined,
              fileName: item.name,
              authUser,
            });
          }
        }

        if (textMessage) {
          completedOps += 1;
          onProgress?.(completedOps, Math.max(1, totalOps));
          await sendOrQueueMessage(
            {
              senderId: profile.uid,
              senderName: profile.name,
              senderAvatarUrl: profile.avatarUrl,
              recipientId: target.uid,
              recipientName: target.name,
              type: 'text',
              text: textMessage,
              pushPreviewText: textMessage,
              pushMessageType: 'text',
            },
            authUser
          );
        }
      }

      const ids = pendingSharedPayloads.map((p) => p.id);
      setPendingSharedPayloads([]);
      await clearPendingSharedPayloads(ids);

      // Open the first chosen chat automatically so the user sees the sent photo/audio right away
      const first = recipients[0];
      if (first) {
        const dirMatch = directoryUsers.find((u) => u.uid === first.uid);
        void openChatWithPeer({
          uid: first.uid,
          name: first.name,
          phone: dirMatch?.virtualLine || first.subtitle,
          initials: first.initials,
          avatarBg: first.avatarBg,
          avatarUrl: first.avatarUrl,
          role: dirMatch?.role || 'normal',
          hasStorefront: Boolean(dirMatch?.hasStorefront),
          storefrontName: dirMatch?.storefrontName,
        });
      }

      showToast(
        recipients.length === 1
          ? `Conteúdo compartilhado enviado para ${recipients[0].name}!`
          : `Conteúdo compartilhado enviado para ${recipients.length} conversas!`
      );
    },
    [
      profile,
      authUser,
      isOnline,
      pendingSharedPayloads,
      directoryUsers,
      openChatWithPeer,
      showToast,
    ]
  );

  const openStorefrontByUid = useCallback(
    async (
      uid: string,
      initialTab: 'catalog' | 'cart' | 'orders' = 'catalog'
    ) => {
      const [owner, bundle] = await Promise.all([
        fetchPublicUserStorefront(uid, { forceRefresh: true }),
        fetchStorefrontCatalogBundle(uid, { forceRefresh: true }),
      ]);
      if (bundle) {
        hydratedStorefrontBundleUidsRef.current.add(uid);
        mergeCatalogBundleIntoState(bundle);
      }
      if (!owner) {
        showToast('Vitrine não encontrada.');
        return;
      }
      setActiveStorefrontInitialTab(initialTab);
      setActiveStorefrontOwner(owner);
    },
    [showToast, mergeCatalogBundleIntoState]
  );

  // --- COMMERCIAL WORKFLOW HANDLERS ---

  const handleSelectCommercialMode = useCallback(
    async (targetMode: CommercialMode) => {
      if (!profile) return;
      if (targetMode === 'buyer') {
        await persistProfileUpdate({ commercialMode: 'buyer' });
        showToast('Modo Padrão (Comprador gratuito) selecionado.');
        return;
      }

      if (profile.commercialBanned) {
        showToast(
          'Os modos Anuncie e Comissão estão temporariamente suspensos para análise. Contate o suporte para revisão.'
        );
        return;
      }

      const banCheck = await checkCommercialBanStatus({
        uid: profile.uid,
        phone: profile.phone,
        phoneHash: profile.phoneHash,
        virtualLine: profile.virtualLine,
      });
      if (banCheck.banned) {
        showToast(
          banCheck.reason ||
            'Os modos Anuncie e Comissão estão temporariamente suspensos para esta conta.'
        );
        return;
      }

      const alreadyActivated =
        (targetMode === 'manufacturer' && profile.manufacturerActivated) ||
        (targetMode === 'reseller' && profile.resellerActivated);

      // Require validated CPF before enabling or entering Manufacturer / Reseller modes
      if (!alreadyActivated || !profile.cpfVerified) {
        setTrialPromptRole(targetMode);
        return;
      }

      await persistProfileUpdate({
        commercialMode: targetMode,
      });
      setActiveTab('commercial');
    },
    [profile, persistProfileUpdate, showToast]
  );

  const handleConfirmTrialActivation = useCallback(
    async (businessName: string, cpfRaw?: string) => {
      if (!profile || !trialPromptRole) return;

      if (profile.commercialBanned) {
        throw new Error(
          'Os modos Anuncie e Comissão estão suspensos para esta conta. Solicite revisão pela Central de Ajuda.'
        );
      }

      let verifiedCpfHash: string | undefined;
      if (!profile.cpfVerified) {
        const res = await verifyAndBindCpfForCommercialRole({
          uid: profile.uid,
          cpfRaw: cpfRaw || '',
          phone: authUser?.phoneNumber || profile.phone,
          phoneHash: profile.phoneHash,
          virtualLine: profile.virtualLine,
          authMethod: authUser?.phoneNumber ? 'phone' : profile.authMethod,
        });
        if (!res.ok) {
          throw new Error(
            res.message ||
              'Não foi possível validar o CPF para liberar o modo comercial.'
          );
        }
        verifiedCpfHash = res.cpfHash;
      } else {
        const banCheck = await checkCommercialBanStatus({
          uid: profile.uid,
          phone: profile.phone,
          phoneHash: profile.phoneHash,
          virtualLine: profile.virtualLine,
        });
        if (banCheck.banned) {
          throw new Error(
            banCheck.reason ||
              'Os modos Anuncie e Comissão estão temporariamente suspensos para este CPF/conta.'
          );
        }
      }

      const cleanedName = businessName.trim() || profile.name;
      const hasUsedTrialOrPlan =
        profile.trialEndsAt > 0 ||
        (profile.subscriptionEndsAt ?? 0) > 0 ||
        profile.rawSubscriptionStatus === 'expired' ||
        profile.subscriptionStatus === 'expired';
      const isPlanExpired = profile.subscriptionStatus === 'expired';
      const canStartInitialTrial =
        !hasUsedTrialOrPlan && profile.subscriptionStatus === 'free';
      const nextTrialEndsAt = canStartInitialTrial
        ? computeNext30DayTrialEndMs(0)
        : profile.trialEndsAt;

      try {
        await persistProfileUpdate({
          commercialMode: isPlanExpired ? profile.commercialMode : trialPromptRole,
          cpfVerified: true,
          ...(verifiedCpfHash ? { cpfHash: verifiedCpfHash } : {}),
          manufacturerActivated:
            trialPromptRole === 'manufacturer' ? true : profile.manufacturerActivated,
          resellerActivated:
            trialPromptRole === 'reseller' ? true : profile.resellerActivated,
          factoryName:
            trialPromptRole === 'manufacturer' ? cleanedName : profile.factoryName,
          storefrontName:
            trialPromptRole === 'reseller'
              ? cleanedName
              : profile.resellerActivated
                ? profile.storefrontName
                : cleanedName,
          ...(canStartInitialTrial
            ? {
                subscriptionStatus: 'trial' as const,
                trialEndsAt: nextTrialEndsAt,
              }
            : {}),
        });
      } catch (err) {
        throw new Error(
          formatUserFacingFirestoreError(
            err,
            'Não foi possível ativar este modo comercial agora. Tente novamente.'
          )
        );
      }

      setTrialPromptRole(null);
      if (isPlanExpired) {
        setShowBillingModal(true);
        showToast(
          'Dados comerciais salvos! Conclua o pagamento de R$ 59,90 para reativar seu plano por 30 dias.'
        );
        return;
      }
      setActiveTab('commercial');
      showToast(
        trialPromptRole === 'manufacturer'
          ? `Painel Anuncie "${cleanedName}" ativado! Você já pode publicar seus anúncios.`
          : `Painel Comissão "${cleanedName}" ativado! Você já pode conectar seus fornecedores.`
      );
    },
    [authUser, profile, trialPromptRole, persistProfileUpdate, showToast]
  );

  const confirmOrderDeliveryRef = useRef<
    ((order: MixedOrder, options?: { autoCompletedAfter20Days?: boolean }) => Promise<boolean>) | null
  >(null);

  const handleSubmitCommercialReview = useCallback(
    async (params: {
      orderId: string;
      orderCode: string;
      subOrderId?: string;
      targetUid: string;
      targetName: string;
      targetRole: TargetCommercialRole;
      reviewerRole: 'buyer' | 'reseller';
      stars: 1 | 2 | 3 | 4 | 5;
      comment: string;
      confirmDeliveryToo?: boolean;
    }) => {
      if (!profile) return;
      const res = await submitCommercialReview({
        ...params,
        reviewerId: profile.uid,
        reviewerName: profile.name,
      });
      const nowLabel = new Date().toLocaleString('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
      });
      const optimisticReview: CommercialReview = {
        id: res.reviewId,
        orderId: params.orderId,
        orderCode: params.orderCode,
        subOrderId: params.subOrderId,
        reviewerId: profile.uid,
        reviewerName: profile.name,
        reviewerRole: params.reviewerRole,
        targetUid: params.targetUid,
        targetName: params.targetName,
        targetRole: params.targetRole,
        stars: params.stars,
        comment: params.comment.trim(),
        createdAt: nowLabel,
        updatedAt: nowLabel,
        createdAtMs: Date.now(),
      };
      setWrittenReviews((prev) => {
        const filtered = prev.filter(
          (r) =>
            r.id !== optimisticReview.id &&
            !(
              r.orderId === optimisticReview.orderId &&
              r.reviewerId === optimisticReview.reviewerId &&
              r.targetUid === optimisticReview.targetUid &&
              r.targetRole === optimisticReview.targetRole
            )
        );
        const next = [optimisticReview, ...filtered];
        try {
          localStorage.setItem(
            `chatfi_written_reviews_v1_${profile.uid}`,
            JSON.stringify(next)
          );
        } catch {
          // ignore localStorage quota errors
        }
        return next;
      });
      if (params.confirmDeliveryToo && params.reviewerRole === 'buyer') {
        const orderObj = effectiveOrders.find((o) => o.id === params.orderId);
        if (orderObj && orderObj.status !== 'completed' && confirmOrderDeliveryRef.current) {
          try {
            const ok = await confirmOrderDeliveryRef.current(orderObj);
            if (ok) {
              showToast(
                `Avaliação de ${params.stars} estrela(s) registrada e recebimento do pedido ${params.orderCode} confirmado!`
              );
              return;
            }
          } catch (confirmErr) {
            showToast(
              `Avaliação de ${params.stars} estrela(s) salva, mas não foi possível concluir o recebimento agora: ${
                confirmErr instanceof Error ? confirmErr.message : 'tente confirmar no pedido.'
              }`
            );
            return;
          }
        }
      }
      showToast(`Avaliação de ${params.stars} estrela(s) registrada!`);
    },
    [profile, showToast, effectiveOrders]
  );

  const buyerReviewedStarsByOrderId = useMemo(() => {
    const map = new Map<string, number>();
    if (!profile?.uid) return map;
    for (const rev of writtenReviews) {
      if (rev.reviewerId === profile.uid && rev.orderId && typeof rev.stars === 'number') {
        map.set(rev.orderId, rev.stars);
      }
    }
    return map;
  }, [writtenReviews, profile?.uid]);

  const handleOpenOrderReviewModal = useCallback(
    (order: MixedOrder) => {
      if (!profile || order.buyerId !== profile.uid) return;
      const alreadyRatedStars = buyerReviewedStarsByOrderId.get(order.id);
      if (alreadyRatedStars) {
        showToast(`Você já avaliou este pedido com ${alreadyRatedStars} ★.`);
        return;
      }
      const targetUid = order.resellerId || order.factoryIds[0] || '';
      if (!targetUid || targetUid === profile.uid) return;
      const isDirectManufacturer =
        order.factoryIds.length > 0 && order.factoryIds.includes(targetUid);
      const targetRole: TargetCommercialRole = isDirectManufacturer ? 'manufacturer' : 'reseller';
      const targetDir = directoryByUid.get(targetUid);
      const targetName =
        order.storefrontName ||
        targetDir?.storefrontName ||
        targetDir?.displayName ||
        'Vitrine ChatFi';
      const existingReview = writtenReviews.find(
        (r) =>
          r.orderId === order.id &&
          r.reviewerId === profile.uid &&
          r.targetUid === targetUid
      );
      const matchedSub =
        order.subOrders.find((s) => s.status === 'dispatched' || s.status === 'completed') ||
        order.subOrders[0];
      setChatReviewTarget({
        orderId: order.id,
        orderCode: order.orderCode,
        subOrderId: matchedSub?.id,
        targetUid,
        targetName,
        targetRole,
        reviewerRole: 'buyer',
        canAlsoConfirmDelivery: order.status !== 'completed',
        existingReview,
      });
    },
    [profile, directoryByUid, writtenReviews, buyerReviewedStarsByOrderId, showToast]
  );

  const handleSubmitDeliveryReport = useCallback(
    async (params: {
      orderId: string;
      orderCode: string;
      subOrderId?: string;
      subOrderCode?: string;
      reportedUid: string;
      reportedName: string;
      reportedRole: TargetCommercialRole;
      reporterRole: 'buyer' | 'reseller';
      reason: string;
      description: string;
    }) => {
      if (!profile) throw new Error('Sessão inválida.');
      const res = await submitDeliveryBadFaithReport({
        ...params,
        reporterId: profile.uid,
        reporterName: profile.name,
        reporterVirtualLine: profile.virtualLine || profile.phone,
      });
      showToast(
        `Ocorrência ${res.reportCode} registrada e vinculada ao chamado ${res.ticketCode}.`
      );
      return res;
    },
    [profile, showToast]
  );

  const handleConfirmConference = useCallback(
    async (
      sub: SubOrder,
      decisions: Record<string, 'available' | 'unavailable'>
    ) => {
      const parent = effectiveOrders.find((o) => o.id === sub.parentOrderId);
      const updatedItems = sub.items.map((item) => ({
        ...item,
        availability: decisions[item.id] ?? 'available',
      }));

      // Deduct stock only for legacy orders that didn't reserve stock atomically at checkout
      if (!parent?.stockReserved) {
        for (const item of updatedItems) {
          if (item.availability === 'available') {
            const prod = products.find((p) => p.id === item.productId);
            if (prod) {
              const colorKey = normalizeColorKey(item.selectedColor);
              if (prod.colorVariants && prod.colorVariants.length > 0 && colorKey) {
                const adjusted = adjustColorVariantsStock(
                  prod.colorVariants,
                  new Map([[colorKey, item.boxesRequested]]),
                  'deduct'
                );
                await updateRealProductStock(
                  prod.id,
                  adjusted.nextTotalStock,
                  adjusted.nextTotalStock === 0 ? true : prod.isSoldOutToday,
                  adjusted.nextVariants
                );
              } else {
                const nextStock = Math.max(0, prod.stockBoxes - item.boxesRequested);
                await updateRealProductStock(
                  prod.id,
                  nextStock,
                  nextStock === 0 ? true : prod.isSoldOutToday
                );
              }
            }
          }
        }
      } else {
        // Restore any item marked unavailable during partial conference back to product stock
        for (const item of updatedItems) {
          if (item.availability === 'unavailable') {
            const prod = products.find((p) => p.id === item.productId);
            if (prod && item.boxesRequested > 0) {
              const colorKey = normalizeColorKey(item.selectedColor);
              if (prod.colorVariants && prod.colorVariants.length > 0 && colorKey) {
                const adjusted = adjustColorVariantsStock(
                  prod.colorVariants,
                  new Map([[colorKey, item.boxesRequested]]),
                  'restore'
                );
                await updateRealProductStock(
                  prod.id,
                  adjusted.nextTotalStock,
                  false,
                  adjusted.nextVariants
                );
              } else {
                const nextStock = prod.stockBoxes + item.boxesRequested;
                await updateRealProductStock(prod.id, nextStock, false);
              }
            }
          }
        }
      }

      const availableItems = updatedItems.filter((i) => i.availability === 'available');
      const newFactoryCost = availableItems.reduce(
        (sum, i) => sum + i.boxesRequested * i.unitFactoryPrice,
        0
      );
      const newBuyerSubtotal = availableItems.reduce(
        (sum, i) => sum + i.boxesRequested * i.unitBuyerPrice,
        0
      );

      const newSubStatus: OrderStatus =
        availableItems.length === 0
          ? 'cancelled'
          : availableItems.length < updatedItems.length
            ? 'partial_confirmed'
            : 'confirmed';

      await updateRealSubOrder(sub.id, {
        items: updatedItems,
        factoryCost: newFactoryCost,
        buyerSubtotal: newBuyerSubtotal,
        status: newSubStatus,
      });

      // Update Layer 1 payment for this sub-order (best-effort so parent order status always updates)
      await updateRealPayment(`pay_fr_${sub.id}`, {
        amount: newFactoryCost,
        ...(newSubStatus === 'cancelled' ? { status: 'Cancelado' as PaymentStatus } : {}),
      }).catch(() => {});

      // Recompute parent order totals & Split breakdown & Layer 2 payment
      if (parent) {
        const mergedSubs = parent.subOrders.map((s) =>
          s.id === sub.id
            ? {
                ...s,
                items: updatedItems,
                factoryCost: newFactoryCost,
                buyerSubtotal: newBuyerSubtotal,
                status: newSubStatus,
              }
            : s
        );
        const allMergedSubsConfirmed = mergedSubs.every(
          (s) => s.status !== 'pending_inquiry' && s.status !== 'checking_stock'
        );
        const isPartialMultiFactoryView =
          parent.factoryIds.length > 1 && mergedSubs.length < parent.factoryIds.length;
        const noItemsCut = availableItems.length === updatedItems.length;

        if (isPartialMultiFactoryView && noItemsCut) {
          // Multi-factory order viewed by one factory with all items available: don't zero out other factories' totals
          if (allMergedSubsConfirmed && parent.factoryIds.length <= mergedSubs.length) {
            await updateRealOrder(parent.id, { status: 'confirmed' });
          }
        } else {
          const totalFactory = mergedSubs.reduce((acc, s) => acc + s.factoryCost, 0);
          const totalBuyerSub = mergedSubs.reduce((acc, s) => acc + s.buyerSubtotal, 0);
          const maxCommission = Math.max(0, totalBuyerSub - totalFactory);
          const clampedDiscount = Math.min(parent.discountAmount, maxCommission);
          const finalBuyer = Math.max(totalFactory, totalBuyerSub - clampedDiscount);

          const nextBreakdown = calculateOrderSplit({
            orderTotal: finalBuyer,
            factoryCostTotal: totalFactory,
            paymentMethod: parent.paymentMethod || 'pix',
            installments: parent.installments || 1,
            isDirectManufacturerSale:
              parent.factoryIds.length === 1 &&
              parent.factoryIds[0] === parent.resellerId &&
              Math.abs(finalBuyer - totalFactory) < 0.01,
            subOrders: mergedSubs.map((s) => ({
              id: s.id,
              subOrderCode: s.subOrderCode,
              factoryId: s.factoryId,
              factoryName: s.factoryName,
              factoryCost: s.factoryCost,
            })),
          });

          const subSplit = nextBreakdown.subOrderSplits.find((sp) => sp.subOrderId === sub.id);
          if (subSplit) {
            await updateRealPayment(`pay_fr_${sub.id}`, {
              netAmount: subSplit.factoryNetAmount,
            }).catch(() => {});
          }

          const nextParentStatus: OrderStatus =
            newSubStatus === 'cancelled' && mergedSubs.every((s) => s.status === 'cancelled')
              ? 'cancelled'
              : allMergedSubsConfirmed
                ? mergedSubs.some((s) => s.status === 'partial_confirmed')
                  ? 'partial_confirmed'
                  : 'confirmed'
                : parent.status;

          await updateRealOrder(parent.id, {
            factoryCostTotal: totalFactory,
            buyerSubtotal: totalBuyerSub,
            discountAmount: clampedDiscount,
            buyerFinalTotal: finalBuyer,
            status: nextParentStatus,
            ...(availableItems.length > 0 && !parent.stockReserved
              ? { stockReserved: true }
              : {}),
            buyerChargedTotal: nextBreakdown.buyerChargedTotal,
            gatewayFee: nextBreakdown.gatewayFee,
            platformFeeGross: nextBreakdown.platformGrossFee,
            platformFeeNet: nextBreakdown.platformNetFee,
            minimumFeeApplied: nextBreakdown.minimumRuleApplied,
            splitFactoryNet: nextBreakdown.factoryNetTotal,
            splitResellerNet: nextBreakdown.resellerNetTotal,
          });

          setOrders((prev) =>
            prev.map((o) =>
              o.id === parent.id
                ? {
                    ...o,
                    status: nextParentStatus,
                    factoryCostTotal: totalFactory,
                    buyerSubtotal: totalBuyerSub,
                    discountAmount: clampedDiscount,
                    buyerFinalTotal: finalBuyer,
                    buyerChargedTotal: nextBreakdown.buyerChargedTotal,
                    subOrders: mergedSubs,
                  }
                : o
            )
          );
          setOlderOrders((prev) =>
            prev.map((o) =>
              o.id === parent.id
                ? {
                    ...o,
                    status: nextParentStatus,
                    factoryCostTotal: totalFactory,
                    buyerSubtotal: totalBuyerSub,
                    discountAmount: clampedDiscount,
                    buyerFinalTotal: finalBuyer,
                    buyerChargedTotal: nextBreakdown.buyerChargedTotal,
                    subOrders: mergedSubs,
                  }
                : o
            )
          );

          if (profile && parent.resellerId === profile.uid) {
            await updateRealPayment(`pay_rb_${parent.id}`, {
              amount: finalBuyer,
              costReference: totalFactory,
              gatewayFee: nextBreakdown.gatewayFee,
              platformFeeGross: nextBreakdown.platformGrossFee,
              platformFeeNet: nextBreakdown.platformNetFee,
              netAmount: nextBreakdown.resellerNetTotal,
              ...(nextParentStatus === 'cancelled'
                ? { status: 'Cancelado' as PaymentStatus }
                : {}),
            }).catch(() => {});
          }
        }
      }
    },
    [products, effectiveOrders, profile]
  );

  // Reseller-side automatic Layer 2 reconciliation when a connected factory performs a partial stock cut
  useEffect(() => {
    if (!profile) return;
    for (const order of effectiveOrders) {
      if (order.resellerId !== profile.uid) continue;
      const layer2Pay = effectivePayments.find(
        (p) => p.id === `pay_rb_${order.id}` && p.ownerId === profile.uid
      );
      if (
        layer2Pay &&
        (Math.abs(layer2Pay.amount - order.buyerFinalTotal) > 0.01 ||
          Math.abs((layer2Pay.costReference ?? 0) - order.factoryCostTotal) > 0.01)
      ) {
        void updateRealPayment(layer2Pay.id, {
          amount: order.buyerFinalTotal,
          costReference: order.factoryCostTotal,
          ...(typeof order.gatewayFee === 'number' ? { gatewayFee: order.gatewayFee } : {}),
          ...(typeof order.platformFeeGross === 'number'
            ? { platformFeeGross: order.platformFeeGross }
            : {}),
          ...(typeof order.platformFeeNet === 'number'
            ? { platformFeeNet: order.platformFeeNet }
            : {}),
          ...(typeof order.splitResellerNet === 'number'
            ? { netAmount: order.splitResellerNet }
            : {}),
        }).catch(() => {});
      }
    }
  }, [effectiveOrders, effectivePayments, profile]);

  const handleApplyPunctualDiscount = useCallback(
    async (order: MixedOrder, mode: 'fixed' | 'percent', value: number) => {
      const maxCommission = Math.max(0, order.buyerSubtotal - order.factoryCostTotal);
      const rawDiscount =
        mode === 'fixed' ? value : (order.buyerSubtotal * value) / 100;
      const clampedDiscount = Number(
        Math.min(maxCommission, Math.max(0, rawDiscount)).toFixed(2)
      );
      const finalTotal = Number(
        Math.max(order.factoryCostTotal, order.buyerSubtotal - clampedDiscount).toFixed(2)
      );

      const nextBreakdown = calculateOrderSplit({
        orderTotal: finalTotal,
        factoryCostTotal: order.factoryCostTotal,
        paymentMethod: order.paymentMethod || 'pix',
        installments: order.installments || 1,
        isDirectManufacturerSale:
          order.factoryIds.length === 1 &&
          order.factoryIds[0] === order.resellerId &&
          Math.abs(finalTotal - order.factoryCostTotal) < 0.01,
        subOrders: order.subOrders.map((s) => ({
          id: s.id,
          subOrderCode: s.subOrderCode,
          factoryId: s.factoryId,
          factoryName: s.factoryName,
          factoryCost: s.factoryCost,
        })),
      });

      await updateRealOrder(order.id, {
        discountMode: mode,
        discountValue: value,
        discountAmount: clampedDiscount,
        buyerFinalTotal: finalTotal,
        buyerChargedTotal: nextBreakdown.buyerChargedTotal,
        gatewayFee: nextBreakdown.gatewayFee,
        platformFeeGross: nextBreakdown.platformGrossFee,
        platformFeeNet: nextBreakdown.platformNetFee,
        minimumFeeApplied: nextBreakdown.minimumRuleApplied,
        splitFactoryNet: nextBreakdown.factoryNetTotal,
        splitResellerNet: nextBreakdown.resellerNetTotal,
      });
      await updateRealPayment(`pay_rb_${order.id}`, {
        amount: finalTotal,
        gatewayFee: nextBreakdown.gatewayFee,
        platformFeeGross: nextBreakdown.platformGrossFee,
        platformFeeNet: nextBreakdown.platformNetFee,
        netAmount: nextBreakdown.resellerNetTotal,
      });
    },
    []
  );

  const handleGenerateAsaasChargeForOrder = useCallback(
    async (
      order: MixedOrder,
      paymentMethod: SplitPaymentMethod,
      installments: number,
      extraCustomerInfo?: { cpfCnpj?: string }
    ): Promise<CreateAsaasChargeResult> => {
      const chargeResult = await createAsaasSplitCharge({
        orderId: order.id,
        paymentMethod,
        installments,
        customerInfo: {
          name: order.buyerName || profile?.name,
          email: profile?.email,
          phone: profile?.phone,
          ...(extraCustomerInfo?.cpfCnpj ? { cpfCnpj: extraCustomerInfo.cpfCnpj } : {}),
        },
      });
      const b = chargeResult.splitBreakdown;
      await updateRealOrder(order.id, {
        paymentMethod: b.paymentMethod,
        installments: b.installments,
        buyerChargedTotal: b.buyerChargedTotal,
        gatewayFee: b.gatewayFee,
        platformFeeGross: b.platformGrossFee,
        platformFeeNet: b.platformNetFee,
        minimumFeeApplied: b.minimumRuleApplied,
        splitFactoryNet: b.factoryNetTotal,
        splitResellerNet: b.resellerNetTotal,
        asaasChargeId: chargeResult.chargeId,
        asaasChargeStatus: chargeResult.status,
        ...(chargeResult.invoiceUrl ? { asaasInvoiceUrl: chargeResult.invoiceUrl } : {}),
        ...(isRealPixCopyPastePayload(chargeResult.pixCopyPaste)
          ? { asaasPixPayload: chargeResult.pixCopyPaste }
          : {}),
      }).catch(() => {});
      if (profile?.uid === order.resellerId) {
        await updateRealPayment(`pay_rb_${order.id}`, {
          method: b.paymentMethod === 'credit_card' ? 'Cartão' : 'À vista',
          gatewayFee: b.gatewayFee,
          platformFeeGross: b.platformGrossFee,
          platformFeeNet: b.platformNetFee,
          netAmount: b.resellerNetTotal,
          asaasChargeId: chargeResult.chargeId,
          asaasChargeStatus: chargeResult.status,
        }).catch(() => {});
        for (const sub of order.subOrders) {
          await updateRealPayment(`pay_fr_${sub.id}`, {
            asaasChargeId: chargeResult.chargeId,
            asaasChargeStatus: chargeResult.status,
          }).catch(() => {});
        }
      } else if (profile?.uid === order.buyerId) {
        await updateRealPayment(`pay_rb_${order.id}`, {
          asaasChargeId: chargeResult.chargeId,
          asaasChargeStatus: chargeResult.status,
        }).catch(() => {});
      }
      return chargeResult;
    },
    [profile?.uid, profile?.name, profile?.email, profile?.phone]
  );

  const handleSyncAsaasOrderStatus = useCallback(
    async (order: MixedOrder): Promise<AsaasOrderStatusResult | null> => {
      const statusRes = await fetchAsaasOrderStatus(order.id);
      if (!statusRes.found) {
        showToast(`Nenhuma cobrança Asaas encontrada no servidor para ${order.orderCode}.`);
        return statusRes;
      }
      const nextAsaasStatus = statusRes.asaasStatus || statusRes.mappedPaymentStatus;
      const confirmedPaid =
        statusRes.mappedPaymentStatus === 'Quitado' || isAsaasChargePaid(nextAsaasStatus);
      if (confirmedPaid) {
        recordLocalPaidOrder({
          orderId: order.id,
          orderCode: order.orderCode,
          chargeId: statusRes.chargeId || order.asaasChargeId,
          asaasStatus: nextAsaasStatus || 'CONFIRMED',
          mappedPaymentStatus: 'Quitado',
          confirmedAtMs: statusRes.confirmedAtMs || Date.now(),
        });
        setChatOrderModalCharge((prev) =>
          prev && prev.orderId === order.id
            ? {
                ...prev,
                chargeId: statusRes.chargeId || prev.chargeId,
                asaasStatus: nextAsaasStatus || 'CONFIRMED',
                errorMessage: undefined,
                errorCode: undefined,
                splitDisabled: false,
              }
            : prev
        );
      }
      if (profile?.uid === order.buyerId || profile?.uid === order.resellerId) {
        const shouldMarkHeld =
          confirmedPaid &&
          (!order.resellerShareReleaseStatus ||
            order.resellerShareReleaseStatus === 'awaiting_payment');
        await updateRealOrder(order.id, {
          ...(statusRes.chargeId ? { asaasChargeId: statusRes.chargeId } : {}),
          ...(nextAsaasStatus ? { asaasChargeStatus: nextAsaasStatus } : {}),
          ...(statusRes.invoiceUrl ? { asaasInvoiceUrl: statusRes.invoiceUrl } : {}),
          ...(isRealPixCopyPastePayload(statusRes.pixCopyPaste)
            ? { asaasPixPayload: statusRes.pixCopyPaste }
            : {}),
          ...(shouldMarkHeld ? { resellerShareReleaseStatus: 'held' } : {}),
        }).catch(() => {});
      }
      if (profile?.uid === order.resellerId) {
        const paidMethod = order.paymentMethod === 'credit_card' ? 'Cartão' : 'À vista';
        await updateRealPayment(`pay_rb_${order.id}`, {
          ...(statusRes.mappedPaymentStatus ? { status: statusRes.mappedPaymentStatus } : {}),
          ...(confirmedPaid ? { method: paidMethod as 'Cartão' | 'À vista' } : {}),
          ...(statusRes.chargeId ? { asaasChargeId: statusRes.chargeId } : {}),
          ...(nextAsaasStatus ? { asaasChargeStatus: nextAsaasStatus } : {}),
        }).catch(() => {});
        for (const sub of order.subOrders) {
          await updateRealPayment(`pay_fr_${sub.id}`, {
            ...(sub.factoryId === profile.uid && statusRes.mappedPaymentStatus
              ? { status: statusRes.mappedPaymentStatus }
              : {}),
            ...(sub.factoryId === profile.uid && confirmedPaid
              ? { method: paidMethod as 'Cartão' | 'À vista' }
              : {}),
            ...(statusRes.chargeId ? { asaasChargeId: statusRes.chargeId } : {}),
            ...(nextAsaasStatus ? { asaasChargeStatus: nextAsaasStatus } : {}),
          }).catch(() => {});
        }
      } else if (profile?.uid === order.buyerId) {
        await updateRealPayment(`pay_rb_${order.id}`, {
          ...(statusRes.chargeId ? { asaasChargeId: statusRes.chargeId } : {}),
          ...(nextAsaasStatus ? { asaasChargeStatus: nextAsaasStatus } : {}),
        }).catch(() => {});
      } else if (profile?.uid && order.factoryIds.includes(profile.uid)) {
        const paidMethod = order.paymentMethod === 'credit_card' ? 'Cartão' : 'À vista';
        for (const sub of order.subOrders) {
          if (sub.factoryId !== profile.uid) continue;
          await updateRealPayment(`pay_fr_${sub.id}`, {
            ...(statusRes.mappedPaymentStatus ? { status: statusRes.mappedPaymentStatus } : {}),
            ...(confirmedPaid ? { method: paidMethod as 'Cartão' | 'À vista' } : {}),
            ...(statusRes.chargeId ? { asaasChargeId: statusRes.chargeId } : {}),
            ...(nextAsaasStatus ? { asaasChargeStatus: nextAsaasStatus } : {}),
          }).catch(() => {});
        }
      }
      return statusRes;
    },
    [profile?.uid, showToast, recordLocalPaidOrder]
  );

  const ordersById = useMemo(
    () => new Map(effectiveOrders.map((o) => [o.id, o])),
    [effectiveOrders]
  );

  const adminOrdersById = useMemo(
    () => new Map(effectiveAdminOrders.map((o) => [o.id, o])),
    [effectiveAdminOrders]
  );

  const mirroredOrderFactoryRef = useRef<Set<string>>(new Set());
  const mirroredOrderInFlightRef = useRef<Set<string>>(new Set());
  const mirroredStorageUidRef = useRef<string | null>(null);
  const mirroredOrderRetryAfterRef = useRef<Map<string, number>>(new Map());

  const getMirroredStorageKey = (uid: string) => `chatfi_mirrored_orders_v1_${uid}`;

  const markMirroredOrderLocal = (uid: string, dedupKey: string) => {
    mirroredOrderFactoryRef.current.add(dedupKey);
    try {
      const storageKey = getMirroredStorageKey(uid);
      const raw = window.localStorage.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      const arr = Array.isArray(parsed)
        ? parsed.filter((v): v is string => typeof v === 'string')
        : [];
      if (!arr.includes(dedupKey)) {
        const next = [...arr, dedupKey].slice(-500);
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota errors
    }
  };

  // Automatic Reseller -> Advertiser order mirroring (idempotent, zero extra API cost, synced across all 3 chats)
  // Strictly gated on live Firestore server sync so deleted/cached orders are never re-mirrored on open or refresh
  useEffect(() => {
    if (
      !profile ||
      !isOnline ||
      ordersLiveSyncedUid !== profile.uid ||
      effectiveOrders.length === 0
    ) {
      return;
    }

    // Hydrate persisted mirrored keys once per authenticated user so app reloads never re-send
    if (mirroredStorageUidRef.current !== profile.uid) {
      mirroredStorageUidRef.current = profile.uid;
      mirroredOrderFactoryRef.current = new Set();
      mirroredOrderInFlightRef.current = new Set();
      try {
        const raw = window.localStorage.getItem(getMirroredStorageKey(profile.uid));
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(parsed)) {
          for (const key of parsed) {
            if (typeof key === 'string') mirroredOrderFactoryRef.current.add(key);
          }
        }
      } catch {
        // Ignore malformed local cache
      }
    }

    const nowMs = Date.now();
    const myUid = profile.uid;
    const myResellerName = profile.storefrontName || profile.name;
    const myFactoryName = profile.factoryName || profile.name;

    for (const order of effectiveOrders) {
      // Never auto-mirror already dispatched, completed, or cancelled orders
      if (
        order.status === 'cancelled' ||
        order.status === 'completed' ||
        order.status === 'dispatched'
      ) {
        continue;
      }
      const alreadyMirrored = order.mirroredToFactoryIds || [];
      const orderAgeMs = order.createdAtMs ? Math.max(0, nowMs - order.createdAtMs) : 10000;

      // Case 1: Current user is the Reseller -> automatically mirror partner-advertiser items into Reseller <-> Advertiser chat
      if (order.resellerId === myUid) {
        const partnerFactoryIds = Array.from(
          new Set(order.factoryIds.filter((fid) => fid && fid !== myUid))
        );
        for (const factoryId of partnerFactoryIds) {
          const dedupKey = `${order.id}__${factoryId}`;
          if (alreadyMirrored.includes(factoryId)) {
            markMirroredOrderLocal(myUid, dedupKey);
            continue;
          }
          if (
            mirroredOrderFactoryRef.current.has(dedupKey) ||
            mirroredOrderInFlightRef.current.has(dedupKey) ||
            (mirroredOrderRetryAfterRef.current.get(dedupKey) ?? 0) > Date.now()
          ) {
            continue;
          }

          // If the chat thread already shows this mirrored order as lastMessage, don't re-send
          const targetChatId = getDeterministicChatId(myUid, factoryId);
          const existingChat = chats.find((c) => c.id === targetChatId);
          if (
            existingChat?.lastMessage &&
            order.orderCode &&
            existingChat.lastMessage.includes(order.orderCode) &&
            existingChat.lastMessage.toLowerCase().includes('pedido espelhado')
          ) {
            markMirroredOrderLocal(myUid, dedupKey);
            continue;
          }

          const factorySubs = order.subOrders.filter((s) => s.factoryId === factoryId);
          // On a brand-new order (< 4s old), wait briefly for sub_orders snapshot so box count is accurate
          if (factorySubs.length === 0 && orderAgeMs < 4000) {
            continue;
          }

          mirroredOrderInFlightRef.current.add(dedupKey);

          const totalBoxes = factorySubs.reduce(
            (acc, s) => acc + s.items.reduce((sum, i) => sum + i.boxesRequested, 0),
            0
          );
          const factoryCost = factorySubs.reduce(
            (acc, s) => acc + Number(s.factoryCost || 0),
            0
          );
          const factoryDir = directoryByUid.get(factoryId);
          const factoryName =
            factorySubs[0]?.factoryName ||
            factoryDir?.storefrontName ||
            factoryDir?.displayName ||
            'Anunciante';
          const boxLabel = totalBoxes > 0 ? `${totalBoxes} caixa(s)` : 'itens do pedido';

          void (async () => {
            try {
              const res = await sendMirroredOrderCardOnce({
                myUid,
                myName: myResellerName,
                otherUid: factoryId,
                otherName: factoryName,
                orderId: order.id,
                orderCode: order.orderCode,
                text: `Pedido espelhado ${order.orderCode} (${boxLabel} · aguardando confirmação de estoque)`,
                orderSummary: `${boxLabel} · Repasse anunciante ${formatBRL(
                  factoryCost || order.factoryCostTotal
                )} (valores separados)`.slice(0, 235),
                orderTotal: factoryCost || order.factoryCostTotal,
                orderStatusLabel: 'Aguardando confirmação de estoque',
              });
              if (res.sent || res.alreadyExists) {
                markMirroredOrderLocal(myUid, dedupKey);
                const mergedMirrored = Array.from(new Set([...alreadyMirrored, factoryId]));
                await updateRealOrder(order.id, {
                  mirroredToFactoryIds: mergedMirrored,
                }).catch(() => {});
              }
            } catch {
              // Back off for 60s on error to avoid rapid retry loops
              mirroredOrderRetryAfterRef.current.set(dedupKey, Date.now() + 60_000);
            } finally {
              mirroredOrderInFlightRef.current.delete(dedupKey);
            }
          })();
        }
      }
      // Case 2: Current user is the Partner Advertiser and Reseller hasn't mirrored yet (e.g., Reseller offline)
      else if (order.factoryIds.includes(myUid) && order.resellerId !== myUid) {
        const dedupKey = `${order.id}__${myUid}`;
        if (alreadyMirrored.includes(myUid)) {
          markMirroredOrderLocal(myUid, dedupKey);
          continue;
        }
        if (
          mirroredOrderFactoryRef.current.has(dedupKey) ||
          mirroredOrderInFlightRef.current.has(dedupKey) ||
          (mirroredOrderRetryAfterRef.current.get(dedupKey) ?? 0) > Date.now()
        ) {
          continue;
        }

        const targetChatId = getDeterministicChatId(myUid, order.resellerId);
        const existingChat = chats.find((c) => c.id === targetChatId);
        if (
          existingChat?.lastMessage &&
          order.orderCode &&
          existingChat.lastMessage.includes(order.orderCode) &&
          existingChat.lastMessage.toLowerCase().includes('pedido espelhado')
        ) {
          markMirroredOrderLocal(myUid, dedupKey);
          continue;
        }

        const factorySubs = order.subOrders.filter((s) => s.factoryId === myUid);
        if (factorySubs.length === 0 && orderAgeMs < 4000) {
          continue;
        }

        mirroredOrderInFlightRef.current.add(dedupKey);

        const totalBoxes = factorySubs.reduce(
          (acc, s) => acc + s.items.reduce((sum, i) => sum + i.boxesRequested, 0),
          0
        );
        const factoryCost = factorySubs.reduce(
          (acc, s) => acc + Number(s.factoryCost || 0),
          0
        );
        const resellerDir = directoryByUid.get(order.resellerId);
        const resellerLabel =
          order.storefrontName || resellerDir?.displayName || 'Revendedor';
        const boxLabel = totalBoxes > 0 ? `${totalBoxes} caixa(s)` : 'itens do pedido';
        const delayMs = orderAgeMs < 2000 ? 1500 : 200;

        window.setTimeout(() => {
          if (
            authUserRef.current?.uid !== myUid ||
            mirroredOrderFactoryRef.current.has(dedupKey)
          ) {
            mirroredOrderInFlightRef.current.delete(dedupKey);
            return;
          }
          void (async () => {
            try {
              const res = await sendMirroredOrderCardOnce({
                myUid,
                myName: myFactoryName,
                otherUid: order.resellerId,
                otherName: resellerLabel,
                orderId: order.id,
                orderCode: order.orderCode,
                text: `Pedido espelhado ${order.orderCode} (${boxLabel} · aguardando confirmação de estoque)`,
                orderSummary: `${boxLabel} · Repasse anunciante ${formatBRL(
                  factoryCost || order.factoryCostTotal
                )} (valores separados)`.slice(0, 235),
                orderTotal: factoryCost || order.factoryCostTotal,
                orderStatusLabel: 'Aguardando confirmação de estoque',
              });
              if (res.sent || res.alreadyExists) {
                markMirroredOrderLocal(myUid, dedupKey);
                const mergedMirrored = Array.from(new Set([...alreadyMirrored, myUid]));
                await updateRealOrder(order.id, {
                  mirroredToFactoryIds: mergedMirrored,
                }).catch(() => {});
              }
            } catch {
              // Back off for 60s on error to avoid rapid retry loops
              mirroredOrderRetryAfterRef.current.set(dedupKey, Date.now() + 60_000);
            } finally {
              mirroredOrderInFlightRef.current.delete(dedupKey);
            }
          })();
        }, delayMs);
      }
    }
  }, [effectiveOrders, profile, isOnline, ordersLiveSyncedUid, directoryByUid, chats]);

  const sentOrderMilestonesRef = useRef<Set<string>>(new Set());
  const sentOrderMilestonesUidRef = useRef<string | null>(null);
  const prevOrderMilestonesRef = useRef<
    Map<
      string,
      {
        stockConfirmed: boolean;
        paid: boolean;
        deliverySubmitted: boolean;
        factoryDeliverySubmitted: boolean;
        factoryDispatched: boolean;
        dispatched: boolean;
        completed: boolean;
      }
    >
  >(new Map());

  const notifyOrderMilestoneInChats = useCallback(
    async (order: MixedOrder, milestone: OrderChatMilestone) => {
      if (!profile || !isOnline) return;
      if (order.status === 'cancelled') return;

      const storageKey = `chatfi_order_milestones_v1_${profile.uid}`;
      if (sentOrderMilestonesUidRef.current !== profile.uid) {
        sentOrderMilestonesUidRef.current = profile.uid;
        sentOrderMilestonesRef.current = new Set();
        try {
          const raw = window.localStorage.getItem(storageKey);
          const parsed = raw ? (JSON.parse(raw) as unknown) : [];
          if (Array.isArray(parsed)) {
            for (const k of parsed) {
              if (typeof k === 'string') sentOrderMilestonesRef.current.add(k);
            }
          }
        } catch {
          // Ignore storage errors
        }
      }

      const milestoneMeta: Record<
        OrderChatMilestone,
        { label: string; textPrefix: string }
      > = {
        stock_confirmed: {
          label: 'Estoque confirmado · pagamento liberado',
          textPrefix: 'Estoque confirmado',
        },
        payment_confirmed: {
          label: 'Pago · Pagamento Confirmado',
          textPrefix: 'Pagamento confirmado',
        },
        delivery_submitted: {
          label: 'Endereço e identificação nos volumes enviados',
          textPrefix: 'Endereço e volumes enviados',
        },
        factory_delivery_submitted: {
          label: 'Endereço para despacho definido pelo revendedor',
          textPrefix: 'Endereço para despacho definido pelo revendedor',
        },
        factory_shipping_dispatched: {
          label: 'Anunciante enviou ao revendedor',
          textPrefix: 'Anunciante enviou o pedido ao revendedor (comprovante anexo)',
        },
        shipping_dispatched: {
          label: 'Enviado · comprovante de postagem anexado',
          textPrefix: 'Comprovante de envio anexado',
        },
        order_completed: {
          label: 'Concluído · recebimento confirmado · avalie ★',
          textPrefix:
            'Recebimento confirmado! Obrigado pela compra — aproveite para avaliar o pedido com 1 a 5 estrelas.',
        },
        auto_completed_20d: {
          label: 'Finalizado (20 dias) · avalie com estrelas ★',
          textPrefix:
            'Olá! Já se passaram 20 dias desde o envio. O pedido foi recebido com sucesso? Como o prazo de 20 dias foi concluído sem contestação, finalizamos o pedido automaticamente. Aproveite para dar de 1 a 5 estrelas!',
        },
      };

      const meta = milestoneMeta[milestone];
      const targets: Array<{ uid: string; name: string; isPartnerFactoryChat: boolean }> = [];

      if (profile.uid === order.buyerId && order.resellerId && order.resellerId !== profile.uid) {
        const resDir = directoryByUid.get(order.resellerId);
        targets.push({
          uid: order.resellerId,
          name: order.storefrontName || resDir?.displayName || 'Revendedor',
          isPartnerFactoryChat: false,
        });
      }
      if (profile.uid === order.resellerId) {
        if (order.buyerId && order.buyerId !== profile.uid) {
          const buyerDir = directoryByUid.get(order.buyerId);
          targets.push({
            uid: order.buyerId,
            name: order.buyerName || buyerDir?.displayName || 'Cliente',
            isPartnerFactoryChat: false,
          });
        }
        const partnerFactoryIds = Array.from(
          new Set(order.factoryIds.filter((fid) => fid && fid !== profile.uid))
        );
        for (const fid of partnerFactoryIds) {
          const factorySub = order.subOrders.find((s) => s.factoryId === fid);
          const factoryDir = directoryByUid.get(fid);
          targets.push({
            uid: fid,
            name:
              factorySub?.factoryName ||
              factoryDir?.storefrontName ||
              factoryDir?.displayName ||
              'Anunciante',
            isPartnerFactoryChat: true,
          });
        }
      } else if (
        order.factoryIds.includes(profile.uid) &&
        order.resellerId &&
        order.resellerId !== profile.uid
      ) {
        const resDir = directoryByUid.get(order.resellerId);
        targets.push({
          uid: order.resellerId,
          name: order.storefrontName || resDir?.displayName || 'Revendedor',
          isPartnerFactoryChat: true,
        });
      }

      const myDisplayName =
        profile.uid === order.resellerId
          ? profile.storefrontName || profile.name
          : profile.uid !== order.buyerId
            ? profile.factoryName || profile.name
            : profile.name;

      for (const target of targets) {
        // Strict address & proof isolation:
        // - Customer's own `delivery_submitted` NEVER goes to partner advertiser chats
        // - Reseller's `factory_delivery_submitted` and `factory_shipping_dispatched` ONLY go to partner advertiser chats
        // - Reseller's customer-leg `shipping_dispatched` in `reseller_address` mode NEVER goes to partner advertiser chats
        if (milestone === 'delivery_submitted' && target.isPartnerFactoryChat) continue;
        if (milestone === 'factory_delivery_submitted' && !target.isPartnerFactoryChat) continue;
        if (milestone === 'factory_shipping_dispatched' && !target.isPartnerFactoryChat) continue;
        const orderHasPartnerFactory = order.factoryIds.some(
          (fid) => fid && fid !== order.resellerId
        );
        if (
          milestone === 'shipping_dispatched' &&
          target.isPartnerFactoryChat &&
          orderHasPartnerFactory &&
          order.factoryDeliveryMode !== 'customer_address'
        ) {
          continue;
        }

        const dedupKey = `${order.id}__${milestone}__${target.uid}`;
        if (sentOrderMilestonesRef.current.has(dedupKey)) continue;
        sentOrderMilestonesRef.current.add(dedupKey);
        try {
          const raw = window.localStorage.getItem(storageKey);
          const parsed = raw ? (JSON.parse(raw) as unknown) : [];
          const arr = Array.isArray(parsed)
            ? parsed.filter((v): v is string => typeof v === 'string')
            : [];
          if (!arr.includes(dedupKey)) {
            window.localStorage.setItem(storageKey, JSON.stringify([...arr, dedupKey].slice(-600)));
          }
        } catch {
          // Ignore storage quota errors
        }

        const total = order.buyerChargedTotal ?? order.buyerFinalTotal;
        const deliveryDetailSnippet =
          milestone === 'delivery_submitted' && order.deliveryAddress?.trim()
            ? `\nEndereço: ${order.deliveryAddress.trim().slice(0, 260)}${
                order.volumeMarkingNote?.trim()
                  ? `\nEscrever nos volumes: ${order.volumeMarkingNote.trim().slice(0, 140)}`
                  : ''
              }`
            : milestone === 'factory_delivery_submitted' && order.factoryDeliveryAddress?.trim()
              ? `\n${
                  order.factoryDeliveryMode === 'customer_address'
                    ? 'Endereço do cliente liberado p/ despacho'
                    : 'Endereço do revendedor p/ despacho'
                }: ${order.factoryDeliveryAddress.trim().slice(0, 240)}${
                  order.factoryVolumeMarkingNote?.trim()
                    ? `\nEscrever nos volumes: ${order.factoryVolumeMarkingNote.trim().slice(0, 140)}`
                    : ''
                }`
              : '';

        const messageBody =
          milestone === 'auto_completed_20d'
            ? target.isPartnerFactoryChat
              ? `Atualização pedido ${order.orderCode}: Pedido finalizado automaticamente após 20 dias do envio sem contestação do cliente.`
              : `Pedido ${order.orderCode} — Olá! Já se passaram 20 dias desde o envio. O pedido foi recebido com sucesso? Como o prazo de 20 dias foi concluído sem contestação, finalizamos o pedido automaticamente. Toque abaixo para dar de 1 a 5 estrelas!`
            : `Atualização pedido ${order.orderCode}: ${meta.textPrefix}${deliveryDetailSnippet}`;

        void sendOrderUpdateCardOnce({
          myUid: profile.uid,
          myName: myDisplayName,
          otherUid: target.uid,
          otherName: target.name,
          orderId: order.id,
          orderCode: order.orderCode,
          milestone,
          text: messageBody.slice(0, 950),
          orderSummary: `${meta.label} · ${formatBRL(total)}`.slice(0, 235),
          orderTotal: total,
          orderStatusLabel: meta.label,
        });
      }
    },
    [profile, isOnline, directoryByUid]
  );

  // Watch live order milestone transitions (never triggers on initial load or cached snapshots!)
  // so updates made by another party (e.g., Asaas payment confirmation, advertiser dispatch, buyer address)
  // automatically re-surface the order card cleanly at the bottom of the relevant conversations.
  useEffect(() => {
    if (!profile?.uid || ordersLiveSyncedUid !== profile.uid) {
      prevOrderMilestonesRef.current.clear();
      return;
    }
    const prevMap = prevOrderMilestonesRef.current;
    const activeIds = new Set(effectiveOrders.map((o) => o.id));
    for (const trackedId of Array.from(prevMap.keys())) {
      if (!activeIds.has(trackedId)) {
        prevMap.delete(trackedId);
      }
    }
    for (const order of effectiveOrders) {
      const hasPartnerFactory = order.factoryIds.some((fid) => fid && fid !== order.resellerId);
      const currentSnap = {
        stockConfirmed: isOrderStockConfirmedStatus(order),
        paid: isOrderPaid(order),
        deliverySubmitted: Boolean(
          order.deliveryAddress &&
            order.deliveryAddress.trim().length >= 8 &&
            order.volumeMarkingNote &&
            order.volumeMarkingNote.trim().length >= 2
        ),
        factoryDeliverySubmitted: Boolean(
          hasPartnerFactory &&
            order.factoryDeliveryAddress &&
            order.factoryDeliveryAddress.trim().length >= 8 &&
            order.factoryVolumeMarkingNote &&
            order.factoryVolumeMarkingNote.trim().length >= 2
        ),
        factoryDispatched: Boolean(
          hasPartnerFactory &&
            order.factoryDeliveryMode !== 'customer_address' &&
            (Boolean(order.factoryShippingReceiptUrl) ||
              order.subOrders.some(
                (s) =>
                  s.factoryId !== order.resellerId &&
                  (s.status === 'dispatched' || s.status === 'completed')
              ))
        ),
        dispatched: order.status === 'dispatched' || order.status === 'completed',
        completed: order.status === 'completed',
      };
      const prevSnap = prevMap.get(order.id);
      prevMap.set(order.id, currentSnap);
      if (!prevSnap || order.status === 'cancelled') continue;

      if (!prevSnap.stockConfirmed && currentSnap.stockConfirmed) {
        void notifyOrderMilestoneInChats(order, 'stock_confirmed');
      }
      if (!prevSnap.paid && currentSnap.paid) {
        void notifyOrderMilestoneInChats(order, 'payment_confirmed');
      }
      if (!prevSnap.deliverySubmitted && currentSnap.deliverySubmitted) {
        void notifyOrderMilestoneInChats(order, 'delivery_submitted');
      }
      if (!prevSnap.factoryDeliverySubmitted && currentSnap.factoryDeliverySubmitted) {
        void notifyOrderMilestoneInChats(order, 'factory_delivery_submitted');
      }
      if (!prevSnap.factoryDispatched && currentSnap.factoryDispatched) {
        void notifyOrderMilestoneInChats(order, 'factory_shipping_dispatched');
      }
      if (!prevSnap.dispatched && currentSnap.dispatched) {
        void notifyOrderMilestoneInChats(order, 'shipping_dispatched');
      }
      if (!prevSnap.completed && currentSnap.completed) {
        if (!autoCompleted20dTriggeredRef.current.has(order.id)) {
          void notifyOrderMilestoneInChats(order, 'order_completed');
        }
      }
    }
  }, [effectiveOrders, profile?.uid, ordersLiveSyncedUid, notifyOrderMilestoneInChats]);

  const confirmOrderDeliveryWithFallback = useCallback(
    async (
      order: MixedOrder,
      options?: { autoCompletedAfter20Days?: boolean }
    ): Promise<boolean> => {
      if (!profile) return false;
      if (order.status === 'completed') return true;
      const subOrderIds = order.subOrders.map((s) => s.id);
      let firestoreOk = false;
      try {
        firestoreOk = await markOrderCompletedByParticipant({
          orderId: order.id,
          subOrderIds,
          actorName: profile.name,
          autoCompletedAfter20Days: options?.autoCompletedAfter20Days,
        });
      } catch {
        firestoreOk = false;
      }
      let serverOverride: DeliveryOrderOverride | null = null;
      if (!firestoreOk || Boolean(localDeliveryOrders[order.id])) {
        try {
          serverOverride = await confirmOrderDeliveryOnServer(order.id, {
            actorName: profile.name,
            subOrderIds,
            autoCompletedAfter20Days: options?.autoCompletedAfter20Days,
          });
        } catch (serverErr) {
          if (!firestoreOk) {
            throw serverErr;
          }
        }
      }
      if (!firestoreOk && !serverOverride) {
        return false;
      }
      if (serverOverride) {
        recordLocalDeliveryOrder(serverOverride);
      } else {
        recordLocalDeliveryOrder({
          orderId: order.id,
          orderCode: order.orderCode,
          customerDispatched: true,
          customerCompleted: true,
          completedAtMs: Date.now(),
          completedByUid: profile.uid,
        });
      }
      await notifyOrderMilestoneInChats(
        { ...order, status: 'completed' },
        options?.autoCompletedAfter20Days ? 'auto_completed_20d' : 'order_completed'
      );
      return true;
    },
    [profile, localDeliveryOrders, recordLocalDeliveryOrder, notifyOrderMilestoneInChats]
  );

  useEffect(() => {
    confirmOrderDeliveryRef.current = confirmOrderDeliveryWithFallback;
  }, [confirmOrderDeliveryWithFallback]);

  // Automatic 20-day finalization for dispatched orders without customer confirmation:
  // after 20 full days from shippingDispatchedAtMs, marks the order completed (enforced by
  // Firestore server clock) and sends an idempotent automatic message asking if the order
  // was received successfully and inviting the customer to give 1–5 stars.
  const autoCompleted20dInFlightRef = useRef<Set<string>>(new Set());
  const autoCompleted20dTriggeredRef = useRef<Set<string>>(new Set());
  const [autoCompleteClockTick, setAutoCompleteClockTick] = useState<number>(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setAutoCompleteClockTick((t) => t + 1);
      }
    }, 15 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!profile?.uid || !isOnline || ordersLiveSyncedUid !== profile.uid) return;
    const TWENTY_DAYS_MS = 20 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();

    for (const order of effectiveOrders) {
      if (order.status !== 'dispatched') continue;
      const dispatchedAtMs =
        typeof order.shippingDispatchedAtMs === 'number' && order.shippingDispatchedAtMs > 0
          ? order.shippingDispatchedAtMs
          : 0;
      if (!dispatchedAtMs || nowMs < dispatchedAtMs + TWENTY_DAYS_MS) continue;

      const isParticipant =
        order.buyerId === profile.uid ||
        order.resellerId === profile.uid ||
        order.factoryIds.includes(profile.uid);
      if (!isParticipant) continue;

      if (
        autoCompleted20dInFlightRef.current.has(order.id) ||
        autoCompleted20dTriggeredRef.current.has(order.id)
      ) {
        continue;
      }

      autoCompleted20dInFlightRef.current.add(order.id);
      autoCompleted20dTriggeredRef.current.add(order.id);

      void (async () => {
        try {
          await confirmOrderDeliveryWithFallback(order, {
            autoCompletedAfter20Days: true,
          });
        } catch {
          // Keep order.id marked for this session to avoid retry/rollback loops
        } finally {
          autoCompleted20dInFlightRef.current.delete(order.id);
        }
      })();
    }
  }, [
    effectiveOrders,
    profile,
    isOnline,
    ordersLiveSyncedUid,
    autoCompleteClockTick,
    confirmOrderDeliveryWithFallback,
  ]);

  // Self-heal any live order whose sub-orders are all confirmed while parent status lagged at pending_inquiry
  useEffect(() => {
    if (!profile?.uid || ordersLiveSyncedUid !== profile.uid) return;
    for (const order of effectiveOrders) {
      if (order.status !== 'pending_inquiry' && order.status !== 'checking_stock') continue;
      if (order.subOrders.length === 0) continue;
      const canUpdateParent =
        order.resellerId === profile.uid || order.factoryIds.includes(profile.uid);
      if (!canUpdateParent) continue;
      const allSubsConfirmed =
        order.subOrders.length >= order.factoryIds.length &&
        order.subOrders.every(
          (s) =>
            s.status !== 'pending_inquiry' &&
            s.status !== 'checking_stock' &&
            s.status !== 'cancelled'
        );
      if (!allSubsConfirmed) continue;
      if (reconciledConfirmedOrdersRef.current.has(order.id)) continue;
      reconciledConfirmedOrdersRef.current.add(order.id);
      const targetStatus: OrderStatus = order.subOrders.some(
        (s) => s.status === 'partial_confirmed'
      )
        ? 'partial_confirmed'
        : 'confirmed';
      void updateRealOrder(order.id, { status: targetStatus }).catch(() => {
        // Keep order.id marked for this session so a rejected write NEVER causes optimistic-write/rollback pulsing
      });
    }
  }, [effectiveOrders, profile?.uid, ordersLiveSyncedUid]);

  const handleConfirmOrderInChat = useCallback(
    async (order: MixedOrder) => {
      if (!profile) return;
      try {
        const mySubs = order.subOrders.filter((sub) => sub.factoryId === profile.uid);
        for (const sub of mySubs) {
          const nextItems = sub.items.map((it) => ({
            ...it,
            availability:
              it.availability === 'unavailable'
                ? ('unavailable' as const)
                : ('available' as const),
          }));
          await updateRealSubOrder(sub.id, {
            status: 'confirmed',
            items: nextItems,
          }).catch(() => {});
        }
        const isSingleFactoryOrder =
          order.factoryIds.length <= 1 && order.factoryIds.includes(profile.uid);
        const allSubsConfirmed =
          isSingleFactoryOrder ||
          order.subOrders.length === 0 ||
          order.subOrders.every(
            (sub) =>
              sub.factoryId === profile.uid ||
              (sub.status !== 'pending_inquiry' && sub.status !== 'checking_stock')
          );

        if (allSubsConfirmed) {
          await updateRealOrder(order.id, { status: 'confirmed' });
          const nextOrderSnapshot: MixedOrder = {
            ...order,
            status: 'confirmed',
            subOrders: order.subOrders.map((sub) =>
              sub.factoryId === profile.uid
                ? {
                    ...sub,
                    status: 'confirmed',
                    items: sub.items.map((it) => ({
                      ...it,
                      availability:
                        it.availability === 'unavailable' ? 'unavailable' : 'available',
                    })),
                  }
                : sub
            ),
          };
          setOrders((prev) =>
            prev.map((o) => (o.id === order.id ? nextOrderSnapshot : o))
          );
          setOlderOrders((prev) =>
            prev.map((o) => (o.id === order.id ? nextOrderSnapshot : o))
          );
          setLocalCancelledOrders((prev) => {
            if (!prev[order.id]) return prev;
            const next = { ...prev };
            delete next[order.id];
            return next;
          });
          void notifyOrderMilestoneInChats(nextOrderSnapshot, 'stock_confirmed');
          showToast(
            `Estoque do pedido ${order.orderCode} confirmado! Pagamento liberado para o cliente.`
          );
        } else {
          setOrders((prev) =>
            prev.map((o) =>
              o.id === order.id
                ? {
                    ...o,
                    subOrders: o.subOrders.map((sub) =>
                      sub.factoryId === profile.uid
                        ? {
                            ...sub,
                            status: 'confirmed',
                            items: sub.items.map((it) => ({
                              ...it,
                              availability:
                                it.availability === 'unavailable'
                                  ? 'unavailable'
                                  : 'available',
                            })),
                          }
                        : sub
                    ),
                  }
                : o
            )
          );
          showToast(
            `Sua parte do estoque (${order.orderCode}) foi confirmada. Aguardando os demais itens.`
          );
        }
      } catch (err) {
        showToast(
          formatUserFacingFirestoreError(err, 'Não foi possível confirmar o estoque agora.')
        );
      }
    },
    [profile, showToast, notifyOrderMilestoneInChats]
  );

  const handlePayOrderInChat = useCallback(
    async (
      order: MixedOrder,
      overrideOptions?: {
        paymentMethod?: SplitPaymentMethod;
        installments?: number;
        cpfCnpj?: string;
        forceRegenerate?: boolean;
      }
    ) => {
      if (!profile) return;
      if (order.status === 'cancelled' || !isOrderStockConfirmedStatus(order)) {
        const blockedMsg =
          order.status === 'cancelled'
            ? 'Este pedido foi cancelado e não pode mais ser pago.'
            : 'Pagamento bloqueado: aguarde a confirmação de disponibilidade em estoque.';
        setChatOrderModalCharge((prev) =>
          prev && prev.orderId === order.id
            ? { ...prev, isLoading: false, errorMessage: blockedMsg }
            : prev
        );
        showToast(blockedMsg);
        return;
      }
      const isDirectMfg =
        order.factoryIds.length === 1 && order.factoryIds[0] === order.resellerId;
      const method: SplitPaymentMethod =
        overrideOptions?.paymentMethod || order.paymentMethod || 'pix';
      const installments =
        method === 'credit_card'
          ? overrideOptions?.installments || order.installments || 1
          : 1;
      const breakdown = calculateOrderSplit({
        orderTotal: order.buyerFinalTotal,
        factoryCostTotal: order.factoryCostTotal,
        paymentMethod: method,
        installments,
        isDirectManufacturerSale: isDirectMfg,
      });

      const storedRealPixPayload = isRealPixCopyPastePayload(order.asaasPixPayload)
        ? order.asaasPixPayload
        : undefined;
      if (isOrderPaid(order)) {
        setChatOrderModalCharge({
          orderId: order.id,
          orderCode: order.orderCode,
          mode: 'live',
          chargeId: order.asaasChargeId || '',
          asaasStatus: order.asaasChargeStatus || 'CONFIRMED',
          isLoading: false,
          splitBreakdown: breakdown,
          hideResellerShare: isDirectMfg,
          hideSplitExtract: true,
        });
        showToast(`Pagamento já confirmado no pedido ${order.orderCode}.`);
        return;
      }
      if (
        !overrideOptions?.forceRegenerate &&
        order.asaasChargeId &&
        (storedRealPixPayload || order.asaasInvoiceUrl)
      ) {
        setChatOrderModalCharge({
          orderId: order.id,
          orderCode: order.orderCode,
          mode: order.asaasInvoiceUrl ? 'live' : 'preview',
          chargeId: order.asaasChargeId,
          asaasStatus: order.asaasChargeStatus || 'PENDING',
          invoiceUrl: order.asaasInvoiceUrl,
          pixCopyPaste: storedRealPixPayload,
          splitBreakdown: breakdown,
          hideResellerShare: isDirectMfg,
          hideSplitExtract: true,
        });
        return;
      }

      // Open the payment modal IMMEDIATELY in loading state so the user always sees
      // instant feedback and never experiences a "nothing opened" tap.
      setChatOrderModalCharge({
        orderId: order.id,
        orderCode: order.orderCode,
        mode: 'live',
        chargeId: order.asaasChargeId || '',
        asaasStatus: order.asaasChargeStatus || 'PENDING',
        isLoading: true,
        errorMessage: undefined,
        errorCode: undefined,
        splitDisabled: false,
        splitBreakdown: breakdown,
        hideResellerShare: isDirectMfg,
        hideSplitExtract: true,
      });

      try {
        const chargeRes = await handleGenerateAsaasChargeForOrder(
          order,
          method,
          installments,
          overrideOptions?.cpfCnpj ? { cpfCnpj: overrideOptions.cpfCnpj } : undefined
        );
        setChatOrderModalCharge(
          toAsaasChargeModalData(chargeRes, order.orderCode, order.id, isDirectMfg, true)
        );
      } catch (err) {
        if (err instanceof AsaasChargeError && err.alreadyPaid) {
          const paidStatus = err.asaasStatus || 'CONFIRMED';
          recordLocalPaidOrder({
            orderId: order.id,
            orderCode: order.orderCode,
            chargeId: err.chargeId || order.asaasChargeId,
            asaasStatus: paidStatus,
            mappedPaymentStatus: 'Quitado',
            confirmedAtMs: Date.now(),
          });
          setChatOrderModalCharge({
            orderId: order.id,
            orderCode: order.orderCode,
            mode: 'live',
            chargeId: err.chargeId || order.asaasChargeId || '',
            asaasStatus: paidStatus,
            isLoading: false,
            errorMessage: undefined,
            errorCode: undefined,
            splitDisabled: false,
            splitBreakdown: breakdown,
            hideResellerShare: isDirectMfg,
            hideSplitExtract: true,
          });
          showToast(`Pagamento já confirmado no pedido ${order.orderCode}!`);
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Não foi possível gerar a cobrança deste pedido agora.';
        const errorCode = err instanceof AsaasChargeError ? err.errorCode : undefined;
        const splitDisabled = Boolean(
          (err instanceof AsaasChargeError && err.splitDisabled) ||
            isAsaasSplitDisabledMessage(message, errorCode)
        );
        setChatOrderModalCharge({
          orderId: order.id,
          orderCode: order.orderCode,
          mode: 'live',
          chargeId: order.asaasChargeId || '',
          asaasStatus: 'PENDING',
          isLoading: false,
          errorMessage: message,
          errorCode,
          splitDisabled,
          splitBreakdown: breakdown,
          hideResellerShare: isDirectMfg,
          hideSplitExtract: true,
        });
      }
    },
    [profile, handleGenerateAsaasChargeForOrder, showToast, recordLocalPaidOrder]
  );

  const handleRefreshOrderPaymentInChat = useCallback(
    async (order: MixedOrder) => {
      try {
        const res = await handleSyncAsaasOrderStatus(order);
        if (!res || !res.found) return;
        const st = (res.asaasStatus || '').toUpperCase();
        if (
          st === 'RECEIVED' ||
          st === 'CONFIRMED' ||
          st === 'RECEIVED_IN_CASH' ||
          st === 'PAYMENT_CONFIRMED' ||
          st === 'PAYMENT_RECEIVED' ||
          res.mappedPaymentStatus === 'Quitado'
        ) {
          void notifyOrderMilestoneInChats(
            { ...order, asaasChargeStatus: res.asaasStatus || 'CONFIRMED' },
            'payment_confirmed'
          );
          showToast(`Pagamento realizado no pedido ${order.orderCode}!`);
        } else {
          showToast(`Status do pagamento atualizado (${order.orderCode}).`);
        }
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : 'Não foi possível atualizar o status do pagamento.'
        );
      }
    },
    [handleSyncAsaasOrderStatus, showToast, notifyOrderMilestoneInChats]
  );

  const handleSubmitOrderDeliveryInChat = useCallback(
    async (
      order: MixedOrder,
      payload: { deliveryAddress: string; volumeMarkingNote: string }
    ) => {
      if (!profile) {
        throw new Error('Sessão inválida. Faça login novamente para salvar o endereço.');
      }
      const cleanAddress = payload.deliveryAddress.trim().slice(0, 400);
      const cleanVolumeNote = payload.volumeMarkingNote.trim().slice(0, 240);
      if (cleanAddress.length < 8) {
        const msg = 'Informe o endereço completo de entrega.';
        showToast(msg);
        throw new Error(msg);
      }
      if (cleanVolumeNote.length < 2) {
        const msg = 'Informe a observação do que escrever nos volumes.';
        showToast(msg);
        throw new Error(msg);
      }

      const wasAlreadySubmitted = Boolean(order.deliveryAddress?.trim());
      const submittedAtMs = Date.now();
      let savedDirectly = false;
      let savedViaServer: DeliveryOrderOverride | null = null;
      let lastErr: unknown = null;

      try {
        await updateRealOrder(order.id, {
          deliveryAddress: cleanAddress,
          volumeMarkingNote: cleanVolumeNote,
          deliveryAddressSubmittedAtMs: submittedAtMs,
        });
        savedDirectly = true;
      } catch (err) {
        lastErr = err;
      }

      try {
        savedViaServer = await submitOrderDeliveryDetails(order.id, {
          deliveryAddress: cleanAddress,
          volumeMarkingNote: cleanVolumeNote,
        });
      } catch (err) {
        if (!savedDirectly) lastErr = err;
      }

      if (!savedDirectly && !savedViaServer) {
        const msg = formatUserFacingFirestoreError(
          lastErr,
          'Não foi possível salvar os dados de entrega agora.'
        );
        showToast(msg);
        throw new Error(msg);
      }

      const persistedTs = savedViaServer?.deliveryAddressSubmittedAtMs || submittedAtMs;
      recordLocalDeliveryOrder({
        ...savedViaServer,
        orderId: order.id,
        orderCode: order.orderCode,
        deliveryAddress: cleanAddress,
        volumeMarkingNote: cleanVolumeNote,
        deliveryAddressSubmittedAtMs: persistedTs,
        pendingRulesSync: !savedDirectly,
      });

      const updatedOrder: MixedOrder = {
        ...order,
        deliveryAddress: cleanAddress,
        volumeMarkingNote: cleanVolumeNote,
        deliveryAddressSubmittedAtMs: persistedTs,
        ...(savedViaServer?.factoryDeliveryAddress
          ? {
              factoryDeliveryMode: savedViaServer.factoryDeliveryMode,
              factoryDeliveryAddress: savedViaServer.factoryDeliveryAddress,
              factoryVolumeMarkingNote: savedViaServer.factoryVolumeMarkingNote,
              factoryDeliverySubmittedAtMs: savedViaServer.factoryDeliverySubmittedAtMs,
            }
          : {}),
      };
      void notifyOrderMilestoneInChats(updatedOrder, 'delivery_submitted');
      if (savedViaServer?.factoryDeliveryAddress) {
        void notifyOrderMilestoneInChats(updatedOrder, 'factory_delivery_submitted');
      }

      // Notify ONLY the reseller with the customer's delivery address (never partner factories)
      if (order.resellerId && order.resellerId !== profile.uid) {
        const resellerName =
          order.storefrontName ||
          directoryByUid.get(order.resellerId)?.displayName ||
          'Revendedor';
        const messageText = `${
          wasAlreadySubmitted
            ? `Endereço de entrega atualizado (${order.orderCode}):`
            : `Endereço de entrega enviado (${order.orderCode}):`
        }\nEndereço: ${cleanAddress}\nEscrever nos volumes: ${cleanVolumeNote}`.slice(0, 950);
        void sendRealChatMessage({
          myUid: profile.uid,
          myName: profile.name,
          otherUid: order.resellerId,
          otherName: resellerName,
          type: 'text',
          text: messageText,
        }).catch(() => {});
      }

      showToast(
        `Endereço salvo e enviado para o revendedor no pedido ${order.orderCode}!`
      );
    },
    [profile, showToast, notifyOrderMilestoneInChats, recordLocalDeliveryOrder, directoryByUid]
  );

  const handleSaveResellerShippingProfile = useCallback(
    async (payload: {
      deliveryAddress: string;
      volumeMarkingNote: string;
      defaultFactoryMode: 'reseller_address' | 'customer_address';
    }) => {
      if (!profile) {
        throw new Error('Sessão inválida. Faça login novamente.');
      }
      const saved = await saveResellerShippingProfile({
        address: payload.deliveryAddress,
        volumeNote: payload.volumeMarkingNote,
        defaultMode: payload.defaultFactoryMode,
      });
      setResellerShippingProfile(saved);
      try {
        localStorage.setItem(
          `chatfi_reseller_shipping_v1_${profile.uid}`,
          JSON.stringify(saved)
        );
      } catch {
        // ignore storage quota
      }
      if (saved.address) {
        await persistProfileUpdate({
          deliveryAddress: saved.address.slice(0, 300),
        }).catch(() => {});
      }
    },
    [profile, persistProfileUpdate]
  );

  const handleSubmitOrderFactoryDeliveryInChat = useCallback(
    async (
      order: MixedOrder,
      payload: {
        mode: 'reseller_address' | 'customer_address';
        factoryDeliveryAddress?: string;
        factoryVolumeMarkingNote?: string;
        saveAsResellerDefault?: boolean;
      }
    ) => {
      if (!profile) {
        throw new Error('Sessão inválida. Faça login novamente para enviar o endereço.');
      }
      if (order.resellerId !== profile.uid) {
        throw new Error('Apenas o revendedor pode definir o endereço enviado ao anunciante.');
      }
      const mode = payload.mode;
      const fallbackAddress =
        mode === 'customer_address'
          ? order.deliveryAddress || ''
          : resellerShippingProfile?.address || profile.deliveryAddress || '';
      const fallbackVolume =
        mode === 'customer_address'
          ? order.volumeMarkingNote || ''
          : resellerShippingProfile?.volumeNote ||
            profile.resellerVolumeNote ||
            order.volumeMarkingNote ||
            '';
      const cleanAddress = (payload.factoryDeliveryAddress ?? fallbackAddress)
        .trim()
        .slice(0, 400);
      const cleanVolumeNote = (payload.factoryVolumeMarkingNote ?? fallbackVolume)
        .trim()
        .slice(0, 240);

      if (cleanAddress.length < 8) {
        const msg =
          mode === 'customer_address'
            ? 'O endereço do cliente ainda não foi informado.'
            : 'Informe seu endereço completo de recebimento para o anunciante.';
        showToast(msg);
        throw new Error(msg);
      }
      if (cleanVolumeNote.length < 2) {
        const msg = 'Informe o que o anunciante deve escrever nos volumes.';
        showToast(msg);
        throw new Error(msg);
      }

      const wasAlreadySubmitted = Boolean(order.factoryDeliveryAddress?.trim());
      const submittedAtMs = Date.now();
      let savedDirectly = false;
      let savedViaServer: DeliveryOrderOverride | null = null;
      let lastErr: unknown = null;

      try {
        await updateRealOrder(order.id, {
          factoryDeliveryMode: mode,
          factoryDeliveryAddress: cleanAddress,
          factoryVolumeMarkingNote: cleanVolumeNote,
          factoryDeliverySubmittedAtMs: submittedAtMs,
        });
        savedDirectly = true;
      } catch (err) {
        lastErr = err;
      }

      try {
        savedViaServer = await submitOrderFactoryDeliveryDetails(order.id, {
          mode,
          factoryDeliveryAddress: cleanAddress,
          factoryVolumeMarkingNote: cleanVolumeNote,
          saveAsResellerDefault: Boolean(payload.saveAsResellerDefault),
        });
      } catch (err) {
        if (!savedDirectly) lastErr = err;
      }

      if (!savedDirectly && !savedViaServer) {
        const msg = formatUserFacingFirestoreError(
          lastErr,
          'Não foi possível enviar o endereço ao anunciante agora.'
        );
        showToast(msg);
        throw new Error(msg);
      }

      const persistedTs = savedViaServer?.factoryDeliverySubmittedAtMs || submittedAtMs;
      recordLocalDeliveryOrder({
        orderId: order.id,
        orderCode: order.orderCode,
        deliveryAddress: order.deliveryAddress,
        volumeMarkingNote: order.volumeMarkingNote,
        deliveryAddressSubmittedAtMs: order.deliveryAddressSubmittedAtMs,
        factoryDeliveryMode: mode,
        factoryDeliveryAddress: cleanAddress,
        factoryVolumeMarkingNote: cleanVolumeNote,
        factoryDeliverySubmittedAtMs: persistedTs,
        pendingRulesSync: !savedDirectly,
      });

      if (payload.saveAsResellerDefault && mode === 'reseller_address') {
        const nextProfile: ResellerShippingProfile = {
          uid: profile.uid,
          address: cleanAddress,
          volumeNote: cleanVolumeNote,
          defaultMode: 'reseller_address',
          updatedAtMs: Date.now(),
        };
        setResellerShippingProfile(nextProfile);
        try {
          localStorage.setItem(
            `chatfi_reseller_shipping_v1_${profile.uid}`,
            JSON.stringify(nextProfile)
          );
        } catch {
          // ignore storage quota
        }
        void persistProfileUpdate({
          deliveryAddress: cleanAddress.slice(0, 300),
        }).catch(() => {});
      }

      const updatedOrder: MixedOrder = {
        ...order,
        factoryDeliveryMode: mode,
        factoryDeliveryAddress: cleanAddress,
        factoryVolumeMarkingNote: cleanVolumeNote,
        factoryDeliverySubmittedAtMs: persistedTs,
      };
      void notifyOrderMilestoneInChats(updatedOrder, 'factory_delivery_submitted');

      const partnerFactoryIds = Array.from(
        new Set(order.factoryIds.filter((fid) => fid && fid !== profile.uid))
      );
      const myResellerName = profile.storefrontName || profile.name;
      for (const fid of partnerFactoryIds) {
        const factorySub = order.subOrders.find((s) => s.factoryId === fid);
        const factoryName =
          factorySub?.factoryName ||
          directoryByUid.get(fid)?.storefrontName ||
          directoryByUid.get(fid)?.displayName ||
          'Anunciante';
        const headerLine =
          mode === 'customer_address'
            ? wasAlreadySubmitted
              ? `Endereço para despacho atualizado (${order.orderCode} · Cliente liberado pelo revendedor):`
              : `Endereço do cliente liberado pelo revendedor para despacho (${order.orderCode}):`
            : wasAlreadySubmitted
              ? `Endereço do revendedor atualizado para despacho (${order.orderCode}):`
              : `Endereço do revendedor para despacho (${order.orderCode}):`;
        void sendRealChatMessage({
          myUid: profile.uid,
          myName: myResellerName,
          otherUid: fid,
          otherName: factoryName,
          type: 'text',
          text: `${headerLine}\nEndereço: ${cleanAddress}\nEscrever nos volumes: ${cleanVolumeNote}`.slice(
            0,
            950
          ),
        }).catch(() => {});
      }

      showToast(
        mode === 'customer_address'
          ? `Endereço do cliente liberado para o anunciante no pedido ${order.orderCode}!`
          : `Seu endereço de revendedor foi enviado ao anunciante no pedido ${order.orderCode}!`
      );
    },
    [
      profile,
      resellerShippingProfile,
      showToast,
      notifyOrderMilestoneInChats,
      recordLocalDeliveryOrder,
      directoryByUid,
      persistProfileUpdate,
    ]
  );

  const handleSubmitOrderReceiptInChat = useCallback(
    async (
      order: MixedOrder,
      payload: { receiptNote: string; receiptUrl: string; leg?: 'factory' | 'customer' }
    ) => {
      if (!profile) return;
      const paid = isOrderPaid(order) || Boolean(localPaidOrders[order.id]);
      const stockConfirmed = isOrderStockConfirmedStatus(order) || paid;
      const hasPartnerFactory = order.factoryIds.some(
        (fid) => fid && fid !== order.resellerId
      );
      const isPartnerFactoryActor =
        hasPartnerFactory &&
        order.factoryIds.includes(profile.uid) &&
        order.resellerId !== profile.uid;
      const effectiveLeg: 'factory' | 'customer' = isPartnerFactoryActor ? 'factory' : 'customer';
      const isCustomerAddressMode =
        !hasPartnerFactory || order.factoryDeliveryMode === 'customer_address';

      const subLogisticsAddr = (
        order.subOrders.find((s) => s.logisticsAddress?.trim())?.logisticsAddress || ''
      ).trim();
      const subLogisticsCompany = (
        order.subOrders.find((s) => s.logisticsCompany?.trim())?.logisticsCompany || ''
      ).trim();

      const resolvedCustomerAddr = (order.deliveryAddress || subLogisticsAddr || '').trim();
      const resolvedCustomerVol = (
        order.volumeMarkingNote ||
        (subLogisticsAddr.length >= 8 ? subLogisticsCompany : '') ||
        ''
      ).trim();
      const resolvedFactoryAddr = (
        order.factoryDeliveryAddress ||
        (order.factoryDeliveryMode === 'customer_address' ? resolvedCustomerAddr : '') ||
        subLogisticsAddr ||
        ''
      ).trim();
      const resolvedFactoryVol = (
        order.factoryVolumeMarkingNote ||
        (order.factoryDeliveryMode === 'customer_address' ? resolvedCustomerVol : '') ||
        (subLogisticsAddr.length >= 8 ? subLogisticsCompany : '') ||
        ''
      ).trim();

      const hasAddress =
        effectiveLeg === 'factory'
          ? resolvedFactoryAddr.length >= 8
          : resolvedCustomerAddr.length >= 8;
      const hasVolumeNote =
        effectiveLeg === 'factory'
          ? resolvedFactoryVol.length >= 2 || subLogisticsAddr.length >= 8
          : resolvedCustomerVol.length >= 2 || subLogisticsAddr.length >= 8;

      if (!stockConfirmed || !paid || !hasAddress || !hasVolumeNote) {
        const missing: string[] = [];
        if (!stockConfirmed) missing.push('confirmação de estoque');
        if (!paid) missing.push('confirmação de pagamento');
        if (!hasAddress) {
          missing.push(
            effectiveLeg === 'factory'
              ? 'endereço para despacho definido pelo revendedor'
              : 'endereço de entrega'
          );
        }
        if (!hasVolumeNote) missing.push('observação dos volumes');
        const blockMsg = `Envio da imagem bloqueado — falta: ${missing.join(', ')}.`;
        showToast(blockMsg);
        throw new Error(blockMsg);
      }
      if (!payload.receiptUrl) {
        const missingMsg = 'Anexe a imagem/comprovante de envio antes de continuar.';
        showToast(missingMsg);
        throw new Error(missingMsg);
      }
      const cleanNote = payload.receiptNote.trim().slice(0, 240) || 'Comprovante de envio anexado';
      const nowMs = Date.now();
      let serverError: unknown = null;
      let firestoreError: unknown = null;

      try {
        if (effectiveLeg === 'factory' && hasPartnerFactory && !isCustomerAddressMode) {
          // Case 1 (Partner advertiser -> Reseller only): NEVER set order.status = 'dispatched' or shippingReceiptUrl for customer
          let subSaved = false;
          for (const sub of order.subOrders) {
            if (sub.factoryId === profile.uid) {
              try {
                await updateRealSubOrder(sub.id, {
                  status: 'dispatched',
                  receiptNote: cleanNote,
                  receiptUrl: payload.receiptUrl,
                  receiptAttached: true,
                });
                subSaved = true;
              } catch (err) {
                firestoreError = err;
              }
            }
          }
          const serverRes = await submitOrderShippingProof(order.id, {
            leg: 'factory',
            receiptNote: cleanNote,
            receiptUrl: payload.receiptUrl,
          }).catch((err) => {
            serverError = err;
            return null;
          });
          let orderSaved = false;
          try {
            await updateRealOrder(order.id, {
              factoryShippingReceiptNote: cleanNote,
              factoryShippingReceiptUrl: payload.receiptUrl,
              factoryShippingDispatchedAtMs: nowMs,
            });
            orderSaved = true;
          } catch (err) {
            firestoreError = err;
          }
          if (!serverRes && !orderSaved && !subSaved) {
            throw serverError || firestoreError || new Error('Não foi possível salvar a foto do comprovante.');
          }
          recordLocalDeliveryOrder({
            orderId: order.id,
            orderCode: order.orderCode,
            factoryShippingReceiptNote: cleanNote,
            factoryShippingReceiptUrl: payload.receiptUrl,
            factoryShippingDispatchedAtMs: nowMs,
          });
          void notifyOrderMilestoneInChats(
            {
              ...order,
              factoryShippingReceiptNote: cleanNote,
              factoryShippingReceiptUrl: payload.receiptUrl,
              factoryShippingDispatchedAtMs: nowMs,
            },
            'factory_shipping_dispatched'
          );
          showToast(
            `Comprovante enviado ao revendedor! O cliente final verá apenas o comprovante enviado pelo revendedor.`
          );
          return;
        }

        if (effectiveLeg === 'factory' && hasPartnerFactory && isCustomerAddressMode) {
          // Case 2 (Partner advertiser -> customer_address): mirror to reseller AND final customer
          let subSaved = false;
          for (const sub of order.subOrders) {
            if (sub.factoryId === profile.uid) {
              try {
                await updateRealSubOrder(sub.id, {
                  status: 'dispatched',
                  receiptNote: cleanNote,
                  receiptUrl: payload.receiptUrl,
                  receiptAttached: true,
                });
                subSaved = true;
              } catch (err) {
                firestoreError = err;
              }
            }
          }
          const serverRes = await submitOrderShippingProof(order.id, {
            leg: 'factory',
            receiptNote: cleanNote,
            receiptUrl: payload.receiptUrl,
          }).catch((err) => {
            serverError = err;
            return null;
          });
          let orderSaved = false;
          try {
            await updateRealOrder(order.id, {
              status: 'dispatched',
              shippingReceiptNote: cleanNote,
              shippingReceiptUrl: payload.receiptUrl,
              shippingDispatchedAtMs: nowMs,
              factoryShippingReceiptNote: cleanNote,
              factoryShippingReceiptUrl: payload.receiptUrl,
              factoryShippingDispatchedAtMs: nowMs,
            });
            orderSaved = true;
          } catch {
            try {
              await updateRealOrder(order.id, {
                status: 'dispatched',
                shippingReceiptNote: cleanNote,
                shippingReceiptUrl: payload.receiptUrl,
                shippingDispatchedAtMs: nowMs,
              });
              orderSaved = true;
            } catch (err2) {
              firestoreError = err2;
            }
          }
          if (!serverRes && !orderSaved && !subSaved) {
            throw serverError || firestoreError || new Error('Não foi possível salvar a foto do comprovante.');
          }
          recordLocalDeliveryOrder({
            orderId: order.id,
            orderCode: order.orderCode,
            factoryShippingReceiptNote: cleanNote,
            factoryShippingReceiptUrl: payload.receiptUrl,
            factoryShippingDispatchedAtMs: nowMs,
            shippingReceiptNote: cleanNote,
            shippingReceiptUrl: payload.receiptUrl,
            shippingDispatchedAtMs: nowMs,
            customerDispatched: true,
          });
          void notifyOrderMilestoneInChats(
            {
              ...order,
              status: 'dispatched',
              factoryShippingReceiptNote: cleanNote,
              factoryShippingReceiptUrl: payload.receiptUrl,
              factoryShippingDispatchedAtMs: nowMs,
              shippingReceiptNote: cleanNote,
              shippingReceiptUrl: payload.receiptUrl,
              shippingDispatchedAtMs: nowMs,
            },
            'shipping_dispatched'
          );
          showToast(
            `Comprovante registrado e espelhado para o revendedor e o cliente final! Pedido ${order.orderCode} atualizado para Enviado.`
          );
          return;
        }

        // Case 3 (Direct sale OR Reseller leg 2 -> Final customer)
        const serverRes = await submitOrderShippingProof(order.id, {
          leg: 'customer',
          receiptNote: cleanNote,
          receiptUrl: payload.receiptUrl,
        }).catch((err) => {
          serverError = err;
          return null;
        });
        let orderSaved = false;
        try {
          await updateRealOrder(order.id, {
            status: 'dispatched',
            shippingReceiptNote: cleanNote,
            shippingReceiptUrl: payload.receiptUrl,
            shippingDispatchedAtMs: nowMs,
          });
          orderSaved = true;
        } catch (err) {
          firestoreError = err;
        }
        let subSaved = false;
        if (!hasPartnerFactory) {
          for (const sub of order.subOrders) {
            if (sub.resellerId === profile.uid || sub.factoryId === profile.uid) {
              try {
                await updateRealSubOrder(sub.id, {
                  status: 'dispatched',
                  receiptNote: cleanNote,
                  receiptUrl: payload.receiptUrl,
                  receiptAttached: true,
                });
                subSaved = true;
              } catch (err) {
                firestoreError = err;
              }
            }
          }
        }
        if (!serverRes && !orderSaved && !subSaved) {
          throw serverError || firestoreError || new Error('Não foi possível salvar a foto do comprovante.');
        }
        recordLocalDeliveryOrder({
          orderId: order.id,
          orderCode: order.orderCode,
          shippingReceiptNote: cleanNote,
          shippingReceiptUrl: payload.receiptUrl,
          shippingDispatchedAtMs: nowMs,
          customerDispatched: true,
        });
        void notifyOrderMilestoneInChats(
          {
            ...order,
            status: 'dispatched',
            shippingReceiptNote: cleanNote,
            shippingReceiptUrl: payload.receiptUrl,
            shippingDispatchedAtMs: nowMs,
          },
          'shipping_dispatched'
        );
        showToast(
          `Comprovante de envio ao cliente registrado! Pedido ${order.orderCode} atualizado para Enviado.`
        );
      } catch (err) {
        const errMsg = formatUserFacingFirestoreError(
          err,
          'Não foi possível registrar o comprovante de envio.'
        );
        showToast(errMsg);
        throw new Error(errMsg);
      }
    },
    [profile, localPaidOrders, showToast, notifyOrderMilestoneInChats, recordLocalDeliveryOrder]
  );

  const handleConfirmOrderDeliveredInChat = useCallback(
    async (order: MixedOrder) => {
      if (!profile) return;
      try {
        const ok = await confirmOrderDeliveryWithFallback(order);
        if (!ok) {
          throw new Error('Não foi possível confirmar o recebimento agora. Tente novamente.');
        }
        showToast(`Recebimento do pedido ${order.orderCode} confirmado! Pedido concluído.`);
      } catch (err) {
        const errMsg = formatUserFacingFirestoreError(
          err,
          'Não foi possível confirmar o recebimento agora.'
        );
        showToast(errMsg);
        throw new Error(errMsg);
      }
    },
    [profile, confirmOrderDeliveryWithFallback, showToast]
  );

  const handleUpdateOrderReleasePreference = useCallback(
    async (
      order: MixedOrder,
      preference: ResellerReleasePreference,
      note: string
    ) => {
      if (!profile) return;
      const prefMeta = getResellerReleaseOptionMeta(preference);
      const nextHistory = appendAgreementHistory(
        order.orderAgreementHistory,
        createAgreementHistoryEntry({
          actorUid: profile.uid,
          actorRole: 'reseller',
          actorName: profile.storefrontName || profile.name,
          eventType: 'reseller_preference_updated',
          summary: `Vendedor definiu condição: ${prefMeta.shortLabel}${note ? ` (${note})` : ''}`,
        })
      );
      await updateRealOrder(order.id, {
        resellerReleasePreference: preference,
        resellerReleaseNote: note.slice(0, 240),
        orderAgreementHistory: nextHistory,
      });
    },
    [profile]
  );

  const handleUpdateBuyerReleaseOption = useCallback(
    async (order: MixedOrder, option: BuyerReleaseOption) => {
      if (!profile) return;
      const optMeta = getBuyerReleaseOptionMeta(option);
      const nextHistory = appendAgreementHistory(
        order.orderAgreementHistory,
        createAgreementHistoryEntry({
          actorUid: profile.uid,
          actorRole: 'buyer',
          actorName: profile.name,
          eventType: 'buyer_option_updated',
          summary: `Cliente alterou sua opção de liberação para: ${optMeta.title}`,
        })
      );
      await updateRealOrder(order.id, {
        buyerReleaseOption: option,
        mutualAwarenessConfirmed: true,
        orderAgreementHistory: nextHistory,
      });
    },
    [profile]
  );

  const handleReleaseResellerShareOnReceipt = useCallback(
    async (order: MixedOrder) => {
      if (!profile) return;
      const nowMs = Date.now();
      const nextHistory = appendAgreementHistory(
        order.orderAgreementHistory,
        createAgreementHistoryEntry({
          actorUid: profile.uid,
          actorRole: 'buyer',
          actorName: profile.name,
          eventType: 'reseller_share_released',
          timestampMs: nowMs,
          summary:
            'Cliente conferiu o comprovante da transportadora e autorizou a liberação da parcela do vendedor.',
        })
      );
      await updateRealOrder(order.id, {
        resellerShareReleaseStatus: 'released_on_receipt',
        resellerShareReleasedAtMs: nowMs,
        resellerShareReleasedByUid: profile.uid,
        orderAgreementHistory: nextHistory,
      });
    },
    [profile]
  );

  const handleExtendCarrierDeadline = useCallback(
    async (order: MixedOrder | undefined, sub: SubOrder) => {
      if (!profile) return;
      const nowMs = Date.now();
      const currentDays = Math.max(1, sub.carrierDeadlineDays || 7);
      const nextDays = Math.min(180, currentDays + 5);
      const baseAtMs =
        sub.carrierDeadlineAtMs && sub.carrierDeadlineAtMs > 0
          ? sub.carrierDeadlineAtMs
          : nowMs + currentDays * 24 * 60 * 60 * 1000;
      const nextAtMs = baseAtMs + 5 * 24 * 60 * 60 * 1000;
      const nextExt = (sub.carrierDeadlineExtensions || 0) + 1;

      await updateRealSubOrder(sub.id, {
        carrierDeadlineDays: nextDays,
        carrierDeadlineAtMs: nextAtMs,
        carrierDeadlineExtensions: nextExt,
        carrierLastExtendedAtMs: nowMs,
      });

      if (order && order.status !== 'completed' && order.status !== 'cancelled') {
        const actorRole =
          profile.uid === order.resellerId
            ? 'reseller'
            : order.factoryIds.includes(profile.uid)
              ? 'manufacturer'
              : 'system';
        const nextHistory = appendAgreementHistory(
          order.orderAgreementHistory,
          createAgreementHistoryEntry({
            actorUid: profile.uid,
            actorRole,
            actorName:
              actorRole === 'reseller'
                ? profile.storefrontName || profile.name
                : profile.factoryName || profile.name,
            eventType: 'deadline_extended_5d',
            timestampMs: nowMs,
            summary: `Prazo da transportadora (${sub.subOrderCode}) prorrogado em +5 dias (total ${nextDays} dias · prorrogação nº ${nextExt}).`,
          })
        );
        await updateRealOrder(order.id, {
          orderAgreementHistory: nextHistory,
        }).catch(() => {});
      }
    },
    [profile]
  );

  const handleCancelOrderAndReleaseStock = useCallback(
    async (orderId: string, reason: OrderCancelReason): Promise<CancelOrderResult> => {
      try {
        const res = await cancelOrderAndReleaseStock(orderId, reason);
        recordLocalCancelledOrder({
          orderId,
          status: 'cancelled',
          stockRestored: true,
          cancelledAtMs: res.cancelledAtMs || Date.now(),
          cancelReason: res.cancelReason || reason,
          asaasChargeStatus: res.asaasChargeStatus,
        });
        if (res.alreadyCancelled) {
          showToast('Este pedido já havia sido cancelado e seu estoque liberado.');
        } else {
          const totalReturned = (res.restoredItems || []).reduce(
            (acc, it) => acc + it.boxesRestored,
            0
          );
          showToast(
            totalReturned > 0
              ? `Pedido cancelado! ${totalReturned} caixa(s)/unid. devolvida(s) ao estoque${res.asaasCancelled ? ' e cobrança Asaas cancelada' : ''}.`
              : `Pedido cancelado${res.asaasCancelled ? ' e cobrança Asaas cancelada' : ''}.`
          );
        }
        return res;
      } catch (err) {
        const typedErr = err as Error & {
          alreadyPaid?: boolean;
          chargeId?: string;
          asaasStatus?: string;
        };
        if (typedErr?.alreadyPaid) {
          recordLocalPaidOrder({
            orderId,
            chargeId: typedErr.chargeId,
            asaasStatus: typedErr.asaasStatus || 'CONFIRMED',
            mappedPaymentStatus: 'Quitado',
            confirmedAtMs: Date.now(),
          });
        }
        throw err;
      }
    },
    [recordLocalCancelledOrder, recordLocalPaidOrder, showToast]
  );

  // Automatic 2-hour reservation expiration watcher for unpaid active orders only
  // Strictly waits for BOTH live Firestore server sync AND paid overrides so paid or deleted orders NEVER expire
  useEffect(() => {
    if (
      !authUid ||
      ordersLiveSyncedUid !== authUid ||
      paidOverridesReadyUid !== authUid ||
      effectiveOrders.length === 0
    ) {
      return undefined;
    }

    const expirableOrders = effectiveOrders.filter((order) => {
      if (localPaidOrders[order.id]) return false;
      const isParticipant =
        order.buyerId === authUid ||
        order.resellerId === authUid ||
        order.factoryIds.includes(authUid);
      if (!isParticipant) return false;
      const orderPayments = effectivePayments.filter((p) => p.orderId === order.id);
      return canCancelUnpaidOrder(order, orderPayments);
    });
    if (expirableOrders.length === 0) return undefined;

    const checkAndExpireOrders = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      for (const order of expirableOrders) {
        if (localPaidOrders[order.id]) continue;
        const orderPayments = effectivePayments.filter((p) => p.orderId === order.id);
        if (!canCancelUnpaidOrder(order, orderPayments)) continue;

        const deadlineMs = getOrderReservationDeadlineMs(order);
        if (!deadlineMs || now < deadlineMs) continue;

        const lastAttempt = expiringOrderAttemptRef.current.get(order.id) ?? 0;
        if (now - lastAttempt < 60_000) continue;

        expiringOrderAttemptRef.current.set(order.id, now);
        void cancelOrderAndReleaseStock(order.id, 'expired_2h')
          .then((res) => {
            expiringOrderAttemptRef.current.set(order.id, Number.MAX_SAFE_INTEGER);
            recordLocalCancelledOrder({
              orderId: order.id,
              orderCode: order.orderCode,
              status: 'cancelled',
              stockRestored: true,
              cancelledAtMs: res.cancelledAtMs || Date.now(),
              cancelReason: res.cancelReason || 'expired_2h',
              asaasChargeStatus: res.asaasChargeStatus,
            });
            if (!res.alreadyCancelled) {
              showToast(
                `Reserva de 2h do pedido ${order.orderCode} expirou — itens devolvidos ao estoque.`
              );
            }
          })
          .catch((err: unknown) => {
            const typedErr = err as Error & {
              alreadyPaid?: boolean;
              chargeId?: string;
              asaasStatus?: string;
              status?: number;
            };
            if (
              typedErr?.status === 404 ||
              /não encontrado no firestore/i.test(typedErr?.message || '')
            ) {
              expiringOrderAttemptRef.current.set(order.id, Number.MAX_SAFE_INTEGER);
              setDeletedOrderIds((prev) => {
                const next = new Set(prev);
                next.add(order.id);
                return next;
              });
              setOrders((prev) => prev.filter((o) => o.id !== order.id));
              setOlderOrders((prev) => prev.filter((o) => o.id !== order.id));
              return;
            }
            if (
              typedErr?.alreadyPaid ||
              /já está pago|já foi paga|já confirmado/i.test(typedErr?.message || '')
            ) {
              expiringOrderAttemptRef.current.set(order.id, Number.MAX_SAFE_INTEGER);
              recordLocalPaidOrder({
                orderId: order.id,
                orderCode: order.orderCode,
                chargeId: typedErr?.chargeId || order.asaasChargeId,
                asaasStatus: typedErr?.asaasStatus || 'CONFIRMED',
                mappedPaymentStatus: 'Quitado',
                confirmedAtMs: Date.now(),
              });
              if (authUid === order.buyerId || authUid === order.resellerId) {
                void updateRealOrder(order.id, {
                  ...(typedErr?.chargeId ? { asaasChargeId: typedErr.chargeId } : {}),
                  asaasChargeStatus: typedErr?.asaasStatus || 'CONFIRMED',
                }).catch(() => {});
              }
            }
          });
      }
    };

    checkAndExpireOrders();
    const timer = window.setInterval(checkAndExpireOrders, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkAndExpireOrders();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    authUid,
    ordersLiveSyncedUid,
    paidOverridesReadyUid,
    effectiveOrders,
    effectivePayments,
    localPaidOrders,
    recordLocalCancelledOrder,
    recordLocalPaidOrder,
    showToast,
  ]);

  const handleConnectFactoryByPhone = useCallback(
    async (rawPhone: string): Promise<{ ok: boolean; message: string }> => {
      if (!profile) return { ok: false, message: 'Sessão inválida.' };
      if (profile.commercialBanned) {
        return {
          ok: false,
          message:
            'Seus modos comerciais estão temporariamente suspensos. Entre em contato com o suporte.',
        };
      }
      const planCheck = evaluateSubscriptionCycle({
        rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
        subscriptionEndsAt: profile.subscriptionEndsAt,
        trialEndsAt: profile.trialEndsAt,
      });
      if (planCheck.effectiveStatus === 'expired') {
        return {
          ok: false,
          message:
            'Seu plano comercial expirou. Renove para solicitar novas parcerias (sua vitrine e parcerias anteriores continuam preservadas).',
        };
      }
      const match = await lookupRegisteredUserByPhone(rawPhone);
      if (!match) {
        return {
          ok: false,
          message:
            'Nenhum usuário cadastrado no ChatFi foi encontrado com este número de telefone.',
        };
      }
      if (match.uid === profile.uid) {
        return {
          ok: false,
          message: 'Você não pode conectar sua própria conta como fabricante.',
        };
      }
      if (match.commercialBanned) {
        return {
          ok: false,
          message: `${match.displayName} está com a atuação comercial temporariamente suspensa.`,
        };
      }
      const hasOwnPublishedAds = products.some(
        (p) => p.factoryId === match.uid && p.moderationStatus === 'approved'
      );
      if (match.role !== 'manufacturer' && !hasOwnPublishedAds) {
        return {
          ok: false,
          message: `${match.displayName} está no ChatFi, mas ainda não ativou o perfil de Anunciante/Fabricante.`,
        };
      }
      const result = await createRealFactoryConnection({
        resellerId: profile.uid,
        resellerName: profile.name,
        resellerStorefrontName: profile.storefrontName || profile.name,
        factory: match,
      });

      if (result === 'already_approved') {
        return {
          ok: true,
          message: `Você já é um vendedor aprovado da fábrica "${match.displayName}".`,
        };
      }

      if (result === 'already_pending') {
        return {
          ok: true,
          message: `Sua solicitação para "${match.displayName}" já foi enviada e aguarda aprovação do fabricante.`,
        };
      }

      const resellerLabel = profile.storefrontName || profile.name;
      void checkPeerReachability(match.uid, authUserRef.current, true).then((reach) => {
        if (!reach.reachable) return;
        void sendRealChatMessage({
          myUid: profile.uid,
          myName: resellerLabel,
          otherUid: match.uid,
          otherName: match.displayName,
          type: 'text',
          text: `Olá ${match.displayName}! Solicitei autorização para atuar como seu vendedor no ChatFi (${resellerLabel}). Acesse seu Painel do Fabricante > aba "Vendedores" para aceitar ou recusar minha solicitação.`,
        }).catch(() => {});
      });

      return {
        ok: true,
        message:
          result === 're_requested'
            ? `Nova solicitação enviada para "${match.displayName}"! Aguarde o fabricante aceitar você como vendedor.`
            : `Solicitação enviada para "${match.displayName}"! Os produtos só serão liberados na sua vitrine após o fabricante aceitar você como vendedor.`,
      };
    },
    [profile, products]
  );

  const handleRespondResellerRequest = useCallback(
    async (connection: FactoryConnection, decision: 'approved' | 'rejected') => {
      if (!profile) return;
      try {
        await respondToResellerConnection(connection.id, decision);
      } catch (err) {
        const msg =
          decision === 'approved'
            ? 'Não foi possível aprovar a parceria. Um dos participantes está bloqueado para realizar negócios no ChatFi.'
            : err instanceof Error
              ? err.message
              : 'Não foi possível responder à solicitação.';
        showToast(msg);
        return;
      }

      const factoryLabel = profile.factoryName || profile.name;
      const dirSeller = directoryUsers.find((u) => u.uid === connection.resellerId);
      const contactSeller = contacts.find((c) => c.matchedUid === connection.resellerId);
      const resellerLabel =
        dirSeller?.displayName ||
        contactSeller?.name ||
        connection.resellerName ||
        connection.resellerStorefrontName ||
        'Vendedor';

      void checkPeerReachability(connection.resellerId, authUserRef.current, true).then((reach) => {
        if (!reach.reachable) return;
        void sendRealChatMessage({
          myUid: profile.uid,
          myName: factoryLabel,
          otherUid: connection.resellerId,
          otherName: resellerLabel,
          type: 'text',
          text:
            decision === 'approved'
              ? `Parabéns! A fábrica "${factoryLabel}" aceitou sua solicitação de vendedor. Nossos produtos já estão liberados no seu Painel do Vendedor para você configurar suas margens e divulgar na sua vitrine.`
              : `A fábrica "${factoryLabel}" não aprovou (ou revogou) sua autorização como vendedor no momento. Os produtos desta fábrica foram removidos da sua vitrine.`,
        }).catch(() => {});
      });

      showToast(
        decision === 'approved'
          ? `Vendedor "${resellerLabel}" aceito com sucesso!`
          : `Autorização de "${resellerLabel}" recusada/revogada.`
      );
    },
    [profile, directoryUsers, contacts, showToast]
  );

  // Derived lists & WhatsApp-style unified search
  const zapeiContacts = useMemo(
    () => contacts.filter((c) => c.onZapei && c.matchedUid),
    [contacts]
  );

  const normalizedChatQuery = normalizeSearchText(chatSearch);
  const chatQueryDigits = chatSearch.replace(/\D/g, '');
  const chatQueryIsVirtualLine = isVirtualLineFormat(chatSearch);
  const chatQueryNormalizedPhone = chatQueryIsVirtualLine
    ? chatSearch.trim().toUpperCase()
    : chatQueryDigits.length >= 10 && !/[a-zA-ZÀ-ÿ]/.test(chatSearch.trim())
      ? normalizePhoneDigits(chatSearch)
      : '';

  const [chatPhoneMatch, setChatPhoneMatch] = useState<{
    uid: string;
    name: string;
    initials: string;
    avatarBg: string;
    avatarUrl?: string;
    phone: string;
    role: 'normal' | 'reseller' | 'manufacturer';
    hasStorefront: boolean;
    storefrontName: string;
    deliveryPolicyLabel: string;
  } | null>(null);
  const [chatPhoneLookupBusy, setChatPhoneLookupBusy] = useState(false);

  useEffect(() => {
    if (!chatQueryNormalizedPhone || !profile) {
      setChatPhoneMatch(null);
      setChatPhoneLookupBusy(false);
      return undefined;
    }
    let cancelled = false;
    setChatPhoneLookupBusy(true);
    const timer = window.setTimeout(async () => {
      try {
        const found = await lookupRegisteredUserByPhone(
          chatQueryIsVirtualLine ? chatQueryNormalizedPhone : chatSearch
        );
        if (cancelled) return;
        if (found && found.uid !== profile.uid) {
          setChatPhoneMatch({
            uid: found.uid,
            name: found.displayName,
            initials: found.initials,
            avatarBg: found.avatarColor,
            avatarUrl: found.avatarUrl,
            phone: chatQueryIsVirtualLine
              ? chatQueryNormalizedPhone
              : formatPhoneDisplay(chatSearch),
            role: found.role,
            hasStorefront: found.hasStorefront,
            storefrontName: found.storefrontName,
            deliveryPolicyLabel: found.deliveryPolicy.label,
          });
        } else {
          setChatPhoneMatch(null);
        }
      } catch {
        if (!cancelled) setChatPhoneMatch(null);
      } finally {
        if (!cancelled) setChatPhoneLookupBusy(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [chatQueryNormalizedPhone, chatSearch, profile]);

  // Outbox packets belonging to the signed-in user
  const myOutboxPackets = useMemo(() => {
    if (!profile) return [];
    return outboxPackets.filter((p) => p.senderId === profile.uid);
  }, [outboxPackets, profile]);

  const pendingOutboxByChatId = useMemo(() => {
    const map = new Map<string, ZapeiMessagePacket[]>();
    for (const pkt of myOutboxPackets) {
      const list = map.get(pkt.chatId) || [];
      list.push(pkt);
      map.set(pkt.chatId, list);
    }
    return map;
  }, [myOutboxPackets]);

  // Merge Firestore cached/live chats with local device chats (e.g. stealth-blocked sent msgs)
  // and locally queued offline messages, applying cleared/hidden/blocked conversation rules.
  const mergedChats = useMemo(() => {
    const map = new Map<string, ChatThreadSummary>();
    for (const c of chats) {
      map.set(c.id, c);
    }
    for (const lt of localThreads) {
      const existing = map.get(lt.id);
      if (!existing || lt.updatedAtMs > existing.updatedAtMs) {
        map.set(lt.id, lt);
      }
    }
    if (profile && myOutboxPackets.length > 0) {
      for (const pkt of myOutboxPackets) {
        if (deletedForMeIds.has(pkt.id)) continue;
        const existing = map.get(pkt.chatId);
        if (existing) {
          if (pkt.timestamp >= existing.updatedAtMs) {
            map.set(pkt.chatId, {
              ...existing,
              lastMessage: pkt.text,
              lastSenderId: pkt.senderId,
              updatedAtLabel: formatPacketTimeLabel(pkt.timestamp),
              updatedAtMs: pkt.timestamp,
            });
          }
        } else {
          const [userA, userB] = [pkt.senderId, pkt.recipientId].sort();
          const userAName = userA === pkt.senderId ? pkt.senderName : pkt.recipientName;
          const userBName = userB === pkt.senderId ? pkt.senderName : pkt.recipientName;
          map.set(pkt.chatId, {
            id: pkt.chatId,
            userA,
            userB,
            userAName,
            userBName,
            otherUid: pkt.recipientId,
            otherName: pkt.recipientName,
            lastMessage: pkt.text,
            lastSenderId: pkt.senderId,
            updatedAtLabel: formatPacketTimeLabel(pkt.timestamp),
            updatedAtMs: pkt.timestamp,
          });
        }
      }
    }

    for (const g of groups) {
      map.set(g.groupId, {
        id: g.groupId,
        userA: g.creatorId,
        userB: g.groupId,
        userAName: g.creatorName,
        userBName: g.name,
        otherUid: g.groupId,
        otherName: g.name,
        lastMessage: g.lastMessage || 'Grupo criado',
        lastSenderId: g.lastSenderId,
        updatedAtLabel: formatPacketTimeLabel(g.updatedAtMs),
        updatedAtMs: g.updatedAtMs,
        isGroup: true,
        groupId: g.groupId,
        memberCount: g.memberCount,
        avatarColor: g.avatarColor,
      });
    }

    const pinnedSet = new Set(chatPrefs.pinnedChatIds);
    const blockedSet = new Set(chatPrefs.blockedUids);
    return Array.from(map.values())
      .filter((c) => {
        const hiddenAt = chatPrefs.hiddenChatIds[c.id];
        if (hiddenAt && c.updatedAtMs <= hiddenAt) return false;
        if (!c.isGroup && blockedSet.has(c.otherUid) && c.lastSenderId === c.otherUid) {
          const blockedAt = chatPrefs.blockedAtByUid?.[c.otherUid] || 0;
          // If blocked before any conversation history existed, never let blocked peer spawn a thread
          if (blockedAt <= 1) return false;
        }
        return true;
      })
      .map((c) => {
        if (!c.isGroup && blockedSet.has(c.otherUid) && c.lastSenderId === c.otherUid) {
          const blockedAt = chatPrefs.blockedAtByUid?.[c.otherUid] || 0;
          if (blockedAt <= 1 || c.updatedAtMs >= blockedAt) {
            return {
              ...c,
              lastMessage: 'Contato bloqueado',
              updatedAtLabel: blockedAt > 1 ? formatPacketTimeLabel(blockedAt) : '',
              updatedAtMs: blockedAt > 1 ? Math.min(c.updatedAtMs, blockedAt) : c.updatedAtMs,
            };
          }
        }
        const clearedAt = chatPrefs.clearedAtByChatId[c.id];
        if (clearedAt && c.updatedAtMs <= clearedAt) {
          return { ...c, lastMessage: 'Conversa limpa' };
        }
        return c;
      })
      .sort((a, b) => {
        const aPinned = pinnedSet.has(a.id) ? 1 : 0;
        const bPinned = pinnedSet.has(b.id) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        return b.updatedAtMs - a.updatedAtMs;
      });
  }, [
    chats,
    localThreads,
    groups,
    myOutboxPackets,
    profile,
    deletedForMeIds,
    chatPrefs.pinnedChatIds,
    chatPrefs.hiddenChatIds,
    chatPrefs.clearedAtByChatId,
    chatPrefs.blockedUids,
    chatPrefs.blockedAtByUid,
  ]);

  // Merge Firestore active chat messages with local IndexedDB messages + pending offline outbox,
  // applying "Limpar conversa" cutoffs, blocked sender cutoffs, "Apagar para mim" and "Apagar para todos".
  const selectedPeerUid = selectedPeer?.uid ?? null;
  const mergedActiveMessages = useMemo(() => {
    if (!profileUid || !selectedPeerUid) return [];
    const activeChatId = getDeterministicChatId(profileUid, selectedPeerUid);
    const pendingForChat = pendingOutboxByChatId.get(activeChatId);
    const clearedCutoff = chatPrefs.clearedAtByChatId[activeChatId] || 0;
    const blockedSet = new Set(chatPrefs.blockedUids);
    const effectiveCloudMessages =
      activeChatLoadedId === activeChatId
        ? activeMessages
        : chatMessagesCacheRef.current.get(activeChatId) || [];

    const byId = new Map<string, ChatMessage>();
    if (olderChatLoadedId === activeChatId) {
      for (const m of olderChatMessages) {
        byId.set(m.id, m);
      }
    }
    if (localActiveChatId === activeChatId) {
      for (const m of localActiveMessages) {
        byId.set(m.id, m);
      }
    }
    for (const m of effectiveCloudMessages) {
      const prev = byId.get(m.id);
      const mergedDelivered =
        prev?.mediaDelivered === true || m.mediaDelivered === true
          ? true
          : m.mediaDelivered ?? prev?.mediaDelivered;
      const mergedDeliveryStatus =
        mergedDelivered === true
          ? 'delivered'
          : m.deliveryStatus ?? prev?.deliveryStatus;
      byId.set(m.id, {
        ...prev,
        ...m,
        mediaDelivered: mergedDelivered,
        deliveryStatus: mergedDeliveryStatus,
      });
    }
    if (pendingForChat && pendingForChat.length > 0) {
      for (const pkt of pendingForChat) {
        if (!byId.has(pkt.id)) {
          byId.set(pkt.id, packetToChatMessage(pkt));
        }
      }
    }

    return Array.from(byId.values())
      .filter((m) => {
        if (deletedForMeIds.has(m.id)) return false;
        if (
          m.orderId &&
          (expiredCancelledOrderIds.has(m.orderId) || deletedOrderIds.has(m.orderId))
        ) {
          return false;
        }
        if (clearedCutoff > 0 && (m.createdAtMs || 0) <= clearedCutoff) return false;
        if (blockedSet.has(m.senderId)) {
          const blockedAt = chatPrefs.blockedAtByUid?.[m.senderId] || 0;
          const msgTs = m.createdAtMs || 0;
          if (blockedAt <= 1 || msgTs === 0 || msgTs >= blockedAt) return false;
        }
        return true;
      })
      .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0) || a.id.localeCompare(b.id))
      .map((m) => {
        const srvDeletedAt = deletedForAllMap.get(`${activeChatId}__${m.id}`);
        if (!m.deletedForAll && srvDeletedAt === undefined) return m;
        return {
          ...m,
          deletedForAll: true,
          deletedAtMs: m.deletedAtMs || srvDeletedAt,
          text: 'Mensagem apagada',
          mediaUrl: undefined,
          mediaTransitPath: undefined,
          audioDuration: undefined,
          videoDuration: undefined,
        };
      });
  }, [
    activeMessages,
    olderChatMessages,
    olderChatLoadedId,
    activeChatLoadedId,
    localActiveMessages,
    localActiveChatId,
    pendingOutboxByChatId,
    profileUid,
    selectedPeerUid,
    deletedForMeIds,
    deletedForAllMap,
    expiredCancelledOrderIds,
    deletedOrderIds,
    chatPrefs.clearedAtByChatId,
    chatPrefs.blockedUids,
    chatPrefs.blockedAtByUid,
  ]);

  const mergedGroupMessages = useMemo(() => {
    if (!profile || !selectedGroupId) return [];
    const clearedCutoff = chatPrefs.clearedAtByChatId[selectedGroupId] || 0;
    const blockedSet = new Set(chatPrefs.blockedUids);
    const effectiveGroupCloud =
      activeGroupLoadedId === selectedGroupId
        ? activeGroupMessages
        : groupMessagesCacheRef.current.get(selectedGroupId) || [];
    const byId = new Map<string, ChatMessage>();
    if (olderGroupLoadedId === selectedGroupId) {
      for (const m of olderGroupMessages) byId.set(m.id, m);
    }
    for (const m of effectiveGroupCloud) byId.set(m.id, m);
    return Array.from(byId.values())
      .filter((m) => {
        if (deletedForMeIds.has(m.id)) return false;
        if (clearedCutoff > 0 && (m.createdAtMs || 0) <= clearedCutoff) return false;
        if (m.senderId !== profile.uid && blockedSet.has(m.senderId)) {
          const blockedAt = chatPrefs.blockedAtByUid?.[m.senderId] || 0;
          const msgTs = m.createdAtMs || 0;
          if (blockedAt <= 1 || msgTs === 0 || msgTs >= blockedAt) return false;
        }
        return true;
      })
      .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0) || a.id.localeCompare(b.id))
      .map((m) => {
        const srvDeletedAt = deletedForAllMap.get(`${selectedGroupId}__${m.id}`);
        if (!m.deletedForAll && srvDeletedAt === undefined) return m;
        return {
          ...m,
          deletedForAll: true,
          deletedAtMs: m.deletedAtMs || srvDeletedAt,
          text: 'Mensagem apagada',
          mediaUrl: undefined,
          mediaTransitPath: undefined,
          audioDuration: undefined,
          videoDuration: undefined,
        };
      });
  }, [
    profile,
    selectedGroupId,
    activeGroupMessages,
    olderGroupMessages,
    olderGroupLoadedId,
    activeGroupLoadedId,
    deletedForMeIds,
    deletedForAllMap,
    chatPrefs.clearedAtByChatId,
    chatPrefs.blockedUids,
    chatPrefs.blockedAtByUid,
  ]);

  const archivedCount = useMemo(
    () =>
      mergedChats.filter(
        (c) =>
          chatPrefs.archivedChatIds.includes(c.id) &&
          !chatPrefs.lockedChatIds.includes(c.id)
      ).length,
    [mergedChats, chatPrefs.archivedChatIds, chatPrefs.lockedChatIds]
  );

  const lockedCount = useMemo(
    () => mergedChats.filter((c) => chatPrefs.lockedChatIds.includes(c.id)).length,
    [mergedChats, chatPrefs.lockedChatIds]
  );

  const unreadBadgeCount = useMemo(
    () =>
      mergedChats.filter(
        (c) =>
          chatPrefs.unreadChatIds.includes(c.id) &&
          !chatPrefs.archivedChatIds.includes(c.id) &&
          !chatPrefs.lockedChatIds.includes(c.id)
      ).length,
    [mergedChats, chatPrefs.unreadChatIds, chatPrefs.archivedChatIds, chatPrefs.lockedChatIds]
  );

  const shortcutThreads = useMemo(
    () =>
      mergedChats.filter((c) => chatPrefs.shortcutChatIds.includes(c.id)).slice(0, 12),
    [mergedChats, chatPrefs.shortcutChatIds]
  );

  const filteredChats = useMemo(() => {
    const archivedSet = new Set(chatPrefs.archivedChatIds);
    const lockedSet = new Set(chatPrefs.lockedChatIds);
    const unreadSet = new Set(chatPrefs.unreadChatIds);
    const favSet = new Set(chatPrefs.favoriteChatIds);
    const blockedSet = new Set(chatPrefs.blockedUids);

    return mergedChats.filter((c) => {
      const isLocked = lockedSet.has(c.id);
      const isArchived = archivedSet.has(c.id);

      if (normalizedChatQuery) {
        if (isLocked && !lockedFolderUnlocked) return false;
        const matchedContact = contacts.find((ct) => ct.matchedUid === c.otherUid);
        const dir = directoryByUid.get(c.otherUid);
        const displayName = matchedContact?.name || dir?.displayName || c.otherName;
        return (
          normalizeSearchText(displayName).includes(normalizedChatQuery) ||
          normalizeSearchText(c.otherName).includes(normalizedChatQuery) ||
          normalizeSearchText(c.lastMessage).includes(normalizedChatQuery) ||
          (matchedContact?.phone.toLowerCase().includes(normalizedChatQuery) ?? false) ||
          (dir?.virtualLine
            ? normalizeSearchText(dir.virtualLine).includes(normalizedChatQuery)
            : false)
        );
      }

      if (chatListFilter === 'locked') {
        return lockedFolderUnlocked && isLocked;
      }
      if (isLocked) return false;
      if (chatListFilter === 'archived') {
        return isArchived;
      }
      if (isArchived) return false;

      if (chatListFilter === 'unread') {
        return unreadSet.has(c.id);
      }
      if (chatListFilter === 'favorites') {
        return favSet.has(c.id);
      }
      if (chatListFilter === 'groups') {
        return Boolean(c.isGroup);
      }
      if (chatListFilter === 'blocked') {
        return !c.isGroup && blockedSet.has(c.otherUid);
      }
      if (chatListFilter.startsWith('list:')) {
        const listId = chatListFilter.slice(5);
        const targetList = chatPrefs.customLists.find((l) => l.id === listId);
        return targetList ? targetList.chatIds.includes(c.id) : false;
      }
      return true;
    });
  }, [
    mergedChats,
    contacts,
    directoryByUid,
    normalizedChatQuery,
    chatListFilter,
    lockedFolderUnlocked,
    chatPrefs.archivedChatIds,
    chatPrefs.lockedChatIds,
    chatPrefs.unreadChatIds,
    chatPrefs.favoriteChatIds,
    chatPrefs.blockedUids,
    chatPrefs.customLists,
  ]);

  // WhatsApp-style contacts matching search (saved contacts + exact Phone/CFI lookup only — zero global strangers)
  const matchingZapeiPeople = useMemo(() => {
    const shownChatUids = new Set(filteredChats.map((c) => c.otherUid));
    const seen = new Set<string>();
    const results: Array<{
      uid: string;
      name: string;
      initials: string;
      avatarBg: string;
      avatarUrl?: string;
      phone?: string;
      subtitle: string;
      role: 'normal' | 'reseller' | 'manufacturer';
      hasStorefront: boolean;
      storefrontName?: string;
      deliveryPolicyLabel?: string;
    }> = [];

    // 1. Saved contacts who are on ChatFi
    for (const c of zapeiContacts) {
      if (!c.matchedUid || c.matchedUid === profile?.uid) continue;
      if (shownChatUids.has(c.matchedUid) || seen.has(c.matchedUid)) continue;
      const dir = directoryByUid.get(c.matchedUid);
      const matches =
        !normalizedChatQuery ||
        normalizeSearchText(c.name).includes(normalizedChatQuery) ||
        c.phone.toLowerCase().includes(normalizedChatQuery) ||
        normalizeSearchText(c.storefrontName || '').includes(normalizedChatQuery) ||
        (dir ? normalizeSearchText(dir.displayName).includes(normalizedChatQuery) : false) ||
        (dir?.virtualLine
          ? normalizeSearchText(dir.virtualLine).includes(normalizedChatQuery)
          : false);
      if (!matches) continue;
      seen.add(c.matchedUid);
      const contactPresence = getContactPresenceDisplay(dir, {
        fallback: c.hasStorefront && c.storefrontName ? c.storefrontName : DEFAULT_STATUS_MESSAGE,
      });
      results.push({
        uid: c.matchedUid,
        name: c.name,
        initials: c.initials,
        avatarBg: c.avatarBg || dir?.avatarColor || '#0E7A34',
        avatarUrl: dir?.avatarUrl,
        phone: c.phone,
        subtitle: c.hasStorefront && c.storefrontName
          ? contactPresence.isOnline
            ? `online · ${c.storefrontName}`
            : c.storefrontName
          : contactPresence.label,
        role: c.role,
        hasStorefront: c.hasStorefront,
        storefrontName: c.storefrontName,
        deliveryPolicyLabel: c.deliveryPolicyLabel,
      });
    }

    // 2. Direct exact phone / virtual line (CFI-XXXX-XXXX) match if user typed a number in Conversas
    if (
      chatPhoneMatch &&
      !shownChatUids.has(chatPhoneMatch.uid) &&
      !seen.has(chatPhoneMatch.uid)
    ) {
      results.unshift({
        uid: chatPhoneMatch.uid,
        name: chatPhoneMatch.name,
        initials: chatPhoneMatch.initials,
        avatarBg: chatPhoneMatch.avatarBg,
        avatarUrl: chatPhoneMatch.avatarUrl,
        phone: chatPhoneMatch.phone,
        subtitle: chatPhoneMatch.hasStorefront && chatPhoneMatch.storefrontName
          ? chatPhoneMatch.storefrontName
          : chatPhoneMatch.phone,
        role: chatPhoneMatch.role,
        hasStorefront: chatPhoneMatch.hasStorefront,
        storefrontName: chatPhoneMatch.storefrontName,
        deliveryPolicyLabel: chatPhoneMatch.deliveryPolicyLabel,
      });
    }

    return results;
  }, [
    filteredChats,
    zapeiContacts,
    directoryByUid,
    normalizedChatQuery,
    profile?.uid,
    chatPhoneMatch,
  ]);

  const forwardTargets = useMemo<ForwardTarget[]>(() => {
    const seen = new Set<string>();
    const list: ForwardTarget[] = [];
    for (const c of mergedChats) {
      if (!c.otherUid || c.otherUid === profile?.uid || seen.has(c.otherUid)) continue;
      seen.add(c.otherUid);
      if (c.isGroup) {
        list.push({
          uid: c.groupId || c.otherUid,
          name: c.otherName,
          initials: getInitials(c.otherName),
          avatarBg: c.avatarColor || '#0E7A34',
          subtitle: `Grupo · ${c.memberCount || 1} ${(c.memberCount || 1) === 1 ? 'participante' : 'participantes'}`,
        });
        continue;
      }
      const matchedContact = contacts.find((ct) => ct.matchedUid === c.otherUid);
      const dir = directoryByUid.get(c.otherUid);
      const displayName = matchedContact?.name || dir?.displayName || c.otherName;
      list.push({
        uid: c.otherUid,
        name: displayName,
        initials: getInitials(displayName),
        avatarBg: matchedContact?.avatarBg || dir?.avatarColor || '#0E7A34',
        avatarUrl: dir?.avatarUrl,
        subtitle: matchedContact?.phone || dir?.statusMessage || 'Conversa ativa',
      });
    }
    for (const c of zapeiContacts) {
      if (!c.matchedUid || c.matchedUid === profile?.uid || seen.has(c.matchedUid)) continue;
      seen.add(c.matchedUid);
      const dir = directoryByUid.get(c.matchedUid);
      list.push({
        uid: c.matchedUid,
        name: c.name,
        initials: c.initials,
        avatarBg: c.avatarBg || dir?.avatarColor || '#0E7A34',
        avatarUrl: dir?.avatarUrl,
        subtitle: c.phone || dir?.statusMessage || 'No ChatFi',
      });
    }
    return list;
  }, [mergedChats, contacts, zapeiContacts, directoryByUid, profile?.uid]);

  const conversationPeers = useMemo<ConversationPeerOption[]>(() => {
    const seen = new Set<string>();
    const list: ConversationPeerOption[] = [];
    for (const c of mergedChats) {
      if (!c.otherUid || c.otherUid === profile?.uid || seen.has(c.otherUid)) continue;
      if (chatPrefs.blockedUids.includes(c.otherUid)) continue;
      seen.add(c.otherUid);
      const dir = directoryByUid.get(c.otherUid);
      const displayName = dir?.displayName || c.otherName || 'Usuário ChatFi';
      list.push({
        uid: c.otherUid,
        name: displayName,
        initials: getInitials(displayName),
        avatarBg: dir?.avatarColor || '#0E7A34',
        avatarUrl: dir?.avatarUrl,
        virtualLine: dir?.virtualLine,
        role: dir?.role ?? 'normal',
        hasStorefront: Boolean(dir?.hasStorefront && !dir?.commercialBanned),
        storefrontName: dir?.storefrontName,
        deliveryPolicyLabel: dir?.deliveryPolicyLabel,
        ratingAverage: dir?.ratingAverage,
        ratingCount: dir?.ratingCount,
      });
    }
    return list;
  }, [mergedChats, directoryByUid, profile?.uid, chatPrefs.blockedUids]);

  const allSubOrders = useMemo(
    () => effectiveOrders.flatMap((o) => o.subOrders),
    [effectiveOrders]
  );

  // --- LOADING & REAL AUTH/PHONE GATE ---

  if (!authReady || (authUser && !profileLoaded)) {
    return (
      <div className="flex min-h-[100dvh] w-full flex-col items-center justify-center gap-3 bg-[#F5F7FA] px-4 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#0E7A34]" />
        <p className="text-xs font-medium text-slate-600">Conectando ao ChatFi...</p>
        {bootSlow && (
          <div className="mt-2 flex max-w-xs flex-col items-center gap-2">
            <p className="text-[11px] leading-relaxed text-slate-500">
              A conexão está demorando mais que o normal neste aparelho.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBootSlow(false);
                  if (authUser) {
                    void fetchUserProfileOnce(authUser.uid, authUser.email || '')
                      .then((loaded) => {
                        setProfile(loaded);
                        setProfileLoaded(true);
                      })
                      .catch(() => {
                        setProfileRetryTick((t) => t + 1);
                      });
                  } else {
                    setAuthReady(true);
                    setProfileRetryTick((t) => t + 1);
                  }
                }}
                className="rounded-xl bg-[#0E7A34] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#0B5D27]"
              >
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={() => {
                  setBootSlow(false);
                  setAuthReady(true);
                  setProfileLoaded(true);
                  void signOutFirebase().catch(() => {});
                }}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Voltar ao login
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (!authUser || !profile) {
    return (
      <PhoneOnboardingModal
        mode="gate"
        authUser={authUser}
        onSaveProfile={async (name, phone, statusMessage, avatarUrl, meta) => {
          if (!authUser) return;
          const isVline = isVirtualLineFormat(phone);
          const { isNewProfile } = await registerOrUpdateUserProfile({
            uid: authUser.uid,
            email: authUser.email || '',
            displayName: name,
            phone,
            virtualLine: meta?.virtualLine || (isVline ? phone.trim().toUpperCase() : undefined),
            authMethod: meta?.authMethod || (isVline || !authUser.phoneNumber ? 'cpf' : 'phone'),
            cpfHash: meta?.cpfHash,
            cpfVerified: meta?.cpfVerified ?? (isVline ? true : undefined),
            statusMessage,
            avatarUrl,
            primaryDevice: localDeviceInfo,
          });
          if (isNewProfile) {
            checkedDeviceUidRef.current = authUser.uid;
            setActiveAuthRequest(null);
            setDeviceAuthState('authorized');
          }
        }}
      />
    );
  }

  // --- CONNECTED DEVICES GATE (PRIMARY SESSION + NEW DEVICE AUTHORIZATION) ---
  if (deviceAuthState === 'idle' || deviceAuthState === 'checking') {
    return (
      <div className="flex min-h-[100dvh] w-full flex-col items-center justify-center gap-3 bg-[#F5F7FA] px-4 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#0E7A34]" />
        <p className="text-xs font-medium text-slate-600">Verificando aparelho conectado...</p>
      </div>
    );
  }

  if (deviceAuthState === 'pending_approval' && activeAuthRequest) {
    const gateAuthMethod: 'phone' | 'cpf' = authUser.phoneNumber ? 'phone' : 'cpf';
    const lastSignInMs = authUser.metadata?.lastSignInTime
      ? Date.parse(authUser.metadata.lastSignInTime)
      : 0;
    const recentlyVerifiedAtSignIn =
      Number.isFinite(lastSignInMs) &&
      lastSignInMs > 0 &&
      Date.now() - lastSignInMs <= 10 * 60 * 1000;

    return (
      <DeviceAuthorizationGate
        userName={profile.name}
        userIdentifier={profile.virtualLine || profile.phone}
        authMethod={gateAuthMethod}
        registeredPhone={authUser.phoneNumber || profile.phone}
        recoveryEmail={authUser.email || profile.email}
        recentlyVerifiedAtSignIn={recentlyVerifiedAtSignIn}
        request={activeAuthRequest}
        regenerating={regeneratingAuthReq}
        onRegenerate={async () => {
          setRegeneratingAuthReq(true);
          try {
            const fresh = await createDeviceAuthRequest(authUser.uid, localDeviceInfo);
            setActiveAuthRequest(fresh);
          } finally {
            setRegeneratingAuthReq(false);
          }
        }}
        onSendTakeoverSms={async (containerId) => sendDeviceTakeoverSmsCode(containerId)}
        onConfirmTakeoverSms={async (confirmation, code, containerId) => {
          await confirmDeviceTakeoverSmsCode(confirmation, code, containerId);
        }}
        onVerifyCpfForTakeover={async (cpfRaw, password) => {
          await verifyCpfAccountForDeviceTakeover({
            uid: authUser.uid,
            cpfRaw,
            password,
          });
        }}
        onSendRecoveryEmail={async () => sendRecoveryEmailForSignedInCpfUser()}
        onTakeOverPrimary={async () => {
          await takeOverAsPrimaryDevice(authUser.uid, localDeviceInfo, activeAuthRequest.id);
          try {
            localStorage.setItem(
              `zapei_device_auth_uid_${localDeviceInfo.deviceId}`,
              authUser.uid
            );
          } catch {
            // ignore storage errors
          }
          checkedDeviceUidRef.current = authUser.uid;
          setActiveAuthRequest(null);
          setDeviceAuthState('authorized');
          showToast(
            'Este aparelho agora é o seu Aparelho Principal! Os demais aparelhos foram desconectados.'
          );
        }}
        onSignOut={async () => {
          await signOutFirebase();
        }}
      />
    );
  }

  const hasCommercialPanel = profile.commercialMode !== 'buyer' && !profile.commercialBanned;
  const pendingFactoryResellerCount =
    (profile.manufacturerActivated || profile.commercialMode === 'manufacturer') &&
    !profile.commercialBanned
      ? connections.filter(
          (c) => c.factoryId === profile.uid && c.approvalStatus === 'pending'
        ).length
      : 0;

  const openAdminCasesCount = isSupportAdmin
    ? adminTickets.filter((t) => t.status !== 'Resolvido').length +
      deliveryReports.filter((r) => r.status === 'Aberto' || r.status === 'Em análise').length
    : 0;

  const navItems: Array<{
    id: MainTab;
    label: string;
    mobileLabel?: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    ...(isSupportAdmin
      ? [
          {
            id: 'admin' as MainTab,
            label: 'Central de Controle',
            mobileLabel: 'Central',
            icon: Shield,
            badge: openAdminCasesCount > 0 ? openAdminCasesCount : undefined,
          },
        ]
      : []),
    { id: 'chats', label: 'Conversas', icon: MessageSquare },
    { id: 'calls', label: 'Ligações', icon: Phone },
    { id: 'contacts', label: 'Contatos', icon: Users },
    ...(hasCommercialPanel
      ? [
          {
            id: 'commercial' as MainTab,
            label: profile.commercialMode === 'manufacturer' ? 'Anúncios' : 'Vitrine',
            icon: profile.commercialMode === 'manufacturer' ? Factory : Briefcase,
            badge: pendingFactoryResellerCount > 0 ? pendingFactoryResellerCount : undefined,
          },
        ]
      : []),
    { id: 'settings', label: 'Ajustes', icon: Settings },
  ];

  const mobileInChat = activeTab === 'chats' && Boolean(selectedPeer || selectedGroupId);

  return (
    <div className="chatfi-app-bg flex h-[var(--app-height,100dvh)] w-full max-w-full overflow-hidden text-slate-900">
      {/* Desktop / Tablet Left Navigation Rail — Compact on iPad/Tablet, Expanded on XL Desktop */}
      <aside className="chatfi-rail-wave hidden md:flex md:w-[72px] xl:w-60 shrink-0 flex-col justify-between border-r border-emerald-950/30 text-white shadow-sm">
        <div>
          <div className="border-b border-white/10 p-2.5 xl:p-3">
            <div className="flex w-full items-center justify-center xl:justify-start gap-2.5 rounded-2xl p-1.5 xl:p-2 hover:bg-white/10 transition">
              <button
                type="button"
                onClick={() =>
                  setAvatarPreview({
                    name: profile.name,
                    initials: profile.initials,
                    avatarBg: profile.avatarBg,
                    avatarUrl: profile.avatarUrl,
                    phone: profile.phone,
                    virtualLine: profile.virtualLine,
                    subtitle: profile.statusMessage,
                    ratingAverage: profile.ratingAverage,
                    ratingCount: profile.ratingCount,
                  })
                }
                title="Ampliar foto de perfil"
                aria-label="Ampliar foto de perfil"
                className="shrink-0 rounded-full cursor-pointer transition hover:opacity-90 active:scale-95 focus:outline-none focus:ring-2 focus:ring-white/40"
              >
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.name}
                    className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-white/30"
                  />
                ) : (
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ring-2 ring-white/25"
                    style={{ backgroundColor: profile.avatarBg || '#0E7A34' }}
                  >
                    {profile.initials}
                  </div>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="hidden xl:block min-w-0 flex-1 text-left"
              >
                <p className="truncate text-sm font-bold text-white">{profile.name}</p>
                <p className="truncate font-mono text-[11px] text-emerald-100/75 tabular-nums">
                  {profile.virtualLine || profile.phone}
                </p>
              </button>
            </div>
          </div>

          <nav className="mt-3 space-y-1 px-2 xl:px-2.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  title={item.label}
                  className={`relative flex min-h-[44px] w-full items-center justify-center xl:justify-start gap-3 rounded-2xl px-2.5 xl:px-3 py-2.5 text-sm font-semibold transition ${
                    active
                      ? 'bg-[#16A34A] text-white shadow-sm ring-1 ring-white/20'
                      : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="hidden xl:inline truncate">{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute right-1.5 top-1.5 xl:static xl:ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col xl:flex-row items-center justify-center xl:justify-between gap-3 px-2.5 xl:px-4 py-4 border-t border-white/10">
          <div className="flex items-center justify-center xl:justify-start gap-3 min-w-0">
            <ChatFiLogo className="h-10 w-10 shrink-0 rounded-xl shadow-sm ring-1 ring-white/15" />
            <div className="hidden xl:block min-w-0">
              <span className="block text-base font-extrabold tracking-tight text-white">
                Chat<span className="text-[#4ADE80]">Fi</span>
              </span>
              <span className="block truncate text-[11px] text-emerald-100/80">
                {profile.commercialMode === 'manufacturer'
                  ? 'Anuncie'
                  : profile.commercialMode === 'reseller'
                    ? 'Comissão'
                    : 'Conectando pessoas!'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => toggleThemeMode()}
            title={themeMode === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
            aria-label={themeMode === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition hover:bg-white/20 active:scale-95"
          >
            {themeMode === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-300" />
            ) : (
              <Moon className="h-4 w-4 text-emerald-100" />
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Mobile Compact Clean Neutral Header (hidden when inside an active mobile chat thread) */}
        {!mobileInChat && (
          <header className="chatfi-header-wave relative z-0 flex md:hidden items-center justify-between gap-2 border-b border-slate-200 px-6 pb-3.5 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] text-slate-900 dark:border-white/10 dark:text-white shrink-0">
            <div className="flex min-w-0 items-center gap-2.5">
              <ChatFiLogo className="h-9 w-9 shrink-0 rounded-xl shadow-sm ring-1 ring-slate-200 dark:ring-white/15" />
              <div className="min-w-0 leading-tight">
                <span className="block truncate text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                  Chat<span className="text-[#0E7A34] dark:text-[#4ADE80]">Fi</span>
                </span>
                <span className="block truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Conectando pessoas!
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => toggleThemeMode()}
                title={themeMode === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
                aria-label={themeMode === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] active:scale-95 dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
              >
                {themeMode === 'dark' ? (
                  <Sun className="h-4 w-4 text-amber-300" />
                ) : (
                  <Moon className="h-4 w-4 text-slate-700" />
                )}
              </button>
              <PWAInstallButton compact />
            </div>
          </header>
        )}

        {/* Floating Incoming Message Alert Banner */}
        {incomingMsgBanner && (
          <div className="fixed left-3 right-3 sm:left-auto sm:right-4 top-3 z-50 sm:w-96 pt-safe">
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200/80 bg-white p-3 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  const targetUid = incomingMsgBanner.senderId;
                  setIncomingMsgBanner(null);
                  if (isGroupChatId(targetUid)) {
                    void processPushWakeAction({ openGroupId: targetUid });
                  } else {
                    void processPushWakeAction({ openChatUid: targetUid });
                  }
                }}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                {incomingMsgBanner.avatarUrl ? (
                  <img
                    src={incomingMsgBanner.avatarUrl}
                    alt={incomingMsgBanner.senderName}
                    className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-[#0E7A34]/20"
                  />
                ) : incomingMsgBanner.initials === '🔒' ? (
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                    style={{ backgroundColor: incomingMsgBanner.avatarBg || '#0E7A34' }}
                  >
                    {incomingMsgBanner.initials}
                  </div>
                ) : (
                  <img
                    src="/pwa-192x192.png"
                    alt="ChatFi"
                    className="h-11 w-11 shrink-0 rounded-full object-cover ring-2 ring-[#0E7A34]/20"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold text-slate-900">
                      {incomingMsgBanner.senderName}
                    </span>
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-[#0E7A34]">
                      Agora
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-600">
                    {incomingMsgBanner.preview}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setIncomingMsgBanner(null)}
                aria-label="Fechar aviso"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toastMessage && (
          <div className="fixed left-3 right-3 sm:left-auto sm:right-4 top-[calc(env(safe-area-inset-top,0px)+12px)] z-[150] sm:max-w-sm rounded-xl border border-emerald-200 bg-[#0E7A34] px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
            {toastMessage}
          </div>
        )}

        {/* Active Tab Viewport */}
        <main
          className={`relative z-10 flex-1 min-h-0 overflow-x-hidden ${
            activeTab === 'chats' ? 'overflow-hidden' : 'overflow-y-auto'
          } ${
            !mobileInChat
              ? 'bg-[#F2F7F4] md:bg-transparent'
              : ''
          }`}
        >
          {activeTab === 'chats' && (
            <div className="flex h-full min-h-0 w-full overflow-hidden">
              {/* Chat List Sidebar */}
              <section
                className={`h-full min-h-0 w-full md:w-[272px] lg:w-[320px] xl:w-[360px] shrink-0 flex-col overflow-hidden border-r border-emerald-950/10 bg-white ${
                  selectedPeer || selectedGroupId ? 'hidden md:flex' : 'flex'
                }`}
              >
                {/* Top Header of Conversas: WhatsApp-style Multi-Selection Bar OR Default Header */}
                {selectedChatIds.size > 0 ? (
                  (() => {
                    const selIds = Array.from(selectedChatIds);
                    const selThreads = mergedChats.filter((c) => selectedChatIds.has(c.id));
                    const singleThread = selThreads.length === 1 ? selThreads[0] : null;
                    const hasSelectedGroup = selThreads.some((t) => Boolean(t.isGroup));
                    const singleMatched = singleThread && !singleThread.isGroup
                      ? contacts.find((ct) => ct.matchedUid === singleThread.otherUid)
                      : undefined;
                    const singleDir = singleThread && !singleThread.isGroup
                      ? directoryByUid.get(singleThread.otherUid)
                      : undefined;
                    const singleName = singleThread
                      ? singleThread.isGroup
                        ? singleThread.otherName
                        : singleMatched?.name || singleDir?.displayName || singleThread.otherName
                      : '';
                    const allPinned = selIds.every((id) => chatPrefs.pinnedChatIds.includes(id));
                    const allMuted = selIds.every((id) => chatPrefs.mutedChatIds.includes(id));
                    const allArchived = selIds.every((id) => chatPrefs.archivedChatIds.includes(id));
                    const allFav = selIds.every((id) => chatPrefs.favoriteChatIds.includes(id));
                    const allLocked = selIds.every((id) => chatPrefs.lockedChatIds.includes(id));
                    const allUnread = selIds.every((id) => chatPrefs.unreadChatIds.includes(id));
                    const selPeerUids = Array.from(
                      new Set(selThreads.filter((t) => !t.isGroup).map((t) => t.otherUid))
                    );
                    const allBlocked =
                      selPeerUids.length > 0 &&
                      selPeerUids.every((u) => chatPrefs.blockedUids.includes(u));

                    return (
                      <div className="relative border-b border-slate-100 bg-white px-2.5 py-3">
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={exitChatSelection}
                              aria-label="Sair da seleção"
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                            >
                              <ArrowLeft className="h-5 w-5" />
                            </button>
                            <span className="text-base font-extrabold text-slate-900 tabular-nums">
                              {selectedChatIds.size}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                toggleIdsInPrefList('pinnedChatIds', selIds, {
                                  added:
                                    selIds.length === 1
                                      ? 'Conversa fixada no topo.'
                                      : `${selIds.length} conversas fixadas.`,
                                  removed: 'Conversa desafixada.',
                                })
                              }
                              title={allPinned ? 'Desafixar conversa' : 'Fixar conversa'}
                              aria-label={allPinned ? 'Desafixar conversa' : 'Fixar conversa'}
                              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                            >
                              {allPinned ? (
                                <PinOff className="h-4.5 w-4.5 text-[#0E7A34]" />
                              ) : (
                                <Pin className="h-4.5 w-4.5" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setShowChatListMenu(false);
                                setChatConfirmModal({
                                  kind: 'delete_chat',
                                  chatIds: selIds,
                                  peerUids: selPeerUids,
                                  targetName: singleName,
                                });
                              }}
                              title="Apagar conversa"
                              aria-label="Apagar conversa"
                              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4.5 w-4.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                toggleIdsInPrefList('mutedChatIds', selIds, {
                                  added: 'Notificações silenciadas.',
                                  removed: 'Notificações reativadas.',
                                })
                              }
                              title={allMuted ? 'Reativar notificações' : 'Silenciar'}
                              aria-label={allMuted ? 'Reativar notificações' : 'Silenciar'}
                              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                            >
                              {allMuted ? (
                                <Bell className="h-4.5 w-4.5 text-[#0E7A34]" />
                              ) : (
                                <BellOff className="h-4.5 w-4.5" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                toggleIdsInPrefList('archivedChatIds', selIds, {
                                  added:
                                    selIds.length === 1
                                      ? 'Conversa arquivada.'
                                      : `${selIds.length} conversas arquivadas.`,
                                  removed: 'Conversa desarquivada.',
                                })
                              }
                              title={allArchived ? 'Desarquivar conversa' : 'Arquivar conversa'}
                              aria-label={allArchived ? 'Desarquivar conversa' : 'Arquivar conversa'}
                              className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                            >
                              {allArchived ? (
                                <ArchiveRestore className="h-4.5 w-4.5 text-[#0E7A34]" />
                              ) : (
                                <Archive className="h-4.5 w-4.5" />
                              )}
                            </button>

                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => setShowChatListMenu((v) => !v)}
                                title="Mais opções"
                                aria-label="Mais opções da seleção"
                                className="flex h-10 w-10 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                              >
                                <MoreVertical className="h-4.5 w-4.5" />
                              </button>

                              {showChatListMenu && (
                                <>
                                  <div
                                    className="fixed inset-0 z-40"
                                    onClick={() => setShowChatListMenu(false)}
                                  />
                                  <div className="absolute right-0 top-11 z-50 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1.5 shadow-2xl">
                                    {singleThread && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setShowChatListMenu(false);
                                          setShortcutModalTarget({
                                            chatId: singleThread.id,
                                            peerUid: singleThread.otherUid,
                                            peerName: singleName,
                                          });
                                        }}
                                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                      >
                                        <Link2 className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                                        <span>Adicionar atalho para conversa</span>
                                      </button>
                                    )}

                                    {singleThread && !singleThread.isGroup && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setShowChatListMenu(false);
                                          openContactDetailsForUid(
                                            singleThread.otherUid,
                                            singleName
                                          );
                                        }}
                                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                      >
                                        <UserIcon className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                                        <span>Mostrar contato</span>
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleIdsInPrefList('unreadChatIds', selIds, {
                                          added: 'Marcada como não lida.',
                                          removed: 'Marcada como lida.',
                                        })
                                      }
                                      className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                    >
                                      <MessageSquare className="h-4 w-4 shrink-0 text-slate-500" />
                                      <span>
                                        {allUnread ? 'Marcar como lida' : 'Marcar como não lido'}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowChatListMenu(false);
                                        setSelectedChatIds(
                                          new Set(filteredChats.map((c) => c.id))
                                        );
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                    >
                                      <CheckSquare className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                                      <span>Selecionar tudo</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRequestToggleLockChats(
                                          selIds,
                                          singleName || `${selIds.length} conversas`
                                        )
                                      }
                                      className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                    >
                                      {allLocked ? (
                                        <LockOpen className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                                      ) : (
                                        <Lock className="h-4 w-4 shrink-0 text-slate-500" />
                                      )}
                                      <span>
                                        {allLocked ? 'Destrancar conversa' : 'Trancar conversa'}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleIdsInPrefList('favoriteChatIds', selIds, {
                                          added: 'Adicionada aos favoritos.',
                                          removed: 'Removida dos favoritos.',
                                        })
                                      }
                                      className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                    >
                                      <Star
                                        className={`h-4 w-4 shrink-0 ${
                                          allFav
                                            ? 'fill-amber-400 text-amber-500'
                                            : 'text-slate-500'
                                        }`}
                                      />
                                      <span>
                                        {allFav
                                          ? 'Remover dos favoritos'
                                          : 'Adicionar aos favoritos'}
                                      </span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowChatListMenu(false);
                                        setAddToListTarget({
                                          chatIds: selIds,
                                          title:
                                            singleName ||
                                            `${selIds.length} conversas selecionadas`,
                                        });
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                    >
                                      <ListPlus className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                                      <span>Adicionar à lista</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowChatListMenu(false);
                                        setChatConfirmModal({
                                          kind: 'clear',
                                          chatIds: selIds,
                                          peerUids: selPeerUids,
                                          targetName: singleName,
                                        });
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                                    >
                                      <Eraser className="h-4 w-4 shrink-0 text-slate-500" />
                                      <span>Limpar conversa</span>
                                    </button>

                                    {!hasSelectedGroup && selPeerUids.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setShowChatListMenu(false);
                                          setChatConfirmModal({
                                            kind: allBlocked ? 'unblock' : 'block',
                                            chatIds: selIds,
                                            peerUids: selPeerUids,
                                            targetName: singleName,
                                          });
                                        }}
                                        className={`flex min-h-[44px] w-full items-center gap-3 border-t border-slate-100 px-4 py-2.5 text-left text-sm font-bold hover:bg-red-50 ${
                                          allBlocked ? 'text-[#0E7A34]' : 'text-red-600'
                                        }`}
                                      >
                                        <Ban className="h-4 w-4 shrink-0" />
                                        <span>{allBlocked ? 'Desbloquear' : 'Bloquear'}</span>
                                      </button>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="border-b border-slate-100 px-3.5 sm:px-4 pt-3.5 sm:pt-4 pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {chatListFilter === 'archived' || chatListFilter === 'locked' ? (
                        <div className="flex min-w-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setChatListFilter('all')}
                            aria-label="Voltar para todas as conversas"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
                          >
                            <ArrowLeft className="h-5 w-5" />
                          </button>
                          <h1 className="truncate text-lg font-extrabold tracking-tight text-slate-900">
                            {chatListFilter === 'archived'
                              ? 'Arquivadas'
                              : 'Conversas trancadas'}
                          </h1>
                        </div>
                      ) : (
                        <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
                          Conversas
                        </h1>
                      )}
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {chatListFilter === 'locked' && (
                          <button
                            type="button"
                            onClick={() => {
                              setLockedFolderUnlocked(false);
                              setChatListFilter('all');
                              showToast('Pasta de conversas trancadas bloqueada.');
                            }}
                            title="Trancar pasta novamente"
                            className="flex h-9 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            <span>Trancar</span>
                          </button>
                        )}
                        {filteredChats.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedChatIds(new Set([filteredChats[0].id]))}
                            title="Selecionar conversas"
                            aria-label="Selecionar conversas"
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-emerald-50 hover:text-[#0E7A34]"
                          >
                            <CheckSquare className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowCreateGroupModal(true)}
                          title="Criar novo grupo"
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#0E7A34]/30 bg-emerald-50 px-2.5 sm:px-3 py-1.5 text-xs font-bold text-[#0E7A34] transition hover:bg-emerald-100 active:scale-95"
                        >
                          <Users className="h-3.5 w-3.5 shrink-0" />
                          <span>Grupo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('contacts')}
                          className="rounded-full bg-gradient-to-r from-[#16A34A] to-[#0E7A34] px-3 sm:px-3.5 py-1.5 text-xs font-bold text-white shadow-sm shadow-emerald-900/15 transition hover:brightness-105 active:scale-95 whitespace-nowrap"
                        >
                          + Nova conversa
                        </button>
                      </div>
                    </div>

                    <div className="relative mt-3">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        inputMode="search"
                        name="chatfi_chat_search"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        value={chatSearch}
                        onChange={(e) => setChatSearch(e.target.value)}
                        placeholder="Buscar conversa, grupo, contato ou CFI..."
                        className="h-10 w-full rounded-full border border-slate-200/90 bg-[#F4F8F5] pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-[#0E7A34] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15"
                      />
                      {chatPhoneLookupBusy ? (
                        <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#0E7A34]" />
                      ) : chatSearch ? (
                        <button
                          type="button"
                          onClick={() => setChatSearch('')}
                          aria-label="Limpar busca"
                          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>

                    {/* Interactive Conversation Filter Tabs (Todas, Não lidas, Favoritos, Grupos, Convites, Listas...) */}
                    {chatListFilter !== 'archived' && chatListFilter !== 'locked' && (
                      <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                        <button
                          type="button"
                          onClick={() => setChatListFilter('all')}
                          className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                            chatListFilter === 'all'
                              ? 'bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]/30'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          Todas
                        </button>
                        <button
                          type="button"
                          onClick={() => setChatListFilter('unread')}
                          className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                            chatListFilter === 'unread'
                              ? 'bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]/30'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          Não lidas{unreadBadgeCount > 0 ? ` ${unreadBadgeCount}` : ''}
                        </button>
                        <button
                          type="button"
                          onClick={() => setChatListFilter('favorites')}
                          className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                            chatListFilter === 'favorites'
                              ? 'bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]/30'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          Favoritos
                        </button>
                        <button
                          type="button"
                          onClick={() => setChatListFilter('groups')}
                          className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                            chatListFilter === 'groups'
                              ? 'bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]/30'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          Grupos{groups.length > 0 ? ` ${groups.length}` : ''}
                        </button>
                        {(pendingGroupInvites.length > 0 || sentGroupInvites.length > 0) && (
                          <button
                            type="button"
                            onClick={() => setShowGroupInvitesModal(true)}
                            className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                              pendingGroupInvites.length > 0
                                ? 'bg-amber-100 text-amber-900 ring-1 ring-amber-300'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                            }`}
                          >
                            Convites
                            {pendingGroupInvites.length > 0
                              ? ` (${pendingGroupInvites.length})`
                              : ''}
                          </button>
                        )}
                        {chatPrefs.customLists.map((lst) => {
                          const key = `list:${lst.id}`;
                          return (
                            <button
                              key={lst.id}
                              type="button"
                              onClick={() => setChatListFilter(key)}
                              className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                                chatListFilter === key
                                  ? 'bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]/30'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                              }`}
                            >
                              {lst.name}
                            </button>
                          );
                        })}
                        {chatPrefs.blockedUids.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setChatListFilter('blocked')}
                            className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                              chatListFilter === 'blocked'
                                ? 'bg-red-50 text-red-600 ring-1 ring-red-300'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                            }`}
                          >
                            Bloqueados ({chatPrefs.blockedUids.length})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-y-auto pb-safe-nav md:pb-2">
                  {/* WhatsApp-style 1-Tap Push Notification Activation Banner (auto-hides once enabled) */}
                  <PushActivationBanner authUser={authUser} onNotify={showToast} />

                  {/* Mandatory Group Invite Acceptance Banner */}
                  {pendingGroupInvites.length > 0 && (
                    <div className="mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0E7A34] text-white">
                          <UserPlus className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-emerald-950">
                            {pendingGroupInvites.length === 1
                              ? `Convite para "${pendingGroupInvites[0].groupName}"`
                              : `${pendingGroupInvites.length} convites de grupo pendentes`}
                          </p>
                          <p className="truncate text-[11px] text-emerald-800">
                            Você só entra se clicar em Aceitar
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowGroupInvitesModal(true)}
                        className="min-h-[36px] shrink-0 rounded-xl bg-[#0E7A34] px-3 text-xs font-bold text-white transition hover:bg-[#0B6129]"
                      >
                        Revisar
                      </button>
                    </div>
                  )}
                  {/* Discreet Offline Mode & Sync Banner at top of Conversas */}
                  {(!isOnline || myOutboxPackets.length > 0) && (
                    <div
                      className={`mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        !isOnline
                          ? 'border-amber-200 bg-amber-50/90 text-amber-900'
                          : 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {!isOnline ? (
                          <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
                        ) : (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0E7A34]" />
                        )}
                        <p className="text-[11px] font-medium leading-snug">
                          {!isOnline
                            ? 'Sem conexão — Suas mensagens serão enviadas assim que o sinal voltar'
                            : `Sincronizando ${myOutboxPackets.length} mensagem(ns) da fila...`}
                        </p>
                      </div>
                      {!isOnline && myOutboxPackets.length > 0 && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          <Clock className="h-3 w-3" />
                          {myOutboxPackets.length}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Discreet Commercial Plan Due-Today / Expired Alert (keeps ChatFi header clean) */}
                  {currentPlanCycle &&
                    (profile.manufacturerActivated || profile.resellerActivated) &&
                    !profile.commercialBanned &&
                    (currentPlanCycle.isDueToday || currentPlanCycle.effectiveStatus === 'expired') &&
                    dismissedPlanBannerKey !==
                      `${currentPlanCycle.effectiveStatus}:${currentPlanCycle.endsAt}` && (
                      <div
                        className={`mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                          currentPlanCycle.isDueToday
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : 'border-orange-300 bg-orange-50 text-orange-950'
                        }`}
                      >
                        <p className="min-w-0 text-[11px] font-medium leading-snug">
                          {currentPlanCycle.isDueToday ? (
                            <>
                              <strong>
                                Plano vence hoje ({formatPlanDatePtBr(currentPlanCycle.endsAt)})
                              </strong>{' '}
                              e expira amanhã. Renove para adicionar +30 dias.
                            </>
                          ) : (
                            <>
                              <strong>Plano expirado.</strong> Vitrine pausada (nada foi apagado) —
                              renove para reativar +30 dias.
                            </>
                          )}
                        </p>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setShowBillingModal(true)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold text-white transition ${
                              currentPlanCycle.isDueToday
                                ? 'bg-amber-600 hover:bg-amber-700'
                                : 'bg-[#F97316] hover:bg-orange-600'
                            }`}
                          >
                            {currentPlanCycle.isDueToday ? 'Renovar' : 'Reativar'}
                          </button>
                          <button
                            type="button"
                            aria-label="Dispensar aviso do plano"
                            onClick={() =>
                              setDismissedPlanBannerKey(
                                `${currentPlanCycle.effectiveStatus}:${currentPlanCycle.endsAt}`
                              )
                            }
                            className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-black/5"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                  {/* Quick-Access Shortcuts Strip */}
                  {!normalizedChatQuery &&
                    chatListFilter === 'all' &&
                    shortcutThreads.length > 0 && (
                      <div className="border-b border-slate-100 px-3 py-2">
                        <p className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Atalhos rápidos
                        </p>
                        <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                          {shortcutThreads.map((st) => {
                            const matched = !st.isGroup
                              ? contacts.find((c) => c.matchedUid === st.otherUid)
                              : undefined;
                            const dir = !st.isGroup
                              ? directoryByUid.get(st.otherUid)
                              : undefined;
                            const name = st.isGroup
                              ? st.otherName
                              : matched?.name || dir?.displayName || st.otherName;
                            const firstName = name.split(' ')[0] || name;
                            const avatarBg = st.isGroup
                              ? st.avatarColor || '#0E7A34'
                              : matched?.avatarBg || dir?.avatarColor || '#0E7A34';
                            return (
                              <button
                                key={st.id}
                                type="button"
                                onClick={() => {
                                  if (st.isGroup) {
                                    openGroupChat(st.otherUid, st.otherName);
                                    return;
                                  }
                                  void openChatWithPeer({
                                    uid: st.otherUid,
                                    name,
                                    initials: getInitials(name),
                                    avatarBg,
                                    avatarUrl: dir?.avatarUrl,
                                    phone: matched?.phone,
                                    role: matched?.role || dir?.role || 'normal',
                                    hasStorefront: Boolean(
                                      matched?.hasStorefront || dir?.hasStorefront
                                    ),
                                    storefrontName:
                                      matched?.storefrontName || dir?.storefrontName,
                                    deliveryPolicyLabel:
                                      matched?.deliveryPolicyLabel || dir?.deliveryPolicyLabel,
                                  });
                                }}
                                className="flex w-14 shrink-0 flex-col items-center gap-1 text-center"
                              >
                                {dir?.avatarUrl ? (
                                  <img
                                    src={dir.avatarUrl}
                                    alt={name}
                                    className="h-11 w-11 rounded-full object-cover ring-2 ring-[#0E7A34]/30"
                                  />
                                ) : (
                                  <div
                                    className="flex h-11 w-11 items-center justify-center rounded-full text-xs font-bold text-white ring-2 ring-[#0E7A34]/25"
                                    style={{ backgroundColor: avatarBg }}
                                  >
                                    {st.isGroup ? (
                                      <Users className="h-4.5 w-4.5" />
                                    ) : (
                                      getInitials(name)
                                    )}
                                  </div>
                                )}
                                <span className="w-full truncate text-[11px] font-semibold text-slate-700">
                                  {firstName}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Locked & Archived Folders at top of Conversas (WhatsApp Style) */}
                  {!normalizedChatQuery &&
                    chatListFilter === 'all' &&
                    (lockedCount > 0 || archivedCount > 0) && (
                      <div className="divide-y divide-slate-100 border-b border-slate-100">
                        {lockedCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (lockedFolderUnlocked || !chatPrefs.lockPinHash) {
                                setLockedFolderUnlocked(true);
                                setChatListFilter('locked');
                              } else {
                                setLockPinModal({
                                  mode: 'verify_unlock',
                                  chatIds: chatPrefs.lockedChatIds,
                                  onAfterUnlock: () => {
                                    setLockedFolderUnlocked(true);
                                    setChatListFilter('locked');
                                  },
                                });
                              }
                            }}
                            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-[#F3F8F5]"
                          >
                            <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-[#0E7A34]">
                                <Lock className="h-4 w-4" />
                              </span>
                              <span>Conversas trancadas</span>
                            </span>
                            <span className="text-xs font-bold text-[#0E7A34] tabular-nums">
                              {lockedCount}
                            </span>
                          </button>
                        )}
                        {archivedCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setChatListFilter('archived')}
                            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-[#F3F8F5]"
                          >
                            <span className="flex items-center gap-3 text-sm font-bold text-slate-800">
                              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                                <Archive className="h-4 w-4" />
                              </span>
                              <span>Arquivadas</span>
                            </span>
                            <span className="text-xs font-bold text-slate-500 tabular-nums">
                              {archivedCount}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                  {/* Matching / Existing Conversations */}
                  {filteredChats.length > 0 && (
                    <div className="divide-y divide-slate-100">
                      {normalizedChatQuery && (
                        <div className="bg-slate-50/80 px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Conversas ({filteredChats.length})
                        </div>
                      )}
                      {filteredChats.map((thread) => {
                        const isGroupThread = Boolean(thread.isGroup);
                        const matchedContact = !isGroupThread
                          ? contacts.find((c) => c.matchedUid === thread.otherUid)
                          : undefined;
                        const dir = !isGroupThread
                          ? directoryByUid.get(thread.otherUid)
                          : undefined;
                        const displayName = isGroupThread
                          ? thread.otherName
                          : matchedContact?.name || dir?.displayName || thread.otherName;
                        const adminRowMatch = !isGroupThread && isSupportAdmin
                          ? adminUsers.find((a) => a.uid === thread.otherUid)
                          : undefined;
                        const photoUrl = isGroupThread
                          ? undefined
                          : dir?.avatarUrl || adminRowMatch?.avatarUrl;
                        const avatarBg = isGroupThread
                          ? thread.avatarColor || '#0E7A34'
                          : matchedContact?.avatarBg ||
                            dir?.avatarColor ||
                            adminRowMatch?.avatarBg ||
                            '#0E7A34';
                        const isOpenSelected = isGroupThread
                          ? selectedGroupId === thread.id
                          : selectedPeer?.uid === thread.otherUid;
                        const isRowChecked = selectedChatIds.has(thread.id);
                        const isChatSelectionActive = selectedChatIds.size > 0;
                        const isPinned = chatPrefs.pinnedChatIds.includes(thread.id);
                        const isMuted = chatPrefs.mutedChatIds.includes(thread.id);
                        const isFav = chatPrefs.favoriteChatIds.includes(thread.id);
                        const isUnread = chatPrefs.unreadChatIds.includes(thread.id);
                        const isBlocked =
                          !isGroupThread && chatPrefs.blockedUids.includes(thread.otherUid);
                        const rowActivity =
                          !isGroupThread && !isBlocked && !hiddenPresenceUids.has(thread.otherUid)
                            ? peerActivityMap.get(thread.otherUid)?.activity ?? null
                            : null;
                        const rawLastText = thread.lastMessage || 'Conversa iniciada';
                        const lastText = rawLastText.startsWith('» ') && rawLastText.includes('\n')
                          ? rawLastText.slice(rawLastText.indexOf('\n') + 1).trim() || rawLastText
                          : rawLastText;
                        const isVoicePreview = /^(mensagem de voz|áudio|audio)\b/i.test(lastText.trim());
                        const isPdfPreview = /\.pdf\b|^pdf\b/i.test(lastText.trim());

                        const openRowPeer = () => {
                          if (isGroupThread) {
                            openGroupChat(thread.id, thread.otherName);
                            return;
                          }
                          void openChatWithPeer({
                            uid: thread.otherUid,
                            name: displayName,
                            initials: getInitials(displayName),
                            avatarBg,
                            avatarUrl: photoUrl,
                            phone: matchedContact?.phone,
                            role: matchedContact?.role || dir?.role || 'normal',
                            hasStorefront: Boolean(
                              matchedContact?.hasStorefront || dir?.hasStorefront
                            ),
                            storefrontName:
                              matchedContact?.storefrontName || dir?.storefrontName,
                            deliveryPolicyLabel:
                              matchedContact?.deliveryPolicyLabel ||
                              dir?.deliveryPolicyLabel,
                          });
                        };

                        return (
                          <div
                            key={thread.id}
                            onTouchStart={() => {
                              chatRowSuppressClickRef.current = false;
                              if (chatRowLongPressTimerRef.current !== null) {
                                window.clearTimeout(chatRowLongPressTimerRef.current);
                              }
                              chatRowLongPressTimerRef.current = window.setTimeout(() => {
                                chatRowSuppressClickRef.current = true;
                                toggleChatSelection(thread.id);
                              }, 440);
                            }}
                            onTouchMove={() => {
                              if (chatRowLongPressTimerRef.current !== null) {
                                window.clearTimeout(chatRowLongPressTimerRef.current);
                                chatRowLongPressTimerRef.current = null;
                              }
                            }}
                            onTouchEnd={() => {
                              if (chatRowLongPressTimerRef.current !== null) {
                                window.clearTimeout(chatRowLongPressTimerRef.current);
                                chatRowLongPressTimerRef.current = null;
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              toggleChatSelection(thread.id);
                            }}
                            className={`group flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                              isRowChecked
                                ? 'bg-emerald-50/95 ring-1 ring-inset ring-[#0E7A34]/20'
                                : isOpenSelected
                                  ? 'bg-emerald-50/90'
                                  : 'hover:bg-[#F3F8F5]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (isChatSelectionActive) {
                                  toggleChatSelection(thread.id);
                                  return;
                                }
                                if (isGroupThread) {
                                  openRowPeer();
                                  return;
                                }
                                const initialPhone =
                                  matchedContact?.phone ||
                                  dir?.virtualLine ||
                                  adminRowMatch?.virtualLine;
                                const initialVline =
                                  dir?.virtualLine || adminRowMatch?.virtualLine;
                                setAvatarPreview({
                                  name: displayName,
                                  initials: getInitials(displayName),
                                  avatarBg,
                                  avatarUrl: photoUrl,
                                  phone: initialPhone,
                                  virtualLine: initialVline,
                                  subtitle:
                                    matchedContact?.storefrontName ||
                                    dir?.storefrontName ||
                                    adminRowMatch?.storefrontName,
                                  ratingAverage:
                                    dir?.ratingAverage ?? adminRowMatch?.ratingAverage,
                                  ratingCount: dir?.ratingCount ?? adminRowMatch?.ratingCount,
                                });
                                if (
                                  isSupportAdmin &&
                                  (!initialPhone || isVirtualLinePrefix(initialPhone))
                                ) {
                                  const targetUid = thread.otherUid;
                                  void fetchAdminUserPrivateContacts([targetUid]).then(
                                    ({ contacts: privMap }) => {
                                      const priv = privMap[targetUid];
                                      if (!priv) return;
                                      const rawPrivPhone = (priv.phone || '').trim();
                                      const privIsVline = isVirtualLinePrefix(rawPrivPhone);
                                      const realPhone =
                                        rawPrivPhone && !privIsVline
                                          ? formatPhoneDisplay(rawPrivPhone)
                                          : undefined;
                                      const privVline =
                                        priv.virtualLine ||
                                        (privIsVline ? rawPrivPhone.toUpperCase() : undefined);
                                      if (realPhone || privVline) {
                                        setAvatarPreview((curr) =>
                                          curr && curr.name === displayName
                                            ? {
                                                ...curr,
                                                phone: realPhone || curr.phone || privVline,
                                                virtualLine: curr.virtualLine || privVline,
                                              }
                                            : curr
                                        );
                                      }
                                    }
                                  );
                                }
                              }}
                              title={
                                isChatSelectionActive
                                  ? 'Marcar ou desmarcar conversa'
                                  : isGroupThread
                                    ? `Abrir grupo ${displayName}`
                                    : `Ver foto de ${displayName}`
                              }
                              aria-label={
                                isChatSelectionActive
                                  ? `Selecionar ${displayName}`
                                  : isGroupThread
                                    ? `Abrir grupo ${displayName}`
                                    : `Ampliar foto de ${displayName}`
                              }
                              className="relative shrink-0 rounded-full cursor-pointer transition hover:opacity-90 active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/40"
                            >
                              {photoUrl ? (
                                <img
                                  src={photoUrl}
                                  alt={displayName}
                                  className="h-12 w-12 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                                />
                              ) : (
                                <div
                                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white shadow-xs"
                                  style={{ backgroundColor: avatarBg }}
                                >
                                  {isGroupThread ? (
                                    <Users className="h-5 w-5" />
                                  ) : (
                                    getInitials(displayName)
                                  )}
                                </div>
                              )}
                              {isRowChecked ? (
                                <span
                                  className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#16A34A] text-white ring-2 ring-white"
                                  aria-label="Selecionada"
                                >
                                  <Check className="h-3 w-3 stroke-[3]" />
                                </span>
                              ) : (
                                !isGroupThread &&
                                isUserEffectivelyOnline(dir) && (
                                  <span
                                    className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-[#16A34A] ring-2 ring-white"
                                    aria-label="Online"
                                  />
                                )
                              )}
                            </button>
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                if (chatRowSuppressClickRef.current) {
                                  chatRowSuppressClickRef.current = false;
                                  return;
                                }
                                if (isChatSelectionActive) {
                                  toggleChatSelection(thread.id);
                                  return;
                                }
                                openRowPeer();
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  if (isChatSelectionActive) {
                                    toggleChatSelection(thread.id);
                                    return;
                                  }
                                  openRowPeer();
                                }
                              }}
                              className="min-w-0 flex-1 cursor-pointer text-left"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate text-sm font-bold text-slate-900">
                                    {displayName}
                                  </span>
                                  {isGroupThread && (
                                    <span className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-[#0E7A34]">
                                      {thread.memberCount || 1}
                                    </span>
                                  )}
                                  {isFav && (
                                    <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" />
                                  )}
                                  {isBlocked && (
                                    <Ban className="h-3 w-3 shrink-0 text-red-500" />
                                  )}
                                </span>
                                <span
                                  className={`shrink-0 font-mono text-[11px] tabular-nums ${
                                    isUnread ? 'font-bold text-[#0E7A34]' : 'text-slate-400'
                                  }`}
                                >
                                  {thread.updatedAtLabel}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-2">
                                {rowActivity === 'recording_audio' ? (
                                  <p className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-[#0E7A34]">
                                    <Mic className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                                    <span className="truncate">Gravando áudio...</span>
                                  </p>
                                ) : rowActivity === 'recording_video' ? (
                                  <p className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-[#0E7A34]">
                                    <Video className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                                    <span className="truncate">Gravando vídeo...</span>
                                  </p>
                                ) : rowActivity === 'typing' ? (
                                  <p className="flex min-w-0 items-center gap-1 truncate text-xs font-semibold text-[#0E7A34]">
                                    <span className="truncate">Digitando...</span>
                                  </p>
                                ) : (
                                  <p className="flex min-w-0 items-center gap-1.5 truncate text-xs text-slate-500">
                                    {(pendingOutboxByChatId.get(thread.id)?.length || 0) > 0 && (
                                      <Clock
                                        className="h-3.5 w-3.5 shrink-0 text-amber-600"
                                        aria-label="Aguardando rede"
                                      />
                                    )}
                                    {isVoicePreview && (
                                      <Mic className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                                    )}
                                    {isPdfPreview && (
                                      <FileText className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                                    )}
                                    <span className="truncate">{lastText}</span>
                                  </p>
                                )}
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {isMuted && (
                                    <BellOff className="h-3.5 w-3.5 text-slate-400" />
                                  )}
                                  {isPinned && (
                                    <Pin className="h-3.5 w-3.5 text-slate-400" />
                                  )}
                                  {!isGroupThread &&
                                    hasLiveStorefront(
                                      thread.otherUid,
                                      Boolean(matchedContact?.hasStorefront || dir?.hasStorefront),
                                      dir?.commercialBanned
                                    ) && (
                                      <button
                                        type="button"
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onTouchStart={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (isChatSelectionActive) {
                                            toggleChatSelection(thread.id);
                                            return;
                                          }
                                          void openStorefrontByUid(thread.otherUid);
                                        }}
                                        title={`Abrir vitrine de ${displayName}`}
                                        aria-label={`Abrir vitrine de ${displayName}`}
                                        className="flex h-7 w-7 -mr-1 items-center justify-center rounded-lg text-[#0E7A34] transition hover:bg-emerald-500/15 hover:scale-105 active:scale-95 cursor-pointer"
                                      >
                                        <Store className="h-4 w-4" />
                                      </button>
                                    )}
                                  {isUnread && (
                                    <span
                                      className="h-2.5 w-2.5 rounded-full bg-[#16A34A]"
                                      aria-label="Não lida"
                                    />
                                  )}
                                </div>
                              </div>
                            </div>
                            {!isChatSelectionActive && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedChatIds(new Set([thread.id]));
                                  setShowChatListMenu(true);
                                }}
                                aria-label={`Opções da conversa com ${displayName}`}
                                title="Opções da conversa"
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-200/60 hover:text-slate-700 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                              >
                                <MoreVertical className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Saved Contacts / Exact Phone or Virtual Line Match */}
                  {(Boolean(normalizedChatQuery) || chats.length === 0) &&
                    matchingZapeiPeople.length > 0 && (
                      <div className="divide-y divide-slate-100 border-t border-slate-100">
                        <div className="bg-slate-50/80 px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {chatPhoneMatch && matchingZapeiPeople.length === 1
                            ? 'Contato encontrado'
                            : `Seus contatos no ChatFi (${matchingZapeiPeople.length})`}
                        </div>
                        {matchingZapeiPeople.map((person) => (
                          <div
                            key={person.uid}
                            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-emerald-50/50"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setAvatarPreview({
                                  name: person.name,
                                  initials: person.initials,
                                  avatarBg: person.avatarBg || '#0E7A34',
                                  avatarUrl: person.avatarUrl,
                                  phone: person.phone,
                                  subtitle: person.subtitle,
                                })
                              }
                              title={`Ver foto de ${person.name}`}
                              aria-label={`Ampliar foto de ${person.name}`}
                              className="shrink-0 rounded-full cursor-pointer transition hover:opacity-90 active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/40"
                            >
                              {person.avatarUrl ? (
                                <img
                                  src={person.avatarUrl}
                                  alt={person.name}
                                  className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                                />
                              ) : (
                                <div
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                                  style={{ backgroundColor: person.avatarBg || '#0E7A34' }}
                                >
                                  {person.initials}
                                </div>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setChatSearch('');
                                void openChatWithPeer({
                                  uid: person.uid,
                                  name: person.name,
                                  initials: person.initials,
                                  avatarBg: person.avatarBg,
                                  avatarUrl: person.avatarUrl,
                                  phone: person.phone,
                                  role: person.role,
                                  hasStorefront: person.hasStorefront,
                                  storefrontName: person.storefrontName,
                                  deliveryPolicyLabel: person.deliveryPolicyLabel,
                                });
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-sm font-bold text-slate-900">
                                  {person.name}
                                </span>
                                <span className="shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7A34]">
                                  No ChatFi
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-xs text-slate-500">
                                {person.subtitle}
                              </p>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                  {/* Empty State only when neither chats nor matching saved contacts exist */}
                  {filteredChats.length === 0 && matchingZapeiPeople.length === 0 && (
                    <div className="p-6 text-center">
                      <MessageSquare className="mx-auto h-9 w-9 text-slate-300" />
                      <p className="mt-3 text-sm font-semibold text-slate-800">
                        {normalizedChatQuery
                          ? `Nenhum contato ou conversa encontrado para "${chatSearch.trim()}"`
                          : 'Nenhuma conversa iniciada ainda'}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        {normalizedChatQuery
                          ? 'Digite o telefone completo com DDD ou a Linha Virtual (CFI-XXXX-XXXX) para encontrar alguém que ainda não está na sua agenda.'
                          : 'Apenas suas conversas e seus contatos salvos aparecem aqui. Abra Contatos para importar sua agenda ou adicionar um telefone ou Linha Virtual (CFI-...).'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('contacts')}
                        className="mt-4 rounded-xl bg-[#0E7A34] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B5D27]"
                      >
                        Abrir Contatos
                      </button>
                    </div>
                  )}
                </div>
              </section>

              {/* Active Chat Thread Area */}
              <section
                className={`h-full min-h-0 flex-1 flex-col min-w-0 overflow-hidden ${
                  selectedPeer || selectedGroupId ? 'flex' : 'hidden md:flex'
                }`}
              >
                {selectedGroupId && activeGroup ? (
                  <ChatThreadView
                    key={activeGroup.groupId}
                    myUid={profile.uid}
                    myName={profile.name}
                    myAvatarUrl={profile.avatarUrl}
                    myInitials={getInitials(profile.name)}
                    myAvatarBg={profile.avatarBg || '#0E7A34'}
                    peer={{
                      uid: activeGroup.groupId,
                      name: activeGroup.name,
                      initials: getInitials(activeGroup.name),
                      avatarBg: activeGroup.avatarColor || '#0E7A34',
                      role: 'normal',
                      hasStorefront: false,
                    }}
                    peerPresence={null}
                    peerActivity={null}
                    onPreviewAvatar={setAvatarPreview}
                    messages={mergedGroupMessages}
                    isLoadingInitialMessages={
                      isOnline &&
                      activeGroupLoadedId !== activeGroup.groupId &&
                      !groupMessagesCacheRef.current.has(activeGroup.groupId)
                    }
                    hasOlderMessages={
                      activeGroupLoadedId === activeGroup.groupId && activeGroupHasMore
                    }
                    loadingOlderMessages={loadingOlderGroupMessages}
                    onLoadOlderMessages={() => void handleLoadOlderGroupMessages()}
                    forwardTargets={forwardTargets}
                    savedContacts={contacts.map((c) => ({
                      id: c.id,
                      name: c.name,
                      phone: c.phone,
                      matchedUid: c.matchedUid,
                    }))}
                    onSaveSharedContact={async (contact) => {
                      const batch = await upsertLocalPhonebookBatch({
                        ownerId: profile.uid,
                        entries: [{ name: contact.name, phone: contact.phone }],
                        existingContacts: contacts,
                        lookupPhone: lookupRegisteredUserByPhone,
                      });
                      setLocalContacts(batch.contacts);
                      if (batch.added > 0) {
                        void saveRealContactToPhonebook({
                          ownerId: profile.uid,
                          name: contact.name,
                          phone: contact.phone,
                        }).catch(() => {});
                      }
                      const matched = batch.matched > 0;
                      showToast(
                        matched
                          ? `${contact.name} salvo na agenda e encontrado no ChatFi!`
                          : `${contact.name} salvo na sua agenda do ChatFi!`
                      );
                      return { matched };
                    }}
                    onStartChatWithSharedContact={async (contact) => {
                      const found = await lookupRegisteredUserByPhone(contact.phone);
                      if (found) {
                        void saveRealContactToPhonebook({
                          ownerId: profile.uid,
                          name: contact.name || found.displayName,
                          phone: contact.phone,
                        }).catch(() => {});
                        await openChatWithPeer({
                          uid: found.uid,
                          name: contact.name || found.displayName,
                          initials: found.initials,
                          avatarBg: found.avatarColor,
                          avatarUrl: found.avatarUrl,
                          phone: formatPhoneDisplay(contact.phone),
                          role: found.role,
                          hasStorefront: found.hasStorefront,
                          storefrontName: found.storefrontName,
                          deliveryPolicyLabel: found.deliveryPolicy.label,
                        });
                        return;
                      }
                      showToast(
                        `${contact.name} ainda não usa o ChatFi. Toque em "Salvar" ou ".vcf" para guardar o número.`
                      );
                    }}
                    isOffline={!isOnline}
                    pendingCount={0}
                    onNotify={showToast}
                    onBack={() => setSelectedGroupId(null)}
                    groupInfo={{
                      group: activeGroup,
                      members: activeGroupMembers,
                      pollsById: activeGroupPollsById,
                      isAdmin: activeGroup.adminIds.includes(profile.uid),
                      onOpenGroupInfo: () => setShowGroupInfoModal(true),
                      onCreatePoll: async ({ question, options, allowMultiple }) => {
                        try {
                          await createGroupPoll({
                            groupId: activeGroup.groupId,
                            creatorUid: profile.uid,
                            creatorName: profile.name,
                            creatorAvatarUrl: profile.avatarUrl,
                            question,
                            options,
                            allowMultiple,
                            authUser,
                          });
                        } catch (err) {
                          throw new Error(
                            formatUserFacingFirestoreError(err, 'Não foi possível criar a enquete.')
                          );
                        }
                      },
                      onLeaveGroup: () => setLeaveGroupConfirmTarget(activeGroup),
                      onDeleteGroup: () => setDeleteGroupConfirmTarget(activeGroup),
                    }}
                    onSendText={async (text) => {
                      if (!isOnline) {
                        throw new Error('Conecte-se à internet para enviar mensagens no grupo.');
                      }
                      const cleanPushPreview =
                        text.startsWith('» ') && text.includes('\n')
                          ? text.slice(text.indexOf('\n') + 1).trim() || text
                          : text;
                      try {
                        await sendGroupMessage({
                          groupId: activeGroup.groupId,
                          senderUid: profile.uid,
                          senderName: profile.name,
                          senderAvatarUrl: profile.avatarUrl,
                          type: 'text',
                          text,
                          pushPreviewText: cleanPushPreview,
                          authUser,
                        });
                      } catch (err) {
                        throw new Error(
                          formatUserFacingFirestoreError(err, 'Não foi possível enviar a mensagem no grupo.')
                        );
                      }
                    }}
                    onSendAudio={async (audioBlob, audioDuration, replyCaption) => {
                      if (!isOnline) {
                        throw new Error('Conecte-se à internet para enviar áudios no grupo.');
                      }
                      try {
                        await sendGroupMediaWithTransitBridge({
                          groupId: activeGroup.groupId,
                          groupName: activeGroup.name,
                          myUid: profile.uid,
                          myName: profile.name,
                          myAvatarUrl: profile.avatarUrl,
                          mediaType: 'audio',
                          blob: audioBlob,
                          durationLabel: audioDuration,
                          caption: replyCaption || undefined,
                          authUser,
                        });
                      } catch (err) {
                        throw new Error(
                          formatUserFacingFirestoreError(err, 'Não foi possível enviar o áudio no grupo.')
                        );
                      }
                    }}
                    onSendImage={async (imageBlob, caption) => {
                      if (!isOnline) {
                        throw new Error('Conecte-se à internet para enviar imagens no grupo.');
                      }
                      try {
                        await sendGroupMediaWithTransitBridge({
                          groupId: activeGroup.groupId,
                          groupName: activeGroup.name,
                          myUid: profile.uid,
                          myName: profile.name,
                          myAvatarUrl: profile.avatarUrl,
                          mediaType: 'image',
                          blob: imageBlob,
                          caption: caption || 'Foto',
                          authUser,
                        });
                      } catch (err) {
                        throw new Error(
                          formatUserFacingFirestoreError(err, 'Não foi possível enviar a imagem no grupo.')
                        );
                      }
                    }}
                    onSendVideo={async (videoBlob, videoDuration, caption) => {
                      if (!isOnline) {
                        throw new Error('Conecte-se à internet para enviar vídeos no grupo.');
                      }
                      try {
                        const res = await sendGroupMediaWithTransitBridge({
                          groupId: activeGroup.groupId,
                          groupName: activeGroup.name,
                          myUid: profile.uid,
                          myName: profile.name,
                          myAvatarUrl: profile.avatarUrl,
                          mediaType: 'video',
                          blob: videoBlob,
                          durationLabel: videoDuration || undefined,
                          caption: caption || undefined,
                          authUser,
                        });
                        if (res.localOnlyLargeVideo) {
                          showToast(
                            `Vídeo grande (${formatBytesPtBr(videoBlob.size)}) salvo neste aparelho em qualidade original.`
                          );
                        }
                      } catch (err) {
                        throw new Error(
                          formatUserFacingFirestoreError(err, 'Não foi possível enviar o vídeo no grupo.')
                        );
                      }
                    }}
                    onSendPdf={async (pdfBlob, fileName) => {
                      if (!isOnline) {
                        throw new Error('Conecte-se à internet para enviar arquivos no grupo.');
                      }
                      const cleanName = (fileName || 'Documento.pdf').trim().slice(0, 120);
                      try {
                        await sendGroupMediaWithTransitBridge({
                          groupId: activeGroup.groupId,
                          groupName: activeGroup.name,
                          myUid: profile.uid,
                          myName: profile.name,
                          myAvatarUrl: profile.avatarUrl,
                          mediaType: 'image',
                          blob: pdfBlob,
                          fileName: cleanName,
                          caption: cleanName,
                          authUser,
                        });
                      } catch (err) {
                        throw new Error(
                          formatUserFacingFirestoreError(err, 'Não foi possível enviar o arquivo no grupo.')
                        );
                      }
                    }}
                    onForwardMessage={async (target, msg) => {
                      const targetIsGroup = isGroupChatId(target.uid);
                      if (msg.type === 'image' || msg.type === 'audio' || msg.type === 'video') {
                        const cached = await getLocalMedia(msg.id);
                        let blobToSend: Blob | null = cached?.blob || null;
                        if (!blobToSend && msg.mediaUrl?.startsWith('data:')) {
                          blobToSend = dataUrlToBlob(msg.mediaUrl);
                        }
                        if (!blobToSend) {
                          showToast('Esta mídia não está salva neste aparelho para encaminhar.');
                          return;
                        }
                        if (!isOnline) {
                          showToast('Conecte-se à internet para encaminhar mídias.');
                          return;
                        }
                        const fwdRes = targetIsGroup
                          ? await sendGroupMediaWithTransitBridge({
                              groupId: target.uid,
                              groupName: target.name,
                              myUid: profile.uid,
                              myName: profile.name,
                              myAvatarUrl: profile.avatarUrl,
                              mediaType: msg.type,
                              blob: blobToSend,
                              durationLabel:
                                msg.type === 'audio'
                                  ? msg.audioDuration
                                  : msg.type === 'video'
                                    ? msg.videoDuration
                                    : undefined,
                              caption:
                                msg.type === 'image' || msg.type === 'video'
                                  ? msg.text
                                  : undefined,
                              fileName: msg.type === 'image' ? msg.text : undefined,
                              authUser,
                            })
                          : await sendMediaWithTransitBridge({
                              myUid: profile.uid,
                              myName: profile.name,
                              myAvatarUrl: profile.avatarUrl,
                              recipientId: target.uid,
                              recipientName: target.name,
                              mediaType: msg.type,
                              blob: blobToSend,
                              mimeType: cached?.mimeType || msg.mediaMimeType || blobToSend.type,
                              durationLabel:
                                msg.type === 'audio'
                                  ? msg.audioDuration
                                  : msg.type === 'video'
                                    ? msg.videoDuration
                                    : undefined,
                              caption:
                                msg.type === 'image' || msg.type === 'video'
                                  ? msg.text
                                  : undefined,
                              authUser,
                            });
                        if (fwdRes.localOnlyLargeVideo) {
                          showToast(
                            `Referência do vídeo grande encaminhada para ${target.name}.`
                          );
                        } else {
                          showToast(`Encaminhado para ${target.name}!`);
                        }
                        return;
                      }

                      const forwardText =
                        msg.type === 'poll' ? `📊 Enquete: ${msg.text || ''}` : msg.text || '';
                      if (targetIsGroup) {
                        if (!isOnline) {
                          showToast('Conecte-se à internet para encaminhar para grupos.');
                          return;
                        }
                        await sendGroupMessage({
                          groupId: target.uid,
                          senderUid: profile.uid,
                          senderName: profile.name,
                          senderAvatarUrl: profile.avatarUrl,
                          type: 'text',
                          text: forwardText,
                          pushPreviewText: forwardText,
                          authUser,
                        });
                        showToast(`Encaminhado para ${target.name}!`);
                        return;
                      }

                      const { queuedOffline } = await sendOrQueueMessage(
                        {
                          senderId: profile.uid,
                          senderName: profile.name,
                          senderAvatarUrl: profile.avatarUrl,
                          recipientId: target.uid,
                          recipientName: target.name,
                          type: 'text',
                          text: forwardText,
                          pushPreviewText: forwardText,
                          pushMessageType: 'text',
                        },
                        authUser
                      );
                      showToast(
                        queuedOffline
                          ? `Salvo na fila para ${target.name} (aguardando rede).`
                          : `Encaminhado para ${target.name}!`
                      );
                    }}
                    onDeleteMessagesForMe={async (messageIds) => {
                      const clean = Array.from(new Set(messageIds.filter(Boolean)));
                      if (clean.length === 0) return;
                      const deletedMeKey = `chatfi_deleted_for_me_v1_${profile.uid}`;
                      setDeletedForMeIds((prev) => {
                        const next = new Set(prev);
                        for (const id of clean) next.add(id);
                        try {
                          localStorage.setItem(
                            deletedMeKey,
                            JSON.stringify(Array.from(next).slice(-5000))
                          );
                        } catch {
                          // ignore storage quota
                        }
                        return next;
                      });
                      await deleteLocalMediaItems(clean).catch(() => {});
                      if (authUser) {
                        void persistDeletedForMeOnServer(authUser, clean);
                      }
                      showToast(
                        clean.length === 1
                          ? 'Mensagem apagada para você.'
                          : `${clean.length} mensagens apagadas para você.`
                      );
                    }}
                    onDeleteMessagesForAll={async (msgsToDelete) => {
                      const isGrpAdmin = activeGroup.adminIds.includes(profile.uid);
                      const targets = msgsToDelete.filter(
                        (m) => (m.senderId === profile.uid || isGrpAdmin) && !m.deletedForAll
                      );
                      if (targets.length === 0) return;
                      const nowMs = Date.now();
                      setDeletedForAllMap((prev) => {
                        const next = new Map(prev);
                        for (const m of targets) {
                          next.set(`${activeGroup.groupId}__${m.id}`, nowMs);
                        }
                        return next;
                      });
                      await deleteLocalMediaItems(targets.map((m) => m.id)).catch(() => {});
                      await cleanupServerTransitMedia(
                        targets.map((m) => ({ chatId: activeGroup.groupId, messageId: m.id })),
                        authUser
                      ).catch(() => {});
                      await deleteGroupMessagesForAll({
                        groupId: activeGroup.groupId,
                        messageIds: targets.map((m) => m.id),
                      }).catch(() => {});
                      if (authUser) {
                        const token = await authUser.getIdToken().catch(() => '');
                        if (token) {
                          await fetch('/api/chats/delete-for-all', {
                            method: 'POST',
                            headers: {
                              'Content-Type': 'application/json',
                              Authorization: `Bearer ${token}`,
                            },
                            body: JSON.stringify({
                              chatId: activeGroup.groupId,
                              messageIds: targets.map((m) => m.id),
                            }),
                          }).catch(() => {});
                        }
                      }
                      showToast(
                        targets.length === 1
                          ? 'Mensagem apagada para todos.'
                          : `${targets.length} mensagens apagadas para todos.`
                      );
                    }}
                    onStartCall={() =>
                      showToast('Chamadas estão disponíveis nas conversas individuais.')
                    }
                    onOpenStorefront={() => {}}
                    onInspectOrder={(orderId) => {
                      if (orderId && ordersById.has(orderId)) {
                        setInspectedOrderId(orderId);
                      } else {
                        showToast('Não foi possível localizar os detalhes deste pedido.');
                      }
                    }}
                    ordersById={ordersById}
                    isChatMuted={chatPrefs.mutedChatIds.includes(activeGroup.groupId)}
                    isChatFavorite={chatPrefs.favoriteChatIds.includes(activeGroup.groupId)}
                    isChatLocked={chatPrefs.lockedChatIds.includes(activeGroup.groupId)}
                    hasShortcut={chatPrefs.shortcutChatIds.includes(activeGroup.groupId)}
                    onAddShortcut={() =>
                      setShortcutModalTarget({
                        chatId: activeGroup.groupId,
                        peerUid: activeGroup.groupId,
                        peerName: activeGroup.name,
                      })
                    }
                    onToggleLockChat={() =>
                      handleRequestToggleLockChats([activeGroup.groupId], activeGroup.name)
                    }
                    onToggleFavoriteChat={() =>
                      toggleIdsInPrefList('favoriteChatIds', [activeGroup.groupId], {
                        added: 'Grupo adicionado aos favoritos.',
                        removed: 'Grupo removido dos favoritos.',
                      })
                    }
                    onOpenAddToList={() =>
                      setAddToListTarget({
                        chatIds: [activeGroup.groupId],
                        title: activeGroup.name,
                      })
                    }
                    onToggleMuteChat={() =>
                      toggleIdsInPrefList('mutedChatIds', [activeGroup.groupId], {
                        added: 'Notificações do grupo silenciadas.',
                        removed: 'Notificações do grupo reativadas.',
                      })
                    }
                    onClearChat={() =>
                      setChatConfirmModal({
                        kind: 'clear',
                        chatIds: [activeGroup.groupId],
                        peerUids: [],
                        targetName: activeGroup.name,
                      })
                    }
                  />
                ) : selectedPeer ? (
                  <ChatThreadView
                    key={getDeterministicChatId(profile.uid, selectedPeer.uid)}
                    myUid={profile.uid}
                    myName={profile.name}
                    myAvatarUrl={profile.avatarUrl}
                    myInitials={getInitials(profile.name)}
                    myAvatarBg={profile.avatarBg || '#0E7A34'}
                    peer={{
                      ...selectedPeer,
                      hasStorefront: hasLiveStorefront(
                        selectedPeer.uid,
                        selectedPeer.hasStorefront,
                        directoryByUid.get(selectedPeer.uid)?.commercialBanned
                      ),
                    }}
                    peerPresence={directoryByUid.get(selectedPeer.uid) ?? null}
                    peerActivity={
                      selectedPeer &&
                      !chatPrefs.blockedUids.includes(selectedPeer.uid) &&
                      !hiddenPresenceUids.has(selectedPeer.uid)
                        ? peerActivityMap.get(selectedPeer.uid)?.activity ?? null
                        : null
                    }
                    onLocalActivityChange={(activity) => {
                      if (!selectedPeer || chatPrefs.blockedUids.includes(selectedPeer.uid)) {
                        return;
                      }
                      sendChatActivity(selectedPeer.uid, activity, authUser);
                    }}
                    onPreviewAvatar={setAvatarPreview}
                    messages={mergedActiveMessages}
                    isLoadingInitialMessages={
                      isOnline &&
                      activeChatLoadedId !==
                        getDeterministicChatId(profile.uid, selectedPeer.uid) &&
                      !chatMessagesCacheRef.current.has(
                        getDeterministicChatId(profile.uid, selectedPeer.uid)
                      )
                    }
                    hasOlderMessages={
                      activeChatLoadedId ===
                        getDeterministicChatId(profile.uid, selectedPeer.uid) &&
                      activeChatHasMore
                    }
                    loadingOlderMessages={loadingOlderChatMessages}
                    onLoadOlderMessages={() => void handleLoadOlderChatMessages()}
                    forwardTargets={forwardTargets}
                    savedContacts={contacts.map((c) => ({
                      id: c.id,
                      name: c.name,
                      phone: c.phone,
                      matchedUid: c.matchedUid,
                    }))}
                    onSaveSharedContact={async (contact) => {
                      const batch = await upsertLocalPhonebookBatch({
                        ownerId: profile.uid,
                        entries: [{ name: contact.name, phone: contact.phone }],
                        existingContacts: contacts,
                        lookupPhone: lookupRegisteredUserByPhone,
                      });
                      setLocalContacts(batch.contacts);
                      if (batch.added > 0) {
                        void saveRealContactToPhonebook({
                          ownerId: profile.uid,
                          name: contact.name,
                          phone: contact.phone,
                        }).catch(() => {});
                      }
                      const matched = batch.matched > 0;
                      if (batch.skipped > 0 && batch.added === 0 && batch.merged === 0) {
                        showToast(
                          `${batch.existingName || contact.name} já consta na sua agenda (não duplicado).`
                        );
                      } else if (batch.merged > 0 && batch.added === 0) {
                        showToast(
                          `${batch.existingName || contact.name} já existia na agenda e foi mesclado sem duplicar.`
                        );
                      } else {
                        showToast(
                          matched
                            ? `${contact.name} salvo na agenda e encontrado no ChatFi!`
                            : `${contact.name} salvo na sua agenda do ChatFi!`
                        );
                      }
                      return { matched };
                    }}
                    onStartChatWithSharedContact={async (contact) => {
                      const found = await lookupRegisteredUserByPhone(contact.phone);
                      if (found) {
                        void saveRealContactToPhonebook({
                          ownerId: profile.uid,
                          name: contact.name || found.displayName,
                          phone: contact.phone,
                        }).catch(() => {});
                        await openChatWithPeer({
                          uid: found.uid,
                          name: contact.name || found.displayName,
                          initials: found.initials,
                          avatarBg: found.avatarColor,
                          avatarUrl: found.avatarUrl,
                          phone: formatPhoneDisplay(contact.phone),
                          role: found.role,
                          hasStorefront: found.hasStorefront,
                          storefrontName: found.storefrontName,
                          deliveryPolicyLabel: found.deliveryPolicy.label,
                        });
                        return;
                      }
                      showToast(
                        `${contact.name} ainda não usa o ChatFi. Toque em "Salvar" ou ".vcf" para guardar o número.`
                      );
                    }}
                    isOffline={!isOnline}
                    pendingCount={
                      pendingOutboxByChatId.get(
                        getDeterministicChatId(profile.uid, selectedPeer.uid)
                      )?.length || 0
                    }
                    onNotify={showToast}
                    onBack={() => setSelectedPeer(null)}
                    prefilledDraft={
                      chatPrefilledDraft && chatPrefilledDraft.peerUid === selectedPeer.uid
                        ? chatPrefilledDraft
                        : null
                    }
                    onConsumePrefilledDraft={(draftId) => {
                      setChatPrefilledDraft((prev) => (prev?.id === draftId ? null : prev));
                    }}
                    onSendText={async (text) => {
                      const cleanPushPreview =
                        text.startsWith('» ') && text.includes('\n')
                          ? text.slice(text.indexOf('\n') + 1).trim() || text
                          : text;
                      const { queuedOffline } = await sendOrQueueMessage(
                        {
                          senderId: profile.uid,
                          senderName: profile.name,
                          senderAvatarUrl: profile.avatarUrl,
                          recipientId: selectedPeer.uid,
                          recipientName: selectedPeer.name,
                          type: 'text',
                          text,
                          pushPreviewText: cleanPushPreview,
                          pushMessageType: 'text',
                        },
                        authUser
                      );
                      if (queuedOffline) {
                        showToast('Salva na fila — será enviada assim que o sinal voltar.');
                      }
                    }}
                    onSendAudio={async (audioBlob, audioDuration, replyCaption) => {
                      const audioText =
                        replyCaption?.trim() || `Mensagem de voz (${audioDuration})`;
                      if (!isOnline) {
                        if (audioBlob.size <= 330 * 1024) {
                          const dataUrl = await blobToDataUrl(audioBlob);
                          await sendOrQueueMessage(
                            {
                              senderId: profile.uid,
                              senderName: profile.name,
                              senderAvatarUrl: profile.avatarUrl,
                              recipientId: selectedPeer.uid,
                              recipientName: selectedPeer.name,
                              type: 'audio',
                              text: audioText,
                              mediaUrl: dataUrl,
                              audioDuration,
                              pushPreviewText: `Áudio (${audioDuration})`,
                              pushMessageType: 'audio',
                            },
                            authUser
                          );
                          showToast('Áudio salvo na fila — será enviado assim que o sinal voltar.');
                          return;
                        }
                        throw new Error('Sem conexão para enviar áudio longo. Tente novamente quando o sinal voltar.');
                      }
                      await sendMediaWithTransitBridge({
                        myUid: profile.uid,
                        myName: profile.name,
                        myAvatarUrl: profile.avatarUrl,
                        recipientId: selectedPeer.uid,
                        recipientName: selectedPeer.name,
                        mediaType: 'audio',
                        blob: audioBlob,
                        mimeType: audioBlob.type || 'audio/webm',
                        durationLabel: audioDuration,
                        caption: replyCaption || undefined,
                        authUser,
                      });
                    }}
                    onSendImage={async (imageBlob, caption) => {
                      if (!isOnline) {
                        if (imageBlob.size <= 330 * 1024) {
                          const dataUrl = await blobToDataUrl(imageBlob);
                          await sendOrQueueMessage(
                            {
                              senderId: profile.uid,
                              senderName: profile.name,
                              senderAvatarUrl: profile.avatarUrl,
                              recipientId: selectedPeer.uid,
                              recipientName: selectedPeer.name,
                              type: 'image',
                              text: caption || 'Foto',
                              mediaUrl: dataUrl,
                              pushPreviewText: caption || 'Foto',
                              pushMessageType: 'image',
                            },
                            authUser
                          );
                          showToast('Foto salva na fila — será enviada assim que o sinal voltar.');
                          return;
                        }
                        throw new Error('Sem conexão para enviar esta foto. Tente novamente quando o sinal voltar.');
                      }
                      await sendMediaWithTransitBridge({
                        myUid: profile.uid,
                        myName: profile.name,
                        myAvatarUrl: profile.avatarUrl,
                        recipientId: selectedPeer.uid,
                        recipientName: selectedPeer.name,
                        mediaType: 'image',
                        blob: imageBlob,
                        mimeType: imageBlob.type || 'image/jpeg',
                        caption: caption || 'Foto',
                        authUser,
                      });
                    }}
                    onSendVideo={async (videoBlob, videoDuration, caption) => {
                      if (!isOnline) {
                        throw new Error('Sem internet para registrar o vídeo na conversa. Conecte-se para enviar.');
                      }
                      const res = await sendMediaWithTransitBridge({
                        myUid: profile.uid,
                        myName: profile.name,
                        myAvatarUrl: profile.avatarUrl,
                        recipientId: selectedPeer.uid,
                        recipientName: selectedPeer.name,
                        mediaType: 'video',
                        blob: videoBlob,
                        mimeType: videoBlob.type || 'video/mp4',
                        durationLabel: videoDuration || undefined,
                        caption: caption || undefined,
                        authUser,
                      });
                      if (res.localOnlyLargeVideo) {
                        showToast(
                          `Vídeo grande (${formatBytesPtBr(videoBlob.size)}) salvo em qualidade original neste aparelho (sem custo em nuvem). Use "Compartilhar" no vídeo para enviar o arquivo direto.`
                        );
                      }
                    }}
                    onSendPdf={async (pdfBlob, fileName) => {
                      const cleanName = (fileName || 'Documento.pdf').trim().slice(0, 120);
                      const resolvedDocMime =
                        pdfBlob.type && pdfBlob.type.trim()
                          ? pdfBlob.type
                          : cleanName.toLowerCase().endsWith('.pdf')
                            ? 'application/pdf'
                            : 'application/octet-stream';
                      const isPdfDoc =
                        resolvedDocMime === 'application/pdf' ||
                        cleanName.toLowerCase().endsWith('.pdf');
                      if (!isOnline) {
                        if (pdfBlob.size <= 330 * 1024) {
                          const dataUrl = await blobToDataUrl(pdfBlob);
                          await sendOrQueueMessage(
                            {
                              senderId: profile.uid,
                              senderName: profile.name,
                              senderAvatarUrl: profile.avatarUrl,
                              recipientId: selectedPeer.uid,
                              recipientName: selectedPeer.name,
                              type: 'image',
                              text: cleanName,
                              mediaUrl: dataUrl,
                              mediaMimeType: resolvedDocMime,
                              pushPreviewText: `${isPdfDoc ? 'PDF' : 'Arquivo'}: ${cleanName}`,
                              pushMessageType: 'image',
                            },
                            authUser
                          );
                          showToast(
                            `${isPdfDoc ? 'PDF' : 'Arquivo'} salvo na fila — será enviado assim que o sinal voltar.`
                          );
                          return;
                        }
                        throw new Error(
                          `Sem conexão para enviar este ${isPdfDoc ? 'PDF' : 'arquivo'}. Tente novamente quando o sinal voltar.`
                        );
                      }
                      await sendMediaWithTransitBridge({
                        myUid: profile.uid,
                        myName: profile.name,
                        myAvatarUrl: profile.avatarUrl,
                        recipientId: selectedPeer.uid,
                        recipientName: selectedPeer.name,
                        mediaType: 'image',
                        blob: pdfBlob,
                        mimeType: resolvedDocMime,
                        fileName: cleanName,
                        caption: cleanName,
                        authUser,
                      });
                    }}
                    onForwardMessage={async (target, msg) => {
                      const targetIsGroup = isGroupChatId(target.uid);
                      if (msg.type === 'image' || msg.type === 'audio' || msg.type === 'video') {
                        const cached = await getLocalMedia(msg.id);
                        let blobToSend: Blob | null = cached?.blob || null;
                        if (!blobToSend && msg.mediaUrl?.startsWith('data:')) {
                          blobToSend = dataUrlToBlob(msg.mediaUrl);
                        }
                        if (!blobToSend) {
                          showToast('Esta mídia não está salva neste aparelho para encaminhar.');
                          return;
                        }
                        if (!isOnline) {
                          showToast('Conecte-se à internet para encaminhar mídias.');
                          return;
                        }
                        const fwdRes = targetIsGroup
                          ? await sendGroupMediaWithTransitBridge({
                              groupId: target.uid,
                              groupName: target.name,
                              myUid: profile.uid,
                              myName: profile.name,
                              myAvatarUrl: profile.avatarUrl,
                              mediaType: msg.type,
                              blob: blobToSend,
                              durationLabel:
                                msg.type === 'audio'
                                  ? msg.audioDuration
                                  : msg.type === 'video'
                                    ? msg.videoDuration
                                    : undefined,
                              caption:
                                msg.type === 'image' || msg.type === 'video'
                                  ? msg.text
                                  : undefined,
                              fileName: msg.type === 'image' ? msg.text : undefined,
                              authUser,
                            })
                          : await sendMediaWithTransitBridge({
                              myUid: profile.uid,
                              myName: profile.name,
                              myAvatarUrl: profile.avatarUrl,
                              recipientId: target.uid,
                              recipientName: target.name,
                              mediaType: msg.type,
                              blob: blobToSend,
                              mimeType: cached?.mimeType || msg.mediaMimeType || blobToSend.type,
                              durationLabel:
                                msg.type === 'audio'
                                  ? msg.audioDuration
                                  : msg.type === 'video'
                                    ? msg.videoDuration
                                    : undefined,
                              caption:
                                msg.type === 'image' || msg.type === 'video'
                                  ? msg.text
                                  : undefined,
                              authUser,
                            });
                        if (fwdRes.localOnlyLargeVideo) {
                          showToast(
                            `Referência do vídeo grande (${formatBytesPtBr(blobToSend.size)}) encaminhada para ${target.name} sem custo em nuvem.`
                          );
                        } else {
                          showToast(`Encaminhado para ${target.name}!`);
                        }
                        return;
                      }

                      if (targetIsGroup) {
                        if (!isOnline) {
                          showToast('Conecte-se à internet para encaminhar para grupos.');
                          return;
                        }
                        await sendGroupMessage({
                          groupId: target.uid,
                          senderUid: profile.uid,
                          senderName: profile.name,
                          senderAvatarUrl: profile.avatarUrl,
                          type: 'text',
                          text: msg.text || '',
                          pushPreviewText: msg.text,
                          authUser,
                        });
                        showToast(`Encaminhado para ${target.name}!`);
                        return;
                      }

                      const { queuedOffline } = await sendOrQueueMessage(
                        {
                          senderId: profile.uid,
                          senderName: profile.name,
                          senderAvatarUrl: profile.avatarUrl,
                          recipientId: target.uid,
                          recipientName: target.name,
                          type: 'text',
                          text: msg.text || '',
                          pushPreviewText: msg.text,
                          pushMessageType: 'text',
                        },
                        authUser
                      );
                      showToast(
                        queuedOffline
                          ? `Salvo na fila para ${target.name} (aguardando rede).`
                          : `Encaminhado para ${target.name}!`
                      );
                    }}
                    onDeleteMessagesForMe={async (messageIds) => {
                      const clean = Array.from(new Set(messageIds.filter(Boolean)));
                      if (clean.length === 0) return;
                      const deletedMeKey = `chatfi_deleted_for_me_v1_${profile.uid}`;
                      setDeletedForMeIds((prev) => {
                        const next = new Set(prev);
                        for (const id of clean) next.add(id);
                        try {
                          localStorage.setItem(
                            deletedMeKey,
                            JSON.stringify(Array.from(next).slice(-5000))
                          );
                        } catch {
                          // ignore storage quota
                        }
                        return next;
                      });
                      await removeOutboxPackets(clean).catch(() => {});
                      await deleteLocalMediaItems(clean).catch(() => {});
                      if (authUser) {
                        void persistDeletedForMeOnServer(authUser, clean);
                      }
                      showToast(
                        clean.length === 1
                          ? 'Mensagem apagada para você.'
                          : `${clean.length} mensagens apagadas para você.`
                      );
                    }}
                    onDeleteMessagesForAll={async (msgsToDelete) => {
                      const chatId = getDeterministicChatId(profile.uid, selectedPeer.uid);
                      const mineTargets = msgsToDelete.filter(
                        (m) => m.senderId === profile.uid && !m.deletedForAll
                      );
                      if (mineTargets.length === 0) return;
                      const nowMs = Date.now();

                      const outboxIds = mineTargets
                        .filter((m) => m.deliveryStatus === 'pending' || m.deliveryStatus === 'sending')
                        .map((m) => m.id);
                      if (outboxIds.length > 0) {
                        await removeOutboxPackets(outboxIds).catch(() => {});
                      }

                      const cloudTargets = mineTargets.filter(
                        (m) => m.deliveryStatus !== 'pending' && m.deliveryStatus !== 'sending'
                      );
                      setDeletedForAllMap((prev) => {
                        const next = new Map(prev);
                        for (const m of cloudTargets) {
                          next.set(`${chatId}__${m.id}`, nowMs);
                        }
                        return next;
                      });
                      await deleteLocalMediaItems(mineTargets.map((m) => m.id)).catch(() => {});

                      if (cloudTargets.length > 0) {
                        const lastVisible = mergedActiveMessages[mergedActiveMessages.length - 1];
                        const isLatest = Boolean(
                          lastVisible && cloudTargets.some((m) => m.id === lastVisible.id)
                        );
                        await deleteChatMessagesForAll({
                          chatId,
                          messages: cloudTargets,
                          myUid: profile.uid,
                          authUser,
                          isLatestInThread: isLatest,
                        });
                      }
                      showToast(
                        mineTargets.length === 1
                          ? 'Mensagem apagada para todos.'
                          : `${mineTargets.length} mensagens apagadas para todos.`
                      );
                    }}
                    onStartCall={(type) => void handleStartCall(selectedPeer, type)}
                    onOpenStorefront={() => void openStorefrontByUid(selectedPeer.uid)}
                    onInspectOrder={(orderId) => {
                      if (orderId && ordersById.has(orderId)) {
                        setInspectedOrderId(orderId);
                      } else if (orderId && deletedOrderIds.has(orderId)) {
                        showToast('Este pedido foi removido da base de dados.');
                      } else {
                        if (orderId) handleEnsureOrderLoaded(orderId);
                        showToast('Não foi possível localizar os detalhes deste pedido.');
                      }
                    }}
                    ordersById={ordersById}
                    ordersSynced={ordersLiveSyncedUid === authUid}
                    deletedOrderIds={deletedOrderIds}
                    onEnsureOrderLoaded={handleEnsureOrderLoaded}
                    onConfirmOrderInChat={handleConfirmOrderInChat}
                    onPayOrderInChat={handlePayOrderInChat}
                    onRefreshOrderPaymentInChat={handleRefreshOrderPaymentInChat}
                    onSubmitOrderDeliveryInChat={handleSubmitOrderDeliveryInChat}
                    onSubmitOrderFactoryDeliveryInChat={handleSubmitOrderFactoryDeliveryInChat}
                    resellerSavedAddress={
                      resellerShippingProfile?.address || profile.deliveryAddress || ''
                    }
                    resellerSavedVolumeNote={
                      resellerShippingProfile?.volumeNote ||
                      profile.resellerVolumeNote ||
                      ''
                    }
                    onSubmitOrderReceiptInChat={handleSubmitOrderReceiptInChat}
                    onConfirmOrderDeliveredInChat={handleConfirmOrderDeliveredInChat}
                    onRateOrderInChat={handleOpenOrderReviewModal}
                    reviewedOrderStarsByOrderId={buyerReviewedStarsByOrderId}
                    isPeerBlocked={chatPrefs.blockedUids.includes(selectedPeer.uid)}
                    isChatMuted={chatPrefs.mutedChatIds.includes(
                      getDeterministicChatId(profile.uid, selectedPeer.uid)
                    )}
                    isChatFavorite={chatPrefs.favoriteChatIds.includes(
                      getDeterministicChatId(profile.uid, selectedPeer.uid)
                    )}
                    isChatLocked={chatPrefs.lockedChatIds.includes(
                      getDeterministicChatId(profile.uid, selectedPeer.uid)
                    )}
                    hasShortcut={chatPrefs.shortcutChatIds.includes(
                      getDeterministicChatId(profile.uid, selectedPeer.uid)
                    )}
                    onShowContact={() =>
                      openContactDetailsForUid(selectedPeer.uid, selectedPeer.name)
                    }
                    onAddShortcut={() =>
                      setShortcutModalTarget({
                        chatId: getDeterministicChatId(profile.uid, selectedPeer.uid),
                        peerUid: selectedPeer.uid,
                        peerName: selectedPeer.name,
                      })
                    }
                    onToggleLockChat={() =>
                      handleRequestToggleLockChats(
                        [getDeterministicChatId(profile.uid, selectedPeer.uid)],
                        selectedPeer.name
                      )
                    }
                    onToggleFavoriteChat={() =>
                      toggleIdsInPrefList(
                        'favoriteChatIds',
                        [getDeterministicChatId(profile.uid, selectedPeer.uid)],
                        {
                          added: 'Adicionada aos favoritos.',
                          removed: 'Removida dos favoritos.',
                        }
                      )
                    }
                    onOpenAddToList={() =>
                      setAddToListTarget({
                        chatIds: [getDeterministicChatId(profile.uid, selectedPeer.uid)],
                        title: selectedPeer.name,
                      })
                    }
                    onToggleMuteChat={() =>
                      toggleIdsInPrefList(
                        'mutedChatIds',
                        [getDeterministicChatId(profile.uid, selectedPeer.uid)],
                        {
                          added: 'Notificações silenciadas.',
                          removed: 'Notificações reativadas.',
                        }
                      )
                    }
                    onClearChat={() =>
                      setChatConfirmModal({
                        kind: 'clear',
                        chatIds: [getDeterministicChatId(profile.uid, selectedPeer.uid)],
                        peerUids: [selectedPeer.uid],
                        targetName: selectedPeer.name,
                      })
                    }
                    onToggleBlockPeer={() => {
                      const blocked = chatPrefs.blockedUids.includes(selectedPeer.uid);
                      setChatConfirmModal({
                        kind: blocked ? 'unblock' : 'block',
                        chatIds: [getDeterministicChatId(profile.uid, selectedPeer.uid)],
                        peerUids: [selectedPeer.uid],
                        targetName: selectedPeer.name,
                      });
                    }}
                  />
                ) : (
                  <div className="chatfi-chat-wallpaper flex flex-1 flex-col items-center justify-center p-8 text-center">
                    <div className="max-w-md rounded-3xl border border-emerald-900/10 bg-white/90 px-8 py-8 shadow-sm backdrop-blur-sm">
                      <ChatFiLogo className="mx-auto h-20 w-20 rounded-3xl border border-emerald-200/70 shadow-sm" />
                      <h2 className="mt-5 text-lg font-extrabold text-slate-900">
                        Chat<span className="text-[#0E7A34]">Fi</span> Mensageiro em Tempo Real
                      </h2>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">
                        Selecione uma conversa à esquerda ou abra sua agenda de contatos para enviar mensagens, gravar áudios, enviar fotos ou fazer chamadas reais de voz e vídeo.
                      </p>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {activeTab === 'calls' && (
            <CallsView
              myUid={profile.uid}
              calls={calls.filter((c) => {
                if (dismissedCallIds.has(c.id)) return false;
                if (
                  c.callerId !== profile.uid &&
                  chatPrefs.blockedUids.includes(c.callerId)
                ) {
                  const blockedAt = chatPrefs.blockedAtByUid?.[c.callerId] || 0;
                  if (blockedAt <= 1 || c.createdAtMs === 0 || c.createdAtMs >= blockedAt) {
                    return false;
                  }
                }
                return true;
              })}
              zapeiContacts={zapeiContacts}
              directoryUsers={effectiveDirectoryUsers}
              onPreviewAvatar={setAvatarPreview}
              onDeleteCall={async (callId) => {
                setDismissedCallIds((prev) => {
                  const next = new Set(prev);
                  next.add(callId);
                  return next;
                });
                await deleteCallHistoryRecord(callId, profile.uid);
                showToast('Chamada removida do histórico.');
              }}
              onStartCallWithPeer={(peer, type) => void handleStartCall(peer, type)}
            />
          )}

          {activeTab === 'contacts' && (
            <ContactsView
              currentUserUid={profile.uid}
              contacts={contacts}
              conversationPeers={conversationPeers}
              directoryUsers={effectiveDirectoryUsers}
              products={products}
              connections={connections}
              storefrontItemCountByUid={storefrontItemCountByUid}
              directoryLoading={directoryLoading}
              directoryHasMore={directoryHasMore}
              onSearchDirectory={handleSearchDirectory}
              onLoadMoreDirectory={handleLoadMoreDirectory}
              onPreviewAvatar={setAvatarPreview}
              onLookupPhone={lookupRegisteredUserByPhone}
              onOpenConversationPeerChat={(peer) => {
                void openChatWithPeer({
                  uid: peer.uid,
                  name: peer.name,
                  initials: peer.initials,
                  avatarBg: peer.avatarBg,
                  avatarUrl: peer.avatarUrl,
                  phone: peer.phone,
                  virtualLine: peer.virtualLine,
                  role: peer.role,
                  hasStorefront: peer.hasStorefront,
                  storefrontName: peer.storefrontName,
                  deliveryPolicyLabel: peer.deliveryPolicyLabel,
                  ratingAverage: peer.ratingAverage,
                  ratingCount: peer.ratingCount,
                });
              }}
              onOpenConversationPeerStorefront={(peer) => {
                void openStorefrontByUid(peer.uid);
              }}
              onStartConversationPeerCall={(peer, type) => {
                void handleStartCall(
                  {
                    uid: peer.uid,
                    name: peer.name,
                    initials: peer.initials,
                    avatarBg: peer.avatarBg,
                    avatarUrl: peer.avatarUrl,
                  },
                  type
                );
              }}
              onOpenDirectoryChat={(person) => {
                void openChatWithPeer({
                  uid: person.uid,
                  name: person.displayName,
                  initials: person.initials,
                  avatarBg: person.avatarColor,
                  avatarUrl: person.avatarUrl,
                  role: person.role,
                  hasStorefront: person.hasStorefront,
                  storefrontName: person.storefrontName,
                  deliveryPolicyLabel: person.deliveryPolicyLabel,
                });
              }}
              onOpenDirectoryStorefront={(person) => {
                void openStorefrontByUid(person.uid);
              }}
              onStartDirectoryCall={(person, type) => {
                void handleStartCall(
                  {
                    uid: person.uid,
                    name: person.displayName,
                    initials: person.initials,
                    avatarBg: person.avatarColor,
                    avatarUrl: person.avatarUrl,
                  },
                  type
                );
              }}
              onSaveContact={async (name, phone) => {
                const batch = await upsertLocalPhonebookBatch({
                  ownerId: profile.uid,
                  entries: [{ name, phone }],
                  existingContacts: contacts,
                  lookupPhone: lookupRegisteredUserByPhone,
                });
                setLocalContacts(batch.contacts);
                if (batch.added > 0) {
                  void saveRealContactToPhonebook({
                    ownerId: profile.uid,
                    name,
                    phone,
                  }).catch(() => {});
                }
                const status: 'added' | 'merged' | 'skipped' =
                  batch.added > 0 ? 'added' : batch.merged > 0 ? 'merged' : 'skipped';
                return {
                  matched: batch.matched > 0,
                  matchedName: batch.matchedName || (batch.matched > 0 ? name : undefined),
                  status,
                  existingName: batch.existingName,
                };
              }}
              onImportBatchContacts={async (entries) => {
                const batch = await upsertLocalPhonebookBatch({
                  ownerId: profile.uid,
                  entries,
                  existingContacts: contacts,
                  lookupPhone: lookupRegisteredUserByPhone,
                });
                setLocalContacts(batch.contacts);
                return {
                  total: batch.total,
                  added: batch.added,
                  merged: batch.merged,
                  skipped: batch.skipped,
                  matched: batch.matched,
                  inFileDuplicates: batch.inFileDuplicates,
                };
              }}
              onResyncContacts={async () => {
                const batch = await upsertLocalPhonebookBatch({
                  ownerId: profile.uid,
                  entries: contacts.map((c) => ({ name: c.name, phone: c.phone })),
                  existingContacts: contacts,
                  lookupPhone: lookupRegisteredUserByPhone,
                });
                setLocalContacts(batch.contacts);
                return batch.matched;
              }}
              onMarkInvited={async (contactId) => {
                setLocalContacts(markLocalPhonebookContactInvited(profile.uid, contactId));
                void markContactInvited(profile.uid, contactId).catch(() => {});
              }}
              onDeleteContact={async (contactId) => {
                setLocalContacts(deleteLocalPhonebookContact(profile.uid, contactId));
                setRemoteContacts((prev) => prev.filter((c) => c.id !== contactId));
                void deletePhonebookContact(profile.uid, contactId).catch(() => {});
              }}
              onOpenDirectFoundChat={async (found, rawPhone) => {
                void upsertLocalPhonebookBatch({
                  ownerId: profile.uid,
                  entries: [{ name: found.displayName, phone: rawPhone }],
                  existingContacts: contacts,
                  lookupPhone: async () => found,
                })
                  .then((batch) => {
                    setLocalContacts(batch.contacts);
                    if (batch.added > 0) {
                      void saveRealContactToPhonebook({
                        ownerId: profile.uid,
                        name: found.displayName,
                        phone: rawPhone,
                      }).catch(() => {});
                    }
                  })
                  .catch(() => {});
                await openChatWithPeer({
                  uid: found.uid,
                  name: found.displayName,
                  initials: found.initials,
                  avatarBg: found.avatarColor,
                  avatarUrl: found.avatarUrl,
                  phone: formatPhoneDisplay(rawPhone),
                  role: found.role,
                  hasStorefront: found.hasStorefront,
                  storefrontName: found.storefrontName,
                  deliveryPolicyLabel: found.deliveryPolicy.label,
                });
              }}
              onStartDirectFoundCall={async (found, rawPhone, type) => {
                void upsertLocalPhonebookBatch({
                  ownerId: profile.uid,
                  entries: [{ name: found.displayName, phone: rawPhone }],
                  existingContacts: contacts,
                  lookupPhone: async () => found,
                })
                  .then((batch) => {
                    setLocalContacts(batch.contacts);
                    if (batch.added > 0) {
                      void saveRealContactToPhonebook({
                        ownerId: profile.uid,
                        name: found.displayName,
                        phone: rawPhone,
                      }).catch(() => {});
                    }
                  })
                  .catch(() => {});
                await handleStartCall(
                  {
                    uid: found.uid,
                    name: found.displayName,
                    initials: found.initials,
                    avatarBg: found.avatarColor,
                    avatarUrl: found.avatarUrl,
                  },
                  type
                );
              }}
              onOpenChat={(contact, avatarUrl) => {
                if (!contact.matchedUid) return;
                void openChatWithPeer({
                  uid: contact.matchedUid,
                  name: contact.name,
                  initials: contact.initials,
                  avatarBg: contact.avatarBg,
                  avatarUrl,
                  phone: contact.phone,
                  role: contact.role,
                  hasStorefront: contact.hasStorefront,
                  storefrontName: contact.storefrontName,
                  deliveryPolicyLabel: contact.deliveryPolicyLabel,
                });
              }}
              onOpenStorefront={(contact) => {
                if (contact.matchedUid) {
                  void openStorefrontByUid(contact.matchedUid);
                }
              }}
              onStartCall={(contact, type, avatarUrl) => {
                if (!contact.matchedUid) return;
                void handleStartCall(
                  {
                    uid: contact.matchedUid,
                    name: contact.name,
                    initials: contact.initials,
                    avatarBg: contact.avatarBg,
                    avatarUrl,
                  },
                  type
                );
              }}
            />
          )}

          {activeTab === 'commercial' &&
            profile.commercialMode !== 'buyer' &&
            !profile.commercialBanned && (
            <div className="mx-auto w-full max-w-6xl px-3 pt-3 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
                <div className="flex flex-1 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleSelectCommercialMode('manufacturer')}
                    className={`inline-flex min-h-[38px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                      profile.commercialMode === 'manufacturer'
                        ? 'bg-[#0D2B3E] text-white shadow-sm'
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Factory className="h-3.5 w-3.5" />
                    <span>Meus Anúncios (Anuncie)</span>
                    {pendingFactoryResellerCount > 0 && (
                      <span className="ml-0.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-900">
                        {pendingFactoryResellerCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSelectCommercialMode('reseller')}
                    className={`inline-flex min-h-[38px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                      profile.commercialMode === 'reseller'
                        ? 'bg-[#0E7A34] text-white shadow-sm'
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Briefcase className="h-3.5 w-3.5" />
                    <span>Revenda (Comissão)</span>
                  </button>
                </div>
                <p className="hidden lg:block px-2 text-[11px] text-slate-500">
                  Seus anúncios próprios e produtos de revenda ficam visíveis juntos na sua vitrine.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'commercial' &&
            profile.commercialMode === 'manufacturer' &&
            !profile.commercialBanned && (
            <ManufacturerPanel
              profile={profile}
              products={products}
              subOrders={allSubOrders}
              orders={effectiveOrders}
              payments={effectivePayments}
              connections={connections}
              directoryUsers={directoryUsers}
              contacts={contacts}
              receivedReviews={receivedReviews}
              onRespondResellerRequest={handleRespondResellerRequest}
              onSavePolicy={async (factoryName, factoryPolicy: MinimumDeliveryPolicy) => {
                await persistProfileUpdate({ factoryName, factoryPolicy });
              }}
              onSaveWalletId={async (asaasWalletId: string) => {
                await persistProfileUpdate({ asaasWalletId });
              }}
              onSyncAsaasStatus={handleSyncAsaasOrderStatus}
              onSaveFavoriteGrade={async (grade: FavoriteGrade) => {
                await persistProfileUpdate({
                  favoriteGrades: [...profile.favoriteGrades, grade],
                });
              }}
              onCreateProduct={async (params) => {
                const planCheck = evaluateSubscriptionCycle({
                  rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
                  subscriptionEndsAt: profile.subscriptionEndsAt,
                  trialEndsAt: profile.trialEndsAt,
                });
                if (planCheck.effectiveStatus === 'expired') {
                  showToast(
                    'Seu plano comercial expirou. Renove para publicar novos anúncios (sua vitrine continua salva).'
                  );
                  setShowBillingModal(true);
                  return;
                }
                await createRealProduct({
                  ...params,
                  factoryId: profile.uid,
                  factoryName: profile.factoryName || profile.name,
                });
              }}
              onUpdateProduct={(productId, params) =>
                updateRealProduct(productId, params)
              }
              onUpdateStock={(productId, stockBoxes, isSoldOutToday, colorVariants) =>
                updateRealProductStock(productId, stockBoxes, isSoldOutToday, colorVariants)
              }
              onDeleteProduct={async (productId) => {
                await deleteRealProduct(productId);
                setOnDemandProducts((prev) => prev.filter((p) => p.id !== productId));
                showToast('Anúncio excluído da sua vitrine.');
              }}
              onConfirmConference={handleConfirmConference}
              onDispatchSubOrder={async (
                sub,
                receiptNote,
                receiptUrl,
                carrierDeadlineDays
              ) => {
                const parent = effectiveOrders.find((o) => o.id === sub.parentOrderId);
                if (parent) {
                  const paid = isOrderPaid(parent) || Boolean(localPaidOrders[parent.id]);
                  const stockConfirmed = isOrderStockConfirmedStatus(parent) || paid;
                  const isPartnerResellerOrder = parent.resellerId !== profile.uid;
                  const subLogAddr = (
                    sub.logisticsAddress ||
                    parent.subOrders.find((s) => s.logisticsAddress?.trim())?.logisticsAddress ||
                    ''
                  ).trim();
                  const subLogComp = (
                    sub.logisticsCompany ||
                    parent.subOrders.find((s) => s.logisticsCompany?.trim())?.logisticsCompany ||
                    ''
                  ).trim();
                  const resolvedCustomerAddr = (parent.deliveryAddress || subLogAddr || '').trim();
                  const resolvedCustomerVol = (
                    parent.volumeMarkingNote ||
                    (subLogAddr.length >= 8 ? subLogComp : '') ||
                    ''
                  ).trim();
                  const resolvedFactoryAddr = (
                    parent.factoryDeliveryAddress ||
                    (parent.factoryDeliveryMode === 'customer_address'
                      ? resolvedCustomerAddr
                      : '') ||
                    subLogAddr ||
                    ''
                  ).trim();
                  const resolvedFactoryVol = (
                    parent.factoryVolumeMarkingNote ||
                    (parent.factoryDeliveryMode === 'customer_address'
                      ? resolvedCustomerVol
                      : '') ||
                    (subLogAddr.length >= 8 ? subLogComp : '') ||
                    ''
                  ).trim();
                  const hasAddress = isPartnerResellerOrder
                    ? resolvedFactoryAddr.length >= 8
                    : resolvedCustomerAddr.length >= 8;
                  const hasVolumeNote = isPartnerResellerOrder
                    ? resolvedFactoryVol.length >= 2 || subLogAddr.length >= 8
                    : resolvedCustomerVol.length >= 2 || subLogAddr.length >= 8;
                  if (!stockConfirmed || !paid || !hasAddress || !hasVolumeNote) {
                    const missing: string[] = [];
                    if (!stockConfirmed) missing.push('confirmação de estoque');
                    if (!paid) missing.push('confirmação de pagamento');
                    if (!hasAddress) {
                      missing.push(
                        isPartnerResellerOrder
                          ? 'endereço para despacho definido pelo revendedor'
                          : 'endereço de entrega'
                      );
                    }
                    if (!hasVolumeNote) missing.push('observação dos volumes');
                    showToast(
                      `Envio do comprovante bloqueado — falta: ${missing.join(', ')}.`
                    );
                    return false;
                  }
                }
                const nowMs = Date.now();
                const deadlineUpdate =
                  typeof carrierDeadlineDays === 'number' && carrierDeadlineDays >= 1
                    ? {
                        carrierDeadlineDays,
                        carrierDeadlineAtMs:
                          sub.carrierDeadlineAtMs ||
                          nowMs + carrierDeadlineDays * 24 * 60 * 60 * 1000,
                      }
                    : {};
                let subSaved = false;
                let lastErr: unknown = null;
                try {
                  await updateRealSubOrder(sub.id, {
                    status: 'dispatched',
                    receiptNote,
                    ...(receiptUrl ? { receiptUrl } : {}),
                    receiptAttached: Boolean(receiptUrl || receiptNote),
                    ...deadlineUpdate,
                  });
                  subSaved = true;
                } catch (err) {
                  lastErr = err;
                }
                if (parent) {
                  const isPartnerResellerOrder = parent.resellerId !== profile.uid;
                  const isMirrorToCustomer =
                    !isPartnerResellerOrder || parent.factoryDeliveryMode === 'customer_address';
                  const cleanNote =
                    receiptNote.trim().slice(0, 240) || 'Mercadoria despachada';
                  const nextHistory = appendAgreementHistory(
                    parent.orderAgreementHistory,
                    createAgreementHistoryEntry({
                      actorUid: profile.uid,
                      actorRole: 'manufacturer',
                      actorName: profile.factoryName || profile.name,
                      eventType: 'carrier_receipt_attached',
                      timestampMs: nowMs,
                      summary: `${
                        isPartnerResellerOrder && !isMirrorToCustomer
                          ? 'Despacho ao revendedor anexado'
                          : 'Despacho e comprovante anexados'
                      } (${sub.subOrderCode}): ${cleanNote}${
                        typeof carrierDeadlineDays === 'number'
                          ? ` · Prazo ${carrierDeadlineDays}d`
                          : ''
                      }`,
                    })
                  );

                  let serverSaved = false;
                  if (receiptUrl) {
                    const srv = await submitOrderShippingProof(parent.id, {
                      leg: isPartnerResellerOrder ? 'factory' : 'customer',
                      receiptNote: cleanNote,
                      receiptUrl,
                    }).catch((err) => {
                      lastErr = err;
                      return null;
                    });
                    serverSaved = Boolean(srv);
                  }

                  let orderSaved = false;
                  if (isPartnerResellerOrder && !isMirrorToCustomer) {
                    await updateRealOrder(parent.id, {
                      orderAgreementHistory: nextHistory,
                    }).catch(() => {});
                    try {
                      await updateRealOrder(parent.id, {
                        factoryShippingReceiptNote: cleanNote,
                        ...(receiptUrl ? { factoryShippingReceiptUrl: receiptUrl } : {}),
                        factoryShippingDispatchedAtMs: nowMs,
                      });
                      orderSaved = true;
                    } catch (err) {
                      lastErr = err;
                    }
                    if (!subSaved && !serverSaved && !orderSaved) {
                      const errMsg = formatUserFacingFirestoreError(
                        lastErr,
                        'Não foi possível salvar o despacho e a foto do comprovante. Tente novamente.'
                      );
                      showToast(errMsg);
                      throw new Error(errMsg);
                    }
                    if (receiptUrl) {
                      recordLocalDeliveryOrder({
                        orderId: parent.id,
                        orderCode: parent.orderCode,
                        factoryShippingReceiptNote: cleanNote,
                        factoryShippingReceiptUrl: receiptUrl,
                        factoryShippingDispatchedAtMs: nowMs,
                      });
                    }
                    void notifyOrderMilestoneInChats(
                      {
                        ...parent,
                        factoryShippingReceiptNote: cleanNote,
                        ...(receiptUrl ? { factoryShippingReceiptUrl: receiptUrl } : {}),
                        factoryShippingDispatchedAtMs: nowMs,
                      },
                      'factory_shipping_dispatched'
                    );
                  } else {
                    const allDispatched = parent.subOrders.every(
                      (s) =>
                        s.id === sub.id || s.status === 'dispatched' || s.status === 'completed'
                    );
                    try {
                      await updateRealOrder(parent.id, {
                        ...(allDispatched ? { status: 'dispatched' } : {}),
                        shippingReceiptNote: cleanNote,
                        ...(receiptUrl ? { shippingReceiptUrl: receiptUrl } : {}),
                        shippingDispatchedAtMs: nowMs,
                        ...(isPartnerResellerOrder
                          ? {
                              factoryShippingReceiptNote: cleanNote,
                              ...(receiptUrl ? { factoryShippingReceiptUrl: receiptUrl } : {}),
                              factoryShippingDispatchedAtMs: nowMs,
                            }
                          : {}),
                        orderAgreementHistory: nextHistory,
                      });
                      orderSaved = true;
                    } catch {
                      try {
                        await updateRealOrder(parent.id, {
                          ...(allDispatched ? { status: 'dispatched' } : {}),
                          shippingReceiptNote: cleanNote,
                          ...(receiptUrl ? { shippingReceiptUrl: receiptUrl } : {}),
                          shippingDispatchedAtMs: nowMs,
                          orderAgreementHistory: nextHistory,
                        });
                        orderSaved = true;
                      } catch (err2) {
                        lastErr = err2;
                      }
                    }
                    if (!subSaved && !serverSaved && !orderSaved) {
                      const errMsg = formatUserFacingFirestoreError(
                        lastErr,
                        'Não foi possível salvar o despacho e a foto do comprovante. Tente novamente.'
                      );
                      showToast(errMsg);
                      throw new Error(errMsg);
                    }
                    if (receiptUrl) {
                      recordLocalDeliveryOrder({
                        orderId: parent.id,
                        orderCode: parent.orderCode,
                        ...(isPartnerResellerOrder
                          ? {
                              factoryShippingReceiptNote: cleanNote,
                              factoryShippingReceiptUrl: receiptUrl,
                              factoryShippingDispatchedAtMs: nowMs,
                            }
                          : {}),
                        shippingReceiptNote: cleanNote,
                        shippingReceiptUrl: receiptUrl,
                        shippingDispatchedAtMs: nowMs,
                        ...(allDispatched ? { customerDispatched: true } : {}),
                      });
                    }
                    void notifyOrderMilestoneInChats(
                      {
                        ...parent,
                        ...(allDispatched ? { status: 'dispatched' as const } : {}),
                        shippingReceiptNote: cleanNote,
                        ...(receiptUrl ? { shippingReceiptUrl: receiptUrl } : {}),
                        shippingDispatchedAtMs: nowMs,
                      },
                      'shipping_dispatched'
                    );
                  }
                } else if (!subSaved) {
                  const errMsg = formatUserFacingFirestoreError(
                    lastErr,
                    'Não foi possível salvar o despacho. Tente novamente.'
                  );
                  showToast(errMsg);
                  throw new Error(errMsg);
                }
                return true;
              }}
              onExtendCarrierDeadline={handleExtendCarrierDeadline}
              onUpdatePayment={(paymentId, updates) =>
                updateRealPayment(paymentId, updates)
              }
              onCancelOrder={handleCancelOrderAndReleaseStock}
              onUnlinkConnection={async (conn) => {
                await unlinkFactoryConnection(conn.id);
                showToast('Parceria desvinculada com sucesso. Nenhuma vitrine foi apagada.');
              }}
              onDeleteOwnStorefront={async (confirmText) => {
                await deleteOwnStorefrontByOwner({ uid: profile.uid, confirmText });
                setActiveTab('settings');
                showToast(
                  'Sua vitrine foi excluída por confirmação do proprietário. Sua conta pessoal e conversas continuam preservadas.'
                );
              }}
              onOpenBilling={() => setShowBillingModal(true)}
              onOpenHelp={(ctx) => openHelpCenter(ctx)}
              hasMoreOrders={ordersHasMore}
              loadingMoreOrders={loadingMoreOrders}
              onLoadMoreOrders={() => void handleLoadMoreOrders()}
            />
          )}

          {activeTab === 'commercial' &&
            profile.commercialMode === 'reseller' &&
            !profile.commercialBanned && (
            <ResellerPanel
              profile={profile}
              connections={connections}
              products={products}
              orders={effectiveOrders}
              payments={effectivePayments}
              writtenReviews={writtenReviews}
              receivedReviews={receivedReviews}
              onSaveStorefrontIdentity={async (storefrontName, storefrontPrivacy) => {
                await persistProfileUpdate({ storefrontName, storefrontPrivacy });
              }}
              resellerShippingProfile={resellerShippingProfile}
              onSaveResellerShippingProfile={handleSaveResellerShippingProfile}
              onSubmitFactoryDeliveryDetails={handleSubmitOrderFactoryDeliveryInChat}
              onSubmitCustomerShippingReceipt={(order, payload) =>
                handleSubmitOrderReceiptInChat(order, { ...payload, leg: 'customer' })
              }
              onSaveReleasePreferences={async (prefs) => {
                await persistProfileUpdate(prefs);
              }}
              onUpdateOrderReleasePreference={handleUpdateOrderReleasePreference}
              onExtendCarrierDeadline={handleExtendCarrierDeadline}
              onSaveAnchorDiscount={async (anchorDiscountPercent: number) => {
                await persistProfileUpdate({ anchorDiscountPercent });
              }}
              onSaveWalletId={async (asaasWalletId: string) => {
                await persistProfileUpdate({ asaasWalletId });
              }}
              onConnectFactoryByPhone={handleConnectFactoryByPhone}
              onUpdateConnection={async (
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
              ) => {
                await updateRealConnection(connectionId, updates);
                if (updates.approvalStatus === 'pending') {
                  const targetConn = connections.find((c) => c.id === connectionId);
                  if (targetConn) {
                    const resellerLabel = profile.storefrontName || profile.name;
                    void checkPeerReachability(targetConn.factoryId, authUser, true).then((reach) => {
                      if (!reach.reachable) return;
                      void sendRealChatMessage({
                        myUid: profile.uid,
                        myName: resellerLabel,
                        otherUid: targetConn.factoryId,
                        otherName: targetConn.factoryName,
                        type: 'text',
                        text: `Olá ${targetConn.factoryName}! Enviei novamente uma solicitação para atuar como seu vendedor (${resellerLabel}). Acesse seu Painel do Fabricante > aba "Vendedores" para analisar.`,
                      }).catch(() => {});
                    });
                  }
                }
              }}
              onUnlinkConnection={async (conn) => {
                await unlinkFactoryConnection(conn.id);
                showToast('Parceria desvinculada com sucesso. Nenhuma vitrine foi apagada.');
              }}
              onDeleteOwnStorefront={async (confirmText) => {
                await deleteOwnStorefrontByOwner({ uid: profile.uid, confirmText });
                setActiveTab('settings');
                showToast(
                  'Sua vitrine foi excluída por confirmação do proprietário. Sua conta pessoal e conversas continuam preservadas.'
                );
              }}
              onApplyPunctualDiscount={handleApplyPunctualDiscount}
              onSubmitLogistics={async (
                sub: SubOrder,
                logisticsType: LogisticsType,
                logisticsCompany: string,
                logisticsAddress: string,
                carrierDeadlineDays: number
              ) => {
                const nowMs = Date.now();
                const safeDays = Math.min(180, Math.max(1, Math.round(carrierDeadlineDays || 7)));
                const deadlineAtMs = nowMs + safeDays * 24 * 60 * 60 * 1000;
                await updateRealSubOrder(sub.id, {
                  logisticsType,
                  logisticsCompany,
                  logisticsAddress,
                  carrierDeadlineDays: safeDays,
                  carrierDeadlineAtMs: deadlineAtMs,
                  carrierDeadlineExtensions: sub.carrierDeadlineExtensions ?? 0,
                  status: 'logistics_sent',
                });
                const parent = effectiveOrders.find((o) => o.id === sub.parentOrderId);
                if (parent && parent.status !== 'completed' && parent.status !== 'cancelled') {
                  const nextHistory = appendAgreementHistory(
                    parent.orderAgreementHistory,
                    createAgreementHistoryEntry({
                      actorUid: profile.uid,
                      actorRole: 'reseller',
                      actorName: profile.storefrontName || profile.name,
                      eventType: 'logistics_and_deadline_set',
                      timestampMs: nowMs,
                      summary: `Transportadora informada (${logisticsType}: ${logisticsCompany}) · Prazo estimado ${safeDays} dia(s).`,
                    })
                  );
                  const cleanLogAddr = logisticsAddress.trim().slice(0, 400);
                  const cleanLogVol = (
                    logisticsCompany.trim() ||
                    profile.storefrontName ||
                    profile.name
                  )
                    .trim()
                    .slice(0, 240);
                  const shouldSyncFactoryAddr =
                    cleanLogAddr.length >= 8 && !parent.factoryDeliveryAddress?.trim();
                  await updateRealOrder(parent.id, {
                    orderAgreementHistory: nextHistory,
                    ...(shouldSyncFactoryAddr
                      ? {
                          factoryDeliveryMode:
                            parent.factoryDeliveryMode || 'reseller_address',
                          factoryDeliveryAddress: cleanLogAddr,
                          factoryVolumeMarkingNote:
                            parent.factoryVolumeMarkingNote?.trim() || cleanLogVol,
                          factoryDeliverySubmittedAtMs: nowMs,
                        }
                      : {}),
                  }).catch(() => {});
                  if (shouldSyncFactoryAddr) {
                    recordLocalDeliveryOrder({
                      orderId: parent.id,
                      orderCode: parent.orderCode,
                      factoryDeliveryMode:
                        parent.factoryDeliveryMode || 'reseller_address',
                      factoryDeliveryAddress: cleanLogAddr,
                      factoryVolumeMarkingNote:
                        parent.factoryVolumeMarkingNote?.trim() || cleanLogVol,
                      factoryDeliverySubmittedAtMs: nowMs,
                    });
                  }
                }
              }}
              onUpdatePayment={(paymentId, updates: { method?: PaymentMethod; status?: PaymentStatus }) =>
                updateRealPayment(paymentId, updates)
              }
              onSendBillingReminder={async (pay) => {
                const nowLabel = new Date().toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const reach = await checkPeerReachability(pay.counterpartyId, authUser, true);
                if (reach.reachable) {
                  await sendRealChatMessage({
                    myUid: profile.uid,
                    myName: profile.storefrontName || profile.name,
                    otherUid: pay.counterpartyId,
                    otherName: pay.counterpartyName,
                    type: 'billing_reminder',
                    orderId: pay.orderId,
                    orderCode: pay.orderCode,
                    text: `Olá ${pay.counterpartyName}! Passando para lembrar do pagamento referente ao pedido ${pay.orderCode} no valor de ${formatBRL(pay.amount)} (vencimento ${pay.dueDate}, forma: ${pay.method}).`,
                  });
                }
                await updateRealPayment(pay.id, { lastReminderSent: nowLabel });
              }}
              onGenerateAsaasCharge={handleGenerateAsaasChargeForOrder}
              onSyncAsaasStatus={handleSyncAsaasOrderStatus}
              onCancelOrder={handleCancelOrderAndReleaseStock}
              onConfirmSubOrderDelivered={async (order, sub) => {
                await updateRealSubOrder(sub.id, { status: 'completed' });
                const allCompleted = order.subOrders.every(
                  (s) => s.id === sub.id || s.status === 'completed' || s.status === 'cancelled'
                );
                if (allCompleted) {
                  const nextHistory = appendAgreementHistory(
                    order.orderAgreementHistory,
                    createAgreementHistoryEntry({
                      actorUid: profile.uid,
                      actorRole: 'reseller',
                      actorName: profile.storefrontName || profile.name,
                      eventType: 'delivery_confirmed',
                      summary: `Recebimento do lote ${sub.subOrderCode} confirmado.`,
                    })
                  );
                  await updateRealOrder(order.id, {
                    status: 'completed',
                    orderAgreementHistory: nextHistory,
                  }).catch(() => {});
                }
              }}
              onSubmitReview={handleSubmitCommercialReview}
              onSubmitDeliveryReport={handleSubmitDeliveryReport}
              onOpenMyStorefrontPreview={() => void openStorefrontByUid(profile.uid)}
              onOpenBilling={() => setShowBillingModal(true)}
              onOpenHelp={(ctx) => openHelpCenter(ctx)}
              hasMoreOrders={ordersHasMore}
              loadingMoreOrders={loadingMoreOrders}
              onLoadMoreOrders={() => void handleLoadMoreOrders()}
            />
          )}

          {activeTab === 'admin' && isSupportAdmin && (
            <Suspense
              fallback={
                <div className="chatfi-app-bg flex h-full w-full items-center justify-center text-xs font-semibold text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0E7A34]" />
                  Carregando Central de Controle...
                </div>
              }
            >
              <AdminControlCenterView
                adminUid={profile.uid}
                adminName={profile.name}
                adminEmail={profile.email || authUser?.email || undefined}
                adminVirtualLine={profile.virtualLine}
                users={adminUsers}
                orders={effectiveAdminOrders}
                payments={effectiveAdminPayments}
                supportTickets={adminTickets}
                deliveryReports={deliveryReports}
                commercialBans={commercialBans}
                onInspectOrder={(order) => setInspectedOrderId(order.id)}
                onUpdateUserPlan={async (params) => {
                  await updateUserPlanByAdmin(params);
                }}
                onUpdateSupportTicket={async (params) => {
                  await updateSupportTicketByAdmin({
                    ticketId: params.ticketId,
                    status: params.status,
                    adminUid: profile.uid,
                    adminNote: params.adminNote,
                  });
                }}
                onUpdateDeliveryReport={async (params) => {
                  await updateDeliveryReportStatus({
                    reportId: params.reportId,
                    status: params.status,
                    adminUid: profile.uid,
                    resolutionNote: params.resolutionNote,
                  });
                }}
                onBanUserCommercial={async (params) => {
                  await banUserCommercialRoles({
                    ...params,
                    adminUid: profile.uid,
                  });
                }}
                onLiftCommercialBan={async (params) => {
                  await liftCommercialBan({
                    ...params,
                    adminUid: profile.uid,
                  });
                }}
                onOpenChatWithUser={(target) => {
                  const mappedRole: 'normal' | 'reseller' | 'manufacturer' =
                    target.commercialMode === 'manufacturer'
                      ? 'manufacturer'
                      : target.commercialMode === 'reseller'
                        ? 'reseller'
                        : 'normal';
                  if (target.prefillDraft?.text) {
                    setChatPrefilledDraft({
                      id: `ord_chat_${Date.now()}_${target.uid}`,
                      peerUid: target.uid,
                      ...target.prefillDraft,
                    });
                  }
                  void openChatWithPeer({
                    uid: target.uid,
                    name: target.name,
                    initials: target.initials || getInitials(target.name),
                    avatarBg: target.avatarBg || '#0E7A34',
                    avatarUrl: target.avatarUrl,
                    phone: target.phone || target.virtualLine || '',
                    virtualLine: target.virtualLine,
                    hasStorefront: Boolean(target.hasStorefront),
                    storefrontName: target.storefrontName,
                    role: mappedRole,
                    ratingAverage: target.ratingAverage,
                    ratingCount: target.ratingCount,
                  });
                }}
                onNotify={showToast}
              />
            </Suspense>
          )}

          {activeTab === 'settings' && (
            <SettingsView
              profile={profile}
              authUser={authUser}
              connectedDevices={connectedDevices}
              currentDeviceId={localDeviceInfo.deviceId}
              onDisconnectDevice={async (device) => {
                await disconnectUserDevice(profile.uid, device.deviceId);
                if (device.deviceId === localDeviceInfo.deviceId) {
                  try {
                    localStorage.removeItem(
                      `zapei_device_auth_uid_${localDeviceInfo.deviceId}`
                    );
                  } catch {
                    // ignore
                  }
                  showToast('Este aparelho foi desconectado.');
                  await signOutFirebase();
                } else {
                  showToast(`${device.deviceName} desconectado imediatamente.`);
                }
              }}
              policyConsent={policyConsent}
              onOpenPolicies={() => setShowPoliciesModal(true)}
              onEditProfile={() => setShowEditProfile(true)}
              onPreviewAvatar={setAvatarPreview}
              onUpdatePresencePrivacy={async (opts) => {
                await updateUserPresencePrivacy(profile.uid, {
                  ...opts,
                  currentlyOnline: isOnline,
                });
                if (!opts.showOnlineStatus && !opts.showLastSeen) {
                  showToast('Modo invisível ativado: seu online e visto por último estão ocultos.');
                } else if (!opts.showOnlineStatus) {
                  showToast('Status online ocultado para seus contatos.');
                } else if (!opts.showLastSeen) {
                  showToast('Horário de "visto por último" ocultado.');
                } else {
                  showToast('Status online e "visto por último" visíveis normalmente.');
                }
              }}
              onSelectMode={(mode) => void handleSelectCommercialMode(mode)}
              onSaveWalletId={async (asaasWalletId: string) => {
                await persistProfileUpdate({ asaasWalletId });
              }}
              onOpenBilling={() => setShowBillingModal(true)}
              onOpenCommercialPanel={() => setActiveTab('commercial')}
              onOpenHelp={() => openHelpCenter({ defaultTab: 'faq' })}
              onOpenCommercialAppeal={() =>
                openHelpCenter({
                  defaultTab: 'ticket',
                  reason: 'Recurso / Liberação Comercial',
                })
              }
              onDeleteOwnStorefront={async (confirmText) => {
                await deleteOwnStorefrontByOwner({ uid: profile.uid, confirmText });
                showToast(
                  'Sua vitrine foi excluída por confirmação do proprietário. Sua conta pessoal e conversas continuam preservadas.'
                );
              }}
              requiresPasswordForDeletion={Boolean(
                authUser?.providerData?.some((p) => p.providerId === 'password')
              )}
              onDeleteAccount={async ({ confirmText, password }) => {
                const targetUid = profile.uid;
                await deleteOwnAccountAndData({
                  uid: targetUid,
                  confirmText,
                  password,
                });
                try {
                  localStorage.removeItem(
                    `zapei_device_auth_uid_${localDeviceInfo.deviceId}`
                  );
                  localStorage.removeItem(`chatfi_profile_cache_v1_${targetUid}`);
                  localStorage.removeItem(`zapei_policy_consent_v1_${targetUid}`);
                  localStorage.removeItem(`chatfi_calls_cache_v1_${targetUid}`);
                  localStorage.removeItem(`chatfi_orders_cache_v1_${targetUid}`);
                } catch {
                  // ignore local storage cleanup failure
                }
                setProfile(null);
                showToast('Sua conta e seus dados pessoais foram excluídos permanentemente.');
              }}
              ownStorefrontItemCount={ownStorefrontItemCount}
              onOpenOwnStorefront={() => void openStorefrontByUid(profile.uid)}
              openTicketCount={
                supportTickets.filter((t) => t.status !== 'Resolvido').length
              }
              onNotify={showToast}
              onSignOut={async () => {
                await updateUserPresenceHeartbeat(profile.uid, {
                  isOnline: false,
                  showOnlineStatus: profile.showOnlineStatus !== false,
                  showLastSeen: profile.showLastSeen !== false,
                }).catch(() => {});
                await disconnectUserDevice(profile.uid, localDeviceInfo.deviceId).catch(() => {});
                try {
                  localStorage.removeItem(
                    `zapei_device_auth_uid_${localDeviceInfo.deviceId}`
                  );
                  localStorage.removeItem(`chatfi_profile_cache_v1_${profile.uid}`);
                } catch {
                  // ignore
                }
                await signOutFirebase();
              }}
            />
          )}
        </main>

        {/* Mobile Bottom Navigation Bar — Elevated Rounded Dock */}
        {!mobileInChat && (
          <nav className="fixed bottom-0 left-0 right-0 z-30 flex md:hidden w-full max-w-full items-center justify-around rounded-t-[20px] border-t border-emerald-950/10 bg-white px-safe pt-1.5 pb-safe-dock shadow-[0_-6px_20px_rgba(4,61,27,0.08)]">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1 text-[11px] font-semibold transition ${
                    active
                      ? 'bg-emerald-50/95 text-[#0E7A34]'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-5 w-5 shrink-0" />
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="absolute -right-2 -top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-extrabold text-white">
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <span className="w-full truncate text-center">
                    {item.mobileLabel || item.label}
                  </span>
                  {active && (
                    <span
                      className="mt-0.5 h-[3px] w-6 rounded-full bg-[#0E7A34]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Public Storefront Overlay (for viewing any real Manufacturer or Reseller storefront) */}
      {activeStorefrontOwner && (
        <PublicStorefrontView
          myUid={profile.uid}
          myName={profile.name}
          owner={activeStorefrontOwner}
          products={products}
          connections={connections}
          orders={effectiveOrders}
          writtenReviews={writtenReviews}
          initialSubView={activeStorefrontInitialTab}
          onClose={() => {
            setActiveStorefrontOwner(null);
            setActiveStorefrontInitialTab('catalog');
          }}
          onGenerateOrderCharge={handleGenerateAsaasChargeForOrder}
          onSyncOrderStatus={handleSyncAsaasOrderStatus}
          onCancelOrder={handleCancelOrderAndReleaseStock}
          onSubmitOrderDeliveryDetails={handleSubmitOrderDeliveryInChat}
          onUpdateBuyerReleaseOption={handleUpdateBuyerReleaseOption}
          onReleaseResellerShareOnReceipt={handleReleaseResellerShareOnReceipt}
          onConfirmOrderDelivered={async (order) => {
            await handleConfirmOrderDeliveredInChat(order);
          }}
          onSubmitReview={handleSubmitCommercialReview}
          onSubmitDeliveryReport={handleSubmitDeliveryReport}
          onDeleteOwnListing={
            activeStorefrontOwner.uid === profile.uid
              ? async (listing) => {
                  if (listing.product.factoryId === profile.uid) {
                    await deleteRealProduct(listing.product.id);
                    setOnDemandProducts((prev) =>
                      prev.filter((p) => p.id !== listing.product.id)
                    );
                    showToast(`Anúncio "${listing.product.name}" excluído da sua vitrine.`);
                  } else {
                    const matchingConn = connections.find(
                      (c) =>
                        c.resellerId === profile.uid &&
                        c.factoryId === listing.product.factoryId &&
                        c.approvalStatus === 'approved'
                    );
                    if (matchingConn) {
                      const nextRejected = Array.from(
                        new Set([...matchingConn.rejectedProductIds, listing.product.id])
                      );
                      const nextApproved = matchingConn.approvedProductIds.filter(
                        (id) => id !== listing.product.id
                      );
                      await updateRealConnection(matchingConn.id, {
                        rejectedProductIds: nextRejected,
                        approvedProductIds: nextApproved,
                      });
                      showToast(`Anúncio "${listing.product.name}" excluído da sua vitrine.`);
                    }
                  }
                }
              : undefined
          }
          onOpenHelp={(ctx) => openHelpCenter(ctx)}
          hasMoreOrders={ordersHasMore}
          loadingMoreOrders={loadingMoreOrders}
          onLoadMoreOrders={() => void handleLoadMoreOrders()}
          onCheckoutMixedOrder={async ({
            ownerUid,
            storefrontName,
            subOrders,
            buyerSubtotal,
            factoryCostTotal,
            paymentMethod,
            installments,
            splitBreakdown,
            resellerReleasePreference,
            resellerReleaseNote,
            buyerReleaseOption,
            mutualAwarenessConfirmed,
          }) => {
            const firstSub = subOrders[0];
            const orderId = firstSub?.parentOrderId || `ord_${Date.now()}`;
            const orderCode = firstSub
              ? firstSub.subOrderCode.split('-')[0]
              : `#${Math.floor(1000 + Math.random() * 9000)}`;

            try {
              await createRealMixedOrder({
                orderId,
                orderCode,
                buyerId: profile.uid,
                buyerName: profile.name,
                resellerId: ownerUid,
                storefrontName,
                subOrders,
                buyerSubtotal,
                buyerFinalTotal: buyerSubtotal,
                factoryCostTotal,
                paymentMethod,
                installments,
                buyerChargedTotal: splitBreakdown.buyerChargedTotal,
                gatewayFee: splitBreakdown.gatewayFee,
                platformFeeGross: splitBreakdown.platformGrossFee,
                platformFeeNet: splitBreakdown.platformNetFee,
                minimumFeeApplied: splitBreakdown.minimumRuleApplied,
                splitFactoryNet: splitBreakdown.factoryNetTotal,
                splitResellerNet: splitBreakdown.resellerNetTotal,
                resellerReleasePreference,
                resellerReleaseNote,
                buyerReleaseOption,
                mutualAwarenessConfirmed,
              });
            } catch (err) {
              const rawMsg = err instanceof Error ? err.message : '';
              if (rawMsg.toLowerCase().includes('bloquead')) {
                showToast(rawMsg);
              }
              throw err;
            }

            // Send real interactive order card directly to the storefront owner's chat
            if (ownerUid !== profile.uid) {
              const reach = await checkPeerReachability(ownerUid, authUser, true);
              if (reach.reachable) {
                const totalBoxes = subOrders.reduce(
                  (acc, s) =>
                    acc + s.items.reduce((sum, i) => sum + i.boxesRequested, 0),
                  0
                );
                const summaryRaw = `${totalBoxes} caixa(s) · ${
                  paymentMethod === 'credit_card'
                    ? `Cartão ${installments}x de ${formatBRL(splitBreakdown.installmentValue)}`
                    : `Pix ${formatBRL(splitBreakdown.buyerChargedTotal)}`
                }`;
                await sendRealChatMessage({
                  myUid: profile.uid,
                  myName: profile.name,
                  otherUid: ownerUid,
                  otherName: storefrontName,
                  type: 'order_card',
                  text: `Novo pedido ${orderCode} enviado (${totalBoxes} caixas · ${
                    paymentMethod === 'credit_card' ? `Cartão ${installments}x` : 'Pix'
                  })`,
                  orderId,
                  orderCode,
                  orderSummary: summaryRaw.slice(0, 235),
                  orderTotal: splitBreakdown.buyerChargedTotal,
                  orderStatusLabel: 'Aguardando confirmação de estoque',
                });
              }
            }

            // Payment stays locked until stock availability is confirmed in the conversation
            showToast(
              `Pedido ${orderCode} enviado! O pagamento será liberado assim que o estoque for confirmado.`
            );
            return null;
          }}
        />
      )}

      {/* Real WebRTC Audio/Video Call Modal */}
      {activeCall && (
        <ActiveCallModal
          call={activeCall}
          onAcceptIncoming={() => void handleAcceptIncomingCall()}
          onDeclineIncoming={() => void handleDeclineIncomingCall()}
          onEndCall={(durationLabel) => void handleEndCall(durationLabel)}
          onSwitchCamera={handleSwitchCamera}
          onChangeVideoQuality={(mode: VideoQualityMode) => {
            setActiveCall((prev) => (prev ? { ...prev, videoQuality: mode } : null));
            void webrtcHandleRef.current?.setVideoQualityMode(mode);
            showToast(
              mode === 'economy'
                ? 'Modo Leve 4G ativado (vídeo mais fluido).'
                : mode === 'hd'
                  ? 'Modo HD ativado (melhor em Wi-Fi forte).'
                  : 'Qualidade Automática ativada.'
            );
          }}
        />
      )}

      {/* Edit Profile & Photo Modal */}
      {showEditProfile && (
        <PhoneOnboardingModal
          mode="edit"
          authUser={authUser}
          initialName={profile.name}
          initialPhone={profile.phone}
          initialStatus={profile.statusMessage}
          initialAvatarUrl={profile.avatarUrl}
          onSaveProfile={async (name, phone, statusMessage, avatarUrl) => {
            await persistProfileUpdate({ name, phone, statusMessage, avatarUrl });
            showToast('Dados do perfil atualizados.');
          }}
          onClose={() => setShowEditProfile(false)}
        />
      )}

      {/* 1-Step Commercial Activation Modal (Company/Storefront Name + Mandatory CPF + 30-Day Free Trial) */}
      {trialPromptRole && (
        <CommercialTrialModal
          targetRole={trialPromptRole}
          alreadyOnPlan={profile.subscriptionStatus !== 'free'}
          planExpired={profile.subscriptionStatus === 'expired'}
          cpfAlreadyVerified={Boolean(profile.cpfVerified)}
          defaultBusinessName={
            trialPromptRole === 'manufacturer'
              ? profile.factoryName || ''
              : profile.storefrontName || ''
          }
          onConfirm={handleConfirmTrialActivation}
          onOpenHelp={() => {
            setTrialPromptRole(null);
            openHelpCenter({
              defaultTab: 'ticket',
              reason: 'Recurso / Liberação Comercial',
            });
          }}
          onCancel={() => setTrialPromptRole(null)}
        />
      )}

      {/* Commercial Subscription Billing Modal (Requires Real Verified Payment before +30d) */}
      {showBillingModal && (
        <BillingManageModal
          profile={profile}
          onPaymentConfirmed={({ subscriptionEndsAt, lastPlanPaymentAt }) => {
            setProfile((prev) =>
              prev
                ? {
                    ...prev,
                    subscriptionStatus: 'active',
                    rawSubscriptionStatus: 'active',
                    subscriptionEndsAt,
                    lastPlanPaymentAt,
                    hasStorefront:
                      !prev.commercialBanned &&
                      (prev.commercialMode === 'manufacturer' ||
                        prev.commercialMode === 'reseller'),
                  }
                : prev
            );
            showToast(
              `Pagamento confirmado! Plano comercial válido por +30 dias até ${formatPlanDatePtBr(subscriptionEndsAt)}.`
            );
          }}
          onOpenHelp={() => {
            setShowBillingModal(false);
            openHelpCenter({
              defaultTab: 'ticket',
              reason: 'Problema com Pagamento / Pix',
            });
          }}
          onClose={() => setShowBillingModal(false)}
        />
      )}
      {/* Real-Time New Device Approval Modal (Primary / Already-Connected Device) */}
      {pendingIncomingAuthRequests.length > 0 && (
        <DeviceApprovalModal
          request={pendingIncomingAuthRequests[0]}
          onApprove={handleApproveIncomingDevice}
          onReject={handleRejectIncomingDevice}
        />
      )}

      {/* WhatsApp / Android Web Share Target Modal (Images, Audio Notes, Videos, Text) */}
      {pendingSharedPayloads.length > 0 && (
        <ShareTargetModal
          payloads={pendingSharedPayloads}
          recipients={shareTargetRecipients}
          onClose={() => void handleDismissSharedPayloads()}
          onSendSharedContent={handleSendSharedContent}
        />
      )}

      {/* Terms of Responsibility, LGPD Privacy Policy & Unified One-Time Permissions Gate */}
      {policyCheckedUid === profile.uid && !policyConsent && (
        <TermsAndPermissionsModal
          mode="gate"
          onAcceptAndAuthorize={handleAcceptPolicyAndAuthorize}
        />
      )}

      {showPoliciesModal && (
        <TermsAndPermissionsModal
          mode="review"
          existingConsent={policyConsent}
          onAcceptAndAuthorize={handleAcceptPolicyAndAuthorize}
          onClose={() => setShowPoliciesModal(false)}
        />
      )}

      {/* WhatsApp-Style Enlarged Profile Photo Viewer */}
      {avatarPreview && (
        <AvatarLightboxModal
          target={avatarPreview}
          onClose={() => setAvatarPreview(null)}
        />
      )}

      {/* Dados do contato ("Mostrar contato") */}
      {contactModalTarget && (() => {
        const contactHasVisibleStorefront = hasLiveStorefront(
          contactModalTarget.uid,
          contactModalTarget.hasStorefront,
          directoryByUid.get(contactModalTarget.uid)?.commercialBanned
        );
        const liveContactTarget = {
          ...contactModalTarget,
          hasStorefront: contactHasVisibleStorefront,
        };
        return (
        <ContactInfoModal
          target={liveContactTarget}
          isFavorite={chatPrefs.favoriteChatIds.includes(contactModalTarget.chatId)}
          isMuted={chatPrefs.mutedChatIds.includes(contactModalTarget.chatId)}
          isLocked={chatPrefs.lockedChatIds.includes(contactModalTarget.chatId)}
          isBlocked={chatPrefs.blockedUids.includes(contactModalTarget.uid)}
          hasShortcut={chatPrefs.shortcutChatIds.includes(contactModalTarget.chatId)}
          onClose={() => setContactModalTarget(null)}
          onPreviewAvatar={setAvatarPreview}
          onOpenChat={() => {
            const t = liveContactTarget;
            setContactModalTarget(null);
            void openChatWithPeer({
              uid: t.uid,
              name: t.name,
              initials: t.initials,
              avatarBg: t.avatarBg,
              avatarUrl: t.avatarUrl,
              phone: t.phone,
              virtualLine: t.virtualLine,
              role: t.role,
              hasStorefront: t.hasStorefront,
              storefrontName: t.storefrontName,
              deliveryPolicyLabel: t.deliveryPolicyLabel,
              ratingAverage: t.ratingAverage,
              ratingCount: t.ratingCount,
            });
          }}
          onStartCall={(type) => {
            const t = contactModalTarget;
            setContactModalTarget(null);
            void handleStartCall(
              {
                uid: t.uid,
                name: t.name,
                initials: t.initials,
                avatarBg: t.avatarBg,
                avatarUrl: t.avatarUrl,
              },
              type
            );
          }}
          onOpenStorefront={
            contactHasVisibleStorefront
              ? () => {
                  const uid = contactModalTarget.uid;
                  setContactModalTarget(null);
                  void openStorefrontByUid(uid);
                }
              : undefined
          }
          onSaveToContacts={
            !contactModalTarget.isSavedContact &&
            (contactModalTarget.phone || contactModalTarget.virtualLine)
              ? async () => {
                  const phoneOrLine =
                    contactModalTarget.phone || contactModalTarget.virtualLine || '';
                  await saveRealContactToPhonebook({
                    ownerId: profile.uid,
                    name: contactModalTarget.name,
                    phone: phoneOrLine,
                  });
                  setContactModalTarget((prev) =>
                    prev ? { ...prev, isSavedContact: true } : null
                  );
                  showToast('Contato salvo na sua agenda!');
                }
              : undefined
          }
          onToggleFavorite={() =>
            toggleIdsInPrefList('favoriteChatIds', [contactModalTarget.chatId], {
              added: 'Adicionada aos favoritos.',
              removed: 'Removida dos favoritos.',
            })
          }
          onToggleMute={() =>
            toggleIdsInPrefList('mutedChatIds', [contactModalTarget.chatId], {
              added: 'Notificações silenciadas.',
              removed: 'Notificações reativadas.',
            })
          }
          onToggleLock={() => {
            const cId = contactModalTarget.chatId;
            const name = contactModalTarget.name;
            setContactModalTarget(null);
            handleRequestToggleLockChats([cId], name);
          }}
          onOpenAddToList={() => {
            const cId = contactModalTarget.chatId;
            const name = contactModalTarget.name;
            setContactModalTarget(null);
            setAddToListTarget({ chatIds: [cId], title: name });
          }}
          onOpenShortcut={() => {
            const t = contactModalTarget;
            setContactModalTarget(null);
            setShortcutModalTarget({
              chatId: t.chatId,
              peerUid: t.uid,
              peerName: t.name,
            });
          }}
          onClearChat={() => {
            const t = contactModalTarget;
            setContactModalTarget(null);
            setChatConfirmModal({
              kind: 'clear',
              chatIds: [t.chatId],
              peerUids: [t.uid],
              targetName: t.name,
            });
          }}
          onToggleBlock={() => {
            const t = contactModalTarget;
            const blocked = chatPrefs.blockedUids.includes(t.uid);
            setContactModalTarget(null);
            setChatConfirmModal({
              kind: blocked ? 'unblock' : 'block',
              chatIds: [t.chatId],
              peerUids: [t.uid],
              targetName: t.name,
            });
          }}
        />
        );
      })()}

      {/* Adicionar atalho para conversa */}
      {shortcutModalTarget && (
        <ChatShortcutModal
          peerName={shortcutModalTarget.peerName}
          peerUid={shortcutModalTarget.peerUid}
          hasShortcut={chatPrefs.shortcutChatIds.includes(shortcutModalTarget.chatId)}
          onToggleInAppShortcut={() => {
            const cId = shortcutModalTarget.chatId;
            const exists = chatPrefs.shortcutChatIds.includes(cId);
            updateChatPrefs((prev) => ({
              ...prev,
              shortcutChatIds: exists
                ? prev.shortcutChatIds.filter((id) => id !== cId)
                : [cId, ...prev.shortcutChatIds.filter((id) => id !== cId)],
            }));
            exitChatSelection();
            showToast(
              exists
                ? 'Atalho removido dos atalhos rápidos.'
                : 'Atalho adicionado ao topo das conversas!'
            );
          }}
          onNotify={showToast}
          onClose={() => setShortcutModalTarget(null)}
        />
      )}

      {/* Senha para Trancar / Destrancar conversas */}
      {lockPinModal && (
        <ChatLockPinModal
          mode={lockPinModal.mode}
          targetLabel={lockPinModal.targetLabel}
          onSubmitPin={async (pin) => {
            if (lockPinModal.mode === 'create_and_lock') {
              const hash = await hashChatLockPin(pin);
              updateChatPrefs((prev) => ({
                ...prev,
                lockPinHash: hash,
                lockedChatIds: Array.from(
                  new Set([...prev.lockedChatIds, ...lockPinModal.chatIds])
                ),
                archivedChatIds: prev.archivedChatIds.filter(
                  (id) => !lockPinModal.chatIds.includes(id)
                ),
              }));
              if (
                selectedPeer &&
                lockPinModal.chatIds.includes(
                  getDeterministicChatId(profile.uid, selectedPeer.uid)
                )
              ) {
                setSelectedPeer(null);
              }
              if (selectedGroupId && lockPinModal.chatIds.includes(selectedGroupId)) {
                setSelectedGroupId(null);
              }
              setLockPinModal(null);
              exitChatSelection();
              showToast('Senha criada e conversa trancada!');
              return { ok: true };
            }

            const valid = await verifyChatLockPin(pin, chatPrefs.lockPinHash || '');
            if (!valid) {
              return { ok: false, error: 'Senha incorreta. Tente novamente.' };
            }

            if (lockPinModal.mode === 'verify_to_remove') {
              updateChatPrefs((prev) => ({
                ...prev,
                lockedChatIds: prev.lockedChatIds.filter(
                  (id) => !lockPinModal.chatIds.includes(id)
                ),
              }));
              setLockPinModal(null);
              exitChatSelection();
              showToast('Conversa destrancada.');
              return { ok: true };
            }

            const cb = lockPinModal.onAfterUnlock;
            setLockPinModal(null);
            cb?.();
            return { ok: true };
          }}
          onClose={() => setLockPinModal(null)}
        />
      )}

      {/* Adicionar à lista */}
      {addToListTarget && (
        <AddToListModal
          targetChatIds={addToListTarget.chatIds}
          targetTitle={addToListTarget.title}
          lists={chatPrefs.customLists}
          onToggleChatInList={(listId, chatIds) => {
            updateChatPrefs((prev) => ({
              ...prev,
              customLists: prev.customLists.map((l) => {
                if (l.id !== listId) return l;
                const allIn = chatIds.every((id) => l.chatIds.includes(id));
                const nextSet = new Set(l.chatIds);
                if (allIn) {
                  for (const id of chatIds) nextSet.delete(id);
                } else {
                  for (const id of chatIds) nextSet.add(id);
                }
                return { ...l, chatIds: Array.from(nextSet) };
              }),
            }));
          }}
          onCreateListAndAdd={(name, chatIds) => {
            const newId = `lst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            updateChatPrefs((prev) => ({
              ...prev,
              customLists: [
                ...prev.customLists,
                {
                  id: newId,
                  name,
                  chatIds: Array.from(new Set(chatIds)),
                  createdAtMs: Date.now(),
                },
              ],
            }));
            showToast(`Lista "${name}" criada!`);
          }}
          onDeleteList={(listId) => {
            updateChatPrefs((prev) => ({
              ...prev,
              customLists: prev.customLists.filter((l) => l.id !== listId),
            }));
            if (chatListFilter === `list:${listId}`) {
              setChatListFilter('all');
            }
            showToast('Lista removida.');
          }}
          onClose={() => {
            setAddToListTarget(null);
            exitChatSelection();
          }}
        />
      )}

      {/* Confirmação de Limpar conversa / Apagar conversa / Bloquear */}
      {chatConfirmModal && (
        <ChatActionConfirmModal
          kind={chatConfirmModal.kind}
          count={
            chatConfirmModal.kind === 'block' || chatConfirmModal.kind === 'unblock'
              ? chatConfirmModal.peerUids.length
              : chatConfirmModal.chatIds.length
          }
          targetName={chatConfirmModal.targetName}
          onConfirm={async (opts) => {
            const modal = chatConfirmModal;
            setChatConfirmModal(null);
            if (modal.kind === 'clear' || modal.kind === 'delete_chat') {
              await handleExecuteClearOrDeleteChats(
                modal.kind,
                modal.chatIds,
                opts?.deleteLocalMedia !== false
              );
            } else {
              handleExecuteBlockToggle(modal.peerUids, modal.kind);
            }
          }}
          onClose={() => setChatConfirmModal(null)}
        />
      )}

      {/* Central de Ajuda e Suporte */}
      <HelpCenterModal
        open={helpModalOpen}
        onClose={() => setHelpModalOpen(false)}
        profile={profile}
        orders={effectiveOrders}
        tickets={supportTickets}
        deliveryReports={deliveryReports}
        adminTickets={adminTickets}
        commercialBans={commercialBans}
        isSupportAdmin={isSupportAdmin}
        initialContext={helpModalContext}
        onSubmitTicket={async ({ reason, orderId, orderCode, description }) => {
          const res = await createSupportTicket({
            userId: profile.uid,
            userName: profile.name,
            userVirtualLine: profile.virtualLine || profile.phone,
            userRole: profile.commercialMode,
            reason,
            orderId,
            orderCode,
            description,
          });
          showToast(
            `Chamado ${res.ticketCode} aberto! Nossa equipe analisará em breve.`
          );
          return res;
        }}
        onResolveTicket={async (ticketId) => {
          await resolveSupportTicket(ticketId, profile.uid);
          showToast('Chamado marcado como resolvido.');
        }}
        onAdminUpdateReportStatus={
          isSupportAdmin
            ? async ({ reportId, status, resolutionNote }) => {
                await updateDeliveryReportStatus({
                  reportId,
                  status,
                  adminUid: profile.uid,
                  resolutionNote,
                });
                showToast(`Ocorrência atualizada para "${status}".`);
              }
            : undefined
        }
        onAdminBanCommercial={
          isSupportAdmin
            ? async ({ targetUid, targetName, reason, reportId, ticketId, orderCode }) => {
                await banUserCommercialRoles({
                  targetUid,
                  targetName,
                  reason,
                  adminUid: profile.uid,
                  reportId,
                  ticketId,
                  orderCode,
                });
                showToast(
                  `Modos comerciais de ${targetName} suspensos (uso pessoal preservado).`
                );
              }
            : undefined
        }
        onAdminLiftCommercialBan={
          isSupportAdmin
            ? async ({ targetUid, liftNote, reportId, ticketId }) => {
                await liftCommercialBan({
                  targetUid,
                  adminUid: profile.uid,
                  liftNote,
                  reportId,
                  ticketId,
                });
                showToast('Modos Anuncie e Comissão liberados e reativados.');
              }
            : undefined
        }
        onOpenOfficialSupportChat={handleOpenOfficialSupportChat}
      />

      {/* Modais de Grupos ChatFi (Criação, Convites com Aceite Obrigatório, Dados/Participantes/Aviso e Sair) */}
      <CreateGroupModal
        open={showCreateGroupModal}
        onClose={() => setShowCreateGroupModal(false)}
        myUid={profile.uid}
        myName={profile.name}
        myAvatarColor={profile.avatarBg}
        contacts={contacts}
        directoryUsers={effectiveDirectoryUsers}
        blockedUids={chatPrefs.blockedUids}
        onGroupCreated={(groupId, inviteCount) => {
          openGroupDirect(groupId);
          showToast(
            inviteCount > 0
              ? `Grupo criado! ${inviteCount} ${
                  inviteCount === 1 ? 'convite pendente enviado' : 'convites pendentes enviados'
                }.`
              : 'Grupo criado!'
          );
        }}
        onNotify={showToast}
      />

      <GroupInvitesModal
        open={showGroupInvitesModal}
        onClose={() => setShowGroupInvitesModal(false)}
        myUid={profile.uid}
        myName={profile.name}
        myAvatarColor={profile.avatarBg}
        pendingInvites={pendingGroupInvites}
        sentInvites={sentGroupInvites}
        onAcceptedGroup={(groupId) => openGroupDirect(groupId)}
        onNotify={showToast}
      />

      <GroupInfoModal
        open={showGroupInfoModal}
        onClose={() => setShowGroupInfoModal(false)}
        group={activeGroup}
        members={activeGroupMembers}
        myUid={profile.uid}
        myName={profile.name}
        isMuted={Boolean(activeGroup && chatPrefs.mutedChatIds.includes(activeGroup.groupId))}
        onToggleMute={() => {
          if (!activeGroup) return;
          toggleIdsInPrefList('mutedChatIds', [activeGroup.groupId], {
            added: 'Notificações do grupo silenciadas.',
            removed: 'Notificações do grupo reativadas.',
          });
        }}
        contacts={contacts}
        directoryUsers={effectiveDirectoryUsers}
        blockedUids={chatPrefs.blockedUids}
        onLeftGroup={(groupId) => {
          if (selectedGroupId === groupId) setSelectedGroupId(null);
        }}
        onDeletedGroup={(groupId) => {
          if (selectedGroupId === groupId) setSelectedGroupId(null);
          setDeleteGroupConfirmTarget(null);
          setLeaveGroupConfirmTarget(null);
          void getLocalMediaByChat(groupId)
            .then((mediaItems) => {
              if (mediaItems.length > 0) {
                return deleteLocalMediaItems(mediaItems.map((m) => m.messageId));
              }
              return 0;
            })
            .catch(() => {});
        }}
        onNotify={showToast}
      />

      {leaveGroupConfirmTarget && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-sm rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
            <div className="flex items-center gap-2.5 text-rose-700">
              <LogOut className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-bold text-slate-900">Sair do grupo</h3>
            </div>
            <p className="mt-2.5 text-sm text-slate-600">
              Tem certeza que deseja sair de <strong>{leaveGroupConfirmTarget.name}</strong>? Você só poderá retornar mediante novo convite aceito.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={leavingGroupBusy}
                onClick={() => setLeaveGroupConfirmTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={leavingGroupBusy}
                onClick={async () => {
                  const target = leaveGroupConfirmTarget;
                  if (!target || leavingGroupBusy) return;
                  setLeavingGroupBusy(true);
                  try {
                    await leaveGroup({ group: target, myUid: profile.uid });
                    setLeaveGroupConfirmTarget(null);
                    setShowGroupInfoModal(false);
                    if (selectedGroupId === target.groupId) {
                      setSelectedGroupId(null);
                    }
                    showToast(`Você saiu do grupo "${target.name}".`);
                  } catch {
                    showToast('Não foi possível sair do grupo agora.');
                  } finally {
                    setLeavingGroupBusy(false);
                  }
                }}
                className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {leavingGroupBusy ? 'Saindo...' : 'Sair do grupo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteGroupConfirmTarget && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-sm rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
            <div className="flex items-center gap-2.5 text-red-700">
              <Trash2 className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-bold text-slate-900">Excluir grupo para todos</h3>
            </div>
            <p className="mt-2.5 text-sm text-slate-600">
              Tem certeza que deseja excluir permanentemente o grupo{' '}
              <strong>{deleteGroupConfirmTarget.name}</strong>? Todas as mensagens, enquetes e
              participantes serão removidos e esta ação não pode ser desfeita.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingGroupBusy}
                onClick={() => setDeleteGroupConfirmTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingGroupBusy}
                onClick={async () => {
                  const target = deleteGroupConfirmTarget;
                  if (!target || deletingGroupBusy) return;
                  setDeletingGroupBusy(true);
                  try {
                    await deleteChatGroup({ group: target, myUid: profile.uid });
                    setDeleteGroupConfirmTarget(null);
                    setShowGroupInfoModal(false);
                    if (selectedGroupId === target.groupId) {
                      setSelectedGroupId(null);
                    }
                    const mediaItems = await getLocalMediaByChat(target.groupId).catch(() => []);
                    if (mediaItems.length > 0) {
                      await deleteLocalMediaItems(mediaItems.map((m) => m.messageId)).catch(() => {});
                    }
                    showToast(`Grupo "${target.name}" excluído permanentemente.`);
                  } catch (err) {
                    showToast(
                      formatUserFacingFirestoreError(err, 'Não foi possível excluir o grupo agora.')
                    );
                  } finally {
                    setDeletingGroupBusy(false);
                  }
                }}
                className="min-h-[44px] rounded-xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {deletingGroupBusy ? 'Excluindo...' : 'Excluir grupo'}
              </button>
            </div>
          </div>
        </div>
      )}
      <OrderDetailsModal
        order={
          inspectedOrderId
            ? (ordersById.get(inspectedOrderId) ?? adminOrdersById.get(inspectedOrderId) ?? null)
            : null
        }
        myUid={profile?.uid || ''}
        resellerSavedAddress={
          resellerShippingProfile?.address || profile?.deliveryAddress || ''
        }
        resellerSavedVolumeNote={
          resellerShippingProfile?.volumeNote || profile?.resellerVolumeNote || ''
        }
        onClose={() => setInspectedOrderId(null)}
        onPayOrder={(order) => handlePayOrderInChat(order)}
        onRefreshPaymentStatus={handleRefreshOrderPaymentInChat}
        onConfirmDelivered={handleConfirmOrderDeliveredInChat}
        onRateOrder={handleOpenOrderReviewModal}
        existingReviewStars={
          inspectedOrderId ? (buyerReviewedStarsByOrderId.get(inspectedOrderId) ?? null) : null
        }
        onSubmitFactoryDeliveryDetails={handleSubmitOrderFactoryDeliveryInChat}
        onSubmitShippingReceipt={handleSubmitOrderReceiptInChat}
        isAdmin={isSupportAdmin}
        commercialBans={commercialBans}
        onOpenChatWithUser={(target) => {
          const matchedAdmin = adminUsers.find((u) => u.uid === target.uid);
          const matchedDir = directoryUsers.find((u) => u.uid === target.uid);
          const mappedRole: 'normal' | 'reseller' | 'manufacturer' =
            (matchedAdmin?.commercialMode || target.commercialMode) === 'manufacturer'
              ? 'manufacturer'
              : (matchedAdmin?.commercialMode || target.commercialMode) === 'reseller'
                ? 'reseller'
                : 'normal';
          const resolvedName = matchedAdmin?.name || matchedDir?.displayName || target.name;
          if (target.prefillDraft?.text) {
            setChatPrefilledDraft({
              id: `ord_chat_${Date.now()}_${target.uid}`,
              peerUid: target.uid,
              ...target.prefillDraft,
            });
          }
          void openChatWithPeer({
            uid: target.uid,
            name: resolvedName,
            initials: matchedAdmin?.initials || getInitials(resolvedName),
            avatarBg: matchedAdmin?.avatarBg || matchedDir?.avatarColor || '#0E7A34',
            avatarUrl: matchedAdmin?.avatarUrl || matchedDir?.avatarUrl,
            phone: matchedAdmin?.phone || matchedAdmin?.virtualLine || matchedDir?.virtualLine || '',
            virtualLine: matchedAdmin?.virtualLine || matchedDir?.virtualLine,
            hasStorefront: Boolean(matchedAdmin?.hasStorefront || matchedDir?.hasStorefront),
            storefrontName: matchedAdmin?.storefrontName || matchedDir?.storefrontName,
            role: mappedRole,
            ratingAverage: matchedAdmin?.ratingAverage ?? matchedDir?.ratingAverage,
            ratingCount: matchedAdmin?.ratingCount ?? matchedDir?.ratingCount,
          });
        }}
        onBanUserCommercial={
          isSupportAdmin && profile?.uid
            ? async (params) => {
                await banUserCommercialRoles({
                  ...params,
                  adminUid: profile.uid,
                });
                showToast(
                  `${params.targetName} bloqueado (conta, CPF, telefone e número virtual) para não fazer negócios com ninguém no ChatFi. Nenhuma vitrine foi apagada.`
                );
              }
            : undefined
        }
        onLiftCommercialBan={
          isSupportAdmin && profile?.uid
            ? async (params) => {
                await liftCommercialBan({
                  ...params,
                  adminUid: profile.uid,
                });
                showToast('Bloqueio para negócios removido com sucesso.');
              }
            : undefined
        }
      />
      <StarReviewModal
        target={chatReviewTarget}
        onClose={() => setChatReviewTarget(null)}
        onSubmitReview={handleSubmitCommercialReview}
      />
      <AsaasChargeModal
        isOpen={Boolean(chatOrderModalCharge)}
        data={chatOrderModalCharge}
        onClose={() => setChatOrderModalCharge(null)}
        onCopySuccess={(msg) => showToast(msg)}
        onRetryGenerate={async ({ orderId, paymentMethod, installments, cpfCnpj }) => {
          const target =
            ordersById.get(orderId) ||
            effectiveOrders.find((o) => o.id === orderId);
          if (!target) {
            const msg = 'Pedido não encontrado para gerar pagamento. Reabra o pedido e tente novamente.';
            setChatOrderModalCharge((prev) =>
              prev && prev.orderId === orderId
                ? { ...prev, isLoading: false, errorMessage: msg }
                : prev
            );
            showToast(msg);
            return;
          }
          await handlePayOrderInChat(target, {
            paymentMethod,
            installments,
            cpfCnpj,
            forceRegenerate: true,
          });
        }}
        onVerifyStatus={async (orderId: string) => {
          const target = ordersById.get(orderId);
          if (!target) return null;
          const res = await handleSyncAsaasOrderStatus(target);
          if (res?.found) {
            setChatOrderModalCharge((prev) =>
              prev && prev.orderId === orderId
                ? {
                    ...prev,
                    asaasStatus: res.asaasStatus || prev.asaasStatus,
                    invoiceUrl: res.invoiceUrl || prev.invoiceUrl,
                    pixCopyPaste: res.pixCopyPaste || prev.pixCopyPaste,
                    pixQrCode: res.pixQrCode || prev.pixQrCode,
                  }
                : prev
            );
          }
          return res;
        }}
      />
    </div>
  );
}
