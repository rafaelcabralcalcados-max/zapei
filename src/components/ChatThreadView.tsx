import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  BarChart3,
  Bell,
  BellOff,
  Camera,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eraser,
  Eye,
  FileText,
  Film,
  Forward,
  Image as ImageIcon,
  Link2,
  ListPlus,
  Loader2,
  Lock,
  LockOpen,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Mic,
  MoreVertical,
  Navigation,
  Pause,
  Phone,
  Pin,
  Play,
  Plus,
  Printer,
  Radio,
  Receipt,
  RefreshCw,
  Reply,
  Search,
  Send,
  Share2,
  Star,
  Sticker,
  Store,
  Trash2,
  User as UserIcon,
  UserPlus,
  Users,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ChatGroup,
  ChatMessage,
  GroupMember,
  GroupPoll,
  GroupPollVote,
  MixedOrder,
} from '../types/zapei';
import { getDeterministicChatId } from '../lib/firebase';
import {
  formatBytesPtBr,
  getLocalMedia,
  getLocalMediaObjectUrlsForChat,
  subscribeLocalMediaChanges,
} from '../lib/localMediaCache';
import {
  detectAudioMimeFromBlob,
  isLocalOnlyVideoMarker,
  MAX_MEDIA_BYTES,
  MAX_VIDEO_RELAY_BYTES,
  type MediaResolveResult,
  parseLocalVideoSizeBytes,
  receiveAndDeliverTransitMedia,
} from '../lib/mediaTransitService';
import {
  type MediaAutoDownloadMode,
  readMediaDownloadMode,
  subscribeMediaDownloadMode,
} from '../lib/mediaDownloadPrefs';
import {
  dataUrlToBlob,
  extractVideoDurationLabel,
  shareRealZapeiInvite,
} from '../lib/phoneUtils';
import {
  classifySharedFile,
  extractAudioDurationLabel,
  normalizeSharedAudioMimeType,
} from '../lib/shareTargetInbox';
import {
  getContactPresenceDisplay,
  type PresenceSnapshot,
} from '../lib/presenceUtils';
import { unlockCallAudio } from '../lib/webrtcService';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';
import type { ChatActivityKind } from '../lib/realtimeClient';
import {
  formatLocationMessageText,
  formatReferencePointMessageText,
  getLocationReplySnippet,
  parseLocationMessage,
  type ParsedSharedLocation,
  type SharedLocationPayload,
} from '../lib/locationMessage';
import {
  buildContactTelHref,
  downloadContactVcard,
  formatContactMessageText,
  getContactInitials,
  getContactReplySnippet,
  parseContactMessage,
  type SharedContactPayload,
} from '../lib/contactMessage';
import {
  computeBlobFingerprint,
  listSavedStickers,
  markSavedStickerUsed,
  removeSavedSticker,
  renderStarterStickerBlob,
  saveStickerFromBlob,
  subscribeSavedStickers,
  type SavedStickerRecord,
  type StarterStickerDef,
} from '../lib/stickerCollection';
import type { AvatarPreviewTarget } from './AvatarLightboxModal';
import { ContactShareModal, type SavedChatFiContactOption } from './ContactShareModal';
import { LocationPickerModal, LocationViewerModal } from './LocationPickerModal';
import { PdfViewerCanvas, renderPdfToPrintHtml } from './PdfViewerCanvas';
import { StarRatingBadge } from './StarRatingBadge';
import { StickerPickerDrawer } from './StickerPickerDrawer';
import { CreateGroupPollModal, GroupPollCard } from './GroupPollCard';
import { ChatOrderFlowCard } from './ChatOrderFlowCard';
import { subscribePollVotes } from '../lib/groupService';

const LazyStickerCreatorModal = React.lazy(() =>
  import('./StickerCreatorModal').then((m) => ({ default: m.StickerCreatorModal }))
);

const PT_BR_WEEKDAYS = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

function getLocalDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatMessageShortDate(ms: number): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatMessageClockTime(ms: number | undefined, fallback?: string): string {
  const cleanFallback = (fallback || '').trim();
  if (/^\d{1,2}:\d{2}$/.test(cleanFallback)) {
    return cleanFallback;
  }
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return cleanFallback || 'Agora';
}

function formatChatDaySeparatorLabel(ms: number, nowMs: number): string {
  const msgDate = new Date(ms);
  const nowDate = new Date(nowMs);
  const msgMidnight = new Date(
    msgDate.getFullYear(),
    msgDate.getMonth(),
    msgDate.getDate()
  ).getTime();
  const todayMidnight = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const diffDays = Math.round((todayMidnight - msgMidnight) / 86_400_000);

  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  if (diffDays >= 2 && diffDays < 7) {
    return PT_BR_WEEKDAYS[msgDate.getDay()];
  }
  return formatMessageShortDate(ms);
}

export interface ActiveChatPeer {
  uid: string;
  name: string;
  initials: string;
  avatarBg: string;
  avatarUrl?: string;
  phone?: string;
  virtualLine?: string;
  role: 'normal' | 'reseller' | 'manufacturer';
  hasStorefront: boolean;
  storefrontName?: string;
  deliveryPolicyLabel?: string;
  ratingAverage?: number;
  ratingCount?: number;
}

export interface ForwardTarget {
  uid: string;
  name: string;
  initials: string;
  avatarBg: string;
  avatarUrl?: string;
  subtitle?: string;
}

export interface GroupThreadContext {
  group: ChatGroup;
  members: GroupMember[];
  pollsById: Record<string, GroupPoll>;
  isAdmin: boolean;
  onOpenGroupInfo: () => void;
  onCreatePoll: (params: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) => Promise<void>;
  onLeaveGroup?: () => void;
  onDeleteGroup?: () => void;
}

interface ChatThreadViewProps {
  myUid: string;
  myName: string;
  myAvatarUrl?: string;
  myInitials?: string;
  myAvatarBg?: string;
  peer: ActiveChatPeer;
  peerPresence?: PresenceSnapshot | null;
  peerActivity?: ChatActivityKind | null;
  onLocalActivityChange?: (activity: ChatActivityKind) => void;
  messages: ChatMessage[];
  forwardTargets?: ForwardTarget[];
  isOffline?: boolean;
  pendingCount?: number;
  onBack?: () => void;
  onSendText: (text: string) => Promise<void>;
  onSendAudio: (blob: Blob, durationLabel: string, caption?: string) => Promise<void>;
  onSendImage: (blob: Blob, caption: string) => Promise<void>;
  onSendVideo: (blob: Blob, durationLabel: string, caption: string) => Promise<void>;
  onSendPdf?: (blob: Blob, fileName: string) => Promise<void>;
  isLoadingInitialMessages?: boolean;
  hasOlderMessages?: boolean;
  loadingOlderMessages?: boolean;
  onLoadOlderMessages?: () => Promise<void> | void;
  onForwardMessage?: (target: ForwardTarget, msg: ChatMessage) => Promise<void>;
  onDeleteMessagesForMe?: (messageIds: string[]) => Promise<void> | void;
  onDeleteMessagesForAll?: (messages: ChatMessage[]) => Promise<void> | void;
  onNotify?: (message: string) => void;
  onStartCall: (type: 'audio' | 'video') => void;
  onOpenStorefront: () => void;
  onInspectOrder: (orderId?: string) => void;
  ordersById?: Map<string, MixedOrder>;
  ordersSynced?: boolean;
  deletedOrderIds?: Set<string>;
  onEnsureOrderLoaded?: (orderId: string) => void;
  onConfirmOrderInChat?: (order: MixedOrder) => Promise<void>;
  onPayOrderInChat?: (order: MixedOrder) => Promise<void>;
  onRefreshOrderPaymentInChat?: (order: MixedOrder) => Promise<void>;
  onSubmitOrderDeliveryInChat?: (
    order: MixedOrder,
    payload: { deliveryAddress: string; volumeMarkingNote: string }
  ) => Promise<void>;
  onSubmitOrderFactoryDeliveryInChat?: (
    order: MixedOrder,
    payload: {
      mode: 'reseller_address' | 'customer_address';
      factoryDeliveryAddress?: string;
      factoryVolumeMarkingNote?: string;
      saveAsResellerDefault?: boolean;
    }
  ) => Promise<void>;
  resellerSavedAddress?: string;
  resellerSavedVolumeNote?: string;
  onSubmitOrderReceiptInChat?: (
    order: MixedOrder,
    payload: { receiptNote: string; receiptUrl: string; leg?: 'factory' | 'customer' }
  ) => Promise<void>;
  onConfirmOrderDeliveredInChat?: (order: MixedOrder) => Promise<void>;
  onRateOrderInChat?: (order: MixedOrder) => void;
  reviewedOrderStarsByOrderId?: Map<string, number>;
  onPreviewAvatar?: (target: AvatarPreviewTarget) => void;
  prefilledDraft?: {
    id: string;
    text: string;
    basePrefix?: string;
    orderCode?: string;
    participantLabel?: string;
    quickReasons?: string[];
  } | null;
  onConsumePrefilledDraft?: (draftId: string) => void;
  isPeerBlocked?: boolean;
  isChatMuted?: boolean;
  isChatFavorite?: boolean;
  isChatLocked?: boolean;
  hasShortcut?: boolean;
  onShowContact?: () => void;
  onAddShortcut?: () => void;
  onToggleLockChat?: () => void;
  onToggleFavoriteChat?: () => void;
  onOpenAddToList?: () => void;
  onToggleMuteChat?: () => void;
  onClearChat?: () => void;
  onToggleBlockPeer?: () => void;
  savedContacts?: SavedChatFiContactOption[];
  onSaveSharedContact?: (contact: SharedContactPayload) => Promise<{ matched?: boolean } | void>;
  onStartChatWithSharedContact?: (contact: SharedContactPayload) => Promise<void> | void;
  groupInfo?: GroupThreadContext;
}

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isMobileCaptureDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    isIOSDevice() ||
    /Android|Mobile|Silk|Kindle|BlackBerry|Opera Mini|IEMobile/i.test(navigator.userAgent)
  );
}

function isPdfMessage(
  msg: Pick<ChatMessage, 'type' | 'mediaMimeType' | 'mediaUrl' | 'text'>,
  resolvedMimeType?: string
): boolean {
  const mime = (resolvedMimeType || msg.mediaMimeType || '').toLowerCase();
  if (mime === 'application/pdf' || mime.endsWith('/pdf')) return true;
  const url = (msg.mediaUrl || '').toLowerCase();
  if (url.startsWith('data:application/pdf') || /\.pdf(\?|$)/i.test(url)) return true;
  if (msg.type === 'image' && /\.pdf$/i.test((msg.text || '').trim())) return true;
  return false;
}

function isGenericFileMessage(
  msg: Pick<ChatMessage, 'type' | 'mediaMimeType' | 'mediaUrl' | 'text'>,
  resolvedMimeType?: string
): boolean {
  if (msg.type !== 'image' || isPdfMessage(msg, resolvedMimeType)) return false;
  const mime = (resolvedMimeType || msg.mediaMimeType || '').toLowerCase();
  if (
    mime &&
    !mime.startsWith('image/') &&
    !mime.startsWith('video/') &&
    !mime.startsWith('audio/')
  ) {
    return true;
  }
  const textName = (msg.text || '').trim().toLowerCase();
  return /\.(docx?|xlsx?|pptx?|txt|csv|zip|rar|7z|xml|json|odt|ods)$/i.test(textName);
}

function isStickerMessage(msg: Pick<ChatMessage, 'type' | 'text'>): boolean {
  if (msg.type !== 'image') return false;
  const raw = msg.text || '';
  if (raw.startsWith('» ')) {
    const firstBreak = raw.indexOf('\n');
    if (firstBreak !== -1) {
      return raw.slice(firstBreak + 1).trim() === 'Figurinha';
    }
  }
  return raw.trim() === 'Figurinha';
}

function getExtensionFromMime(mime: string, fallback: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('pdf')) return 'pdf';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.startsWith('video/mp4')) return 'mp4';
  if (lower.startsWith('video/quicktime')) return 'mov';
  if (lower.startsWith('video/webm')) return 'webm';
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  return fallback;
}

async function mediaUrlToBlobAndFile(
  mediaUrl: string,
  baseName: string,
  fallbackExt: string
): Promise<{ blob: Blob; file: File; filename: string }> {
  const defaultMime =
    fallbackExt === 'pdf'
      ? 'application/pdf'
      : fallbackExt === 'jpg'
        ? 'image/jpeg'
        : fallbackExt === 'mp4'
          ? 'video/mp4'
          : 'audio/webm';
  let blob: Blob;
  if (mediaUrl.startsWith('data:')) {
    const commaIdx = mediaUrl.indexOf(',');
    const header = mediaUrl.slice(0, commaIdx);
    const dataPart = mediaUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/);
    const mime = mimeMatch ? mimeMatch[1] : defaultMime;
    const binary = atob(dataPart);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    blob = new Blob([bytes], { type: mime });
  } else {
    const res = await fetch(mediaUrl);
    blob = await res.blob();
  }

  const ext = getExtensionFromMime(blob.type || '', fallbackExt);
  const safeBase = baseName
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 32) || 'chatfi-midia';
  const filename = `${safeBase}-${Date.now().toString().slice(-5)}.${ext}`;
  const file = new File([blob], filename, {
    type: blob.type || defaultMime,
  });
  return { blob, file, filename };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}

async function copyTextFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

interface ParsedQuotedText {
  quoteSender: string;
  quoteSnippet: string;
  body: string;
}

function parseQuotedMessage(text: string): ParsedQuotedText | null {
  if (!text.startsWith('» ')) return null;
  const firstBreak = text.indexOf('\n');
  if (firstBreak === -1) return null;
  const headerLine = text.slice(2, firstBreak).trim();
  const body = text.slice(firstBreak + 1);
  if (!body.trim()) return null;
  const colonIdx = headerLine.indexOf(':');
  if (colonIdx === -1) {
    return { quoteSender: 'Mensagem', quoteSnippet: headerLine, body };
  }
  return {
    quoteSender: headerLine.slice(0, colonIdx).trim() || 'Mensagem',
    quoteSnippet: headerLine.slice(colonIdx + 1).trim(),
    body,
  };
}

function getReplySnippet(msg: ChatMessage): string {
  const parsed = parseQuotedMessage(msg.text || '');
  const cleanBody = (parsed ? parsed.body : msg.text || '').trim();
  if (isPdfMessage(msg)) {
    return `📄 ${cleanBody || 'Documento.pdf'}`.slice(0, 72);
  }
  if (isGenericFileMessage(msg)) {
    return `📎 ${cleanBody || 'Arquivo'}`.slice(0, 72);
  }
  if (msg.type === 'image') {
    if (isStickerMessage(msg)) return '💟 Figurinha';
    const cleanCaption = cleanBody && cleanBody !== 'Foto' ? ` — ${cleanBody}` : '';
    return `📷 Foto${cleanCaption}`.slice(0, 72);
  }
  if (msg.type === 'video') {
    const cleanCaption =
      cleanBody && cleanBody !== 'Vídeo' && !cleanBody.startsWith('Vídeo (')
        ? ` — ${cleanBody}`
        : '';
    return `🎬 Vídeo${cleanCaption}`.slice(0, 72);
  }
  if (msg.type === 'audio') {
    return `🎤 Mensagem de voz (${msg.audioDuration || '0:00'})`;
  }
  if (msg.type === 'order_card') {
    return `📦 Pedido ${msg.orderCode || ''}`.trim();
  }
  const parsedLoc = parseLocationMessage(cleanBody);
  if (parsedLoc) {
    return getLocationReplySnippet(parsedLoc);
  }
  const parsedContact = parseContactMessage(cleanBody);
  if (parsedContact) {
    return getContactReplySnippet(parsedContact);
  }
  return cleanBody.replace(/\s+/g, ' ').trim().slice(0, 72);
}

function formatAudioSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function parseAudioDurationLabel(label?: string): number {
  if (!label) return 0;
  const parts = label.trim().split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

const WAVEFORM_BARS = [
  28, 46, 62, 42, 74, 58, 36, 68, 84, 52, 40, 76, 90, 64,
  44, 72, 56, 82, 48, 66, 38, 70, 54, 60, 42, 50, 34, 44,
];

let activeChatAudioElement: HTMLMediaElement | null = null;
let activeChatAudioToken = 0;
const registeredAudioStoppers = new Map<string, () => void>();

function stopAllChatMediaExcept(
  keepEl: HTMLMediaElement | null,
  keepBubbleKey?: string
): number {
  activeChatAudioToken += 1;
  activeChatAudioElement = keepEl;

  registeredAudioStoppers.forEach((stopFn, key) => {
    if (key !== keepBubbleKey) {
      try {
        stopFn();
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  if (typeof document !== 'undefined') {
    const mediaEls = document.querySelectorAll<HTMLMediaElement>(
      'audio[data-chatfi-voice="1"], video[data-chatfi-media="1"]'
    );
    mediaEls.forEach((mediaEl) => {
      if (mediaEl !== keepEl && !mediaEl.paused) {
        try {
          mediaEl.pause();
        } catch {
          // Ignore pause errors
        }
      }
    });
  }

  return activeChatAudioToken;
}

const LISTENED_AUDIO_STORAGE_PREFIX = 'chatfi_listened_audios_v1_';
const MAX_LISTENED_AUDIO_RECORDS = 1500;

function readListenedAudioIds(uid: string): Set<string> {
  if (!uid || typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(`${LISTENED_AUDIO_STORAGE_PREFIX}${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0));
    }
  } catch {
    // Ignore storage read errors
  }
  return new Set();
}

function persistListenedAudioIds(uid: string, ids: Set<string>): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    const arr = Array.from(ids);
    const trimmed =
      arr.length > MAX_LISTENED_AUDIO_RECORDS
        ? arr.slice(arr.length - MAX_LISTENED_AUDIO_RECORDS)
        : arr;
    window.localStorage.setItem(
      `${LISTENED_AUDIO_STORAGE_PREFIX}${uid}`,
      JSON.stringify(trimmed)
    );
  } catch {
    // Ignore quota / storage errors
  }
}

const RealAudioBubble: React.FC<{
  mediaUrl?: string;
  duration?: string;
  isMine: boolean;
  isListened?: boolean;
  isPlaying: boolean;
  currentSec: number;
  measuredDurationSec?: number;
  speed: 1 | 1.5 | 2;
  senderName: string;
  senderAvatarUrl?: string;
  senderInitials?: string;
  senderAvatarBg?: string;
  onTogglePlay: () => void;
  onSeek: (nextSec: number, isDraggingNow: boolean) => void;
  onCycleSpeed: () => void;
}> = ({
  mediaUrl,
  duration,
  isMine,
  isListened = false,
  isPlaying,
  currentSec,
  measuredDurationSec,
  speed,
  senderName,
  senderAvatarUrl,
  senderInitials,
  senderAvatarBg,
  onTogglePlay,
  onSeek,
  onCycleSpeed,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  const fallbackSec = useMemo(() => parseAudioDurationLabel(duration), [duration]);
  const effectiveDuration =
    measuredDurationSec && Number.isFinite(measuredDurationSec) && measuredDurationSec > 0
      ? measuredDurationSec
      : fallbackSec;
  const progressRatio =
    effectiveDuration > 0
      ? Math.max(0, Math.min(1, currentSec / effectiveDuration))
      : 0;
  const progressPct = progressRatio * 100;

  const seekToClientX = (clientX: number, isDraggingNow: boolean) => {
    const track = trackRef.current;
    if (!track || effectiveDuration <= 0) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextSec = ratio * effectiveDuration;
    onSeek(nextSec, isDraggingNow);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!mediaUrl) return;
    e.preventDefault();
    draggingRef.current = true;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore unsupported capture
    }
    seekToClientX(e.clientX, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekToClientX(e.clientX, true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekToClientX(e.clientX, false);
    draggingRef.current = false;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!mediaUrl || effectiveDuration <= 0) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 3 : -3;
      const next = Math.max(0, Math.min(effectiveDuration, currentSec + delta));
      onSeek(next, false);
    }
  };

  const displayTimeLabel =
    isPlaying || currentSec > 0 || dragging
      ? `${formatAudioSeconds(currentSec)} / ${
          effectiveDuration > 0 ? formatAudioSeconds(effectiveDuration) : duration || '0:00'
        }`
      : effectiveDuration > 0
        ? formatAudioSeconds(effectiveDuration)
        : duration || '0:00';

  return (
    <div className="flex w-full min-w-0 max-w-full items-center gap-2 py-0.5 select-none">
      {/* Prominent sender avatar photo (always visible on mobile & PC) + mic badge */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onTogglePlay();
        }}
        disabled={!mediaUrl}
        className={`relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-xs transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
          isMine
            ? isListened
              ? 'ring-2 ring-sky-200/85'
              : 'ring-2 ring-white/45'
            : isListened
              ? 'ring-2 ring-[#0284C7]'
              : 'ring-2 ring-[#0E7A34]/75'
        }`}
        title={isPlaying ? 'Pausar áudio' : 'Reproduzir áudio'}
        aria-label={isPlaying ? 'Pausar áudio' : 'Reproduzir áudio'}
      >
        {senderAvatarUrl ? (
          <img
            src={senderAvatarUrl}
            alt={senderName}
            className="h-full w-full rounded-full object-cover"
          />
        ) : (
          <span
            className="flex h-full w-full items-center justify-center rounded-full text-xs font-bold text-white"
            style={{
              backgroundColor:
                senderAvatarBg || (isListened ? '#0284C7' : '#0E7A34'),
            }}
          >
            {senderInitials || senderName.slice(0, 2).toUpperCase()}
          </span>
        )}
        <span
          aria-hidden="true"
          className={`absolute -bottom-0.5 -right-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full text-white ring-2 ${
            isMine
              ? isListened
                ? 'bg-[#0284C7] ring-[#0B632A]'
                : 'bg-[#16A34A] ring-[#0B632A]'
              : isListened
                ? 'bg-[#0284C7] ring-sky-50'
                : 'bg-[#0E7A34] ring-white'
          }`}
        >
          <Mic className="h-2.5 w-2.5" />
        </span>
      </button>

      {/* Crisp Play / Pause control right beside the person's photo */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onTogglePlay();
        }}
        disabled={!mediaUrl}
        className={`flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-xs transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
          isMine
            ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
            : isListened
              ? 'bg-[#0284C7] text-white hover:bg-[#0369A1]'
              : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
        }`}
        title={isPlaying ? 'Pausar áudio' : 'Reproduzir áudio'}
        aria-label={isPlaying ? 'Pausar áudio' : 'Reproduzir áudio'}
      >
        {isPlaying ? (
          <Pause className="h-3.5 w-3.5 fill-current" />
        ) : (
          <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div
          ref={trackRef}
          role="slider"
          aria-label="Progresso do áudio"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressPct)}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleKeyDown}
          className="relative flex h-8 cursor-pointer touch-none items-center"
        >
          {/* Smooth waveform bars synced directly to playback ratio */}
          <div className="flex h-6 w-full items-center justify-between gap-[2px]">
            {WAVEFORM_BARS.map((heightPct, idx) => {
              const barThreshold = (idx + 0.5) / WAVEFORM_BARS.length;
              const isFilled = progressRatio >= barThreshold;
              return (
                <span
                  key={idx}
                  className={`block flex-1 rounded-full transition-colors ${
                    isFilled
                      ? isMine
                        ? isListened
                          ? 'bg-sky-200'
                          : 'bg-white'
                        : isListened
                          ? 'bg-[#0284C7]'
                          : 'bg-[#0E7A34]'
                      : isMine
                        ? isListened
                          ? 'bg-sky-200/35'
                          : 'bg-white/30'
                        : isListened
                          ? 'bg-sky-200'
                          : 'bg-slate-300/90'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              );
            })}
          </div>
          {/* Draggable scrubber thumb */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-xs transition-colors ${
              dragging ? 'scale-110' : ''
            } ${
              isMine
                ? isListened
                  ? 'bg-sky-300 ring-2 ring-[#0B632A]'
                  : 'bg-white ring-2 ring-[#0E7A34]'
                : isListened
                  ? 'bg-[#0284C7] ring-2 ring-white'
                  : 'bg-[#0E7A34] ring-2 ring-white'
            }`}
            style={{ left: `${progressPct}%` }}
          />
        </div>
        <div className="flex items-center justify-between gap-1.5 text-[11px] opacity-95">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`font-mono tabular-nums ${
                !isMine && isListened ? 'text-sky-900 font-semibold' : ''
              }`}
            >
              {displayTimeLabel}
            </span>
            {isListened ? (
              <span
                className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${
                  isMine ? 'text-sky-200' : 'text-[#0284C7]'
                }`}
              >
                <CheckCheck className="h-3 w-3 shrink-0" />
                <span>Visto</span>
              </span>
            ) : !isMine ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#0E7A34]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#0E7A34]" aria-hidden="true" />
                <span>Novo</span>
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCycleSpeed();
            }}
            className={`shrink-0 cursor-pointer rounded-full px-2 py-0.5 font-mono text-[10px] font-bold transition ${
              isMine
                ? 'bg-white/20 text-white hover:bg-white/30'
                : isListened
                  ? 'bg-sky-100 text-sky-800 hover:bg-sky-200'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
            title="Alterar velocidade do áudio"
          >
            {speed}x
          </button>
        </div>
      </div>
    </div>
  );
};

export const ChatThreadView: React.FC<ChatThreadViewProps> = ({
  myUid,
  myName,
  myAvatarUrl,
  myInitials,
  myAvatarBg,
  peer,
  peerPresence,
  peerActivity = null,
  onLocalActivityChange,
  messages,
  forwardTargets = [],
  isOffline = false,
  pendingCount = 0,
  onBack,
  onSendText,
  onSendAudio,
  onSendImage,
  onSendVideo,
  onSendPdf,
  isLoadingInitialMessages = false,
  hasOlderMessages = false,
  loadingOlderMessages = false,
  onLoadOlderMessages,
  onForwardMessage,
  onDeleteMessagesForMe,
  onDeleteMessagesForAll,
  onNotify,
  onStartCall,
  onOpenStorefront,
  onInspectOrder,
  ordersById,
  ordersSynced = false,
  deletedOrderIds,
  onEnsureOrderLoaded,
  onConfirmOrderInChat,
  onPayOrderInChat,
  onRefreshOrderPaymentInChat,
  onSubmitOrderDeliveryInChat,
  onSubmitOrderFactoryDeliveryInChat,
  resellerSavedAddress,
  resellerSavedVolumeNote,
  onSubmitOrderReceiptInChat,
  onConfirmOrderDeliveredInChat,
  onRateOrderInChat,
  reviewedOrderStarsByOrderId,
  onPreviewAvatar,
  prefilledDraft,
  onConsumePrefilledDraft,
  isPeerBlocked = false,
  isChatMuted = false,
  isChatFavorite = false,
  isChatLocked = false,
  hasShortcut = false,
  onShowContact,
  onAddShortcut,
  onToggleLockChat,
  onToggleFavoriteChat,
  onOpenAddToList,
  onToggleMuteChat,
  onClearChat,
  onToggleBlockPeer,
  savedContacts = [],
  onSaveSharedContact,
  onStartChatWithSharedContact,
  groupInfo,
}) => {
  const [draft, setDraft] = useState('');
  const [activeOrderPrefillBar, setActiveOrderPrefillBar] = useState<{
    id: string;
    basePrefix: string;
    orderCode: string;
    participantLabel?: string;
    quickReasons: string[];
    selectedReason: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingLocked, setRecordingLocked] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [micDragOffset, setMicDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showMicHoldHint, setShowMicHoldHint] = useState(false);
  const [isTypingActive, setIsTypingActive] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showCameraMenu, setShowCameraMenu] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [showStickerCreator, setShowStickerCreator] = useState(false);
  const [showCreatePollModal, setShowCreatePollModal] = useState(false);
  const [pollVotesById, setPollVotesById] = useState<Record<string, GroupPollVote[]>>({});
  const [pinnedNoticeExpanded, setPinnedNoticeExpanded] = useState(false);
  const [sendingSticker, setSendingSticker] = useState(false);
  const [savedStickers, setSavedStickers] = useState<SavedStickerRecord[]>([]);
  const [savingStickerMsgIds, setSavingStickerMsgIds] = useState<Record<string, boolean>>({});
  const [msgFingerprintById, setMsgFingerprintById] = useState<Record<string, string>>({});
  const msgFingerprintRequestedRef = useRef<Set<string>>(new Set());
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [showContactPicker, setShowContactPicker] = useState(false);
  const [savingContactMsgIds, setSavingContactMsgIds] = useState<Set<string>>(() => new Set());
  const [savedContactMsgIds, setSavedContactMsgIds] = useState<Set<string>>(() => new Set());
  const [viewingLocation, setViewingLocation] = useState<{
    location: ParsedSharedLocation;
    senderName: string;
  } | null>(null);
  const [liveVideoRecorderOpen, setLiveVideoRecorderOpen] = useState(false);
  const [videoRecording, setVideoRecording] = useState(false);
  const [videoRecordSeconds, setVideoRecordSeconds] = useState(0);
  const [videoFacingMode, setVideoFacingMode] = useState<'user' | 'environment'>('environment');
  const [nativeVideoCaptureActive, setNativeVideoCaptureActive] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [presenceNowMs, setPresenceNowMs] = useState<number>(() => Date.now());
  const appliedPrefillIdRef = useRef<string | null>(null);
  const [listenedAudioIds, setListenedAudioIds] = useState<Set<string>>(() =>
    readListenedAudioIds(myUid)
  );

  useEffect(() => {
    setListenedAudioIds(readListenedAudioIds(myUid));
  }, [myUid]);

  const handleMarkAudioListened = useCallback(
    (messageId: string) => {
      setListenedAudioIds((prev) => {
        if (prev.has(messageId)) return prev;
        const next = new Set(prev);
        next.add(messageId);
        persistListenedAudioIds(myUid, next);
        return next;
      });
    },
    [myUid]
  );

  useEffect(() => {
    if (!prefilledDraft || !prefilledDraft.text.trim()) return;
    if (appliedPrefillIdRef.current === prefilledDraft.id) return;
    appliedPrefillIdRef.current = prefilledDraft.id;
    setDraft(prefilledDraft.text);
    onConsumePrefilledDraft?.(prefilledDraft.id);
    if (
      prefilledDraft.basePrefix &&
      prefilledDraft.orderCode &&
      prefilledDraft.quickReasons &&
      prefilledDraft.quickReasons.length > 0
    ) {
      setActiveOrderPrefillBar({
        id: prefilledDraft.id,
        basePrefix: prefilledDraft.basePrefix,
        orderCode: prefilledDraft.orderCode,
        participantLabel: prefilledDraft.participantLabel,
        quickReasons: prefilledDraft.quickReasons,
        selectedReason: prefilledDraft.quickReasons[0] || '',
      });
    } else {
      setActiveOrderPrefillBar(null);
    }
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        const el = composerInputRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
        el.focus({ preventScroll: true });
        const len = el.value.length;
        try {
          el.setSelectionRange(len, len);
        } catch {
          // ignore on unsupported inputs
        }
      });
    }
  }, [prefilledDraft]);

  useEffect(() => {
    const refresh = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setPresenceNowMs(Date.now());
      }
    };
    const id = window.setInterval(refresh, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setPresenceNowMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const peerPresenceDisplay = useMemo(
    () =>
      getContactPresenceDisplay(peerPresence, {
        fallback: peer.hasStorefront
          ? peer.storefrontName || 'Vitrine comercial ativa'
          : peer.phone || 'Disponível',
        nowMs: presenceNowMs,
      }),
    [peerPresence, peer.hasStorefront, peer.storefrontName, peer.phone, presenceNowMs]
  );

  // WhatsApp-style local IndexedDB media map (instant zero-network playback + on-demand or auto download)
  const [mediaDownloadMode, setMediaDownloadMode] = useState<MediaAutoDownloadMode>(() =>
    readMediaDownloadMode()
  );
  useEffect(() => {
    return subscribeMediaDownloadMode(setMediaDownloadMode);
  }, []);
  const [resolvedMedia, setResolvedMedia] = useState<Record<string, MediaResolveResult>>({});
  const [localCacheTick, setLocalCacheTick] = useState(0);
  // On-demand video mount map: videos never allocate decoders or buffer frames until tapped by the user
  const [activatedVideoIds, setActivatedVideoIds] = useState<Record<string, boolean>>({});

  // WhatsApp-style media & message interaction states
  const [lightboxMsg, setLightboxMsg] = useState<ChatMessage | null>(null);
  const [pdfViewerMsg, setPdfViewerMsg] = useState<ChatMessage | null>(null);
  const [printingMsgId, setPrintingMsgId] = useState<string | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<{
    blob: Blob;
    previewUrl: string;
    sizeBytes: number;
    caption: string;
  } | null>(null);
  const [pendingVideo, setPendingVideo] = useState<{
    blob: Blob;
    previewUrl: string;
    durationLabel: string;
    sizeBytes: number;
    caption: string;
  } | null>(null);
  type PendingBatchMediaItem = {
    id: string;
    kind: 'image' | 'video' | 'pdf' | 'audio';
    file: File | Blob;
    previewUrl: string;
    sizeBytes: number;
    name: string;
    caption: string;
    durationLabel: string;
  };
  const MAX_BATCH_MEDIA_FILES = 100;
  const [pendingMediaBatch, setPendingMediaBatch] = useState<PendingBatchMediaItem[]>([]);
  const [activeBatchIndex, setActiveBatchIndex] = useState(0);
  const [batchUploadProgress, setBatchUploadProgress] = useState<{
    total: number;
    completed: number;
    failed: number;
  } | null>(null);
  const batchUploadCancelledRef = useRef(false);
  const pendingBatchUrlsRef = useRef<Set<string>>(new Set());
  const batchAddMoreInputRef = useRef<HTMLInputElement | null>(null);
  const [replyingTo, setReplyingTo] = useState<{
    messageId: string;
    senderName: string;
    snippet: string;
  } | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const swipeStateRef = useRef<{
    msgId: string;
    startX: number;
    startY: number;
    dragging: boolean;
    cancelled: boolean;
    offsetX: number;
  } | null>(null);
  const [swipingMsg, setSwipingMsg] = useState<{ msgId: string; offsetX: number } | null>(null);
  const [actionSheetMsg, setActionSheetMsg] = useState<ChatMessage | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(() => new Set());
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    messages: ChatMessage[];
    allowForAll: boolean;
  } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardingUid, setForwardingUid] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartMsRef = useRef<number>(0);
  const isStoppingRecordingRef = useRef<boolean>(false);
  const selectedMimeTypeRef = useRef<string>('audio/webm');
  const cachedBestAudioMimeRef = useRef<string | null>(null);
  const recordSessionIdRef = useRef<number>(0);
  const recordingRef = useRef<boolean>(false);
  const recordingLockedRef = useRef<boolean>(false);
  const pendingMicReleaseActionRef = useRef<'none' | 'send' | 'cancel'>('none');
  const micPressStartMsRef = useRef<number>(0);
  const micPointerCleanupRef = useRef<(() => void) | null>(null);
  const micHintTimerRef = useRef<number | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const onLocalActivityChangeRef = useRef(onLocalActivityChange);
  onLocalActivityChangeRef.current = onLocalActivityChange;
  const liveVideoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const liveVideoStreamRef = useRef<MediaStream | null>(null);
  const liveVideoRecorderRef = useRef<MediaRecorder | null>(null);
  const liveVideoChunksRef = useRef<Blob[]>([]);
  const liveVideoTimerRef = useRef<number | null>(null);
  const liveVideoStartMsRef = useRef<number>(0);
  const liveVideoCancelledRef = useRef<boolean>(false);
  const liveVideoMimeRef = useRef<string>('video/webm');
  const nativeVideoCameraRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const activePrintCleanupRef = useRef<(() => void) | null>(null);
  const chatOpenedAtRef = useRef<number>(Date.now());
  const userScrolledUpRef = useRef<boolean>(false);
  const hasInitialPositionedRef = useRef<boolean>(false);
  const showScrollToBottomRef = useRef<boolean>(false);
  const lastChatKeyRef = useRef<string | null>(null);
  const prevMsgSnapshotRef = useRef<{
    count: number;
    firstId: string | null;
    lastId: string | null;
    scrollHeight: number;
  }>({ count: 0, firstId: null, lastId: null, scrollHeight: 0 });
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [pendingNewMessagesCount, setPendingNewMessagesCount] = useState(0);
  const [initialPositioned, setInitialPositioned] = useState(false);

  const activeChatId = useMemo(
    () => (groupInfo ? groupInfo.group.groupId : getDeterministicChatId(myUid, peer.uid)),
    [groupInfo, myUid, peer.uid]
  );

  const groupPollIdsKey = useMemo(() => {
    if (!groupInfo) return '';
    return Object.keys(groupInfo.pollsById).sort().join(',');
  }, [groupInfo]);

  useEffect(() => {
    if (!groupInfo || !groupPollIdsKey) {
      setPollVotesById({});
      return undefined;
    }
    const pollIds = groupPollIdsKey.split(',').filter(Boolean);
    const unsubs = pollIds.map((pollId) =>
      subscribePollVotes(groupInfo.group.groupId, pollId, (votes) => {
        setPollVotesById((prev) => ({ ...prev, [pollId]: votes }));
      })
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [groupInfo?.group.groupId, groupPollIdsKey]);

  const [optimisticAudios, setOptimisticAudios] = useState<ChatMessage[]>([]);

  const doesRealMessageMatchOptimistic = useCallback(
    (real: ChatMessage, opt: ChatMessage): boolean => {
      if (real.senderId !== myUid || real.type !== opt.type) return false;
      const optMs = opt.createdAtMs || 0;
      const realMs = real.createdAtMs || 0;
      const deltaMs = realMs - optMs;
      if (deltaMs < -10_000 || deltaMs > 90_000) return false;
      if (opt.mediaSizeBytes && real.mediaSizeBytes && real.mediaSizeBytes === opt.mediaSizeBytes) {
        return true;
      }
      if (opt.type === 'audio') {
        if (opt.audioDuration && real.audioDuration === opt.audioDuration) return true;
        if ((opt.text || '').trim() && (real.text || '').trim() === (opt.text || '').trim()) {
          return true;
        }
        // Any outgoing audio from myUid created right after this optimistic audio replaces it
        if (deltaMs >= -2_000 && deltaMs <= 20_000) return true;
      }
      if (opt.type === 'video' && opt.videoDuration && real.videoDuration === opt.videoDuration) {
        return true;
      }
      if ((opt.text || '').trim() && (real.text || '').trim() === (opt.text || '').trim()) {
        return true;
      }
      return false;
    },
    [myUid]
  );

  const unmatchedOptimisticAudios = useMemo(() => {
    if (optimisticAudios.length === 0) return [];
    const matchedRealIds = new Set<string>();
    return optimisticAudios.filter((opt) => {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const real = messages[i];
        if (matchedRealIds.has(real.id)) continue;
        if (doesRealMessageMatchOptimistic(real, opt)) {
          matchedRealIds.add(real.id);
          return false;
        }
      }
      return true;
    });
  }, [messages, optimisticAudios, doesRealMessageMatchOptimistic]);

  useEffect(() => {
    if (optimisticAudios.length === 0) return;
    if (unmatchedOptimisticAudios.length === optimisticAudios.length) return;
    const keepIds = new Set(unmatchedOptimisticAudios.map((m) => m.id));
    setOptimisticAudios((prev) => prev.filter((m) => keepIds.has(m.id)));
  }, [optimisticAudios.length, unmatchedOptimisticAudios]);

  const renderedMessages = useMemo(() => {
    const combined =
      unmatchedOptimisticAudios.length === 0
        ? messages
        : [...messages, ...unmatchedOptimisticAudios];
    // Keep the LATEST card for each orderId so whenever a real milestone update arrives,
    // the live order card reappears cleanly at the bottom without duplicating older copies.
    const latestOrderCardMsgIdByOrderId = new Map<string, string>();
    for (const msg of combined) {
      if (msg.type === 'order_card' && msg.orderId && !msg.deletedForAll) {
        latestOrderCardMsgIdByOrderId.set(msg.orderId, msg.id);
      }
    }
    return combined.filter((msg) => {
      if (msg.type === 'order_card' && msg.orderId && !msg.deletedForAll) {
        return latestOrderCardMsgIdByOrderId.get(msg.orderId) === msg.id;
      }
      return true;
    });
  }, [messages, unmatchedOptimisticAudios]);

  const notify = (text: string) => {
    if (onNotify) {
      onNotify(text);
    }
  };

  const clearTypingIndicator = useCallback(() => {
    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    setIsTypingActive(false);
  }, []);

  const markTypingIndicator = useCallback(() => {
    setIsTypingActive(true);
    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = window.setTimeout(() => {
      typingTimeoutRef.current = null;
      setIsTypingActive(false);
    }, 3200);
  }, []);

  const localActivityState: ChatActivityKind = useMemo(() => {
    if (isPeerBlocked) return 'idle';
    if (recording) return 'recording_audio';
    if (videoRecording || nativeVideoCaptureActive) return 'recording_video';
    if (isTypingActive && draft.trim().length > 0) return 'typing';
    return 'idle';
  }, [isPeerBlocked, recording, videoRecording, nativeVideoCaptureActive, isTypingActive, draft]);

  // Reset typing & composer menus when switching conversations
  useEffect(() => {
    clearTypingIndicator();
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setShowStickerPicker(false);
    setShowStickerCreator(false);
    setNativeVideoCaptureActive(false);
  }, [peer.uid, clearTypingIndicator]);

  // Broadcast live typing / recording audio / recording video status to current peer
  useEffect(() => {
    const emit = onLocalActivityChangeRef.current;
    if (!emit) return undefined;
    emit(localActivityState);

    if (localActivityState === 'idle') {
      return () => {
        onLocalActivityChangeRef.current?.('idle');
      };
    }

    const keepaliveMs = localActivityState === 'typing' ? 2500 : 15000;
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      onLocalActivityChangeRef.current?.(localActivityState);
    }, keepaliveMs);

    return () => {
      window.clearInterval(intervalId);
      onLocalActivityChangeRef.current?.('idle');
    };
  }, [localActivityState, peer.uid]);

  // Clear native video camera activity if user returns without picking a file
  useEffect(() => {
    if (!nativeVideoCaptureActive) return undefined;
    const handleFocusBack = () => {
      window.setTimeout(() => {
        setNativeVideoCaptureActive(false);
      }, 650);
    };
    window.addEventListener('focus', handleFocusBack);
    return () => window.removeEventListener('focus', handleFocusBack);
  }, [nativeVideoCaptureActive]);

  const setShowScrollBtnIfChanged = useCallback((next: boolean) => {
    if (showScrollToBottomRef.current === next) return;
    showScrollToBottomRef.current = next;
    setShowScrollToBottom(next);
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const container = messagesContainerRef.current;
      userScrolledUpRef.current = false;
      setShowScrollBtnIfChanged(false);
      setPendingNewMessagesCount(0);
      if (!container) return;
      const targetTop = Math.max(0, container.scrollHeight - container.clientHeight);
      if (behavior === 'auto') {
        container.scrollTop = targetTop;
      } else {
        container.scrollTo({
          top: targetTop,
          behavior: 'smooth',
        });
      }
      prevMsgSnapshotRef.current.scrollHeight = container.scrollHeight;
    },
    [setShowScrollBtnIfChanged]
  );

  const triggerLoadOlderMessages = useCallback(() => {
    if (!hasOlderMessages || loadingOlderMessages || !onLoadOlderMessages) return;
    const container = messagesContainerRef.current;
    if (container) {
      prevMsgSnapshotRef.current.scrollHeight = container.scrollHeight;
    }
    void onLoadOlderMessages();
  }, [hasOlderMessages, loadingOlderMessages, onLoadOlderMessages]);

  // Strictly read-only scroll observer: NEVER mutates scrollTop and NEVER calls setState unless
  // crossing the threshold, keeping momentum scrolling 100% smooth and jitter-free.
  const handleMessagesScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    prevMsgSnapshotRef.current.scrollHeight = el.scrollHeight;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom <= 32) {
      userScrolledUpRef.current = false;
      if (showScrollToBottomRef.current) {
        setShowScrollBtnIfChanged(false);
        setPendingNewMessagesCount(0);
      }
    } else if (distanceFromBottom > 60) {
      userScrolledUpRef.current = true;
      setShowScrollBtnIfChanged(true);
    }
  }, [setShowScrollBtnIfChanged]);

  // Safety fallback so initial fade-in never stays hidden on slow networks
  useEffect(() => {
    if (initialPositioned) return undefined;
    const timer = window.setTimeout(() => {
      const container = messagesContainerRef.current;
      if (container && !userScrolledUpRef.current && !hasInitialPositionedRef.current) {
        container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
        prevMsgSnapshotRef.current.scrollHeight = container.scrollHeight;
      }
      hasInitialPositionedRef.current = true;
      setInitialPositioned(true);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [initialPositioned, activeChatId]);

  // Clean synchronous layout positioning:
  // 1) On entering a conversation, snaps directly to the latest message BEFORE first paint.
  // 2) When older messages prepend at top, keeps the visible messages locked in place.
  // 3) When user scrolls up, NEVER fights or pulls them back down.
  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    const count = renderedMessages.length;
    const firstMsgId = count > 0 ? renderedMessages[0].id : null;
    const lastMsg = count > 0 ? renderedMessages[count - 1] : null;
    const lastMsgId = lastMsg ? lastMsg.id : null;
    const chatChanged = lastChatKeyRef.current !== activeChatId;

    if (chatChanged) {
      lastChatKeyRef.current = activeChatId;
      chatOpenedAtRef.current = Date.now();
      userScrolledUpRef.current = false;
      setShowScrollBtnIfChanged(false);
      setPendingNewMessagesCount(0);

      if (count > 0) {
        if (container) {
          container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
        }
        hasInitialPositionedRef.current = true;
        setInitialPositioned(true);
      } else if (!isLoadingInitialMessages) {
        hasInitialPositionedRef.current = false;
        setInitialPositioned(true);
      } else {
        hasInitialPositionedRef.current = false;
        setInitialPositioned(false);
      }

      prevMsgSnapshotRef.current = {
        count,
        firstId: firstMsgId,
        lastId: lastMsgId,
        scrollHeight: container ? container.scrollHeight : 0,
      };
      return undefined;
    }

    const prev = prevMsgSnapshotRef.current;

    // First non-empty batch after initial load: position ONCE synchronously before paint
    if (!hasInitialPositionedRef.current && count > 0) {
      if (container && !userScrolledUpRef.current) {
        container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
      }
      hasInitialPositionedRef.current = true;
      setInitialPositioned(true);
      prevMsgSnapshotRef.current = {
        count,
        firstId: firstMsgId,
        lastId: lastMsgId,
        scrollHeight: container ? container.scrollHeight : 0,
      };
      return undefined;
    }

    if (!isLoadingInitialMessages && !initialPositioned) {
      setInitialPositioned(true);
    }

    if (!container) {
      prevMsgSnapshotRef.current = {
        count,
        firstId: firstMsgId,
        lastId: lastMsgId,
        scrollHeight: 0,
      };
      return undefined;
    }

    // Older messages prepended at top (either via button OR async IndexedDB hydration)
    const olderPrepended =
      count > prev.count &&
      lastMsgId !== null &&
      lastMsgId === prev.lastId &&
      prev.firstId !== null &&
      firstMsgId !== null &&
      firstMsgId !== prev.firstId;

    if (olderPrepended) {
      if (!userScrolledUpRef.current) {
        container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
      } else {
        const heightDelta = container.scrollHeight - prev.scrollHeight;
        if (heightDelta > 0) {
          container.scrollTop = container.scrollTop + heightDelta;
        }
      }
      prevMsgSnapshotRef.current = {
        count,
        firstId: firstMsgId,
        lastId: lastMsgId,
        scrollHeight: container.scrollHeight,
      };
      return undefined;
    }

    const isNewBottomMessage =
      prev.lastId !== null && lastMsgId !== null && lastMsgId !== prev.lastId;

    prevMsgSnapshotRef.current = {
      count,
      firstId: firstMsgId,
      lastId: lastMsgId,
      scrollHeight: container.scrollHeight,
    };

    if (!isNewBottomMessage) {
      return undefined;
    }

    const sentByMeNow =
      Boolean(lastMsg && lastMsg.senderId === myUid) &&
      (lastMsg?.createdAtMs || 0) >= chatOpenedAtRef.current - 5000;

    if (sentByMeNow) {
      scrollToBottom('smooth');
      return undefined;
    }

    if (!userScrolledUpRef.current) {
      if (Date.now() - chatOpenedAtRef.current < 1500) {
        container.scrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
      } else {
        scrollToBottom('smooth');
      }
      return undefined;
    }

    // User is reading older messages: never scroll away; only increment unread badge
    const addedMessages =
      count > prev.count ? renderedMessages.slice(prev.count) : lastMsg ? [lastMsg] : [];
    const incomingAddedCount = addedMessages.filter((m) => m.senderId !== myUid).length;
    if (incomingAddedCount > 0) {
      setPendingNewMessagesCount((n) => n + incomingAddedCount);
    }
    setShowScrollBtnIfChanged(true);
    return undefined;
  }, [
    renderedMessages,
    activeChatId,
    isLoadingInitialMessages,
    initialPositioned,
    myUid,
    scrollToBottom,
    setShowScrollBtnIfChanged,
  ]);

  useEffect(() => {
    setReplyingTo(null);
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setShowStickerPicker(false);
    setShowStickerCreator(false);
    setShowLocationPicker(false);
    setShowContactPicker(false);
    setViewingLocation(null);
    setActionSheetMsg(null);
    setSelectionMode(false);
    setSelectedMsgIds(new Set());
    setDeleteConfirmTarget(null);
    setOptimisticAudios([]);
    setActivatedVideoIds({});
  }, [peer.uid]);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedMsgIds(new Set());
  }, []);

  const enterSelectionMode = useCallback((initialMsgId?: string) => {
    setActionSheetMsg(null);
    setSelectionMode(true);
    setSelectedMsgIds(initialMsgId ? new Set([initialMsgId]) : new Set());
  }, []);

  const toggleSelectMessage = useCallback((messageId: string) => {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  }, []);

  const openDeleteConfirmForMessages = useCallback(
    (targetMsgs: ChatMessage[]) => {
      if (targetMsgs.length === 0) return;
      const allowForAll =
        Boolean(onDeleteMessagesForAll) &&
        targetMsgs.every(
          (m) => (m.senderId === myUid || Boolean(groupInfo?.isAdmin)) && !m.deletedForAll
        );
      setActionSheetMsg(null);
      setDeleteConfirmTarget({ messages: targetMsgs, allowForAll });
    },
    [groupInfo?.isAdmin, myUid, onDeleteMessagesForAll]
  );

  const handleConfirmDeleteForMe = async () => {
    if (!deleteConfirmTarget || !onDeleteMessagesForMe || deletingBusy) return;
    setDeletingBusy(true);
    try {
      const ids = deleteConfirmTarget.messages.map((m) => m.id);
      await onDeleteMessagesForMe(ids);
      setDeleteConfirmTarget(null);
      if (selectionMode) exitSelectionMode();
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleConfirmDeleteForAll = async () => {
    if (!deleteConfirmTarget || !onDeleteMessagesForAll || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await onDeleteMessagesForAll(deleteConfirmTarget.messages);
      setDeleteConfirmTarget(null);
      if (selectionMode) exitSelectionMode();
    } finally {
      setDeletingBusy(false);
    }
  };

  // React immediately if user deletes media in Settings -> Armazenamento e Dados
  useEffect(() => {
    return subscribeLocalMediaChanges(() => {
      setLocalCacheTick((t) => t + 1);
    });
  }, []);

  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;

  const mediaMessagesKey = useMemo(
    () =>
      messages
        .filter(
          (m) =>
            (m.type === 'image' || m.type === 'audio' || m.type === 'video') &&
            (!isPeerBlocked || m.senderId === myUid)
        )
        .map(
          (m) =>
            `${m.id}:${m.mediaUrl ? 1 : 0}:${m.mediaTransitPath ? 1 : 0}:${m.mediaDelivered ? 1 : 0}:${m.deletedForAll ? 1 : 0}`
        )
        .join('|'),
    [messages, isPeerBlocked, myUid]
  );

  // Preload all permanently stored IndexedDB media for this chat in ONE batched update
  // without wiping already-resolved statuses (prevents placeholder/media flip-flopping).
  useEffect(() => {
    let cancelled = false;
    void getLocalMediaObjectUrlsForChat(activeChatId).then((cachedMap) => {
      if (cancelled || cachedMap.size === 0) return;
      setResolvedMedia((prev) => {
        let changed = false;
        const next: Record<string, MediaResolveResult> = { ...prev };
        cachedMap.forEach((entry, msgId) => {
          const cur = prev[msgId];
          if (
            cur?.status !== 'ready' ||
            cur.url !== entry.url ||
            cur.sizeBytes !== entry.record.sizeBytes
          ) {
            next[msgId] = {
              status: 'ready',
              url: entry.url,
              sizeBytes: entry.record.sizeBytes,
              mimeType: entry.record.mimeType,
            };
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeChatId, localCacheTick]);

  // Resolve media according to user download setting in ONE batched state update per wave
  // (eliminates 20-30 back-to-back per-message re-renders on chat open).
  useEffect(() => {
    let cancelled = false;
    const mediaMessages = messagesRef.current.filter(
      (m) =>
        (m.type === 'image' || m.type === 'audio' || m.type === 'video') &&
        (!isPeerBlocked || m.senderId === myUid)
    );
    if (mediaMessages.length === 0) return undefined;

    if (mediaDownloadMode === 'auto') {
      setResolvedMedia((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const msg of mediaMessages) {
          const cur = prev[msg.id];
          if (cur?.status === 'ready' || cur?.status === 'downloading') continue;
          next[msg.id] = { status: 'downloading' };
          changed = true;
        }
        return changed ? next : prev;
      });
    }

    void Promise.all(
      mediaMessages.map(async (msg) => {
        const result = await receiveAndDeliverTransitMedia({
          msg,
          myUid,
          peerUid: peer.uid,
          peerName: peer.name,
          manualTrigger: false,
          autoDownloadMode: mediaDownloadMode,
        });
        return { msgId: msg.id, result };
      })
    ).then((entries) => {
      if (cancelled || entries.length === 0) return;
      setResolvedMedia((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const { msgId, result } of entries) {
          const cur = prev[msgId];
          if (cur?.status === 'downloading' && mediaDownloadMode === 'never') {
            continue;
          }
          if (
            mediaDownloadMode === 'never' &&
            (cur?.status === 'unavailable' || cur?.status === 'offline_waiting') &&
            result.status === 'awaiting_download'
          ) {
            continue;
          }
          if (
            cur?.status === result.status &&
            cur?.url === result.url &&
            cur?.sizeBytes === result.sizeBytes &&
            cur?.mimeType === result.mimeType
          ) {
            continue;
          }
          next[msgId] = result;
          changed = true;
        }
        return changed ? next : prev;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    mediaMessagesKey,
    myUid,
    peer.uid,
    peer.name,
    isOffline,
    localCacheTick,
    isPeerBlocked,
    mediaDownloadMode,
  ]);

  useEffect(() => {
    return () => {
      micPointerCleanupRef.current?.();
      micPointerCleanupRef.current = null;
      if (micHintTimerRef.current) {
        window.clearTimeout(micHintTimerRef.current);
        micHintTimerRef.current = null;
      }
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      batchUploadCancelledRef.current = true;
      pendingBatchUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke error
        }
      });
      pendingBatchUrlsRef.current.clear();
      activePrintCleanupRef.current?.();
      activePrintCleanupRef.current = null;
    };
  }, []);

  const getResolvedMediaUrl = (msg: ChatMessage): string | undefined => {
    const resolved = resolvedMedia[msg.id];
    if (resolved?.status === 'ready' && resolved.url) return resolved.url;
    if (
      msg.senderId === myUid &&
      msg.deliveryStatus === 'sending' &&
      msg.mediaUrl?.startsWith('blob:')
    ) {
      return msg.mediaUrl;
    }
    return undefined;
  };

  // Sync user's saved favorite stickers across conversations & tabs (100% local IndexedDB)
  useEffect(() => {
    let cancelled = false;
    const refreshStickers = () => {
      void listSavedStickers().then((rows) => {
        if (!cancelled) setSavedStickers(rows);
      });
    };
    refreshStickers();
    const unsubscribe = subscribeSavedStickers(refreshStickers);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const savedStickerFingerprints = useMemo(
    () => new Set(savedStickers.map((stk) => stk.fingerprint)),
    [savedStickers]
  );

  // Lazily fingerprint ready sticker bubbles so "Salva nos favoritos" badge stays accurate across conversations
  useEffect(() => {
    let cancelled = false;
    const readyStickers = renderedMessages.filter(
      (m) =>
        !m.deletedForAll &&
        isStickerMessage(m) &&
        Boolean(
          resolvedMedia[m.id]?.status === 'ready' ||
            (m.senderId === myUid && m.deliveryStatus === 'sending' && m.mediaUrl?.startsWith('blob:'))
        ) &&
        !msgFingerprintById[m.id] &&
        !msgFingerprintRequestedRef.current.has(m.id)
    );
    if (readyStickers.length === 0) return undefined;

    for (const msg of readyStickers) {
      msgFingerprintRequestedRef.current.add(msg.id);
      void (async () => {
        try {
          const cached = await getLocalMedia(msg.id);
          let blob: Blob | null = cached?.blob || null;
          if (!blob) {
            const url = resolvedMedia[msg.id]?.url || msg.mediaUrl;
            if (url?.startsWith('data:')) {
              blob = dataUrlToBlob(url);
            } else if (url) {
              const res = await fetch(url);
              blob = await res.blob();
            }
          }
          if (!blob || blob.size === 0 || cancelled) return;
          const fp = await computeBlobFingerprint(blob);
          if (cancelled) return;
          setMsgFingerprintById((prev) =>
            prev[msg.id] === fp ? prev : { ...prev, [msg.id]: fp }
          );
        } catch {
          msgFingerprintRequestedRef.current.delete(msg.id);
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [renderedMessages, resolvedMedia, msgFingerprintById, myUid]);

  const handleDownloadOnDemand = useCallback(
    async (
      msg: ChatMessage,
      onReadyAction?: 'play_video' | 'open_pdf' | 'open_image' | 'play_audio'
    ) => {
      const currentStatus = resolvedMedia[msg.id]?.status;
      if (currentStatus === 'downloading') return;
      if (onReadyAction === 'play_audio') {
        unlockCallAudio();
        try {
          const AudioCtxCtor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtxCtor) {
            if (!voiceFallbackCtxRef.current || voiceFallbackCtxRef.current.state === 'closed') {
              voiceFallbackCtxRef.current = new AudioCtxCtor();
            }
            if (voiceFallbackCtxRef.current.state === 'suspended') {
              void voiceFallbackCtxRef.current.resume().catch(() => {});
            }
          }
        } catch {
          // Non-fatal
        }
      }
      if (isOffline && !msg.mediaUrl?.startsWith('data:')) {
        setResolvedMedia((prev) => ({
          ...prev,
          [msg.id]: {
            status: 'offline_waiting',
            sizeBytes: msg.mediaSizeBytes,
            mimeType: msg.mediaMimeType,
          },
        }));
        notify('Sem sinal de internet para baixar este arquivo agora.');
        return;
      }

      setResolvedMedia((prev) => ({
        ...prev,
        [msg.id]: {
          status: 'downloading',
          sizeBytes: msg.mediaSizeBytes,
          mimeType: msg.mediaMimeType,
        },
      }));

      const result = await receiveAndDeliverTransitMedia({
        msg,
        myUid,
        peerUid: peer.uid,
        peerName: peer.name,
        manualTrigger: true,
        autoDownloadMode: mediaDownloadMode,
      });

      setResolvedMedia((prev) => ({
        ...prev,
        [msg.id]: result,
      }));

      if (result.status === 'ready' && result.url) {
        if (onReadyAction === 'play_video') {
          setActivatedVideoIds((prev) => ({ ...prev, [msg.id]: true }));
        } else if (onReadyAction === 'play_audio') {
          pendingAutoPlayRef.current = {
            messageId: msg.id,
            expiresAt: Date.now() + 8_000,
          };
        }
        return;
      }

      if (result.status === 'unavailable' || result.status === 'expired') {
        notify('Este arquivo não está mais disponível.');
      } else if (result.status === 'offline_waiting') {
        notify('Sem sinal de internet para baixar este arquivo agora.');
      } else if (result.status === 'local_only_large') {
        notify(
          `Vídeo acima de ${formatBytesPtBr(MAX_VIDEO_RELAY_BYTES)} permanece no aparelho de origem.`
        );
      } else if (result.status === 'error') {
        notify('Não foi possível baixar o arquivo agora. Tente novamente.');
      }
    },
    [isOffline, mediaDownloadMode, myUid, notify, peer.name, peer.uid, resolvedMedia]
  );

  // --- SHARED BLESSED VOICE AUDIO ENGINE + WEB AUDIO FALLBACK + SEQUENTIAL PLAYBACK ---
  // Reuses a single DOM-mounted <audio> element (keeps iOS Safari PWA autoplay alive) and
  // transparently falls back to Web Audio API (AudioContext.decodeAudioData) on Desktop/PC
  // whenever <audio> hits codec, MIME, iframe, or blob-container quirks.
  const sharedVoiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceFallbackCtxRef = useRef<AudioContext | null>(null);
  const webAudioActiveRef = useRef<{
    messageId: string;
    buffer: AudioBuffer;
    source: AudioBufferSourceNode;
    startedAtCtxTime: number;
    offsetSec: number;
    speed: 1 | 1.5 | 2;
    token: number;
  } | null>(null);
  const webAudioBufferCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const isSwitchingVoiceTrackRef = useRef(false);
  const voiceEngineKeyRef = useRef(
    `chat_voice_engine_${Math.random().toString(36).slice(2, 8)}`
  );
  const [activeVoiceId, setActiveVoiceId] = useState<string | null>(null);
  const [isVoicePlaying, setIsVoicePlaying] = useState(false);
  const [activeVoiceTimeSec, setActiveVoiceTimeSec] = useState(0);
  const [voiceSpeed, setVoiceSpeed] = useState<1 | 1.5 | 2>(1);
  const [voiceDurationsById, setVoiceDurationsById] = useState<Record<string, number>>({});
  const [voiceSavedPositions, setVoiceSavedPositions] = useState<Record<string, number>>({});

  const activeVoiceIdRef = useRef<string | null>(null);
  const voiceSpeedRef = useRef<1 | 1.5 | 2>(1);
  const voiceLoadedMsgIdRef = useRef<string | null>(null);
  const voicePositionsRef = useRef<Map<string, number>>(new Map());
  const voiceDraggingRef = useRef(false);
  const voicePlayTokenRef = useRef(0);
  const voiceRetriedOnceRef = useRef(false);
  const voiceStallTimerRef = useRef<number | null>(null);
  const voiceRetryTimerRef = useRef<number | null>(null);
  const voiceRetryCleanupRef = useRef<(() => void) | null>(null);
  const voicePendingSeekRef = useRef<number | null>(null);
  const pendingAutoPlayRef = useRef<{ messageId: string; expiresAt: number } | null>(null);

  const renderedMessagesRef = useRef<ChatMessage[]>(renderedMessages);
  renderedMessagesRef.current = renderedMessages;
  const resolvedMediaRef = useRef<Record<string, MediaResolveResult>>(resolvedMedia);
  resolvedMediaRef.current = resolvedMedia;
  const handleMarkAudioListenedRef = useRef(handleMarkAudioListened);
  handleMarkAudioListenedRef.current = handleMarkAudioListened;

  const ensureVoiceFallbackAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) return null;
      if (!voiceFallbackCtxRef.current || voiceFallbackCtxRef.current.state === 'closed') {
        voiceFallbackCtxRef.current = new AudioCtxCtor();
      }
      if (voiceFallbackCtxRef.current.state === 'suspended') {
        void voiceFallbackCtxRef.current.resume().catch(() => {});
      }
      return voiceFallbackCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const getWebAudioCurrentTime = useCallback((): number => {
    const active = webAudioActiveRef.current;
    const ctx = voiceFallbackCtxRef.current;
    if (!active || !ctx) return 0;
    const elapsed = Math.max(0, ctx.currentTime - active.startedAtCtxTime) * active.speed;
    return Math.min(active.buffer.duration, active.offsetSec + elapsed);
  }, []);

  const stopWebAudioPlayback = useCallback(
    (savePosition: boolean) => {
      const active = webAudioActiveRef.current;
      if (!active) return;
      webAudioActiveRef.current = null;
      if (savePosition) {
        const curSec = (() => {
          const ctx = voiceFallbackCtxRef.current;
          if (!ctx) return active.offsetSec;
          const elapsed = Math.max(0, ctx.currentTime - active.startedAtCtxTime) * active.speed;
          return Math.min(active.buffer.duration, active.offsetSec + elapsed);
        })();
        if (Number.isFinite(curSec) && curSec > 0 && curSec < active.buffer.duration - 0.08) {
          voicePositionsRef.current.set(active.messageId, curSec);
          setVoiceSavedPositions((prev) => ({ ...prev, [active.messageId]: curSec }));
        }
      }
      try {
        active.source.onended = null;
        active.source.stop();
        active.source.disconnect();
      } catch {
        // Ignore already-stopped source
      }
    },
    []
  );

  const resolveMediaUrlFromSnapshot = (
    msg: ChatMessage,
    mediaMap: Record<string, MediaResolveResult>
  ): string | undefined => {
    const resolved = mediaMap[msg.id];
    if (resolved?.status === 'ready' && resolved.url) return resolved.url;
    if (
      resolved?.status === 'deleted_locally' ||
      resolved?.status === 'expired' ||
      resolved?.status === 'local_only_large'
    ) {
      return undefined;
    }
    if (
      msg.mediaUrl &&
      (msg.mediaUrl.startsWith('data:') || msg.mediaUrl.startsWith('blob:'))
    ) {
      return msg.mediaUrl;
    }
    return undefined;
  };

  const clearVoiceTimers = useCallback(() => {
    if (voiceStallTimerRef.current !== null) {
      window.clearTimeout(voiceStallTimerRef.current);
      voiceStallTimerRef.current = null;
    }
    if (voiceRetryTimerRef.current !== null) {
      window.clearTimeout(voiceRetryTimerRef.current);
      voiceRetryTimerRef.current = null;
    }
    if (voiceRetryCleanupRef.current) {
      voiceRetryCleanupRef.current();
      voiceRetryCleanupRef.current = null;
    }
  }, []);

  const stopSharedVoicePlayback = useCallback(
    (resetActive = false) => {
      clearVoiceTimers();
      isSwitchingVoiceTrackRef.current = false;
      pendingAutoPlayRef.current = null;
      voicePendingSeekRef.current = null;
      voicePlayTokenRef.current = 0;
      stopWebAudioPlayback(!resetActive);
      const el = sharedVoiceAudioRef.current;
      const currentId = activeVoiceIdRef.current;
      if (el) {
        if (currentId && !resetActive && Number.isFinite(el.currentTime) && el.currentTime > 0) {
          voicePositionsRef.current.set(currentId, el.currentTime);
          setVoiceSavedPositions((prev) => ({ ...prev, [currentId]: el.currentTime }));
        }
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            // Ignore
          }
        }
        if (resetActive) {
          try {
            el.removeAttribute('src');
            el.load();
          } catch {
            // Ignore
          }
        }
      }
      setIsVoicePlaying(false);
      if (resetActive) {
        activeVoiceIdRef.current = null;
        voiceLoadedMsgIdRef.current = null;
        setActiveVoiceId(null);
        setActiveVoiceTimeSec(0);
      }
    },
    [clearVoiceTimers, stopWebAudioPlayback]
  );

  // Register shared voice engine in global exclusive media coordinator
  useEffect(() => {
    const key = voiceEngineKeyRef.current;
    registeredAudioStoppers.set(key, () => stopSharedVoicePlayback(false));
    return () => {
      registeredAudioStoppers.delete(key);
      const el = sharedVoiceAudioRef.current;
      stopSharedVoicePlayback(true);
      if (el && activeChatAudioElement === el) {
        activeChatAudioElement = null;
      }
      if (voiceFallbackCtxRef.current && voiceFallbackCtxRef.current.state !== 'closed') {
        void voiceFallbackCtxRef.current.close().catch(() => {});
        voiceFallbackCtxRef.current = null;
      }
    };
  }, [stopSharedVoicePlayback]);

  // Reset voice engine when switching chats
  useEffect(() => {
    stopSharedVoicePlayback(true);
    voicePositionsRef.current.clear();
    webAudioBufferCacheRef.current.clear();
    setVoiceSavedPositions({});
    setVoiceDurationsById({});
  }, [activeChatId, stopSharedVoicePlayback]);

  // Battery-efficient ~10fps progress loop while voice message is playing (supports both <audio> and Web Audio fallback)
  useEffect(() => {
    if (!isVoicePlaying) return undefined;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const id = activeVoiceIdRef.current;
      if (!id || voiceDraggingRef.current) return;

      const webActive = webAudioActiveRef.current;
      if (webActive && webActive.messageId === id) {
        const curSec = getWebAudioCurrentTime();
        const dur = webActive.buffer.duration;
        if (Number.isFinite(dur) && dur > 0) {
          setVoiceDurationsById((prev) => (prev[id] === dur ? prev : { ...prev, [id]: dur }));
        }
        setActiveVoiceTimeSec(curSec);
        voicePositionsRef.current.set(id, curSec);
        if (curSec > 0.15) {
          handleMarkAudioListenedRef.current(id);
        }
        return;
      }

      const el = sharedVoiceAudioRef.current;
      if (el) {
        if (Number.isFinite(el.duration) && el.duration > 0) {
          setVoiceDurationsById((prev) =>
            prev[id] === el.duration ? prev : { ...prev, [id]: el.duration }
          );
        }
        setActiveVoiceTimeSec(el.currentTime);
        voicePositionsRef.current.set(id, el.currentTime);
      }
    };
    tick();
    const timerId = window.setInterval(tick, 100);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [getWebAudioCurrentTime, isVoicePlaying]);

  const startVoiceMessagePlaybackRef = useRef<
    (
      messageId: string,
      srcUrl: string,
      options?: { fromStart?: boolean; autoScroll?: boolean }
    ) => void
  >(() => {});

  const handleVoiceTrackEnded = useCallback(
    (endedId: string | null) => {
      clearVoiceTimers();
      isSwitchingVoiceTrackRef.current = false;
      stopWebAudioPlayback(false);
      voicePlayTokenRef.current = 0;

      if (endedId) {
        handleMarkAudioListenedRef.current(endedId);
        voicePositionsRef.current.set(endedId, 0);
        setVoiceSavedPositions((prev) => ({ ...prev, [endedId]: 0 }));
      }

      // Check for the next sequential voice message from the same sender
      const currentMsgs = renderedMessagesRef.current;
      const endedIdx = endedId ? currentMsgs.findIndex((m) => m.id === endedId) : -1;
      let nextAudioMsg: ChatMessage | null = null;
      if (endedIdx !== -1) {
        const endedMsg = currentMsgs[endedIdx];
        for (let i = endedIdx + 1; i < currentMsgs.length; i += 1) {
          const candidate = currentMsgs[i];
          if (candidate.senderId !== endedMsg.senderId) break;
          if (candidate.type === 'audio') {
            nextAudioMsg = candidate;
            break;
          }
        }
      }

      if (nextAudioMsg) {
        const nextUrl = resolveMediaUrlFromSnapshot(nextAudioMsg, resolvedMediaRef.current);
        if (nextUrl) {
          startVoiceMessagePlaybackRef.current(nextAudioMsg.id, nextUrl, {
            fromStart: true,
            autoScroll: true,
          });
          return;
        }
        pendingAutoPlayRef.current = {
          messageId: nextAudioMsg.id,
          expiresAt: Date.now() + 10_000,
        };
      }

      setIsVoicePlaying(false);
      setActiveVoiceTimeSec(0);
      if (sharedVoiceAudioRef.current) {
        if (activeChatAudioElement === sharedVoiceAudioRef.current) {
          activeChatAudioElement = null;
        }
        try {
          sharedVoiceAudioRef.current.currentTime = 0;
        } catch {
          // Ignore
        }
      }
    },
    [clearVoiceTimers, stopWebAudioPlayback]
  );

  const playVoiceViaWebAudioFallback = useCallback(
    async (
      messageId: string,
      srcUrl: string,
      startSec: number,
      token: number
    ): Promise<boolean> => {
      if (token !== activeChatAudioToken || voicePlayTokenRef.current !== token) {
        return false;
      }
      const ctx = ensureVoiceFallbackAudioContext();
      if (!ctx) return false;
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }

        let audioBuffer = webAudioBufferCacheRef.current.get(messageId) || null;
        if (!audioBuffer) {
          let rawArrayBuffer: ArrayBuffer | null = null;
          const localRec = await getLocalMedia(messageId).catch(() => null);
          if (localRec?.blob && localRec.blob.size > 0) {
            rawArrayBuffer = await localRec.blob.arrayBuffer();
          } else if (srcUrl) {
            const res = await fetch(srcUrl);
            if (res.ok) {
              rawArrayBuffer = await res.arrayBuffer();
            }
          }
          if (!rawArrayBuffer || rawArrayBuffer.byteLength === 0) {
            return false;
          }
          if (token !== activeChatAudioToken || voicePlayTokenRef.current !== token) {
            return false;
          }
          audioBuffer = await ctx.decodeAudioData(rawArrayBuffer.slice(0));
          if (webAudioBufferCacheRef.current.size >= 12) {
            const oldestKey = webAudioBufferCacheRef.current.keys().next().value as string | undefined;
            if (oldestKey) webAudioBufferCacheRef.current.delete(oldestKey);
          }
          webAudioBufferCacheRef.current.set(messageId, audioBuffer);
        }

        if (token !== activeChatAudioToken || voicePlayTokenRef.current !== token) {
          return false;
        }

        // Silence native <audio> without resetting activeVoiceId
        const el = sharedVoiceAudioRef.current;
        if (el && !el.paused) {
          isSwitchingVoiceTrackRef.current = true;
          try {
            el.pause();
          } catch {
            // Ignore
          }
          isSwitchingVoiceTrackRef.current = false;
        }

        stopWebAudioPlayback(false);

        const safeOffset =
          Number.isFinite(startSec) && startSec > 0 && startSec < audioBuffer.duration - 0.08
            ? startSec
            : 0;
        const speed = voiceSpeedRef.current;
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.playbackRate.value = speed;
        source.connect(ctx.destination);

        const activeEntry = {
          messageId,
          buffer: audioBuffer,
          source,
          startedAtCtxTime: ctx.currentTime,
          offsetSec: safeOffset,
          speed,
          token,
        };
        webAudioActiveRef.current = activeEntry;

        source.onended = () => {
          if (webAudioActiveRef.current !== activeEntry) return;
          webAudioActiveRef.current = null;
          if (token !== activeChatAudioToken || voicePlayTokenRef.current !== token) return;
          handleVoiceTrackEnded(messageId);
        };

        source.start(0, safeOffset);

        setVoiceDurationsById((prev) =>
          prev[messageId] === audioBuffer.duration
            ? prev
            : { ...prev, [messageId]: audioBuffer.duration }
        );
        setActiveVoiceId(messageId);
        setActiveVoiceTimeSec(safeOffset);
        voicePositionsRef.current.set(messageId, safeOffset);
        setIsVoicePlaying(true);
        handleMarkAudioListenedRef.current(messageId);
        return true;
      } catch {
        return false;
      }
    },
    [ensureVoiceFallbackAudioContext, handleVoiceTrackEnded, stopWebAudioPlayback]
  );

  const reloadAndPlayVoiceOnce = useCallback(
    (el: HTMLAudioElement, resumeSec: number, token: number, fallbackUrl: string) => {
      if (voiceRetriedOnceRef.current) return;
      if (token !== activeChatAudioToken || activeChatAudioElement !== el) return;
      voiceRetriedOnceRef.current = true;
      clearVoiceTimers();

      const msgId = activeVoiceIdRef.current;
      if (!msgId) return;

      void (async () => {
        // 1) Try Web Audio API decodeAudioData first — bypasses all Desktop Chrome <audio> MIME/container quirks
        const webAudioOk = await playVoiceViaWebAudioFallback(msgId, fallbackUrl, resumeSec, token);
        if (webAudioOk) return;
        if (token !== activeChatAudioToken || voicePlayTokenRef.current !== token) return;

        // 2) Fallback: rebuild fresh sniffed Blob URL from IndexedDB and retry native <audio>
        try {
          const localRec = await getLocalMedia(msgId);
          if (localRec?.blob && localRec.blob.size > 0) {
            if (token !== activeChatAudioToken || activeChatAudioElement !== el) return;
            const sniffedMime = await detectAudioMimeFromBlob(localRec.blob, localRec.mimeType);
            const retypedBlob =
              localRec.blob.type === sniffedMime
                ? localRec.blob
                : new Blob([localRec.blob], { type: sniffedMime });
            const freshUrl = URL.createObjectURL(retypedBlob);
            setResolvedMedia((prev) => ({
              ...prev,
              [msgId]: {
                status: 'ready',
                url: freshUrl,
                sizeBytes: localRec.sizeBytes || retypedBlob.size,
                mimeType: sniffedMime,
              },
            }));
            isSwitchingVoiceTrackRef.current = true;
            el.src = freshUrl;
            el.muted = false;
            el.volume = 1;
            el.playbackRate = voiceSpeedRef.current;
            el.load();
            if (resumeSec > 0.05) {
              voicePendingSeekRef.current = resumeSec;
            }
            await el.play();
            isSwitchingVoiceTrackRef.current = false;
            setIsVoicePlaying(true);
            handleMarkAudioListenedRef.current(msgId);
            return;
          }
        } catch {
          isSwitchingVoiceTrackRef.current = false;
        }

        if (voicePlayTokenRef.current === token) {
          setIsVoicePlaying(false);
          notify('Não foi possível reproduzir este áudio neste navegador.');
        }
      })();
    },
    [clearVoiceTimers, notify, playVoiceViaWebAudioFallback]
  );

  const startVoiceMessagePlayback = useCallback(
    (
      messageId: string,
      srcUrl: string,
      options?: { fromStart?: boolean; autoScroll?: boolean }
    ) => {
      const el = sharedVoiceAudioRef.current;
      if (!el || !srcUrl) return;

      clearVoiceTimers();
      pendingAutoPlayRef.current = null;

      // Save previous message's pause timestamp when switching tracks
      const prevId = activeVoiceIdRef.current;
      if (webAudioActiveRef.current) {
        stopWebAudioPlayback(prevId !== messageId);
      } else if (prevId && prevId !== messageId && !el.ended && Number.isFinite(el.currentTime)) {
        const saved = el.currentTime;
        voicePositionsRef.current.set(prevId, saved);
        setVoiceSavedPositions((prev) => ({ ...prev, [prevId]: saved }));
      }

      const myToken = stopAllChatMediaExcept(el, voiceEngineKeyRef.current);
      voicePlayTokenRef.current = myToken;
      voiceRetriedOnceRef.current = false;

      activeVoiceIdRef.current = messageId;
      setActiveVoiceId(messageId);

      let startSec = options?.fromStart ? 0 : voicePositionsRef.current.get(messageId) || 0;
      const knownDur = voiceDurationsById[messageId] || 0;
      if (knownDur > 0 && startSec >= knownDur - 0.1) {
        startSec = 0;
      }

      setActiveVoiceTimeSec(startSec);
      voicePositionsRef.current.set(messageId, startSec);

      if (options?.autoScroll && typeof document !== 'undefined') {
        const bubbleEl = document.querySelector(`[data-chat-msg-id="${CSS.escape(messageId)}"]`);
        bubbleEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }

      // If this track was already decoded into Web Audio cache, play immediately via Web Audio (0ms)
      if (webAudioBufferCacheRef.current.has(messageId)) {
        void playVoiceViaWebAudioFallback(messageId, srcUrl, startSec, myToken).then((ok) => {
          if (!ok && voicePlayTokenRef.current === myToken) {
            setIsVoicePlaying(false);
            notify('Não foi possível reproduzir este áudio neste navegador.');
          }
        });
        return;
      }

      const switchingTrack =
        voiceLoadedMsgIdRef.current !== messageId ||
        !el.src ||
        el.src !== srcUrl ||
        el.readyState === 0 ||
        Boolean(el.error);

      isSwitchingVoiceTrackRef.current = true;
      if (switchingTrack) {
        voiceLoadedMsgIdRef.current = messageId;
        voicePendingSeekRef.current = startSec > 0.05 ? startSec : null;
        el.src = srcUrl;
      } else if (
        options?.fromStart ||
        el.ended ||
        (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - 0.08)
      ) {
        startSec = 0;
        voicePendingSeekRef.current = null;
        try {
          el.currentTime = 0;
        } catch {
          // Ignore
        }
      } else if (Math.abs(el.currentTime - startSec) > 0.25) {
        try {
          el.currentTime = startSec;
        } catch {
          voicePendingSeekRef.current = startSec;
        }
      }

      el.muted = false;
      el.volume = 1;
      el.playbackRate = voiceSpeedRef.current;

      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            isSwitchingVoiceTrackRef.current = false;
            if (myToken !== activeChatAudioToken || activeChatAudioElement !== el) {
              try {
                el.pause();
              } catch {
                // Ignore
              }
              return;
            }
            setIsVoicePlaying(true);
            handleMarkAudioListenedRef.current(messageId);

            if (voiceStallTimerRef.current !== null) {
              window.clearTimeout(voiceStallTimerRef.current);
            }
            voiceStallTimerRef.current = window.setTimeout(() => {
              if (myToken !== activeChatAudioToken || activeChatAudioElement !== el) return;
              if (!sharedVoiceAudioRef.current || sharedVoiceAudioRef.current !== el) return;
              if (webAudioActiveRef.current) return;
              if (el.paused || el.ended) return;
              const progressed = Math.abs(el.currentTime - startSec) > 0.02;
              if (!progressed || el.readyState < 2) {
                reloadAndPlayVoiceOnce(el, startSec, myToken, srcUrl);
              }
            }, 550);
          })
          .catch(() => {
            isSwitchingVoiceTrackRef.current = false;
            if (myToken !== activeChatAudioToken || activeChatAudioElement !== el) return;
            reloadAndPlayVoiceOnce(el, startSec, myToken, srcUrl);
          });
      } else {
        isSwitchingVoiceTrackRef.current = false;
      }
    },
    [
      clearVoiceTimers,
      notify,
      playVoiceViaWebAudioFallback,
      reloadAndPlayVoiceOnce,
      stopWebAudioPlayback,
      voiceDurationsById,
    ]
  );
  startVoiceMessagePlaybackRef.current = startVoiceMessagePlayback;

  const handleToggleVoiceMessage = useCallback(
    (messageId: string, srcUrl?: string) => {
      if (!srcUrl) return;
      unlockCallAudio();
      ensureVoiceFallbackAudioContext();
      const el = sharedVoiceAudioRef.current;
      const isWebAudioPlayingThis = webAudioActiveRef.current?.messageId === messageId;
      const isNativePlayingThis = activeVoiceIdRef.current === messageId && Boolean(el && !el.paused);
      if (isWebAudioPlayingThis || isNativePlayingThis) {
        activeChatAudioToken += 1;
        stopSharedVoicePlayback(false);
        if (el && activeChatAudioElement === el) {
          activeChatAudioElement = null;
        }
        return;
      }
      startVoiceMessagePlayback(messageId, srcUrl, { fromStart: false });
    },
    [ensureVoiceFallbackAudioContext, startVoiceMessagePlayback, stopSharedVoicePlayback]
  );

  const handleSeekVoiceMessage = useCallback(
    (messageId: string, nextSec: number, isDraggingNow: boolean) => {
      voiceDraggingRef.current = isDraggingNow;
      voicePositionsRef.current.set(messageId, nextSec);
      if (activeVoiceIdRef.current === messageId) {
        setActiveVoiceTimeSec(nextSec);
        if (webAudioActiveRef.current?.messageId === messageId) {
          if (!isDraggingNow) {
            const activeTok = voicePlayTokenRef.current;
            const resolvedUrl = resolvedMediaRef.current[messageId]?.url || '';
            void playVoiceViaWebAudioFallback(messageId, resolvedUrl, nextSec, activeTok);
          }
          return;
        }
        const el = sharedVoiceAudioRef.current;
        if (el) {
          try {
            el.currentTime = nextSec;
          } catch {
            voicePendingSeekRef.current = nextSec;
          }
        }
      } else {
        setVoiceSavedPositions((prev) => ({ ...prev, [messageId]: nextSec }));
      }
    },
    [playVoiceViaWebAudioFallback]
  );

  const handleCycleVoiceSpeed = useCallback(() => {
    const next: 1 | 1.5 | 2 =
      voiceSpeedRef.current === 1 ? 1.5 : voiceSpeedRef.current === 1.5 ? 2 : 1;
    voiceSpeedRef.current = next;
    setVoiceSpeed(next);
    if (sharedVoiceAudioRef.current) {
      sharedVoiceAudioRef.current.playbackRate = next;
    }
    const webActive = webAudioActiveRef.current;
    const ctx = voiceFallbackCtxRef.current;
    if (webActive && ctx) {
      const elapsed = Math.max(0, ctx.currentTime - webActive.startedAtCtxTime) * webActive.speed;
      webActive.offsetSec = Math.min(webActive.buffer.duration, webActive.offsetSec + elapsed);
      webActive.startedAtCtxTime = ctx.currentTime;
      webActive.speed = next;
      try {
        webActive.source.playbackRate.value = next;
      } catch {
        // Ignore
      }
    }
  }, []);

  // If the next sequential voice message just arrived and was still resolving locally when the previous audio ended,
  // auto-start it immediately once its URL becomes ready.
  useEffect(() => {
    const pending = pendingAutoPlayRef.current;
    if (!pending) return;
    if (Date.now() > pending.expiresAt) {
      pendingAutoPlayRef.current = null;
      return;
    }
    const targetMsg = renderedMessages.find((m) => m.id === pending.messageId);
    if (!targetMsg) return;
    const readyUrl = resolveMediaUrlFromSnapshot(targetMsg, resolvedMedia);
    if (readyUrl) {
      pendingAutoPlayRef.current = null;
      startVoiceMessagePlayback(targetMsg.id, readyUrl, { fromStart: true, autoScroll: true });
    }
  }, [resolvedMedia, renderedMessages, startVoiceMessagePlayback]);

  const filteredForwardTargets = useMemo(() => {
    const q = forwardSearch
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!q) return forwardTargets;
    return forwardTargets.filter((t) =>
      `${t.name} ${t.subtitle || ''}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .includes(q)
    );
  }, [forwardTargets, forwardSearch]);

  // --- REAL MEDIA SAVE / SHARE / COPY / FORWARD HANDLERS ---

  const handleSaveMedia = async (
    mediaUrl: string | undefined,
    kind: 'image' | 'audio' | 'video' | 'pdf',
    preferredName?: string
  ) => {
    if (!mediaUrl || mediaBusy) return;
    setMediaBusy(true);
    try {
      const baseName =
        kind === 'pdf'
          ? preferredName || 'chatfi-documento'
          : kind === 'image'
            ? 'chatfi-foto'
            : kind === 'video'
              ? 'chatfi-video'
              : 'chatfi-audio';
      const fallbackExt =
        kind === 'pdf'
          ? 'pdf'
          : kind === 'image'
            ? 'jpg'
            : kind === 'video'
              ? 'mp4'
              : 'webm';
      const { blob, filename } = await mediaUrlToBlobAndFile(mediaUrl, baseName, fallbackExt);
      triggerBlobDownload(blob, filename);
      if (kind === 'image' && isIOSDevice()) {
        notify('Foto baixada! No iPhone, use "Compartilhar → Salvar Imagem" para guardar direto no rolo da câmera.');
      } else {
        notify(
          kind === 'pdf'
            ? 'PDF salvo no aparelho!'
            : kind === 'image'
              ? 'Foto salva no aparelho!'
              : kind === 'video'
                ? 'Vídeo salvo no aparelho!'
                : 'Áudio salvo no aparelho!'
        );
      }
    } catch {
      notify('Não foi possível salvar o arquivo agora.');
    } finally {
      setMediaBusy(false);
    }
  };

  const handlePrintPdf = async (
    mediaUrl: string | undefined,
    fileName?: string,
    msgId?: string
  ) => {
    if (!mediaUrl || printingMsgId) return;
    setPrintingMsgId(msgId || 'pdf');
    try {
      activePrintCleanupRef.current?.();
      activePrintCleanupRef.current = null;

      const resolvedName = fileName || 'chatfi-documento.pdf';
      const printHtml = await renderPdfToPrintHtml(mediaUrl, resolvedName);

      const iframe = document.createElement('iframe');
      iframe.title = `Imprimir ${resolvedName}`;
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';

      let cleanedUp = false;
      let printed = false;
      let fallbackTimer: number | null = null;
      let maxLifeTimer: number | null = null;

      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        if (maxLifeTimer !== null) window.clearTimeout(maxLifeTimer);
        window.removeEventListener('afterprint', cleanup);
        try {
          iframe.contentWindow?.removeEventListener('afterprint', cleanup);
        } catch {
          // ignore cross-context cleanup errors
        }
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
        if (activePrintCleanupRef.current === cleanup) {
          activePrintCleanupRef.current = null;
        }
      };

      activePrintCleanupRef.current = cleanup;
      window.addEventListener('afterprint', cleanup);
      maxLifeTimer = window.setTimeout(cleanup, 90_000);

      const triggerIframePrint = async () => {
        if (printed || cleanedUp) return;
        printed = true;
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        try {
          const frameWin = iframe.contentWindow;
          if (!frameWin) {
            throw new Error('Print window unavailable');
          }
          try {
            frameWin.addEventListener('afterprint', cleanup);
          } catch {
            // ignore
          }
          frameWin.focus();
          frameWin.print();
          setPrintingMsgId(null);
        } catch {
          cleanup();
          setPrintingMsgId(null);
          try {
            const { blob, filename } = await mediaUrlToBlobAndFile(
              mediaUrl,
              resolvedName,
              'pdf'
            );
            triggerBlobDownload(blob, filename);
            notify('PDF baixado — abra o arquivo no aparelho para imprimir.');
          } catch {
            notify('Não foi possível abrir a impressão do PDF agora.');
          }
        }
      };

      iframe.onload = () => {
        window.setTimeout(() => void triggerIframePrint(), 120);
      };
      iframe.onerror = async () => {
        cleanup();
        setPrintingMsgId(null);
        try {
          const { blob, filename } = await mediaUrlToBlobAndFile(
            mediaUrl,
            resolvedName,
            'pdf'
          );
          triggerBlobDownload(blob, filename);
          notify('PDF baixado — abra o arquivo no aparelho para imprimir.');
        } catch {
          notify('Não foi possível preparar a impressão do PDF agora.');
        }
      };

      document.body.appendChild(iframe);
      iframe.srcdoc = printHtml;

      fallbackTimer = window.setTimeout(() => void triggerIframePrint(), 1200);
    } catch {
      setPrintingMsgId(null);
      try {
        const { blob, filename } = await mediaUrlToBlobAndFile(
          mediaUrl,
          fileName || 'chatfi-documento',
          'pdf'
        );
        triggerBlobDownload(blob, filename);
        notify('PDF baixado — abra o arquivo no aparelho para imprimir.');
      } catch {
        notify('Não foi possível preparar a impressão do PDF agora.');
      }
    }
  };

  const handleShareMedia = async (
    mediaUrl: string | undefined,
    kind: 'image' | 'audio' | 'video' | 'pdf',
    caption?: string
  ) => {
    if (!mediaUrl || mediaBusy) return;
    setMediaBusy(true);
    try {
      const baseName =
        kind === 'pdf'
          ? caption || 'chatfi-documento'
          : kind === 'image'
            ? 'chatfi-foto'
            : kind === 'video'
              ? 'chatfi-video'
              : 'chatfi-audio';
      const fallbackExt =
        kind === 'pdf'
          ? 'pdf'
          : kind === 'image'
            ? 'jpg'
            : kind === 'video'
              ? 'mp4'
              : 'webm';
      const { blob, file, filename } = await mediaUrlToBlobAndFile(mediaUrl, baseName, fallbackExt);
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      const shareData: ShareData = {
        files: [file],
        title: 'ChatFi',
        ...(caption && caption !== 'Foto' && caption !== 'Vídeo' ? { text: caption } : {}),
      };

      if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare(shareData))) {
        await nav.share(shareData);
        return;
      }

      // Desktop / unsupported browser fallback: save locally so user can share immediately
      triggerBlobDownload(blob, filename);
      notify(
        kind === 'pdf'
          ? 'PDF baixado para você compartilhar.'
          : kind === 'image'
            ? 'Foto baixada para você compartilhar.'
            : kind === 'video'
              ? 'Vídeo baixado para você compartilhar.'
              : 'Áudio baixado para você compartilhar.'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      notify('Compartilhamento indisponível neste dispositivo.');
    } finally {
      setMediaBusy(false);
    }
  };

  const handleShareText = async (text: string) => {
    const clean = parseQuotedMessage(text)?.body || text;
    if (!clean.trim()) return;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text: clean });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
    const copied = await copyTextFallback(clean);
    notify(copied ? 'Mensagem copiada para compartilhar!' : 'Não foi possível copiar.');
  };

  const handleCopyText = async (text: string) => {
    const clean = parseQuotedMessage(text)?.body || text;
    const copied = await copyTextFallback(clean);
    notify(copied ? 'Mensagem copiada!' : 'Não foi possível copiar o texto.');
  };

  const handleStartReply = (msg: ChatMessage) => {
    const senderName =
      msg.senderId === myUid ? myName : groupInfo ? msg.senderName || peer.name : peer.name;
    setReplyingTo({
      messageId: msg.id,
      senderName,
      snippet: getReplySnippet(msg),
    });
    setActionSheetMsg(null);
    window.setTimeout(() => composerInputRef.current?.focus({ preventScroll: true }), 60);
  };

  const formatQuotePrefix = (body: string): string => {
    if (!replyingTo) return body;
    return `» ${replyingTo.senderName}: ${replyingTo.snippet}\n${body}`;
  };

  const handleJumpToQuotedMessage = (currentIdx: number, quote: ParsedQuotedText) => {
    const targetSnippet = quote.quoteSnippet.trim();
    let matchedMsg: ChatMessage | null = null;
    for (let i = currentIdx - 1; i >= 0; i -= 1) {
      const candidate = renderedMessages[i];
      const candSnippet = getReplySnippet(candidate).trim();
      const candBody = (parseQuotedMessage(candidate.text || '')?.body || candidate.text || '').trim();
      if (
        candSnippet === targetSnippet ||
        candBody === targetSnippet ||
        (targetSnippet.length >= 6 &&
          (candSnippet.startsWith(targetSnippet) || candBody.startsWith(targetSnippet)))
      ) {
        matchedMsg = candidate;
        break;
      }
    }
    if (!matchedMsg) return;
    if (typeof document !== 'undefined') {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(matchedMsg.id)
          : matchedMsg.id.replace(/"/g, '\\"');
      const el = document.querySelector(`[data-chat-msg-id="${escaped}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setHighlightedMsgId(matchedMsg.id);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null);
      highlightTimerRef.current = null;
    }, 1800);
  };

  const handleRowTouchStart = (msg: ChatMessage, e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[role="slider"], input, textarea, button, a, label, [data-order-card]')) {
      return;
    }
    const touch = e.touches[0];
    swipeStateRef.current = {
      msgId: msg.id,
      startX: touch.clientX,
      startY: touch.clientY,
      dragging: false,
      cancelled: false,
      offsetX: 0,
    };
  };

  const handleRowTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = swipeStateRef.current;
    if (!st || st.cancelled || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;
    if (!st.dragging) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        st.cancelled = true;
        return;
      }
      if (dx > 14 && dx > Math.abs(dy) * 1.35) {
        st.dragging = true;
      } else {
        return;
      }
    }
    const clamped = Math.max(0, Math.min(64, (dx - 10) * 0.7));
    st.offsetX = clamped;
    setSwipingMsg({ msgId: st.msgId, offsetX: clamped });
  };

  const handleRowTouchEnd = (msg: ChatMessage) => {
    const st = swipeStateRef.current;
    swipeStateRef.current = null;
    setSwipingMsg(null);
    if (st && st.dragging && st.offsetX >= 38) {
      try {
        navigator.vibrate?.(12);
      } catch {
        // Ignore unsupported vibration
      }
      handleStartReply(msg);
    }
  };

  const handleOpenForward = (msg: ChatMessage) => {
    setActionSheetMsg(null);
    setLightboxMsg(null);
    setPdfViewerMsg(null);
    setForwardSearch('');
    setForwardMsg(msg);
  };

  const handleConfirmForward = async (target: ForwardTarget) => {
    if (!forwardMsg || !onForwardMessage || forwardingUid) return;
    setForwardingUid(target.uid);
    try {
      await onForwardMessage(target, forwardMsg);
      setForwardMsg(null);
    } catch {
      notify('Não foi possível encaminhar a mensagem.');
    } finally {
      setForwardingUid(null);
    }
  };

  // --- SEND TEXT / AUDIO / PHOTO WITH CAPTION PREVIEW ---

  const handleSubmitText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    const payload = replyingTo
      ? `» ${replyingTo.senderName}: ${replyingTo.snippet}\n${trimmed}`
      : trimmed;

    clearTypingIndicator();
    setDraft('');
    setActiveOrderPrefillBar(null);
    if (composerInputRef.current) {
      composerInputRef.current.style.height = 'auto';
    }
    setReplyingTo(null);
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setSending(true);
    try {
      await onSendText(payload);
    } catch (err) {
      setDraft((current) => current || trimmed);
      notify(err instanceof Error ? err.message : 'Não foi possível enviar a mensagem.');
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    const el = composerInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 128);
    el.style.height = `${nextHeight}px`;
  }, [draft]);

  const handleSendSharedLocation = async (loc: SharedLocationPayload) => {
    const formatted = formatLocationMessageText(loc);
    const payload = replyingTo
      ? `» ${replyingTo.senderName}: ${replyingTo.snippet}\n${formatted}`
      : formatted;
    setReplyingTo(null);
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setSending(true);
    try {
      await onSendText(payload);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível enviar a localização.');
    } finally {
      setSending(false);
    }
  };

  const handleSendReferenceLocation = async (label: string, referenceText: string) => {
    const formatted = formatReferencePointMessageText(label, referenceText);
    const payload = replyingTo
      ? `» ${replyingTo.senderName}: ${replyingTo.snippet}\n${formatted}`
      : formatted;
    setReplyingTo(null);
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setSending(true);
    try {
      await onSendText(payload);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível enviar a referência.');
    } finally {
      setSending(false);
    }
  };

  const handleSendSharedContacts = async (contactsToSend: SharedContactPayload[]) => {
    if (contactsToSend.length === 0) return;
    const replyContext = replyingTo;
    setReplyingTo(null);
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setSending(true);
    try {
      for (let idx = 0; idx < contactsToSend.length; idx += 1) {
        const formatted = formatContactMessageText(contactsToSend[idx]);
        const payload =
          idx === 0 && replyContext
            ? `» ${replyContext.senderName}: ${replyContext.snippet}\n${formatted}`
            : formatted;
        await onSendText(payload);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível enviar o contato.');
    } finally {
      setSending(false);
    }
  };

  const triggerMicHoldHint = useCallback(() => {
    setShowMicHoldHint(true);
    if (micHintTimerRef.current !== null) {
      window.clearTimeout(micHintTimerRef.current);
    }
    micHintTimerRef.current = window.setTimeout(() => {
      micHintTimerRef.current = null;
      setShowMicHoldHint(false);
    }, 2400);
  }, []);

  const detachMicPointerListeners = useCallback(() => {
    micPointerCleanupRef.current?.();
    micPointerCleanupRef.current = null;
    setMicDragOffset({ x: 0, y: 0 });
  }, []);

  const startRealRecording = async (options?: { locked?: boolean }) => {
    if (recordingRef.current || sending) return;
    stopAllChatMediaExcept(null);
    setMediaError('');
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setShowStickerPicker(false);
    setShowMicHoldHint(false);
    isStoppingRecordingRef.current = false;
    pendingMicReleaseActionRef.current = 'none';

    const sessionId = recordSessionIdRef.current + 1;
    recordSessionIdRef.current = sessionId;

    // Instant 0ms visual feedback & timer start on press (just like WhatsApp)
    const initialLocked = Boolean(options?.locked);
    recordingRef.current = true;
    recordingLockedRef.current = initialLocked;
    recordStartMsRef.current = Date.now();
    setRecording(true);
    setRecordingLocked(initialLocked);
    setRecordSeconds(0);

    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
    }
    recordTimerRef.current = window.setInterval(() => {
      const elapsed = Math.max(0, Math.floor((Date.now() - recordStartMsRef.current) / 1000));
      setRecordSeconds(elapsed);
    }, 250);

    try {
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const isIOSDevice =
        /iPad|iPhone|iPod/i.test(ua) ||
        (typeof navigator !== 'undefined' &&
          navigator.platform === 'MacIntel' &&
          navigator.maxTouchPoints > 1);

      // Lightweight constraints (no rigid sampleRate/channelCount) avoid multi-second hardware
      // resampling delays and retries on Android/desktop headsets while preserving clear iOS audio.
      const fastConstraints: MediaTrackConstraints = isIOSDevice
        ? {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          }
        : {
            echoCancellation: false,
            noiseSuppression: true,
            autoGainControl: true,
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: fastConstraints });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      // If user already cancelled or started another recording while mic was opening, dispose cleanly
      const pendingReleaseAction = pendingMicReleaseActionRef.current as 'none' | 'send' | 'cancel';
      if (
        recordSessionIdRef.current !== sessionId ||
        !recordingRef.current ||
        pendingReleaseAction === 'cancel'
      ) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      // If user released to send BEFORE getUserMedia even returned, 0ms of audio was captured
      if (pendingReleaseAction === 'send') {
        stream.getTracks().forEach((t) => t.stop());
        cancelRecording();
        triggerMicHoldHint();
        return;
      }

      recordStreamRef.current = stream;
      audioChunksRef.current = [];

      let mimeType = cachedBestAudioMimeRef.current;
      if (mimeType === null) {
        const candidateMimeTypes = isIOSDevice
          ? [
              'audio/mp4;codecs=mp4a.40.2',
              'audio/mp4',
              'audio/aac',
              'audio/webm;codecs=opus',
              'audio/webm',
            ]
          : [
              'audio/webm;codecs=opus',
              'audio/ogg;codecs=opus',
              'audio/webm',
              'audio/mp4;codecs=mp4a.40.2',
              'audio/mp4',
              'audio/aac',
            ];
        mimeType =
          typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
            ? candidateMimeTypes.find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
            : '';
        cachedBestAudioMimeRef.current = mimeType;
      }

      // AAC-LC (iOS MP4) needs 128 kbps to sound crisp; Opus sounds broadcast-clear at 64 kbps
      const isAacOrMp4 = /mp4|aac/i.test(mimeType);
      const targetBitrate = isAacOrMp4 ? 128000 : 64000;

      let recorder: MediaRecorder;
      if (mimeType) {
        try {
          recorder = new MediaRecorder(stream, {
            mimeType,
            audioBitsPerSecond: targetBitrate,
          });
        } catch {
          try {
            recorder = new MediaRecorder(stream, { mimeType });
          } catch {
            recorder = new MediaRecorder(stream);
          }
        }
      } else {
        try {
          recorder = new MediaRecorder(stream, { audioBitsPerSecond: targetBitrate });
        } catch {
          recorder = new MediaRecorder(stream);
        }
      }

      selectedMimeTypeRef.current =
        recorder.mimeType || mimeType || (isIOSDevice ? 'audio/mp4' : 'audio/webm');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = () => {
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        detachMicPointerListeners();
        recordStreamRef.current?.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
        mediaRecorderRef.current = null;
        isStoppingRecordingRef.current = false;
        recordingRef.current = false;
        recordingLockedRef.current = false;
        setRecording(false);
        setRecordingLocked(false);
        setRecordSeconds(0);
        setMediaError('Erro durante a gravação de áudio. Tente novamente.');
      };

      mediaRecorderRef.current = recorder;
      // Record as a single clean container without timeslice: avoids fragmented MP4/AAC
      // clicks, pops, stuttering, and broken duration metadata on iOS Safari.
      recorder.start();
      recordStartMsRef.current = Date.now();
    } catch {
      if (recordSessionIdRef.current !== sessionId) return;
      cancelRecording();
      setMediaError('Microfone indisponível. Autorize o acesso em Configurações > Privacidade e Permissões.');
    }
  };

  const cancelRecording = () => {
    recordSessionIdRef.current += 1;
    pendingMicReleaseActionRef.current = 'cancel';
    recordingRef.current = false;
    recordingLockedRef.current = false;
    detachMicPointerListeners();
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    isStoppingRecordingRef.current = false;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // Ignore already stopped recorder
      }
    }
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
    audioChunksRef.current = [];
    setRecording(false);
    setRecordingLocked(false);
    setRecordSeconds(0);
    unlockCallAudio();
  };

  const sendCapturedAudioBlob = async (blob: Blob, durationLabel: string) => {
    if (blob.size === 0) {
      setMediaError('Não foi possível capturar o áudio. Verifique o microfone e grave por pelo menos 1 segundo.');
      return;
    }

    const activeReply = replyingTo;
    const baseAudioText = `Mensagem de voz (${durationLabel})`;
    const audioTextWithQuote = activeReply
      ? `» ${activeReply.senderName}: ${activeReply.snippet}\n${baseAudioText}`
      : baseAudioText;
    if (activeReply) setReplyingTo(null);

    // Show the voice message bubble immediately (0ms perceived latency)
    const tempId = `opt_audio_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const previewUrl = URL.createObjectURL(blob);
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;
    const optimisticMsg: ChatMessage = {
      id: tempId,
      chatId: activeChatId,
      senderId: myUid,
      senderName: myName,
      type: 'audio',
      text: audioTextWithQuote,
      mediaUrl: previewUrl,
      audioDuration: durationLabel,
      mediaSizeBytes: blob.size,
      mediaMimeType: blob.type || 'audio/mp4',
      mediaDelivered: false,
      deliveryStatus: 'sending',
      timestamp: timeStr,
      createdAtMs: now.getTime(),
    };
    setOptimisticAudios((prev) => [...prev, optimisticMsg]);
    setSending(true);
    try {
      await onSendAudio(blob, durationLabel, activeReply ? audioTextWithQuote : undefined);
    } catch (err) {
      setMediaError(
        err instanceof Error ? err.message : 'Erro ao enviar mensagem de voz.'
      );
    } finally {
      setOptimisticAudios((prev) => prev.filter((m) => m.id !== tempId));
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          // Ignore revoke error
        }
      }, 2000);
      setSending(false);
    }
  };

  const stopAndSendRecording = async () => {
    if (isStoppingRecordingRef.current) return;
    detachMicPointerListeners();
    const recorder = mediaRecorderRef.current;

    if (!recorder) {
      // Mic stream is still initializing; mark pending release so startRealRecording exits cleanly
      pendingMicReleaseActionRef.current = 'send';
      recordingRef.current = false;
      recordingLockedRef.current = false;
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      setRecording(false);
      setRecordingLocked(false);
      setRecordSeconds(0);
      triggerMicHoldHint();
      return;
    }

    recordingRef.current = false;
    recordingLockedRef.current = false;
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }

    const elapsedFromClock = recordStartMsRef.current
      ? Math.round((Date.now() - recordStartMsRef.current) / 1000)
      : 0;
    const finalSeconds = Math.max(1, recordSeconds, elapsedFromClock);
    const durationLabel = `${Math.floor(finalSeconds / 60)}:${(finalSeconds % 60)
      .toString()
      .padStart(2, '0')}`;

    if (recorder.state === 'inactive') {
      mediaRecorderRef.current = null;
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
      setRecording(false);
      setRecordingLocked(false);
      setRecordSeconds(0);
      unlockCallAudio();
      const chunks = audioChunksRef.current;
      audioChunksRef.current = [];
      const fallbackBlob = new Blob(chunks, {
        type: recorder.mimeType || selectedMimeTypeRef.current || 'audio/webm',
      });
      await sendCapturedAudioBlob(fallbackBlob, durationLabel);
      return;
    }

    isStoppingRecordingRef.current = true;
    recorder.onstop = async () => {
      const chunks = audioChunksRef.current;
      audioChunksRef.current = [];
      mediaRecorderRef.current = null;
      isStoppingRecordingRef.current = false;
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
      setRecording(false);
      setRecordingLocked(false);
      setRecordSeconds(0);
      unlockCallAudio();

      const resolvedType =
        chunks[0]?.type || recorder.mimeType || selectedMimeTypeRef.current || 'audio/webm';
      const blob =
        chunks.length === 1 && chunks[0].type
          ? chunks[0]
          : new Blob(chunks, { type: resolvedType });
      await sendCapturedAudioBlob(blob, durationLabel);
    };

    try {
      // Do NOT call recorder.requestData() before stop(): stop() automatically flushes
      // the complete, cleanly muxed audio file without corrupting trailing MP4/AAC frames.
      recorder.stop();
    } catch {
      mediaRecorderRef.current = null;
      isStoppingRecordingRef.current = false;
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
      setRecording(false);
      setRecordingLocked(false);
      setRecordSeconds(0);
      unlockCallAudio();
      const chunks = audioChunksRef.current;
      audioChunksRef.current = [];
      const fallbackBlob = new Blob(chunks, {
        type: recorder.mimeType || selectedMimeTypeRef.current || 'audio/webm',
      });
      await sendCapturedAudioBlob(fallbackBlob, durationLabel);
    }
  };

  // WhatsApp-style Hold-to-Record + Release-to-Send + Drag-Up-to-Lock + Slide-Left-to-Cancel
  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (sending || recordingRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();

    const triggerEl = e.currentTarget;
    const activePointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let lastDx = 0;
    micPressStartMsRef.current = Date.now();
    setMicDragOffset({ x: 0, y: 0 });

    try {
      triggerEl.setPointerCapture?.(activePointerId);
    } catch {
      // Fallback to window listeners if pointer capture is unavailable
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(14);
      }
    } catch {
      // Ignore vibration errors
    }

    void startRealRecording({ locked: false });

    const LOCK_THRESHOLD_Y = -56;
    const CANCEL_VISUAL_THRESHOLD_X = -48;
    const CANCEL_IMMEDIATE_THRESHOLD_X = -88;
    const MIN_HOLD_DURATION_MS = 280;

    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      try {
        if (triggerEl.hasPointerCapture?.(activePointerId)) {
          triggerEl.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (micPointerCleanupRef.current === cleanup) {
        micPointerCleanupRef.current = null;
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      if (!recordingRef.current || recordingLockedRef.current) return;

      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      // Dragging UP locks hands-free recording (WhatsApp padlock gesture)
      if (dy < -10 && Math.abs(dy) >= Math.abs(dx)) {
        lastDx = 0;
        const clampedY = Math.max(-74, Math.min(0, dy));
        setMicDragOffset({ x: 0, y: clampedY });
        if (dy <= LOCK_THRESHOLD_Y) {
          recordingLockedRef.current = true;
          setRecordingLocked(true);
          cleanup();
          setMicDragOffset({ x: 0, y: 0 });
          try {
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate([15, 35, 20]);
            }
          } catch {
            // Ignore vibration errors
          }
        }
        return;
      }

      // Sliding LEFT cancels the recording cleanly
      if (dx < -10 && Math.abs(dx) > Math.abs(dy)) {
        lastDx = dx;
        const clampedX = Math.max(-110, Math.min(0, dx));
        setMicDragOffset({ x: clampedX, y: 0 });
        if (dx <= CANCEL_IMMEDIATE_THRESHOLD_X) {
          cleanup();
          setMicDragOffset({ x: 0, y: 0 });
          try {
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate(22);
            }
          } catch {
            // Ignore vibration errors
          }
          cancelRecording();
        }
        return;
      }

      lastDx = 0;
      setMicDragOffset({ x: 0, y: 0 });
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      cleanup();
      setMicDragOffset({ x: 0, y: 0 });

      if (!recordingRef.current) return;
      // Already locked hands-free: keep recording until the user taps Send or Trash
      if (recordingLockedRef.current) return;

      // If user slid left into the red "Solte para cancelar" zone and released, cancel cleanly
      if (lastDx <= CANCEL_VISUAL_THRESHOLD_X) {
        cancelRecording();
        return;
      }

      const heldMs = Date.now() - micPressStartMsRef.current;
      if (heldMs < MIN_HOLD_DURATION_MS) {
        cancelRecording();
        triggerMicHoldHint();
        return;
      }

      void stopAndSendRecording();
    };

    const onPointerCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      cleanup();
      setMicDragOffset({ x: 0, y: 0 });
      if (recordingRef.current && !recordingLockedRef.current) {
        cancelRecording();
      }
    };

    micPointerCleanupRef.current?.();
    micPointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  };

  const preparePendingVideo = async (file: File) => {
    if (!file || file.size === 0) {
      setMediaError(
        'Não foi possível ler o vídeo capturado. Verifique as permissões de câmera e arquivos no navegador ou selecione um vídeo da galeria.'
      );
      return;
    }
    // No artificial video size block: preserve original Blob via URL.createObjectURL (zero base64)
    const previewUrl = URL.createObjectURL(file);
    setPendingVideo({
      blob: file,
      previewUrl,
      durationLabel: '',
      sizeBytes: file.size,
      caption: '',
    });
    void extractVideoDurationLabel(file).then((label) => {
      if (!label) return;
      setPendingVideo((prev) =>
        prev && prev.previewUrl === previewUrl && !prev.durationLabel
          ? { ...prev, durationLabel: label }
          : prev
      );
    });
  };

  const sendSelectedPdfFile = async (file: File) => {
    if (file.size > MAX_MEDIA_BYTES) {
      setMediaError(
        `Arquivo muito grande (${formatBytesPtBr(file.size)}). O limite máximo é de 25 MB.`
      );
      return;
    }
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const resolvedMime = isPdf
      ? 'application/pdf'
      : file.type || 'application/octet-stream';
    const docBlob =
      file.type === resolvedMime
        ? file
        : new Blob([await file.arrayBuffer()], { type: resolvedMime });
    const fileName = (file.name || (isPdf ? 'Documento.pdf' : 'Arquivo')).trim().slice(0, 120);
    const tempId = `opt_doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const tempUrl = URL.createObjectURL(docBlob);
    const nowTime = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const optimisticDoc: ChatMessage = {
      id: tempId,
      chatId: activeChatId,
      senderId: myUid,
      senderName: myName,
      type: 'image',
      text: fileName,
      mediaUrl: tempUrl,
      mediaSizeBytes: docBlob.size,
      mediaMimeType: resolvedMime,
      mediaDelivered: false,
      deliveryStatus: 'sending',
      timestamp: nowTime,
      createdAtMs: Date.now(),
    };
    setOptimisticAudios((prev) => [...prev, optimisticDoc]);
    try {
      if (onSendPdf) {
        await onSendPdf(docBlob, fileName);
      } else {
        await onSendImage(docBlob, fileName);
      }
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Erro ao enviar arquivo.');
    } finally {
      setOptimisticAudios((prev) => prev.filter((m) => m.id !== tempId));
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(tempUrl);
        } catch {
          // Ignore revoke error
        }
      }, 2000);
    }
  };

  const buildBatchItemsFromFiles = (
    rawFiles: File[],
    existingCount: number
  ): {
    items: PendingBatchMediaItem[];
    truncatedCount: number;
    skippedOversized: number;
    skippedEmpty: number;
  } => {
    const remainingSlots = Math.max(0, MAX_BATCH_MEDIA_FILES - existingCount);
    const truncatedCount = Math.max(0, rawFiles.length - remainingSlots);
    const slice = rawFiles.slice(0, remainingSlots);
    const items: PendingBatchMediaItem[] = [];
    let skippedOversized = 0;
    let skippedEmpty = 0;

    for (let i = 0; i < slice.length; i += 1) {
      const file = slice[i];
      if (!file || file.size === 0) {
        skippedEmpty += 1;
        continue;
      }
      const detectedKind = classifySharedFile(file);
      const kind: PendingBatchMediaItem['kind'] =
        detectedKind === 'unsupported' ? 'pdf' : detectedKind;

      // Videos preserve original size (no 25 MB block); images and documents follow MAX_MEDIA_BYTES
      if (kind !== 'video' && file.size > MAX_MEDIA_BYTES) {
        skippedOversized += 1;
        continue;
      }

      const previewUrl = URL.createObjectURL(file);
      pendingBatchUrlsRef.current.add(previewUrl);
      items.push({
        id: `batch_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        kind,
        file,
        previewUrl,
        sizeBytes: file.size,
        name: (file.name || (kind === 'video' ? 'Vídeo' : kind === 'image' ? 'Foto' : 'Arquivo'))
          .trim()
          .slice(0, 120),
        caption: '',
        durationLabel: '',
      });
    }

    return { items, truncatedCount, skippedOversized, skippedEmpty };
  };

  const handleAppendMoreToBatch = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedFiles = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (pickedFiles.length === 0) return;
    setMediaError('');

    // Promote active single-item preview into a batch if user tapped "+" from single Photo/Video modal
    let seedItems: PendingBatchMediaItem[] = [];
    if (pendingMediaBatch.length > 0) {
      seedItems = pendingMediaBatch;
    } else if (pendingPhoto) {
      pendingBatchUrlsRef.current.add(pendingPhoto.previewUrl);
      seedItems = [
        {
          id: `batch_seed_photo_${Date.now()}`,
          kind: 'image',
          file: pendingPhoto.blob,
          previewUrl: pendingPhoto.previewUrl,
          sizeBytes: pendingPhoto.sizeBytes,
          name: 'Foto',
          caption: pendingPhoto.caption,
          durationLabel: '',
        },
      ];
      setPendingPhoto(null);
    } else if (pendingVideo) {
      pendingBatchUrlsRef.current.add(pendingVideo.previewUrl);
      seedItems = [
        {
          id: `batch_seed_video_${Date.now()}`,
          kind: 'video',
          file: pendingVideo.blob,
          previewUrl: pendingVideo.previewUrl,
          sizeBytes: pendingVideo.sizeBytes,
          name: 'Vídeo',
          caption: pendingVideo.caption,
          durationLabel: pendingVideo.durationLabel,
        },
      ];
      setPendingVideo(null);
    }

    const { items, truncatedCount, skippedOversized } = buildBatchItemsFromFiles(
      pickedFiles,
      seedItems.length
    );
    const merged = [...seedItems, ...items];
    if (merged.length > 0) {
      setPendingMediaBatch(merged);
      if (seedItems.length === 0) {
        setActiveBatchIndex(0);
      } else if (items.length > 0) {
        setActiveBatchIndex(seedItems.length);
      }
    }
    if (truncatedCount > 0) {
      notify(`Limite de ${MAX_BATCH_MEDIA_FILES} mídias por envio: ${truncatedCount} excedente(s) ignorada(s).`);
    } else if (skippedOversized > 0) {
      notify(`${skippedOversized} arquivo(s) acima de 25 MB foram ignorados.`);
    }
  };

  const handleImagePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedFiles = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (pickedFiles.length === 0) return;
    setMediaError('');
    setShowAttachMenu(false);
    setShowCameraMenu(false);

    // Multi-file selection (2 up to 100 photos, videos, or documents at once)
    if (pickedFiles.length > 1) {
      const { items, truncatedCount, skippedOversized, skippedEmpty } =
        buildBatchItemsFromFiles(pickedFiles, 0);
      if (items.length === 0) {
        setMediaError(
          skippedOversized > 0
            ? 'Os arquivos selecionados ultrapassam o limite de 25 MB para fotos e documentos.'
            : 'Não foi possível ler os arquivos selecionados. Tente novamente.'
        );
        return;
      }
      if (items.length === 1) {
        // Only 1 valid file survived filtering: open single preview cleanly
        const single = items[0];
        pendingBatchUrlsRef.current.delete(single.previewUrl);
        if (single.kind === 'video') {
          setPendingVideo({
            blob: single.file,
            previewUrl: single.previewUrl,
            durationLabel: '',
            sizeBytes: single.sizeBytes,
            caption: '',
          });
        } else if (single.kind === 'image') {
          setPendingPhoto({
            blob: single.file,
            previewUrl: single.previewUrl,
            sizeBytes: single.sizeBytes,
            caption: '',
          });
        } else {
          URL.revokeObjectURL(single.previewUrl);
          if (single.file instanceof File) {
            setSending(true);
            try {
              await sendSelectedPdfFile(single.file);
            } finally {
              setSending(false);
            }
          }
        }
        return;
      }
      setPendingMediaBatch(items);
      setActiveBatchIndex(0);
      if (truncatedCount > 0) {
        notify(`Limite de ${MAX_BATCH_MEDIA_FILES} mídias por vez: as primeiras ${items.length} foram carregadas.`);
      } else if (skippedOversized > 0 || skippedEmpty > 0) {
        notify(`${items.length} mídias prontas (${skippedOversized + skippedEmpty} ignorada(s)).`);
      }
      return;
    }

    const file = pickedFiles[0];
    setSending(true);
    try {
      if (file.size === 0) {
        setMediaError(
          'Não foi possível ler a imagem capturada. Verifique as permissões de câmera e arquivos no navegador ou escolha uma foto da galeria.'
        );
        return;
      }
      const detectedKind = classifySharedFile(file);
      if (detectedKind === 'pdf') {
        await sendSelectedPdfFile(file);
        return;
      }
      if (detectedKind === 'video') {
        await preparePendingVideo(file);
        return;
      }
      if (detectedKind === 'audio') {
        const mimeType = normalizeSharedAudioMimeType(file);
        const audioBlob =
          file.type === mimeType ? file : new Blob([await file.arrayBuffer()], { type: mimeType });
        const durationLabel = await extractAudioDurationLabel(audioBlob);
        await onSendAudio(audioBlob, durationLabel);
        return;
      }
      if (detectedKind === 'unsupported') {
        await sendSelectedPdfFile(file);
        return;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        setMediaError(
          `A imagem selecionada tem ${formatBytesPtBr(file.size)} e ultrapassa o limite máximo de 25 MB do ChatFi. Escolha ou capture uma imagem de até 25 MB.`
        );
        return;
      }
      // Preserve the original photo file untouched (no aggressive downscaling or recompression)
      const previewUrl = URL.createObjectURL(file);
      setPendingPhoto({
        blob: file,
        previewUrl,
        sizeBytes: file.size,
        caption: '',
      });
    } catch (err) {
      setMediaError(
        err instanceof Error
          ? err.message
          : 'Não foi possível processar a mídia selecionada. Verifique as permissões do navegador e tente novamente.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleVideoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setNativeVideoCaptureActive(false);
    if (!file) return;
    setMediaError('');
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setSending(true);
    try {
      await preparePendingVideo(file);
    } catch {
      setMediaError(
        'Não foi possível preparar o vídeo selecionado. Verifique a permissão da câmera/arquivos ou escolha um vídeo da galeria.'
      );
    } finally {
      setSending(false);
    }
  };

  const triggerNativePhotoCapture = () => {
    if (recording || sending) return;
    setMediaError('');
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    const input = cameraInputRef.current;
    if (!input) {
      setMediaError(
        'Não foi possível abrir a câmera nativa neste navegador. Use "Fotos e Vídeos" no botão + para selecionar da galeria.'
      );
      return;
    }
    try {
      input.click();
    } catch {
      setMediaError(
        'Não foi possível abrir a câmera nativa. Verifique a permissão da câmera ou selecione uma foto pela galeria.'
      );
    }
  };

  const triggerNativeVideoCapture = () => {
    if (recording || sending) return;
    setMediaError('');
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    stopAllChatMediaExcept(null);
    const input = nativeVideoCameraRef.current;
    if (!input) {
      setMediaError(
        'Não foi possível abrir a câmera de vídeo nativa neste navegador. Use "Fotos e Vídeos" no botão + para selecionar da galeria.'
      );
      return;
    }
    setNativeVideoCaptureActive(true);
    const clearCaptureFlagOnReturn = () => {
      window.setTimeout(() => setNativeVideoCaptureActive(false), 600);
    };
    window.addEventListener('focus', clearCaptureFlagOnReturn, { once: true });
    try {
      input.click();
    } catch {
      window.removeEventListener('focus', clearCaptureFlagOnReturn);
      setNativeVideoCaptureActive(false);
      setMediaError(
        'Não foi possível abrir a câmera de vídeo nativa. Verifique a permissão da câmera ou selecione um vídeo pela galeria.'
      );
    }
  };

  const stopLiveVideoTracks = useCallback(() => {
    if (liveVideoTimerRef.current !== null) {
      window.clearInterval(liveVideoTimerRef.current);
      liveVideoTimerRef.current = null;
    }
    if (liveVideoStreamRef.current) {
      liveVideoStreamRef.current.getTracks().forEach((t) => t.stop());
      liveVideoStreamRef.current = null;
    }
    if (liveVideoPreviewRef.current) {
      liveVideoPreviewRef.current.srcObject = null;
    }
  }, []);

  const closeLiveVideoRecorder = useCallback(() => {
    liveVideoCancelledRef.current = true;
    const rec = liveVideoRecorderRef.current;
    liveVideoRecorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        // ignore already stopped
      }
    }
    liveVideoChunksRef.current = [];
    stopLiveVideoTracks();
    setVideoRecording(false);
    setVideoRecordSeconds(0);
    setLiveVideoRecorderOpen(false);
    unlockCallAudio();
  }, [stopLiveVideoTracks]);

  const openLiveVideoRecorder = async (requestedFacing: 'user' | 'environment' = videoFacingMode) => {
    if (recording || sending) return;
    setShowAttachMenu(false);
    setShowCameraMenu(false);
    setMediaError('');
    stopAllChatMediaExcept(null);
    stopLiveVideoTracks();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setNativeVideoCaptureActive(true);
      nativeVideoCameraRef.current?.click();
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: requestedFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: true,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true });
        }
      }

      liveVideoStreamRef.current = stream;
      setVideoFacingMode(requestedFacing);
      setVideoRecording(false);
      setVideoRecordSeconds(0);
      setLiveVideoRecorderOpen(true);
      window.requestAnimationFrame(() => {
        if (liveVideoPreviewRef.current && liveVideoStreamRef.current) {
          liveVideoPreviewRef.current.srcObject = liveVideoStreamRef.current;
          void liveVideoPreviewRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const denied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      if (denied) {
        setMediaError(
          'Câmera ou microfone não autorizados. Libere a permissão nas configurações do navegador.'
        );
      } else {
        setNativeVideoCaptureActive(true);
        nativeVideoCameraRef.current?.click();
      }
    }
  };

  useEffect(() => {
    if (liveVideoRecorderOpen && liveVideoPreviewRef.current && liveVideoStreamRef.current) {
      if (liveVideoPreviewRef.current.srcObject !== liveVideoStreamRef.current) {
        liveVideoPreviewRef.current.srcObject = liveVideoStreamRef.current;
        void liveVideoPreviewRef.current.play().catch(() => {});
      }
    }
  }, [liveVideoRecorderOpen]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current !== null) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      stopLiveVideoTracks();
    };
  }, [stopLiveVideoTracks]);

  const stopLiveVideoRecording = useCallback(
    (discard = false) => {
      if (liveVideoTimerRef.current !== null) {
        window.clearInterval(liveVideoTimerRef.current);
        liveVideoTimerRef.current = null;
      }
      liveVideoCancelledRef.current = discard;
      const rec = liveVideoRecorderRef.current;
      if (!rec || rec.state === 'inactive') {
        liveVideoRecorderRef.current = null;
        liveVideoChunksRef.current = [];
        stopLiveVideoTracks();
        setVideoRecording(false);
        setVideoRecordSeconds(0);
        if (discard) setLiveVideoRecorderOpen(false);
        unlockCallAudio();
        return;
      }
      try {
        rec.stop();
      } catch {
        liveVideoRecorderRef.current = null;
        liveVideoChunksRef.current = [];
        stopLiveVideoTracks();
        setVideoRecording(false);
        setVideoRecordSeconds(0);
        setLiveVideoRecorderOpen(false);
        unlockCallAudio();
      }
    },
    [stopLiveVideoTracks]
  );

  const startLiveVideoRecording = () => {
    const stream = liveVideoStreamRef.current;
    if (!stream || videoRecording) return;
    liveVideoChunksRef.current = [];
    liveVideoCancelledRef.current = false;

    const candidates = isIOSDevice()
      ? ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm']
      : [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
          'video/mp4',
        ];
    const mimeType =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
        : '';

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_500_000 })
        : new MediaRecorder(stream, { videoBitsPerSecond: 1_500_000 });
    } catch {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    }

    liveVideoMimeRef.current = recorder.mimeType || mimeType || 'video/webm';

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        liveVideoChunksRef.current.push(ev.data);
      }
    };

    recorder.onerror = () => {
      stopLiveVideoTracks();
      liveVideoRecorderRef.current = null;
      liveVideoChunksRef.current = [];
      setVideoRecording(false);
      setVideoRecordSeconds(0);
      setLiveVideoRecorderOpen(false);
      setMediaError('Erro ao gravar vídeo. Tente novamente.');
    };

    recorder.onstop = async () => {
      const wasCancelled = liveVideoCancelledRef.current;
      const chunks = liveVideoChunksRef.current;
      liveVideoChunksRef.current = [];
      liveVideoRecorderRef.current = null;
      const mime = liveVideoMimeRef.current || chunks[0]?.type || 'video/webm';
      const elapsedSec = Math.max(
        1,
        Math.round((Date.now() - liveVideoStartMsRef.current) / 1000)
      );
      stopLiveVideoTracks();
      setVideoRecording(false);
      setVideoRecordSeconds(0);
      setLiveVideoRecorderOpen(false);
      unlockCallAudio();

      if (wasCancelled || chunks.length === 0) return;

      const blob = new Blob(chunks, { type: mime });
      if (blob.size === 0) {
        setMediaError('Não foi possível capturar o vídeo. Tente gravar novamente.');
        return;
      }
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      const videoFile = new File([blob], `chatfi-video-${Date.now()}.${ext}`, {
        type: mime,
      });
      await preparePendingVideo(videoFile);
      const fallbackDur = `${Math.floor(elapsedSec / 60)}:${(elapsedSec % 60)
        .toString()
        .padStart(2, '0')}`;
      setPendingVideo((prev) =>
        prev && !prev.durationLabel ? { ...prev, durationLabel: fallbackDur } : prev
      );
    };

    liveVideoRecorderRef.current = recorder;
    liveVideoStartMsRef.current = Date.now();
    recorder.start(500);
    setVideoRecording(true);
    setVideoRecordSeconds(0);
    liveVideoTimerRef.current = window.setInterval(() => {
      const elapsed = Math.max(
        0,
        Math.floor((Date.now() - liveVideoStartMsRef.current) / 1000)
      );
      setVideoRecordSeconds(elapsed);
    }, 500);
  };

  const closePendingPhoto = () => {
    if (pendingPhoto) {
      URL.revokeObjectURL(pendingPhoto.previewUrl);
      setPendingPhoto(null);
    }
  };

  const closePendingVideo = () => {
    if (pendingVideo) {
      URL.revokeObjectURL(pendingVideo.previewUrl);
      setPendingVideo(null);
    }
  };

  const closePendingMediaBatch = () => {
    pendingMediaBatch.forEach((item) => {
      pendingBatchUrlsRef.current.delete(item.previewUrl);
      try {
        URL.revokeObjectURL(item.previewUrl);
      } catch {
        // Ignore revoke error
      }
    });
    setPendingMediaBatch([]);
    setActiveBatchIndex(0);
  };

  const removeBatchItemAt = (indexToRemove: number) => {
    setPendingMediaBatch((prev) => {
      const target = prev[indexToRemove];
      if (target) {
        pendingBatchUrlsRef.current.delete(target.previewUrl);
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // Ignore revoke error
        }
      }
      const next = prev.filter((_, idx) => idx !== indexToRemove);
      setActiveBatchIndex((cur) => {
        if (next.length === 0) return 0;
        return Math.min(cur, next.length - 1);
      });
      return next;
    });
  };

  // Android system Back arrow (◀) & browser Back for all in-chat overlays/viewers
  useSystemBackHandler(
    showAttachMenu,
    () => setShowAttachMenu(false),
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    showCameraMenu,
    () => setShowCameraMenu(false),
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    showStickerPicker,
    () => setShowStickerPicker(false),
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    showStickerCreator,
    () => setShowStickerCreator(false),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(pendingPhoto),
    closePendingPhoto,
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(pendingVideo),
    closePendingVideo,
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    pendingMediaBatch.length > 0,
    closePendingMediaBatch,
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(actionSheetMsg),
    () => setActionSheetMsg(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(deleteConfirmTarget),
    () => setDeleteConfirmTarget(null),
    BACK_PRIORITY.MODAL + 2
  );
  useSystemBackHandler(
    showHeaderMenu,
    () => setShowHeaderMenu(false),
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    liveVideoRecorderOpen,
    closeLiveVideoRecorder,
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    selectionMode,
    exitSelectionMode,
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    Boolean(forwardMsg),
    () => setForwardMsg(null),
    BACK_PRIORITY.MODAL + 1
  );
  useSystemBackHandler(
    Boolean(lightboxMsg),
    () => setLightboxMsg(null),
    BACK_PRIORITY.LIGHTBOX
  );
  useSystemBackHandler(
    Boolean(pdfViewerMsg),
    () => setPdfViewerMsg(null),
    BACK_PRIORITY.LIGHTBOX
  );

  const handleConfirmSendPendingPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPhoto) return;
    const { blob, previewUrl, caption } = pendingPhoto;
    const baseCaption = caption.trim() || 'Foto';
    const finalCaption = formatQuotePrefix(baseCaption);
    setPendingPhoto(null);
    if (replyingTo) setReplyingTo(null);

    // Render photo immediately (0ms) in the chat thread while sending in background
    const tempId = `opt_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowTime = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const optimisticImg: ChatMessage = {
      id: tempId,
      chatId: activeChatId,
      senderId: myUid,
      senderName: myName,
      type: 'image',
      text: finalCaption,
      mediaUrl: previewUrl,
      mediaSizeBytes: blob.size,
      mediaMimeType: blob.type || 'image/jpeg',
      mediaDelivered: false,
      deliveryStatus: 'sending',
      timestamp: nowTime,
      createdAtMs: Date.now(),
    };
    setOptimisticAudios((prev) => [...prev, optimisticImg]);

    try {
      await onSendImage(blob, finalCaption);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Erro ao enviar foto.');
    } finally {
      setOptimisticAudios((prev) => prev.filter((m) => m.id !== tempId));
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          // Ignore revoke error
        }
      }, 2000);
    }
  };

  const getStickerBlobFromMessage = async (msg: ChatMessage): Promise<Blob | null> => {
    const cached = await getLocalMedia(msg.id);
    if (cached?.blob && cached.blob.size > 0) return cached.blob;
    const resolvedUrl = getResolvedMediaUrl(msg);
    if (!resolvedUrl) return null;
    if (resolvedUrl.startsWith('data:')) {
      return dataUrlToBlob(resolvedUrl);
    }
    const res = await fetch(resolvedUrl);
    return await res.blob();
  };

  const handleSaveStickerMessage = async (msg: ChatMessage) => {
    if (savingStickerMsgIds[msg.id]) return;
    const knownFp = msgFingerprintById[msg.id];
    if (knownFp && savedStickerFingerprints.has(knownFp)) {
      notify('Essa figurinha já está salva nos seus favoritos!');
      return;
    }

    setSavingStickerMsgIds((prev) => ({ ...prev, [msg.id]: true }));
    try {
      const blob = await getStickerBlobFromMessage(msg);
      if (!blob || blob.size === 0) {
        notify('Baixe a figurinha primeiro para salvar nos favoritos.');
        return;
      }
      const { record, alreadyExisted } = await saveStickerFromBlob({
        blob,
        label: 'Figurinha',
        sourcePeerName: msg.senderId === myUid ? myName : peer.name,
      });
      setMsgFingerprintById((prev) => ({ ...prev, [msg.id]: record.fingerprint }));
      notify(
        alreadyExisted
          ? 'Essa figurinha já está nos seus favoritos!'
          : 'Figurinha salva nos seus favoritos!'
      );
    } catch {
      notify('Não foi possível salvar a figurinha agora.');
    } finally {
      setSavingStickerMsgIds((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }
  };

  const handleRemoveSavedStickerFromMessage = async (msg: ChatMessage) => {
    let fp = msgFingerprintById[msg.id];
    if (!fp) {
      try {
        const blob = await getStickerBlobFromMessage(msg);
        if (blob) {
          fp = await computeBlobFingerprint(blob);
        }
      } catch {
        // ignore
      }
    }
    const matched = fp ? savedStickers.find((stk) => stk.fingerprint === fp) : undefined;
    if (!matched) {
      notify('Figurinha não encontrada nos favoritos.');
      return;
    }
    await removeSavedSticker(matched.id);
    notify('Figurinha removida dos favoritos.');
  };

  const handleSendStickerBlob = async (
    blob: Blob,
    savedStickerId?: string
  ) => {
    if (sendingSticker || !blob || blob.size === 0) return;
    setSendingSticker(true);
    setMediaError('');
    const finalCaption = formatQuotePrefix('Figurinha');
    if (replyingTo) setReplyingTo(null);

    const previewUrl = URL.createObjectURL(blob);
    const tempId = `opt_stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowTime = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const optimisticSticker: ChatMessage = {
      id: tempId,
      chatId: activeChatId,
      senderId: myUid,
      senderName: myName,
      type: 'image',
      text: finalCaption,
      mediaUrl: previewUrl,
      mediaSizeBytes: blob.size,
      mediaMimeType: blob.type || 'image/webp',
      mediaDelivered: false,
      deliveryStatus: 'sending',
      timestamp: nowTime,
      createdAtMs: Date.now(),
    };
    setOptimisticAudios((prev) => [...prev, optimisticSticker]);
    window.requestAnimationFrame(() => scrollToBottom('smooth'));

    try {
      await onSendImage(blob, finalCaption);
      if (savedStickerId) {
        void markSavedStickerUsed(savedStickerId);
      }
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Erro ao enviar figurinha.');
    } finally {
      setSendingSticker(false);
      setOptimisticAudios((prev) => prev.filter((m) => m.id !== tempId));
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          // Ignore revoke error
        }
      }, 2000);
    }
  };

  const handleSendSavedSticker = async (stk: SavedStickerRecord) => {
    await handleSendStickerBlob(stk.blob, stk.id);
  };

  const handleSendStarterSticker = async (starter: StarterStickerDef) => {
    try {
      const blob = await renderStarterStickerBlob(starter.id);
      await handleSendStickerBlob(blob);
    } catch {
      notify('Não foi possível preparar essa figurinha agora.');
    }
  };

  const handleConfirmSendPendingVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingVideo) return;
    const { blob, previewUrl, durationLabel, caption } = pendingVideo;
    const baseCaption = caption.trim() || (durationLabel ? `Vídeo (${durationLabel})` : 'Vídeo');
    const finalCaption = formatQuotePrefix(baseCaption);
    setPendingVideo(null);
    if (replyingTo) setReplyingTo(null);

    // Render video immediately (0ms) in the chat thread while uploading in parallel in background
    const tempId = `opt_vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowTime = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const optimisticVid: ChatMessage = {
      id: tempId,
      chatId: activeChatId,
      senderId: myUid,
      senderName: myName,
      type: 'video',
      text: finalCaption,
      mediaUrl: previewUrl,
      videoDuration: durationLabel || undefined,
      mediaSizeBytes: blob.size,
      mediaMimeType: blob.type || 'video/mp4',
      mediaDelivered: false,
      deliveryStatus: 'sending',
      timestamp: nowTime,
      createdAtMs: Date.now(),
    };
    setOptimisticAudios((prev) => [...prev, optimisticVid]);

    try {
      await onSendVideo(blob, durationLabel, finalCaption);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Erro ao enviar vídeo.');
    } finally {
      setOptimisticAudios((prev) => prev.filter((m) => m.id !== tempId));
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          // Ignore revoke error
        }
      }, 2000);
    }
  };

  // Controlled 2-concurrency background batch sender (supports up to 100 photos/videos/files without freezing)
  const handleConfirmSendPendingMediaBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingMediaBatch.length === 0) return;

    const items = [...pendingMediaBatch];
    const activeReplyQuote = replyingTo ? { ...replyingTo } : null;
    setPendingMediaBatch([]);
    setActiveBatchIndex(0);
    if (activeReplyQuote) setReplyingTo(null);
    setMediaError('');

    batchUploadCancelledRef.current = false;
    setBatchUploadProgress({ total: items.length, completed: 0, failed: 0 });
    window.requestAnimationFrame(() => scrollToBottom('smooth'));

    let nextIndex = 0;
    let completedCount = 0;
    let failedCount = 0;
    const CONCURRENCY = 2;

    const sendSingleBatchItem = async (item: PendingBatchMediaItem, idx: number) => {
      const tempId = `opt_batch_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
      const nowTime = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });

      const applyFirstReplyQuote = (baseText: string) =>
        idx === 0 && activeReplyQuote
          ? `» ${activeReplyQuote.senderName}: ${activeReplyQuote.snippet}\n${baseText}`
          : baseText;

      const optimisticType: ChatMessage['type'] =
        item.kind === 'video' ? 'video' : item.kind === 'audio' ? 'audio' : 'image';

      let durationLabel = item.durationLabel;
      if (item.kind === 'video' && !durationLabel && item.file instanceof File) {
        try {
          durationLabel = await extractVideoDurationLabel(item.file);
        } catch {
          durationLabel = '';
        }
      }

      const defaultLabel =
        item.kind === 'video'
          ? durationLabel
            ? `Vídeo (${durationLabel})`
            : 'Vídeo'
          : item.kind === 'image'
            ? 'Foto'
            : item.kind === 'audio'
              ? 'Áudio'
              : item.name || 'Arquivo';
      const finalCaption = applyFirstReplyQuote(item.caption.trim() || defaultLabel);

      const optimisticMsg: ChatMessage = {
        id: tempId,
        chatId: activeChatId,
        senderId: myUid,
        senderName: myName,
        type: optimisticType,
        text: finalCaption,
        mediaUrl: item.previewUrl,
        videoDuration: item.kind === 'video' && durationLabel ? durationLabel : undefined,
        mediaSizeBytes: item.sizeBytes,
        mediaMimeType:
          item.file.type ||
          (item.kind === 'video'
            ? 'video/mp4'
            : item.kind === 'image'
              ? 'image/jpeg'
              : 'application/octet-stream'),
        mediaDelivered: false,
        deliveryStatus: 'sending',
        timestamp: nowTime,
        createdAtMs: Date.now() + idx,
      };
      setOptimisticAudios((prev) => [...prev, optimisticMsg]);

      try {
        if (item.kind === 'image') {
          await onSendImage(item.file, finalCaption);
        } else if (item.kind === 'video') {
          await onSendVideo(item.file, durationLabel, finalCaption);
        } else if (item.kind === 'audio') {
          const mimeType =
            item.file instanceof File
              ? normalizeSharedAudioMimeType(item.file)
              : item.file.type || 'audio/mpeg';
          const audioBlob =
            item.file.type === mimeType
              ? item.file
              : new Blob([await item.file.arrayBuffer()], { type: mimeType });
          const audioDur = await extractAudioDurationLabel(audioBlob);
          await onSendAudio(audioBlob, audioDur, item.caption.trim() ? finalCaption : undefined);
        } else {
          const isPdf =
            item.file.type === 'application/pdf' || item.name.toLowerCase().endsWith('.pdf');
          const resolvedMime = isPdf
            ? 'application/pdf'
            : item.file.type || 'application/octet-stream';
          const docBlob =
            item.file.type === resolvedMime
              ? item.file
              : new Blob([await item.file.arrayBuffer()], { type: resolvedMime });
          const docName = item.name || (isPdf ? 'Documento.pdf' : 'Arquivo');
          if (onSendPdf) {
            await onSendPdf(docBlob, docName);
          } else {
            await onSendImage(docBlob, docName);
          }
        }
        completedCount += 1;
      } catch {
        failedCount += 1;
      } finally {
        setOptimisticAudios((prev) => prev.filter((m) => m.id !== tempId));
        pendingBatchUrlsRef.current.delete(item.previewUrl);
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(item.previewUrl);
          } catch {
            // Ignore revoke error
          }
        }, 1500);
        setBatchUploadProgress({
          total: items.length,
          completed: completedCount,
          failed: failedCount,
        });
      }
    };

    const worker = async () => {
      while (true) {
        if (batchUploadCancelledRef.current) return;
        const myIndex = nextIndex;
        if (myIndex >= items.length) return;
        nextIndex += 1;
        await sendSingleBatchItem(items[myIndex], myIndex);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker())
    );

    // Revoke any items that were never started because user cancelled
    if (batchUploadCancelledRef.current) {
      for (let i = nextIndex; i < items.length; i += 1) {
        const leftover = items[i];
        pendingBatchUrlsRef.current.delete(leftover.previewUrl);
        try {
          URL.revokeObjectURL(leftover.previewUrl);
        } catch {
          // Ignore revoke error
        }
      }
    }

    setBatchUploadProgress(null);

    if (batchUploadCancelledRef.current) {
      notify(`Envio cancelado (${completedCount} de ${items.length} enviadas).`);
    } else if (failedCount > 0) {
      setMediaError(
        `${completedCount} de ${items.length} mídias enviadas (${failedCount} não puderam ser enviadas).`
      );
    } else {
      notify(
        items.length === 1
          ? 'Mídia enviada!'
          : `${completedCount} mídias enviadas com sucesso!`
      );
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full max-w-full flex-col overflow-hidden bg-[#EDF3EF]">
      {/* Top Chat Header — Selection Mode Bar or Clean Neutral Header */}
      {selectionMode ? (
        <header className="chatfi-header-wave relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-2.5 pb-2.5 header-pt-safe text-slate-900 dark:border-white/10 dark:text-white sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={exitSelectionMode}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 transition hover:bg-[#F1F5F9] dark:text-slate-100 dark:hover:bg-[#202C33]"
              aria-label="Cancelar seleção"
              title="Cancelar seleção"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {selectedMsgIds.size === 0
                  ? 'Selecionar mensagens'
                  : selectedMsgIds.size === 1
                    ? '1 mensagem selecionada'
                    : `${selectedMsgIds.size} mensagens selecionadas`}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                Toque nas mensagens para marcar ou desmarcar
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (
                  renderedMessages.length > 0 &&
                  selectedMsgIds.size === renderedMessages.length
                ) {
                  setSelectedMsgIds(new Set());
                } else {
                  setSelectedMsgIds(new Set(renderedMessages.map((m) => m.id)));
                }
              }}
              className="flex h-9 items-center gap-1.5 rounded-full border border-slate-200 bg-[#F1F5F9] px-3 text-xs font-semibold text-slate-700 transition hover:bg-[#E2E8F0] dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {renderedMessages.length > 0 &&
                selectedMsgIds.size === renderedMessages.length
                  ? 'Limpar seleção'
                  : 'Selecionar tudo'}
              </span>
            </button>
            <button
              type="button"
              disabled={selectedMsgIds.size === 0}
              onClick={() => {
                const chosen = renderedMessages.filter((m) => selectedMsgIds.has(m.id));
                openDeleteConfirmForMessages(chosen);
              }}
              aria-label="Apagar mensagens selecionadas"
              title="Apagar selecionadas"
              className="flex h-9 items-center gap-1.5 rounded-full bg-red-600 px-3.5 text-xs font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-45 sm:h-10"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>Apagar</span>
            </button>
          </div>
        </header>
      ) : (
        <header className="chatfi-header-wave relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-2.5 pb-2.5 header-pt-safe text-slate-900 dark:border-white/10 dark:text-white sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 transition hover:bg-[#F1F5F9] dark:text-slate-100 dark:hover:bg-[#202C33] md:hidden"
                aria-label="Voltar para conversas"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (groupInfo) {
                  groupInfo.onOpenGroupInfo();
                  return;
                }
                onPreviewAvatar?.({
                  name: peer.name,
                  initials: peer.initials,
                  avatarBg: peer.avatarBg,
                  avatarUrl: peer.avatarUrl,
                  phone: peer.phone || peer.virtualLine,
                  virtualLine: peer.virtualLine,
                  subtitle: peerPresenceDisplay.isPresence
                    ? peerPresenceDisplay.label
                    : peer.storefrontName,
                  ratingAverage: peer.ratingAverage,
                  ratingCount: peer.ratingCount,
                });
              }}
              title={groupInfo ? 'Dados do grupo' : 'Ver foto de perfil'}
              aria-label={groupInfo ? `Dados do grupo ${groupInfo.group.name}` : `Ampliar foto de ${peer.name}`}
              className="relative shrink-0 rounded-full cursor-pointer transition hover:opacity-95 active:scale-95 focus:outline-none focus:ring-2 focus:ring-slate-300 dark:focus:ring-white/30"
            >
              {groupInfo ? (
                <div
                  className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full text-white ring-2 ring-slate-200 dark:ring-white/15"
                  style={{ backgroundColor: groupInfo.group.avatarColor || '#0E7A34' }}
                >
                  <Users className="h-5 w-5" />
                </div>
              ) : peer.avatarUrl ? (
                <img
                  src={peer.avatarUrl}
                  alt={peer.name}
                  className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-full object-cover ring-2 ring-slate-200 dark:ring-white/15"
                />
              ) : (
                <div
                  className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ring-2 ring-slate-200 dark:ring-white/15"
                  style={{ backgroundColor: peer.avatarBg || '#0E7A34' }}
                >
                  {peer.initials}
                </div>
              )}
              {!groupInfo && peerPresenceDisplay.isOnline && (
                <span
                  className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[#22C55E] ring-2 ring-white dark:ring-[#111B21]"
                  aria-label="Online"
                />
              )}
            </button>
            <div
              onClick={groupInfo ? groupInfo.onOpenGroupInfo : undefined}
              className={`min-w-0 flex-1 ${groupInfo ? 'cursor-pointer' : ''}`}
            >
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white sm:text-base">
                  {groupInfo ? groupInfo.group.name : peer.name}
                </h2>
                {!groupInfo && (
                  <StarRatingBadge
                    average={peer.ratingAverage}
                    count={peer.ratingCount}
                    variant="inline"
                    tone="light"
                  />
                )}
              </div>
              {groupInfo ? (
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {groupInfo.group.memberCount}{' '}
                  {groupInfo.group.memberCount === 1 ? 'participante' : 'participantes'}
                  {groupInfo.members.length > 0
                    ? ` · ${groupInfo.members
                        .slice(0, 4)
                        .map((m) => (m.uid === myUid ? 'Você' : m.displayName.split(' ')[0]))
                        .join(', ')}${groupInfo.members.length > 4 ? '...' : ''}`
                    : ''}
                </p>
              ) : peerActivity === 'recording_audio' ? (
                <p className="flex items-center gap-1.5 truncate text-xs font-semibold text-[#0E7A34] dark:text-[#4ADE80]">
                  <Mic className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                  <span>gravando áudio...</span>
                </p>
              ) : peerActivity === 'recording_video' ? (
                <p className="flex items-center gap-1.5 truncate text-xs font-semibold text-[#0E7A34] dark:text-[#4ADE80]">
                  <Video className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                  <span>gravando vídeo...</span>
                </p>
              ) : peerActivity === 'typing' ? (
                <p className="flex items-center gap-1 truncate text-xs font-semibold text-[#0E7A34] dark:text-[#4ADE80]">
                  <span>digitando</span>
                  <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                    <span className="h-1 w-1 animate-bounce rounded-full bg-[#0E7A34] dark:bg-[#4ADE80] [animation-delay:0ms]" />
                    <span className="h-1 w-1 animate-bounce rounded-full bg-[#0E7A34] dark:bg-[#4ADE80] [animation-delay:150ms]" />
                    <span className="h-1 w-1 animate-bounce rounded-full bg-[#0E7A34] dark:bg-[#4ADE80] [animation-delay:300ms]" />
                  </span>
                </p>
              ) : (
                <p
                  className={`truncate text-xs ${
                    peerPresenceDisplay.isOnline
                      ? 'font-semibold text-[#0E7A34] dark:text-[#4ADE80]'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {peerPresenceDisplay.isOnline
                    ? peer.hasStorefront && peer.storefrontName
                      ? `online · ${peer.storefrontName}`
                      : 'online'
                    : peerPresenceDisplay.isPresence
                      ? peerPresenceDisplay.label
                      : peer.hasStorefront
                        ? peer.storefrontName || 'Vitrine comercial ativa'
                        : peerPresenceDisplay.label}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!groupInfo && peer.hasStorefront && (
              <button
                type="button"
                onClick={onOpenStorefront}
                title="Abrir vitrine"
                className="flex h-9 items-center gap-1.5 rounded-full bg-[#16A34A] px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-[#15803D] sm:h-10 sm:px-3.5"
              >
                <Store className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">Vitrine</span>
              </button>
            )}
            {(onDeleteMessagesForMe || onDeleteMessagesForAll) && renderedMessages.length > 0 && (
              <button
                type="button"
                onClick={() => enterSelectionMode()}
                title="Selecionar mensagens para apagar"
                aria-label="Selecionar mensagens para apagar"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
              >
                <CheckSquare className="h-4 w-4" />
              </button>
            )}
            {groupInfo ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowCreatePollModal(true)}
                  title="Criar enquete no grupo"
                  aria-label="Criar enquete"
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
                >
                  <BarChart3 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={groupInfo.onOpenGroupInfo}
                  title="Participantes e dados do grupo"
                  aria-label="Participantes e dados do grupo"
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
                >
                  <Users className="h-4 w-4" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isPeerBlocked}
                  onClick={() => onStartCall('audio')}
                  title={isPeerBlocked ? 'Contato bloqueado' : 'Ligação de voz'}
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] disabled:opacity-45 dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
                >
                  <Phone className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={isPeerBlocked}
                  onClick={() => onStartCall('video')}
                  title={isPeerBlocked ? 'Contato bloqueado' : 'Chamada de vídeo'}
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] disabled:opacity-45 dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
                >
                  <Video className="h-4 w-4" />
                </button>
              </>
            )}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowHeaderMenu((v) => !v)}
                aria-label="Mais opções da conversa"
                title="Mais opções"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full border border-slate-200 bg-[#F1F5F9] text-slate-700 transition hover:bg-[#E2E8F0] dark:border-white/10 dark:bg-[#202C33] dark:text-slate-100 dark:hover:bg-[#2A3942]"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {showHeaderMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowHeaderMenu(false)}
                  />
                  <div className="absolute right-0 top-11 z-50 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1.5 text-slate-800 shadow-2xl">
                    {groupInfo && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            groupInfo.onOpenGroupInfo();
                          }}
                          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <Users className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                          <span>Dados do grupo e participantes</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            setShowCreatePollModal(true);
                          }}
                          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <BarChart3 className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                          <span>Criar enquete</span>
                        </button>
                      </>
                    )}
                    {!groupInfo && onShowContact && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onShowContact();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <UserIcon className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                        <span>Mostrar contato</span>
                      </button>
                    )}
                    {(onDeleteMessagesForMe || onDeleteMessagesForAll) &&
                      renderedMessages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            enterSelectionMode();
                          }}
                          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <CheckSquare className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                          <span>Selecionar mensagens</span>
                        </button>
                      )}
                    {onAddShortcut && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onAddShortcut();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Link2 className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                        <span>
                          {hasShortcut ? 'Gerenciar atalho' : 'Adicionar atalho para conversa'}
                        </span>
                      </button>
                    )}
                    {onToggleLockChat && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onToggleLockChat();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        {isChatLocked ? (
                          <LockOpen className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                        ) : (
                          <Lock className="h-4 w-4 shrink-0 text-slate-500" />
                        )}
                        <span>{isChatLocked ? 'Destrancar conversa' : 'Trancar conversa'}</span>
                      </button>
                    )}
                    {onToggleFavoriteChat && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onToggleFavoriteChat();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Star
                          className={`h-4 w-4 shrink-0 ${
                            isChatFavorite ? 'fill-amber-400 text-amber-500' : 'text-slate-500'
                          }`}
                        />
                        <span>
                          {isChatFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                        </span>
                      </button>
                    )}
                    {onOpenAddToList && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onOpenAddToList();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <ListPlus className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                        <span>Adicionar à lista</span>
                      </button>
                    )}
                    {onToggleMuteChat && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onToggleMuteChat();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        {isChatMuted ? (
                          <Bell className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                        ) : (
                          <BellOff className="h-4 w-4 shrink-0 text-slate-500" />
                        )}
                        <span>{isChatMuted ? 'Reativar notificações' : 'Silenciar'}</span>
                      </button>
                    )}
                    {onClearChat && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onClearChat();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Eraser className="h-4 w-4 shrink-0 text-slate-500" />
                        <span>Limpar conversa</span>
                      </button>
                    )}
                    {groupInfo?.onLeaveGroup && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          groupInfo.onLeaveGroup?.();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-3 border-t border-slate-100 px-4 py-2.5 text-left text-sm font-bold text-red-600 hover:bg-red-50"
                      >
                        <LogOut className="h-4 w-4 shrink-0" />
                        <span>Sair do grupo</span>
                      </button>
                    )}
                    {groupInfo &&
                      (groupInfo.isAdmin || groupInfo.group.creatorId === myUid) &&
                      groupInfo.onDeleteGroup && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            groupInfo.onDeleteGroup?.();
                          }}
                          className="flex min-h-[44px] w-full items-center gap-3 border-t border-slate-100 px-4 py-2.5 text-left text-sm font-bold text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4 shrink-0" />
                          <span>Excluir grupo</span>
                        </button>
                      )}
                    {!groupInfo && onToggleBlockPeer && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onToggleBlockPeer();
                        }}
                        className={`flex min-h-[44px] w-full items-center gap-3 border-t border-slate-100 px-4 py-2.5 text-left text-sm font-bold hover:bg-red-50 ${
                          isPeerBlocked ? 'text-[#0E7A34]' : 'text-red-600'
                        }`}
                      >
                        <Ban className="h-4 w-4 shrink-0" />
                        <span>{isPeerBlocked ? 'Desbloquear' : 'Bloquear'}</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Pinned Notice / Aviso fixado Banner for Groups */}
      {groupInfo?.group.pinnedNoticeText && (
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-amber-200/80 bg-amber-50/95 px-3.5 py-2 text-xs text-amber-950">
          <button
            type="button"
            onClick={() => setPinnedNoticeExpanded((v) => !v)}
            className="flex min-w-0 flex-1 items-start gap-2 text-left"
          >
            <Pin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
            <div className="min-w-0 flex-1">
              <span className="font-bold text-amber-900">Aviso fixado: </span>
              <span className={pinnedNoticeExpanded ? 'whitespace-pre-wrap' : 'line-clamp-1'}>
                {groupInfo.group.pinnedNoticeText}
              </span>
            </div>
          </button>
          <button
            type="button"
            onClick={groupInfo.onOpenGroupInfo}
            className="shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold text-[#0E7A34] hover:bg-amber-100"
          >
            Ver grupo
          </button>
        </div>
      )}

      {/* Discreet Offline Mode Banner inside open chat */}
      {isOffline && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/95 px-3.5 py-2 text-xs text-amber-900">
          <div className="flex min-w-0 items-center gap-2">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span className="truncate font-medium">
              Sem conexão — Suas mensagens serão enviadas assim que o sinal voltar
            </span>
          </div>
          {pendingCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
              <Clock className="h-3 w-3" />
              {pendingCount}
            </span>
          )}
        </div>
      )}

      {/* Messages Stream with Bespoke ChatFi Messenger Wallpaper */}
      <div className="relative flex flex-1 min-h-0 flex-col">
        <div
          ref={messagesContainerRef}
          onScroll={handleMessagesScroll}
          className="chatfi-chat-wallpaper flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2.5 py-3.5 sm:px-5"
        >
          <div
            ref={messagesContentRef}
            className={`space-y-2.5 ${initialPositioned ? 'opacity-100' : 'opacity-0'}`}
          >
            {hasOlderMessages && onLoadOlderMessages && (
              <div className="flex justify-center pb-1 pt-0.5 [overflow-anchor:none]">
                <button
                  type="button"
                  disabled={loadingOlderMessages}
                  onClick={triggerLoadOlderMessages}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3.5 py-1 text-xs font-semibold text-[#0D2B3E] shadow-xs transition hover:bg-slate-50 disabled:opacity-60"
                >
                  {loadingOlderMessages ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
                  ) : (
                    <Clock className="h-3.5 w-3.5 text-[#0E7A34]" />
                  )}
                  <span>
                    {loadingOlderMessages
                      ? 'Carregando mensagens anteriores...'
                      : 'Carregar mensagens anteriores'}
                  </span>
                </button>
              </div>
            )}
            {renderedMessages.length === 0 ? (
              isLoadingInitialMessages ? (
                <div className="mx-auto my-auto flex items-center gap-2 rounded-full border border-emerald-900/10 bg-white/90 px-4 py-2 text-xs font-medium text-slate-600 shadow-xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
                  <span>Carregando conversa...</span>
                </div>
              ) : (
                <div className="mx-auto mt-10 max-w-sm rounded-2xl border border-emerald-900/10 bg-white/92 p-5 text-center shadow-sm backdrop-blur-xs">
                  <p className="text-sm font-semibold text-slate-800">
                    {groupInfo ? `Grupo "${groupInfo.group.name}"` : `Conversa iniciada com ${peer.name}`}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {groupInfo
                      ? 'Envie mensagens, áudios, fotos, documentos ou crie uma enquete leve para os participantes.'
                      : 'Envie texto, áudio, fotos da câmera ou galeria, ou inicie uma ligação de voz ou vídeo em tela cheia.'}
                  </p>
                </div>
              )
            ) : (
          renderedMessages.map((msg, msgIdx) => {
            const isMine = msg.senderId === myUid;
            const parsedQuote = parseQuotedMessage(msg.text || '');
            const cleanBodyText = parsedQuote ? parsedQuote.body : msg.text;
            const resolvedState = resolvedMedia[msg.id];
            const resolvedUrl = getResolvedMediaUrl(msg);
            const isStickerMsg = !msg.deletedForAll && isStickerMessage(msg);
            const hasRealCaption =
              (msg.type === 'image' || msg.type === 'video') &&
              Boolean(cleanBodyText) &&
              cleanBodyText.trim() !== 'Foto' &&
              cleanBodyText.trim() !== 'Figurinha' &&
              cleanBodyText.trim() !== 'Vídeo' &&
              !cleanBodyText.trim().startsWith('Vídeo (') &&
              !/^[\w-]+\.(jpe?g|png|webp|heic|gif|mp4|mov|webm)$/i.test(cleanBodyText.trim());

            const mediaStatusPlaceholder = (
              kindLabel: string,
              onReadyAction?: 'play_video' | 'open_pdf' | 'open_image' | 'play_audio'
            ) => {
              const st =
                resolvedState?.status ??
                (mediaDownloadMode === 'never' ? 'awaiting_download' : 'downloading');
              const declaredSize =
                resolvedState?.sizeBytes ?? parseLocalVideoSizeBytes(msg) ?? msg.mediaSizeBytes;
              const sizeText = declaredSize ? formatBytesPtBr(declaredSize) : '';

              if (st === 'awaiting_download') {
                const fileDisplayTitle =
                  kindLabel === 'PDF'
                    ? msg.text && msg.text !== 'Foto'
                      ? msg.text
                      : 'Documento.pdf'
                    : kindLabel === 'Arquivo'
                      ? msg.text && msg.text !== 'Foto'
                        ? msg.text
                        : 'Arquivo'
                      : kindLabel === 'Áudio'
                        ? `Áudio${msg.audioDuration ? ` (${msg.audioDuration})` : ''}`
                        : kindLabel === 'Vídeo'
                          ? `Vídeo${msg.videoDuration ? ` (${msg.videoDuration})` : ''}`
                          : kindLabel === 'Figurinha'
                            ? 'Figurinha'
                            : 'Foto';

                const KindIcon =
                  kindLabel === 'Áudio'
                    ? Mic
                    : kindLabel === 'Vídeo'
                      ? Film
                      : kindLabel === 'Figurinha'
                        ? Sticker
                        : kindLabel === 'Foto'
                          ? ImageIcon
                          : FileText;

                return (
                  <div
                    className={`flex w-full min-w-0 max-w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${
                      isMine
                        ? 'border-white/20 bg-white/10 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                          isMine
                            ? 'bg-white/15 text-white'
                            : 'bg-emerald-50 text-[#0E7A34]'
                        }`}
                      >
                        <KindIcon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold leading-snug">
                          {fileDisplayTitle}
                        </p>
                        <p
                          className={`mt-0.5 text-[11px] leading-tight ${
                            isMine ? 'text-emerald-100/85' : 'text-slate-500'
                          }`}
                        >
                          {sizeText ? `${sizeText} · ` : ''}
                          Toque para baixar
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDownloadOnDemand(msg, onReadyAction);
                      }}
                      className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition active:scale-95 ${
                        isMine
                          ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
                          : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
                      }`}
                      aria-label={`Baixar ${kindLabel.toLowerCase()}`}
                    >
                      <Download className="h-4 w-4 shrink-0" />
                      <span>Baixar</span>
                    </button>
                  </div>
                );
              }

              if (st === 'unavailable') {
                return (
                  <div
                    className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${
                      isMine
                        ? 'border-white/20 bg-white/10 text-emerald-50'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 opacity-85" />
                    <div>
                      <p className="font-bold">Este arquivo não está mais disponível.</p>
                      <p
                        className={`mt-0.5 text-[11px] leading-snug ${
                          isMine ? 'text-emerald-100/80' : 'text-slate-500'
                        }`}
                      >
                        A mídia foi removida na origem ou o prazo de envio encerrou.
                      </p>
                    </div>
                  </div>
                );
              }

              if (st === 'local_only_large') {
                const videoSize = resolvedState?.sizeBytes ?? parseLocalVideoSizeBytes(msg);
                return (
                  <div
                    className={`space-y-1.5 rounded-xl border px-3 py-2.5 text-xs ${
                      isMine
                        ? 'border-white/20 bg-white/10 text-emerald-50'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold">
                      <Film className="h-4 w-4 shrink-0" />
                      <span>
                        Vídeo grande salvo localmente
                        {msg.videoDuration ? ` · ${msg.videoDuration}` : ''}
                        {videoSize ? ` (${formatBytesPtBr(videoSize)})` : ''}
                      </span>
                    </div>
                    <p
                      className={`text-[11px] leading-relaxed ${
                        isMine ? 'text-emerald-100/90' : 'text-slate-600'
                      }`}
                    >
                      {isMine
                        ? 'Mantido em qualidade original no aparelho onde foi gravado/enviado (sem custo em nuvem). Se você abriu em outro dispositivo ou restaurou um backup leve, o vídeo original permanece no aparelho de origem.'
                        : `Vídeo acima de ${formatBytesPtBr(MAX_VIDEO_RELAY_BYTES)} mantido no aparelho de ${peer.name} para manter o ChatFi 100% gratuito e sem travamentos. Peça para ${peer.name} tocar em "Compartilhar" no vídeo para enviar o arquivo direto.`}
                    </p>
                  </div>
                );
              }
              if (st === 'deleted_locally') {
                return (
                  <div
                    className={`flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs ${
                      isMine ? 'bg-white/10 text-emerald-100' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Trash2 className="h-4 w-4 shrink-0 opacity-75" />
                      <span>{kindLabel} apagado deste aparelho</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDownloadOnDemand(msg, onReadyAction);
                      }}
                      className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition ${
                        isMine
                          ? 'bg-white/20 text-white hover:bg-white/30'
                          : 'bg-white text-[#0E7A34] ring-1 ring-slate-200 hover:bg-emerald-50'
                      }`}
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar
                    </button>
                  </div>
                );
              }
              if (st === 'expired') {
                return (
                  <div
                    className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs ${
                      isMine ? 'bg-white/10 text-emerald-100' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 opacity-75" />
                    <div>
                      <p className="font-bold">Este arquivo não está mais disponível.</p>
                      <p className="mt-0.5 text-[11px] opacity-85">
                        Mídia expirada (mais de 14 dias sem receber).
                      </p>
                    </div>
                  </div>
                );
              }
              if (st === 'offline_waiting') {
                return (
                  <div
                    className={`flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs ${
                      isMine ? 'bg-white/10 text-emerald-100' : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <WifiOff className="h-4 w-4 shrink-0" />
                      <span>
                        Sem sinal — toque para baixar {kindLabel.toLowerCase()} quando a internet voltar
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDownloadOnDemand(msg, onReadyAction);
                      }}
                      className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition ${
                        isMine
                          ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
                          : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
                      }`}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Tentar
                    </button>
                  </div>
                );
              }
              return (
                <div
                  className={`flex items-center gap-2 rounded-xl px-3 py-3 text-xs ${
                    isMine ? 'bg-white/10 text-emerald-50' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  <span>
                    Baixando {kindLabel.toLowerCase()} para o aparelho
                    {sizeText ? ` (${sizeText})` : ''}...
                  </span>
                </div>
              );
            };

            const isAudioListened = msg.type === 'audio' && listenedAudioIds.has(msg.id);
            const isActiveReplyTarget = replyingTo?.messageId === msg.id;
            const isJumpHighlighted = highlightedMsgId === msg.id;
            const swipeOffset = swipingMsg?.msgId === msg.id ? swipingMsg.offsetX : 0;
            const quoteDisplaySender = parsedQuote
              ? parsedQuote.quoteSender === myName || parsedQuote.quoteSender === 'Você'
                ? 'Você'
                : parsedQuote.quoteSender
              : '';

            const msgMs =
              typeof msg.createdAtMs === 'number' && Number.isFinite(msg.createdAtMs)
                ? msg.createdAtMs
                : presenceNowMs;
            const prevMsg = msgIdx > 0 ? renderedMessages[msgIdx - 1] : null;
            const prevMs =
              prevMsg &&
              typeof prevMsg.createdAtMs === 'number' &&
              Number.isFinite(prevMsg.createdAtMs)
                ? prevMsg.createdAtMs
                : prevMsg
                  ? presenceNowMs
                  : null;
            const showDayDivider =
              prevMs === null || getLocalDayKey(msgMs) !== getLocalDayKey(prevMs);
            const dayDividerLabel = showDayDivider
              ? formatChatDaySeparatorLabel(msgMs, presenceNowMs)
              : '';
            const msgDateLabel = formatMessageShortDate(msgMs);
            const msgTimeLabel = formatMessageClockTime(msg.createdAtMs, msg.timestamp);

            const isSelected = selectionMode && selectedMsgIds.has(msg.id);
            const isDeletedForAll = Boolean(msg.deletedForAll);
            const isStickerReady = isStickerMsg && Boolean(resolvedUrl);
            const msgFingerprint = msgFingerprintById[msg.id];
            const isStickerSaved = Boolean(
              msgFingerprint && savedStickerFingerprints.has(msgFingerprint)
            );
            const isSavingThisSticker = Boolean(savingStickerMsgIds[msg.id]);

            return (
              <React.Fragment key={msg.id}>
                {showDayDivider && (
                  <div className="my-2 flex justify-center">
                    <span className="rounded-lg border border-slate-200/80 bg-white px-3 py-1 text-[11px] font-semibold tracking-wide text-slate-600 shadow-[0_1px_3px_rgba(15,23,42,0.08)] dark:border-slate-700/80 dark:bg-[#182229] dark:text-slate-300">
                      {dayDividerLabel}
                    </span>
                  </div>
                )}
                <div
                  data-chat-msg-id={msg.id}
                  onClick={
                    selectionMode
                      ? () => toggleSelectMessage(msg.id)
                      : undefined
                  }
                  onTouchStart={
                    selectionMode ? undefined : (e) => handleRowTouchStart(msg, e)
                  }
                  onTouchMove={selectionMode ? undefined : handleRowTouchMove}
                  onTouchEnd={selectionMode ? undefined : () => handleRowTouchEnd(msg)}
                  onTouchCancel={() => {
                    swipeStateRef.current = null;
                    setSwipingMsg(null);
                  }}
                  className={`group relative flex items-center gap-2 ${
                    selectionMode ? 'cursor-pointer rounded-xl px-1.5 py-1 transition' : ''
                  } ${
                    isSelected ? 'bg-[#0E7A34]/12' : selectionMode ? 'hover:bg-black/[0.03]' : ''
                  } ${isMine ? 'justify-end' : 'justify-start'}`}
                >
                  {selectionMode && (
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                        isMine ? 'order-first mr-auto' : ''
                      } ${
                        isSelected
                          ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                          : 'border-slate-400 bg-white/90'
                      }`}
                    >
                      {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                  )}

                {/* Swipe-right Reply indicator (WhatsApp mobile feel) */}
                {swipeOffset > 4 && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow-md transition-transform"
                    style={{
                      opacity: Math.min(1, swipeOffset / 36),
                      transform: `scale(${swipeOffset >= 38 ? 1.08 : 0.85})`,
                    }}
                  >
                    <Reply className="h-4 w-4" />
                  </div>
                )}

                <div
                  style={
                    swipeOffset > 0
                      ? { transform: `translateX(${swipeOffset}px)`, transition: 'none' }
                      : { transition: 'transform 180ms ease-out' }
                  }
                  className={`relative min-w-0 overflow-hidden break-words rounded-2xl transition-all ${
                    !isDeletedForAll && msg.type === 'audio'
                      ? 'w-[min(288px,88vw)] max-w-[90%] sm:w-[310px] sm:max-w-[82%]'
                      : 'max-w-[88%] sm:max-w-[74%]'
                  } ${
                    selectionMode ? 'pointer-events-none' : ''
                  } ${
                    isStickerReady && !parsedQuote
                      ? 'bg-transparent p-0.5 shadow-none'
                      : !isDeletedForAll && (msg.type === 'image' || msg.type === 'video')
                        ? `p-1.5 ${
                            isMine
                              ? 'rounded-br-sm bg-gradient-to-br from-[#0F8238] to-[#0B632A] text-white shadow-[0_2px_8px_rgba(11,99,42,0.22)]'
                              : 'rounded-bl-sm border border-slate-200/80 bg-white text-slate-800 shadow-[0_1px_4px_rgba(15,23,42,0.07)]'
                          }`
                        : `px-3.5 py-2.5 ${
                            isMine
                              ? 'rounded-br-sm bg-gradient-to-br from-[#0F8238] to-[#0B632A] text-white shadow-[0_2px_8px_rgba(11,99,42,0.22)]'
                              : isAudioListened && !isDeletedForAll
                                ? 'rounded-bl-sm border border-sky-200/95 bg-sky-50/95 text-slate-800 shadow-[0_1px_4px_rgba(2,132,199,0.10)]'
                                : 'rounded-bl-sm border border-slate-200/80 bg-white text-slate-800 shadow-[0_1px_4px_rgba(15,23,42,0.07)]'
                          }`
                  } ${
                    isJumpHighlighted
                      ? 'ring-2 ring-[#0E7A34] ring-offset-2 ring-offset-transparent shadow-lg'
                      : isActiveReplyTarget
                        ? 'ring-2 ring-[#0E7A34]/75 ring-offset-1 ring-offset-transparent'
                        : ''
                  }`}
                >
                  {/* WhatsApp-style Message Options Trigger */}
                  {!selectionMode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActionSheetMsg(msg);
                      }}
                      aria-label="Opções da mensagem"
                      title="Opções da mensagem"
                      className={`absolute right-1.5 top-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-full transition ${
                        !isDeletedForAll && (msg.type === 'image' || msg.type === 'video')
                          ? 'bg-black/50 text-white hover:bg-black/70'
                          : isMine
                            ? 'bg-[#0B632A]/75 text-emerald-100 hover:bg-white/20 hover:text-white'
                            : isAudioListened && !isDeletedForAll
                              ? 'bg-sky-50/90 text-sky-600/80 hover:bg-sky-100 hover:text-sky-800'
                              : 'bg-white/90 text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                      }`}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </button>
                  )}

                  {/* Group Incoming Sender Label */}
                  {groupInfo && !isMine && !isDeletedForAll && (
                    <p
                      className={`mb-1 pr-7 text-[11px] font-bold leading-tight ${
                        isStickerReady ? 'rounded-md bg-white/90 px-1.5 py-0.5 w-fit text-[#0E7A34]' : 'text-[#0E7A34]'
                      }`}
                    >
                      {msg.senderName || 'Participante'}
                    </p>
                  )}

                  {/* Universal WhatsApp-style Quoted Message Card (works for Text, Audio, Photo, Video & PDF) */}
                  {!isDeletedForAll && parsedQuote && (
                    <button
                      type="button"
                      onClick={() => handleJumpToQuotedMessage(msgIdx, parsedQuote)}
                      className={`mb-2 block w-full min-w-[155px] rounded-xl border-l-[3.5px] py-1.5 pl-2.5 pr-8 text-left transition active:scale-[0.99] ${
                        isMine
                          ? 'border-emerald-200 bg-black/22 text-white hover:bg-black/30'
                          : 'border-[#0E7A34] bg-[#0E7A34]/[0.08] text-slate-700 hover:bg-[#0E7A34]/[0.13]'
                      }`}
                    >
                      <p
                        className={`truncate text-[12px] font-bold leading-tight ${
                          isMine ? 'text-emerald-200' : 'text-[#0E7A34]'
                        }`}
                      >
                        {quoteDisplaySender}
                      </p>
                      <p
                        className={`mt-0.5 line-clamp-2 text-[12px] leading-snug ${
                          isMine ? 'text-white/90' : 'text-slate-600'
                        }`}
                      >
                        {parsedQuote.quoteSnippet}
                      </p>
                    </button>
                  )}

                  {isDeletedForAll ? (
                    <div
                      className={`flex items-center gap-2 pr-6 text-[13px] italic ${
                        isMine ? 'text-emerald-100/85' : 'text-slate-500'
                      }`}
                    >
                      <Ban className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      <span>
                        {isMine
                          ? 'Você apagou esta mensagem'
                          : 'Esta mensagem foi apagada'}
                      </span>
                    </div>
                  ) : msg.type === 'audio' ? (
                    <div className="pr-6">
                      {resolvedUrl ? (
                        <RealAudioBubble
                          mediaUrl={resolvedUrl}
                          duration={msg.audioDuration}
                          isMine={isMine}
                          isListened={isAudioListened}
                          isPlaying={isVoicePlaying && activeVoiceId === msg.id}
                          currentSec={
                            activeVoiceId === msg.id
                              ? activeVoiceTimeSec
                              : voiceSavedPositions[msg.id] || 0
                          }
                          measuredDurationSec={voiceDurationsById[msg.id]}
                          speed={voiceSpeed}
                          senderName={isMine ? myName : peer.name}
                          senderAvatarUrl={isMine ? myAvatarUrl : peer.avatarUrl}
                          senderInitials={
                            isMine
                              ? myInitials || myName.slice(0, 2).toUpperCase()
                              : peer.initials
                          }
                          senderAvatarBg={isMine ? myAvatarBg : peer.avatarBg}
                          onTogglePlay={() => handleToggleVoiceMessage(msg.id, resolvedUrl)}
                          onSeek={(nextSec, draggingNow) =>
                            handleSeekVoiceMessage(msg.id, nextSec, draggingNow)
                          }
                          onCycleSpeed={handleCycleVoiceSpeed}
                        />
                      ) : (
                        mediaStatusPlaceholder('Áudio', 'play_audio')
                      )}
                    </div>
                  ) : msg.type === 'image' && isPdfMessage(msg, resolvedState?.mimeType) ? (
                    <div className="space-y-2 pr-6">
                      {resolvedUrl ? (
                        <button
                          type="button"
                          onClick={() => setPdfViewerMsg(msg)}
                          className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                            isMine
                              ? 'border-white/20 bg-white/10 hover:bg-white/15'
                              : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                          }`}
                        >
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                              isMine ? 'bg-white/20 text-white' : 'bg-rose-50 text-rose-600'
                            }`}
                          >
                            <FileText className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold leading-snug">
                              {msg.text && msg.text !== 'Foto' ? msg.text : 'Documento.pdf'}
                            </p>
                            <p
                              className={`mt-0.5 text-[10px] font-medium ${
                                isMine ? 'text-emerald-100/80' : 'text-slate-500'
                              }`}
                            >
                              PDF{msg.mediaSizeBytes ? ` · ${formatBytesPtBr(msg.mediaSizeBytes)}` : ''}
                            </p>
                          </div>
                        </button>
                      ) : (
                        <div>{mediaStatusPlaceholder('PDF', 'open_pdf')}</div>
                      )}

                      {resolvedUrl && (
                        <div
                          className={`flex flex-wrap items-center gap-1 pt-0.5 ${
                            isMine ? 'border-t border-white/15' : 'border-t border-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void handlePrintPdf(
                                resolvedUrl,
                                msg.text && msg.text !== 'Foto' ? msg.text : 'Documento.pdf',
                                msg.id
                              )
                            }
                            disabled={printingMsgId === msg.id}
                            className={`flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
                                : 'bg-[#0D2B3E] text-white hover:bg-[#143d57]'
                            }`}
                          >
                            {printingMsgId === msg.id ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            ) : (
                              <Printer className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>Imprimir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPdfViewerMsg(msg)}
                            className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'text-emerald-50 hover:bg-white/15'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Eye className="h-3.5 w-3.5 shrink-0" />
                            <span>Visualizar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleSaveMedia(
                                resolvedUrl,
                                'pdf',
                                msg.text && msg.text !== 'Foto' ? msg.text : 'Documento.pdf'
                              )
                            }
                            disabled={mediaBusy}
                            className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'text-emerald-50 hover:bg-white/15'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span>Salvar</span>
                          </button>
                          {onForwardMessage && (
                            <button
                              type="button"
                              onClick={() => handleOpenForward(msg)}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                                isMine
                                  ? 'text-emerald-50 hover:bg-white/15'
                                  : 'text-slate-700 hover:bg-slate-100'
                              }`}
                              title="Encaminhar PDF"
                            >
                              <Forward className="h-3.5 w-3.5 shrink-0" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : msg.type === 'image' && isGenericFileMessage(msg, resolvedState?.mimeType) ? (
                    <div className="space-y-2 pr-6">
                      {resolvedUrl ? (
                        <div
                          className={`flex w-full items-center gap-3 rounded-xl border p-2.5 ${
                            isMine
                              ? 'border-white/20 bg-white/10'
                              : 'border-slate-200 bg-slate-50'
                          }`}
                        >
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                              isMine ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-600'
                            }`}
                          >
                            <FileText className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold leading-snug">
                              {msg.text && msg.text !== 'Foto' ? msg.text : 'Arquivo'}
                            </p>
                            <p
                              className={`mt-0.5 text-[10px] font-medium ${
                                isMine ? 'text-emerald-100/80' : 'text-slate-500'
                              }`}
                            >
                              Arquivo
                              {msg.mediaSizeBytes ? ` · ${formatBytesPtBr(msg.mediaSizeBytes)}` : ''}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div>{mediaStatusPlaceholder('Arquivo')}</div>
                      )}
                      {resolvedUrl && (
                        <div
                          className={`flex flex-wrap items-center gap-1 pt-0.5 ${
                            isMine ? 'border-t border-white/15' : 'border-t border-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void handleSaveMedia(
                                resolvedUrl,
                                'pdf',
                                msg.text && msg.text !== 'Foto' ? msg.text : 'Arquivo'
                              )
                            }
                            disabled={mediaBusy}
                            className={`flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
                                : 'bg-[#0D2B3E] text-white hover:bg-[#143d57]'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span>Baixar</span>
                          </button>
                          {onForwardMessage && (
                            <button
                              type="button"
                              onClick={() => handleOpenForward(msg)}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                                isMine
                                  ? 'text-emerald-50 hover:bg-white/15'
                                  : 'text-slate-700 hover:bg-slate-100'
                              }`}
                              title="Encaminhar arquivo"
                            >
                              <Forward className="h-3.5 w-3.5 shrink-0" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : msg.type === 'image' && isStickerMsg ? (
                    <div className="flex flex-col items-center gap-1.5">
                      {resolvedUrl ? (
                        <button
                          type="button"
                          onClick={() => setLightboxMsg(msg)}
                          className="relative block overflow-hidden rounded-xl transition active:scale-95"
                          aria-label="Visualizar figurinha"
                        >
                          <img
                            src={resolvedUrl}
                            alt="Figurinha"
                            loading="lazy"
                            decoding="async"
                            className="h-36 w-36 object-contain drop-shadow-sm sm:h-40 sm:w-40"
                          />
                          {msg.deliveryStatus === 'sending' && (
                            <div className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-xs">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>Enviando...</span>
                            </div>
                          )}
                        </button>
                      ) : (
                        <div className="pr-7">{mediaStatusPlaceholder('Figurinha', 'open_image')}</div>
                      )}

                      {resolvedUrl && !isMine && (
                        <button
                          type="button"
                          disabled={isSavingThisSticker}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleSaveStickerMessage(msg);
                          }}
                          className={`inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-bold shadow-xs transition active:scale-95 disabled:opacity-60 ${
                            isStickerSaved
                              ? 'border-emerald-300 bg-emerald-50 text-[#0E7A34] hover:bg-emerald-100'
                              : 'border-slate-200/90 bg-white/95 text-slate-800 hover:bg-white'
                          }`}
                        >
                          {isSavingThisSticker ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
                              <span>Salvando...</span>
                            </>
                          ) : isStickerSaved ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#0E7A34]" />
                              <span>Salva nos favoritos</span>
                            </>
                          ) : (
                            <>
                              <Star className="h-3.5 w-3.5 text-[#0E7A34]" />
                              <span>Salvar figurinha</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  ) : msg.type === 'image' ? (
                    <div className="space-y-1.5">
                      {resolvedUrl ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (isPdfMessage(msg, resolvedState?.mimeType)) {
                              setPdfViewerMsg(msg);
                            } else {
                              setLightboxMsg(msg);
                            }
                          }}
                          className="relative block w-full overflow-hidden rounded-xl bg-black/10"
                        >
                          <img
                            src={resolvedUrl}
                            alt={hasRealCaption ? cleanBodyText : 'Foto enviada'}
                            loading={
                              resolvedUrl.startsWith('blob:') || resolvedUrl.startsWith('data:')
                                ? 'eager'
                                : 'lazy'
                            }
                            decoding="async"
                            className="h-52 w-full rounded-xl object-cover sm:h-60"
                          />
                          {msg.deliveryStatus === 'sending' && (
                            <div className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>Enviando...</span>
                            </div>
                          )}
                        </button>
                      ) : (
                        <div className="pr-7">{mediaStatusPlaceholder('Foto', 'open_image')}</div>
                      )}
                      {hasRealCaption && (
                        <p className="px-1.5 text-sm leading-snug">{cleanBodyText}</p>
                      )}
                      {/* Instant WhatsApp-style Save / Share / Forward buttons right on every photo */}
                      {resolvedUrl && (
                        <div
                          className={`flex items-center gap-1 px-1 pt-0.5 ${
                            isMine ? 'border-t border-white/15' : 'border-t border-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSaveMedia(resolvedUrl, 'image')}
                            disabled={mediaBusy}
                            className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'text-emerald-50 hover:bg-white/15'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span>Salvar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleShareMedia(
                                resolvedUrl,
                                'image',
                                hasRealCaption ? msg.text : undefined
                              )
                            }
                            disabled={mediaBusy}
                            className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'text-emerald-50 hover:bg-white/15'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Share2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Compartilhar</span>
                          </button>
                          {onForwardMessage && (
                            <button
                              type="button"
                              onClick={() => handleOpenForward(msg)}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                                isMine
                                  ? 'text-emerald-50 hover:bg-white/15'
                                  : 'text-slate-700 hover:bg-slate-100'
                              }`}
                              title="Encaminhar foto"
                            >
                              <Forward className="h-3.5 w-3.5 shrink-0" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : msg.type === 'video' ? (
                    <div className="space-y-1.5">
                      {resolvedUrl ? (
                        <div className="relative overflow-hidden rounded-xl bg-slate-950">
                          {activatedVideoIds[msg.id] ? (
                            <video
                              data-chatfi-media="1"
                              src={resolvedUrl}
                              controls
                              playsInline
                              autoPlay
                              preload="metadata"
                              onPlay={(e) => stopAllChatMediaExcept(e.currentTarget)}
                              className="max-h-72 w-full rounded-xl bg-black object-contain"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setActivatedVideoIds((prev) => ({ ...prev, [msg.id]: true }))
                              }
                              className="group relative flex h-44 w-full min-w-0 flex-col items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-slate-900 via-slate-950 to-emerald-950/90 px-4 text-white transition hover:brightness-110"
                              aria-label="Reproduzir vídeo"
                            >
                              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30 transition group-hover:scale-105 group-hover:bg-[#0E7A34]">
                                <Play className="ml-0.5 h-5 w-5 fill-white text-white" />
                              </span>
                              <span className="text-xs font-semibold text-white/90">
                                Tocar para reproduzir vídeo
                              </span>
                            </button>
                          )}
                          {(msg.videoDuration || msg.mediaSizeBytes) && (
                            <div className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-md bg-black/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                              <Film className="h-3 w-3" />
                              {msg.videoDuration && <span>{msg.videoDuration}</span>}
                              {msg.mediaSizeBytes && (
                                <span className="opacity-80">
                                  {formatBytesPtBr(msg.mediaSizeBytes)}
                                </span>
                              )}
                            </div>
                          )}
                          {msg.deliveryStatus === 'sending' && (
                            <div className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>Enviando vídeo...</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="pr-7">{mediaStatusPlaceholder('Vídeo', 'play_video')}</div>
                      )}
                      {hasRealCaption && (
                        <p className="px-1.5 text-sm leading-snug">{cleanBodyText}</p>
                      )}
                      {resolvedUrl &&
                        (isLocalOnlyVideoMarker(msg.mediaUrl) ||
                          (parseLocalVideoSizeBytes(msg) || 0) > MAX_VIDEO_RELAY_BYTES) && (
                          <div
                            className={`mx-1 rounded-lg px-2.5 py-1.5 text-[11px] leading-snug ${
                              isMine
                                ? 'bg-white/12 text-emerald-50'
                                : 'bg-amber-50 text-amber-900'
                            }`}
                          >
                            Salvo em qualidade original neste aparelho (sem custo em nuvem). Toque
                            em <strong>Compartilhar</strong> abaixo para enviar o arquivo direto.
                          </div>
                        )}
                      {resolvedUrl && (
                        <div
                          className={`flex items-center gap-1 px-1 pt-0.5 ${
                            isMine ? 'border-t border-white/15' : 'border-t border-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSaveMedia(resolvedUrl, 'video')}
                            disabled={mediaBusy}
                            className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'text-emerald-50 hover:bg-white/15'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5 shrink-0" />
                            <span>Salvar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleShareMedia(
                                resolvedUrl,
                                'video',
                                hasRealCaption ? msg.text : undefined
                              )
                            }
                            disabled={mediaBusy}
                            className={`flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition ${
                              isMine
                                ? 'text-emerald-50 hover:bg-white/15'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Share2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Compartilhar</span>
                          </button>
                          {onForwardMessage && (
                            <button
                              type="button"
                              onClick={() => handleOpenForward(msg)}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                                isMine
                                  ? 'text-emerald-50 hover:bg-white/15'
                                  : 'text-slate-700 hover:bg-slate-100'
                              }`}
                              title="Encaminhar vídeo"
                            >
                              <Forward className="h-3.5 w-3.5 shrink-0" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : msg.type === 'order_card' ? (
                    <ChatOrderFlowCard
                      msg={msg}
                      order={msg.orderId ? ordersById?.get(msg.orderId) : undefined}
                      ordersSynced={ordersSynced}
                      isDeletedOrder={Boolean(msg.orderId && deletedOrderIds?.has(msg.orderId))}
                      onEnsureOrderLoaded={onEnsureOrderLoaded}
                      myUid={myUid}
                      isMine={isMine}
                      resellerSavedAddress={resellerSavedAddress}
                      resellerSavedVolumeNote={resellerSavedVolumeNote}
                      onInspectOrder={onInspectOrder}
                      onConfirmOrder={onConfirmOrderInChat}
                      onPayOrder={onPayOrderInChat}
                      onRefreshPaymentStatus={onRefreshOrderPaymentInChat}
                      onSubmitDeliveryDetails={onSubmitOrderDeliveryInChat}
                      onSubmitFactoryDeliveryDetails={onSubmitOrderFactoryDeliveryInChat}
                      onSubmitShippingReceipt={onSubmitOrderReceiptInChat}
                      onConfirmDelivered={onConfirmOrderDeliveredInChat}
                      onRateOrder={onRateOrderInChat}
                      existingReviewStars={
                        msg.orderId ? (reviewedOrderStarsByOrderId?.get(msg.orderId) ?? null) : null
                      }
                      onNotify={onNotify}
                    />
                  ) : msg.type === 'poll' ? (
                    <GroupPollCard
                      poll={groupInfo?.pollsById[msg.pollId || '']}
                      fallbackQuestion={msg.text}
                      votes={pollVotesById[msg.pollId || ''] || []}
                      myUid={myUid}
                      myName={myName}
                      isMine={isMine}
                      isAdmin={Boolean(groupInfo?.isAdmin)}
                      onNotify={onNotify}
                    />
                  ) : msg.type === 'billing_reminder' ? (
                    <div
                      className={`mr-6 rounded-xl border p-3 ${
                        isMine
                          ? 'border-orange-300/40 bg-orange-500/20 text-white'
                          : 'border-orange-200 bg-orange-50 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <Receipt className="h-4 w-4 text-[#F97316]" />
                        <span>Lembrete Financeiro {msg.orderCode || ''}</span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed">{msg.text}</p>
                    </div>
                  ) : (() => {
                    const parsedLocation = parseLocationMessage(cleanBodyText);
                    if (parsedLocation) {
                      const isCurrentLoc = parsedLocation.mode === 'current';
                      return (
                        <div className="w-[min(250px,100%)] max-w-full space-y-2 pr-5">
                          <button
                            type="button"
                            onClick={() =>
                              setViewingLocation({
                                location: parsedLocation,
                                senderName: isMine ? myName : peer.name,
                              })
                            }
                            className={`group block w-full overflow-hidden rounded-xl border text-left transition ${
                              isMine
                                ? 'border-white/25 bg-white/10 hover:bg-white/15'
                                : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                            }`}
                          >
                            <div
                              className={`relative flex h-24 w-full items-center justify-center overflow-hidden ${
                                isCurrentLoc
                                  ? 'bg-gradient-to-br from-emerald-600 via-emerald-700 to-teal-800'
                                  : 'bg-gradient-to-br from-sky-600 via-sky-700 to-blue-900'
                              }`}
                            >
                              <div className="absolute inset-0 opacity-20 [background-image:linear-gradient(to_right,#fff_1px,transparent_1px),linear-gradient(to_bottom,#fff_1px,transparent_1px)] [background-size:20px_20px]" />
                              <div className="relative flex flex-col items-center">
                                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#0E7A34] shadow-md transition group-hover:scale-105">
                                  <MapPin
                                    className={`h-5 w-5 ${
                                      isCurrentLoc ? 'text-[#0E7A34]' : 'text-[#0284C7]'
                                    }`}
                                  />
                                </span>
                                <span className="mt-1.5 rounded-full bg-black/35 px-2.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                                  {isCurrentLoc ? 'Localização atual' : 'Localização fixa'}
                                </span>
                              </div>
                            </div>
                            <div className="p-2.5">
                              {parsedLocation.label && (
                                <p className="line-clamp-2 text-xs font-bold leading-snug">
                                  {parsedLocation.label}
                                </p>
                              )}
                              {parsedLocation.address && (
                                <p
                                  className={`mt-0.5 line-clamp-2 text-[11px] leading-snug ${
                                    isMine ? 'text-emerald-100/90' : 'text-slate-600'
                                  }`}
                                >
                                  {parsedLocation.address}
                                </p>
                              )}
                              <p
                                className={`mt-1 font-mono text-[10px] ${
                                  isMine ? 'text-emerald-100/80' : 'text-slate-500'
                                }`}
                              >
                                {parsedLocation.lat.toFixed(6)}, {parsedLocation.lng.toFixed(6)}
                                {parsedLocation.accuracyMeters
                                  ? ` · ~${parsedLocation.accuracyMeters} m`
                                  : ''}
                              </p>
                            </div>
                          </button>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setViewingLocation({
                                  location: parsedLocation,
                                  senderName: isMine ? myName : peer.name,
                                })
                              }
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                                isMine
                                  ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
                                  : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
                              }`}
                            >
                              <MapPin className="h-3.5 w-3.5 shrink-0" />
                              <span>Ver no mapa</span>
                            </button>
                            <a
                              href={parsedLocation.mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                                isMine
                                  ? 'bg-white/15 text-white hover:bg-white/25'
                                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <Navigation className="h-3.5 w-3.5 shrink-0" />
                              <span>Abrir Maps</span>
                            </a>
                          </div>
                        </div>
                      );
                    }
                    const parsedContact = parseContactMessage(cleanBodyText);
                    if (parsedContact) {
                      const isSavingContact = savingContactMsgIds.has(msg.id);
                      const isSavedContact = savedContactMsgIds.has(msg.id);
                      return (
                        <div className="w-[min(260px,100%)] max-w-full space-y-2 pr-5">
                          <div
                            className={`overflow-hidden rounded-xl border p-3 ${
                              isMine
                                ? 'border-white/25 bg-white/10 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-900'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-extrabold shadow-xs ${
                                  isMine
                                    ? 'bg-white text-[#0E7A34]'
                                    : 'bg-amber-500 text-white'
                                }`}
                              >
                                {getContactInitials(parsedContact.name)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <span
                                  className={`block text-[10px] font-bold uppercase tracking-wide ${
                                    isMine ? 'text-emerald-100/90' : 'text-amber-700'
                                  }`}
                                >
                                  Contato compartilhado
                                </span>
                                <p className="truncate text-sm font-bold leading-snug">
                                  {parsedContact.name}
                                </p>
                                <p
                                  className={`truncate text-xs font-medium ${
                                    isMine ? 'text-emerald-100' : 'text-slate-600'
                                  }`}
                                >
                                  {parsedContact.phone}
                                </p>
                              </div>
                            </div>
                            {parsedContact.email && (
                              <div
                                className={`mt-2 flex items-center gap-1.5 border-t pt-2 text-[11px] ${
                                  isMine
                                    ? 'border-white/15 text-emerald-100/95'
                                    : 'border-slate-200 text-slate-600'
                                }`}
                              >
                                <Mail className="h-3.5 w-3.5 shrink-0 opacity-80" />
                                <span className="truncate">{parsedContact.email}</span>
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              disabled={isSavingContact}
                              onClick={async () => {
                                if (onSaveSharedContact) {
                                  setSavingContactMsgIds((prev) => new Set(prev).add(msg.id));
                                  try {
                                    await onSaveSharedContact(parsedContact);
                                    setSavedContactMsgIds((prev) => new Set(prev).add(msg.id));
                                  } catch {
                                    onNotify?.('Não foi possível salvar o contato na agenda agora.');
                                  } finally {
                                    setSavingContactMsgIds((prev) => {
                                      const next = new Set(prev);
                                      next.delete(msg.id);
                                      return next;
                                    });
                                  }
                                } else {
                                  downloadContactVcard(parsedContact);
                                  onNotify?.('Arquivo .vcf do contato baixado!');
                                }
                              }}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition disabled:opacity-60 ${
                                isMine
                                  ? 'bg-white text-[#0E7A34] hover:bg-emerald-50'
                                  : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
                              }`}
                            >
                              {isSavingContact ? (
                                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                              ) : isSavedContact ? (
                                <Check className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <UserPlus className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>{isSavedContact ? 'Salvo' : 'Salvar'}</span>
                            </button>

                            {onStartChatWithSharedContact ? (
                              <button
                                type="button"
                                onClick={() => void onStartChatWithSharedContact(parsedContact)}
                                className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                                  isMine
                                    ? 'bg-white/15 text-white hover:bg-white/25'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                                <span>Conversar</span>
                              </button>
                            ) : (
                              <a
                                href={buildContactTelHref(parsedContact.phone)}
                                className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                                  isMine
                                    ? 'bg-white/15 text-white hover:bg-white/25'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <Phone className="h-3.5 w-3.5 shrink-0" />
                                <span>Ligar</span>
                              </a>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            <a
                              href={buildContactTelHref(parsedContact.phone)}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                                isMine
                                  ? 'bg-white/10 text-emerald-50 hover:bg-white/20'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              <Phone className="h-3 w-3 shrink-0" />
                              <span>Ligar</span>
                            </a>
                            <button
                              type="button"
                              onClick={async () => {
                                const outcome = await shareRealZapeiInvite(
                                  parsedContact.name,
                                  parsedContact.phone
                                );
                                onNotify?.(
                                  outcome === 'shared'
                                    ? `Convite do ChatFi compartilhado com ${parsedContact.name}!`
                                    : `Link de convite copiado para ${parsedContact.name}!`
                                );
                              }}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                                isMine
                                  ? 'bg-amber-400/25 text-white hover:bg-amber-400/35'
                                  : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                              }`}
                            >
                              <Share2 className="h-3 w-3 shrink-0" />
                              <span>Convidar</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(parsedContact.phone);
                                  onNotify?.('Número copiado!');
                                } catch {
                                  onNotify?.(parsedContact.phone);
                                }
                              }}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                                isMine
                                  ? 'bg-white/10 text-emerald-50 hover:bg-white/20'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              <Copy className="h-3 w-3 shrink-0" />
                              <span>Copiar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                downloadContactVcard(parsedContact);
                                onNotify?.('Cartão .vcf salvo para importar na agenda do celular.');
                              }}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition ${
                                isMine
                                  ? 'bg-white/10 text-emerald-50 hover:bg-white/20'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              <Download className="h-3 w-3 shrink-0" />
                              <span>Baixar .vcf</span>
                            </button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <p className="whitespace-pre-wrap pr-6 text-sm leading-relaxed">
                        {cleanBodyText}
                      </p>
                    );
                  })()}

                  <div
                    className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                      isStickerReady && !parsedQuote
                        ? 'ml-auto w-fit rounded-full bg-black/55 px-2 py-0.5 text-white/95'
                        : `${msg.type === 'image' || msg.type === 'video' ? 'px-1.5 pb-0.5' : ''} ${
                            isMine
                              ? 'text-emerald-100/85'
                              : isAudioListened
                                ? 'text-sky-700/80'
                                : 'text-slate-400'
                          }`
                    }`}
                  >
                    {msg.viaMesh && (
                      <span
                        title="Entregue via rede local Mesh"
                        className="inline-flex items-center gap-0.5 opacity-90"
                      >
                        <Radio className="h-3 w-3" />
                      </span>
                    )}
                    <span className="font-mono tabular-nums whitespace-nowrap">
                      {msgDateLabel} {msgTimeLabel}
                    </span>
                    {isMine &&
                      (msg.deliveryStatus === 'pending' || msg.deliveryStatus === 'sending' ? (
                        <span
                          title="Aguardando rede"
                          className="inline-flex items-center gap-0.5 text-amber-200"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          <span className="text-[9px] font-semibold">
                            {msg.deliveryStatus === 'sending' ? 'Enviando...' : 'Aguardando rede'}
                          </span>
                        </span>
                      ) : msg.mediaDelivered === false || msg.deliveryStatus === 'sent' ? (
                        <span
                          title={
                            msg.mediaDelivered === false
                              ? 'Enviada — aguardando destinatário conectar'
                              : 'Enviada — aguardando contato conectar à internet'
                          }
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-100/80" />
                        </span>
                      ) : (
                        <CheckCheck className="h-3.5 w-3.5 text-sky-300" />
                      ))}
                  </div>
                </div>
                </div>
              </React.Fragment>
            );
          })
        )}
            <div ref={endRef} />
          </div>
        </div>

        {/* Floating Quick Scroll-to-Bottom Button (appears when reading older messages) */}
        {showScrollToBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            aria-label="Rolar para o final da conversa"
            title="Ir para as mensagens mais recentes"
            className="absolute bottom-3.5 right-3.5 sm:right-5 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-slate-200/90 bg-white/95 text-slate-700 shadow-lg backdrop-blur-md transition hover:bg-slate-50 active:scale-95 dark:border-slate-700 dark:bg-[#1f2c34]/95 dark:text-slate-100 dark:hover:bg-[#273640]"
          >
            <ChevronDown className="h-5 w-5" />
            {pendingNewMessagesCount > 0 && (
              <span className="absolute -top-2 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0E7A34] px-1.5 text-[10px] font-bold text-white shadow-sm ring-2 ring-white dark:ring-[#1f2c34]">
                {pendingNewMessagesCount > 99 ? '99+' : pendingNewMessagesCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Media Error Banner */}
      {mediaError && (
        <div className="flex items-center justify-between border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <span>{mediaError}</span>
          <button
            type="button"
            onClick={() => setMediaError('')}
            className="ml-2 text-amber-700 hover:text-amber-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* WhatsApp-style Reply Preview Bar */}
      {replyingTo && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2">
          <div className="min-w-0 flex-1 rounded-r-lg border-l-[3.5px] border-[#0E7A34] bg-[#0E7A34]/[0.06] py-1 pl-2.5 pr-2">
            <p className="truncate text-xs font-bold text-[#0E7A34]">
              {replyingTo.senderName === myName ? 'Você' : replyingTo.senderName}
            </p>
            <p className="truncate text-xs text-slate-600">{replyingTo.snippet}</p>
          </div>
          <button
            type="button"
            onClick={() => setReplyingTo(null)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            aria-label="Cancelar resposta"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Sticker Picker Drawer — mounted ONLY when opened to save memory and battery */}
      {showStickerPicker && !recording && !isPeerBlocked && (
        <StickerPickerDrawer
          open
          savedStickers={savedStickers}
          sending={sendingSticker || sending}
          onClose={() => setShowStickerPicker(false)}
          onSendSavedSticker={handleSendSavedSticker}
          onSendStarterSticker={handleSendStarterSticker}
          onRemoveSavedSticker={async (id) => {
            await removeSavedSticker(id);
            notify('Figurinha removida dos favoritos.');
          }}
          onOpenStickerCreator={() => setShowStickerCreator(true)}
        />
      )}

      {/* Lazy-Loaded AI & Local Sticker Creator Modal (loaded only when opened) */}
      {showStickerCreator && (
        <Suspense fallback={null}>
          <LazyStickerCreatorModal
            onClose={() => setShowStickerCreator(false)}
            onShareSticker={async (blob, savedStickerId) => {
              await handleSendStickerBlob(blob, savedStickerId);
              setShowStickerPicker(false);
            }}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* "+" Attachment Options Sheet (Arquivo, Imagem, Vídeo, Localização) */}
      {showAttachMenu && !recording && !isPeerBlocked && (
        <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-3 shadow-[0_-6px_20px_rgba(15,23,42,0.06)] sm:px-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Anexar na conversa
            </span>
            <button
              type="button"
              onClick={() => setShowAttachMenu(false)}
              aria-label="Fechar opções de anexo"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className={`grid gap-2 ${groupInfo ? 'grid-cols-3 sm:grid-cols-5' : 'grid-cols-4'}`}>
            <button
              type="button"
              onClick={() => {
                setShowAttachMenu(false);
                photoGalleryInputRef.current?.click();
              }}
              className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-slate-50/80 px-1.5 py-2.5 transition hover:border-emerald-200 hover:bg-emerald-50/70 active:scale-95"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow-sm">
                <ImageIcon className="h-5 w-5" />
              </span>
              <span className="text-center text-[11px] font-bold leading-tight text-slate-800">
                Fotos e Vídeos
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowAttachMenu(false);
                fileInputRef.current?.click();
              }}
              className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-slate-50/80 px-1.5 py-2.5 transition hover:border-indigo-200 hover:bg-indigo-50/70 active:scale-95"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-600 text-white shadow-sm">
                <FileText className="h-5 w-5" />
              </span>
              <span className="text-center text-[11px] font-bold leading-tight text-slate-800">
                Documento
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowAttachMenu(false);
                setShowLocationPicker(true);
              }}
              className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-slate-50/80 px-1.5 py-2.5 transition hover:border-sky-200 hover:bg-sky-50/70 active:scale-95"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0284C7] text-white shadow-sm">
                <MapPin className="h-5 w-5" />
              </span>
              <span className="text-center text-[11px] font-bold leading-tight text-slate-800">
                Localização
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowAttachMenu(false);
                setShowContactPicker(true);
              }}
              className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-slate-50/80 px-1.5 py-2.5 transition hover:border-amber-200 hover:bg-amber-50/70 active:scale-95"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-white shadow-sm">
                <UserPlus className="h-5 w-5" />
              </span>
              <span className="text-center text-[11px] font-bold leading-tight text-slate-800">
                Contato
              </span>
            </button>

            {groupInfo && (
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setShowCreatePollModal(true);
                }}
                className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-100 bg-slate-50/80 px-1.5 py-2.5 transition hover:border-teal-200 hover:bg-teal-50/70 active:scale-95"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-teal-600 text-white shadow-sm">
                  <BarChart3 className="h-5 w-5" />
                </span>
                <span className="text-center text-[11px] font-bold leading-tight text-slate-800">
                  Enquete
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Camera Action Sheet (Native Camera: Tirar foto vs Gravar vídeo + Gallery fallback) */}
      {showCameraMenu && !recording && !isPeerBlocked && (
        <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-2.5 shadow-[0_-6px_20px_rgba(15,23,42,0.06)] sm:px-5">
          <div className="flex items-center justify-between gap-2">
            <div className="grid flex-1 grid-cols-2 gap-2">
              <button
                type="button"
                onClick={triggerNativePhotoCapture}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] active:scale-95"
              >
                <Camera className="h-4 w-4 shrink-0" />
                <span>Tirar foto</span>
              </button>
              <button
                type="button"
                onClick={triggerNativeVideoCapture}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-[#0E7A34] transition hover:bg-emerald-100 active:scale-95"
              >
                <Video className="h-4 w-4 shrink-0" />
                <span>Gravar vídeo</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowCameraMenu(false)}
              aria-label="Fechar opções da câmera"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Câmera nativa em qualidade original · vídeos sem limite de tamanho</span>
            <button
              type="button"
              onClick={() => {
                setShowCameraMenu(false);
                photoGalleryInputRef.current?.click();
              }}
              className="font-semibold text-[#0E7A34] hover:underline"
            >
              Escolher da galeria
            </button>
          </div>
        </div>
      )}

      {/* Composer — Clean Minimal Bar (+, Input, Camera, Mic/Send) */}
      <footer className="relative shrink-0 border-t border-emerald-950/10 bg-white px-safe pt-2 pb-safe-dock shadow-[0_-4px_14px_rgba(4,61,27,0.05)] sm:px-4">
        {/* WhatsApp-style Floating Padlock Track (appears directly above Mic while holding) */}
        {recording && !recordingLocked && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-2 bottom-[calc(100%+14px)] z-30 flex flex-col items-center sm:right-4"
            style={{
              transform: `translateY(${Math.round(micDragOffset.y * 0.45)}px)`,
            }}
          >
            <div
              className={`flex flex-col items-center gap-1 rounded-full border px-2 py-2.5 shadow-lg backdrop-blur-md transition-colors ${
                micDragOffset.y <= -32
                  ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                  : 'border-emerald-900/15 bg-white/95 text-[#0E7A34] dark:border-slate-700 dark:bg-[#1f2c34]/95 dark:text-emerald-300'
              }`}
            >
              {micDragOffset.y <= -32 ? (
                <Lock className="h-4 w-4" />
              ) : (
                <LockOpen className="h-4 w-4" />
              )}
              <ChevronUp className="h-3.5 w-3.5 animate-bounce opacity-80" />
            </div>
          </div>
        )}

        {/* Quick-Tap Tooltip (when user taps Mic instead of holding) */}
        {showMicHoldHint && !recording && (
          <div className="pointer-events-none absolute right-2 bottom-[calc(100%+10px)] z-30 max-w-[260px] rounded-xl bg-[#0D2B3E] px-3 py-1.5 text-[11px] font-semibold text-white shadow-lg sm:right-4">
            Segure para gravar · Arraste ↑ para travar
          </div>
        )}
        {/* Batch Upload Progress Bar (non-blocking while sending up to 100 photos/videos) */}
        {batchUploadProgress && (
          <div className="mb-2 rounded-2xl border border-emerald-200/90 bg-emerald-50/90 px-3 py-2 dark:border-emerald-800/60 dark:bg-emerald-950/60">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 font-bold text-[#0E7A34] dark:text-emerald-300">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span className="truncate">
                  Enviando mídias: {batchUploadProgress.completed + batchUploadProgress.failed} de{' '}
                  {batchUploadProgress.total}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  batchUploadCancelledRef.current = true;
                }}
                className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-red-600 ring-1 ring-red-200 transition hover:bg-red-50 active:scale-95"
              >
                Cancelar
              </button>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-emerald-200/70 dark:bg-emerald-900/60">
              <div
                className="h-full rounded-full bg-[#0E7A34] transition-all duration-200"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      ((batchUploadProgress.completed + batchUploadProgress.failed) /
                        Math.max(1, batchUploadProgress.total)) *
                        100
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Strictly documents / files picker (supports multiple files up to 100) */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.xml"
          onChange={handleImagePicked}
          className="hidden"
        />
        {/* Unified photo & video gallery picker (supports selecting up to 100 photos & videos at once) */}
        <input
          ref={photoGalleryInputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          onChange={handleImagePicked}
          className="hidden"
        />
        {/* Add-more picker triggered from inside single or batch preview modal */}
        <input
          ref={batchAddMoreInputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          onChange={handleAppendMoreToBatch}
          className="hidden"
        />
        {/* Native device video camera capture (uses capture="environment" on mobile, native picker on desktop) */}
        <input
          ref={nativeVideoCameraRef}
          type="file"
          accept="video/*"
          capture={isMobileCaptureDevice() ? 'environment' : undefined}
          onChange={handleVideoPicked}
          className="hidden"
        />
        {/* Native device photo camera capture (uses capture="environment" on mobile, native picker on desktop) */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture={isMobileCaptureDevice() ? 'environment' : undefined}
          onChange={handleImagePicked}
          className="hidden"
        />

        {activeOrderPrefillBar && !isPeerBlocked && !recording && (
          <div className="mb-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[11px] font-bold text-[#0E7A34]">
                Pedido {activeOrderPrefillBar.orderCode}
                {activeOrderPrefillBar.participantLabel
                  ? ` · ${activeOrderPrefillBar.participantLabel}`
                  : ''}{' '}
                · Escolha ou edite o motivo:
              </p>
              <button
                type="button"
                onClick={() => setActiveOrderPrefillBar(null)}
                aria-label="Fechar sugestões de motivo"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-emerald-800/70 hover:bg-emerald-100 hover:text-emerald-950"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {activeOrderPrefillBar.quickReasons.map((reason) => {
                const isSelected = activeOrderPrefillBar.selectedReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => {
                      const nextText = `${activeOrderPrefillBar.basePrefix}${reason}.`;
                      setDraft(nextText);
                      setActiveOrderPrefillBar((prev) =>
                        prev ? { ...prev, selectedReason: reason } : null
                      );
                      window.requestAnimationFrame(() => {
                        const el = composerInputRef.current;
                        if (!el) return;
                        el.style.height = 'auto';
                        el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
                        el.focus({ preventScroll: true });
                      });
                    }}
                    className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                      isSelected
                        ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                        : 'border-emerald-200 bg-white text-[#0E7A34] hover:bg-emerald-100/70'
                    }`}
                  >
                    {reason}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {isPeerBlocked ? (
          <div className="flex w-full items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2 text-red-700">
              <Ban className="h-4 w-4 shrink-0" />
              <span className="truncate font-semibold">
                Você bloqueou {peer.name}. Desbloqueie para enviar mensagens.
              </span>
            </div>
            {onToggleBlockPeer && (
              <button
                type="button"
                onClick={onToggleBlockPeer}
                className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#0E7A34] ring-1 ring-emerald-200 hover:bg-emerald-50"
              >
                Desbloquear
              </button>
            )}
          </div>
        ) : recording && recordingLocked ? (
          <div className="chatfi-record-capsule flex w-full items-center justify-between gap-2.5 rounded-full py-1.5 pl-1.5 pr-1.5 sm:gap-3">
            {/* Discard recording button on the left (ergonomic thumb reach) */}
            <button
              type="button"
              onClick={cancelRecording}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-500 shadow-xs transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 active:scale-95"
              title="Descartar gravação"
              aria-label="Descartar gravação"
            >
              <Trash2 className="h-4 w-4" />
            </button>

            {/* Glowing live emerald mic badge + lock icon + crisp timer */}
            <div className="flex shrink-0 items-center gap-2">
              <div className="relative flex h-7 w-7 items-center justify-center">
                <span className="chatfi-mic-ripple absolute inset-0 rounded-full bg-[#16A34A]/30" />
                <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow-xs">
                  <Mic className="h-3.5 w-3.5" />
                </span>
                <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-white text-[#0E7A34] shadow-xs ring-1 ring-emerald-200">
                  <Lock className="h-2 w-2" />
                </span>
              </div>
              <span className="font-mono text-sm font-extrabold tracking-tight text-[#0D3B22] tabular-nums dark:text-emerald-200">
                {Math.floor(recordSeconds / 60)}:
                {(recordSeconds % 60).toString().padStart(2, '0')}
              </span>
            </div>

            {/* Organic animated live emerald voice waveform bars */}
            <div
              aria-hidden="true"
              className="flex h-7 min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden px-1"
            >
              {[
                36, 62, 84, 48, 95, 70, 42, 88, 100, 64, 82, 46, 92, 68, 52, 78, 44, 58,
              ].map((heightPct, idx) => (
                <span
                  key={idx}
                  className="chatfi-voice-bar w-[3px] shrink-0 rounded-full bg-gradient-to-t from-[#0E7A34] to-[#4ADE80]"
                  style={{
                    height: `${Math.max(8, Math.round((heightPct / 100) * 24))}px`,
                    animationDelay: `${(idx * 75) % 900}ms`,
                    animationDuration: `${850 + (idx % 5) * 140}ms`,
                  }}
                />
              ))}
            </div>

            {/* Tactile ChatFi emerald send button */}
            <button
              type="button"
              onClick={() => void stopAndSendRecording()}
              title="Enviar áudio"
              aria-label="Enviar áudio"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#16A34A] to-[#0B662B] text-white shadow-md shadow-emerald-600/25 transition hover:brightness-110 active:scale-95 sm:h-11 sm:w-11"
            >
              <Send className="h-4 w-4 translate-x-[0.5px]" />
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleSubmitText}
            className="flex w-full min-w-0 items-end gap-1.5 sm:gap-2"
          >
            {/* Stable left slot so the right-side Mic button DOM node NEVER unmounts during hold-to-record */}
            <div className="flex min-w-0 flex-1 items-end gap-1.5 sm:gap-2">
              {recording ? (
                <div className="chatfi-record-capsule flex min-h-[40px] w-full min-w-0 select-none items-center justify-between gap-2 rounded-full py-1.5 pl-3 pr-2.5 touch-none sm:min-h-[44px]">
                  {/* Live recording dot + timer */}
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.7)]" />
                    <span className="font-mono text-sm font-extrabold tracking-tight text-[#0D3B22] tabular-nums dark:text-emerald-200">
                      {Math.floor(recordSeconds / 60)}:
                      {(recordSeconds % 60).toString().padStart(2, '0')}
                    </span>
                  </div>

                  {/* Slide-left-to-cancel hint (follows thumb drag smoothly) */}
                  <div
                    className={`flex min-w-0 flex-1 items-center justify-center gap-1 overflow-hidden text-xs font-semibold transition-colors ${
                      micDragOffset.x <= -48 ? 'text-red-600' : 'text-slate-500 dark:text-slate-300'
                    }`}
                    style={{
                      transform: `translateX(${Math.round(micDragOffset.x * 0.45)}px)`,
                    }}
                  >
                    <ChevronLeft className="h-4 w-4 shrink-0" />
                    <span className="truncate">
                      {micDragOffset.x <= -48 ? 'Solte para cancelar' : 'Deslize para cancelar'}
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCameraMenu(false);
                      setShowStickerPicker(false);
                      setShowAttachMenu((v) => !v);
                    }}
                    disabled={sending}
                    title="Anexar arquivo, imagem, vídeo ou localização"
                    className={`flex h-9 w-9 min-[360px]:h-10 min-[360px]:w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 sm:h-11 sm:w-11 ${
                      showAttachMenu
                        ? 'bg-[#0E7A34] text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-emerald-50 hover:text-[#0E7A34]'
                    }`}
                    aria-label="Abrir opções de anexo"
                  >
                    <Plus
                      className={`h-5 w-5 transition-transform duration-200 ${
                        showAttachMenu ? 'rotate-45' : ''
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowAttachMenu(false);
                      setShowCameraMenu(false);
                      setShowStickerPicker((v) => !v);
                    }}
                    disabled={sending}
                    title="Figurinhas salvas e pacote ChatFi"
                    className={`flex h-9 w-9 min-[360px]:h-10 min-[360px]:w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 sm:h-11 sm:w-11 ${
                      showStickerPicker
                        ? 'bg-[#0E7A34] text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-emerald-50 hover:text-[#0E7A34]'
                    }`}
                    aria-label="Abrir figurinhas"
                  >
                    <Sticker className="h-5 w-5" />
                  </button>

                  <textarea
                    ref={composerInputRef}
                    rows={1}
                    enterKeyHint="enter"
                    value={draft}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setDraft(nextVal);
                      if (nextVal.trim().length > 0) {
                        markTypingIndicator();
                      } else {
                        clearTypingIndicator();
                      }
                    }}
                    onFocus={() => {
                      setShowAttachMenu(false);
                      setShowCameraMenu(false);
                      setShowStickerPicker(false);
                    }}
                    onBlur={() => clearTypingIndicator()}
                    placeholder="Mensagem"
                    className="min-h-[38px] min-[360px]:min-h-[40px] max-h-32 min-w-0 flex-1 resize-none overflow-y-auto rounded-[22px] border border-slate-200/90 bg-[#F3F7F4] px-3.5 min-[360px]:px-4 py-2 min-[360px]:py-2.5 text-sm leading-5 text-slate-900 placeholder:text-slate-400 transition focus:border-[#0E7A34] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15 sm:min-h-[44px]"
                  />

                  <button
                    type="button"
                    onClick={() => {
                      setShowAttachMenu(false);
                      setShowStickerPicker(false);
                      setShowCameraMenu((v) => !v);
                    }}
                    disabled={sending}
                    title="Tirar foto ou gravar vídeo"
                    className={`flex h-9 w-9 min-[360px]:h-10 min-[360px]:w-10 shrink-0 items-center justify-center rounded-full transition active:scale-95 sm:h-11 sm:w-11 ${
                      showCameraMenu
                        ? 'bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]/30'
                        : 'text-slate-600 hover:bg-emerald-50 hover:text-[#0E7A34]'
                    }`}
                    aria-label="Câmera: tirar foto ou gravar vídeo"
                  >
                    <Camera className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {draft.trim() && !recording ? (
              <button
                key="composer-send-btn"
                type="submit"
                disabled={sending}
                className="flex h-9 w-9 min-[360px]:h-10 min-[360px]:w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#16A34A] to-[#0E7A34] text-white shadow-md shadow-emerald-900/20 transition hover:brightness-105 active:scale-95 disabled:opacity-50 sm:h-11 sm:w-11"
                aria-label="Enviar mensagem"
              >
                <Send className="h-5 w-5" />
              </button>
            ) : (
              <button
                key="composer-mic-btn"
                type="button"
                onPointerDown={handleMicPointerDown}
                onContextMenu={(e) => e.preventDefault()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void startRealRecording({ locked: true });
                  }
                }}
                disabled={sending && !recording}
                title={
                  sending
                    ? 'Enviando...'
                    : 'Segure para gravar e solte para enviar · Arraste para cima para travar'
                }
                style={
                  recording
                    ? {
                        transform: `translate(${Math.round(micDragOffset.x * 0.35)}px, ${Math.round(
                          micDragOffset.y * 0.35
                        )}px) scale(1.16)`,
                        WebkitTouchCallout: 'none',
                      }
                    : { WebkitTouchCallout: 'none' }
                }
                className={`relative flex h-10 w-10 shrink-0 touch-none select-none items-center justify-center rounded-full text-white shadow-md transition-colors disabled:opacity-70 sm:h-11 sm:w-11 ${
                  recording && micDragOffset.x <= -48
                    ? 'z-20 bg-red-500 shadow-lg shadow-red-600/30'
                    : recording
                      ? 'z-20 bg-gradient-to-br from-[#16A34A] to-[#0B662B] shadow-lg shadow-emerald-600/35'
                      : 'bg-gradient-to-br from-[#16A34A] to-[#0E7A34] shadow-emerald-900/20 hover:brightness-105 active:scale-95'
                }`}
                aria-label={
                  recording
                    ? 'Gravando áudio: solte para enviar ou arraste para cima para travar'
                    : sending
                      ? 'Enviando áudio'
                      : 'Segure para gravar áudio'
                }
              >
                {recording && (
                  <span
                    aria-hidden="true"
                    className={`chatfi-mic-ripple pointer-events-none absolute inset-0 rounded-full ${
                      micDragOffset.x <= -48 ? 'bg-red-500/35' : 'bg-[#16A34A]/35'
                    }`}
                  />
                )}
                {sending && !recording ? (
                  <Loader2 className="relative h-5 w-5 animate-spin" />
                ) : (
                  <Mic className="relative h-5 w-5" />
                )}
              </button>
            )}
          </form>
        )}
      </footer>

      {/* WhatsApp-style Photo Caption Preview Modal (before sending) */}
      {pendingPhoto && (
        <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-black text-white">
          <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-safe">
            <button
              type="button"
              onClick={closePendingPhoto}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              aria-label="Cancelar envio de foto"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="text-center">
              <p className="text-sm font-bold">Enviar foto</p>
              <p className="text-[11px] text-white/70">
                Para {peer.name} · {formatBytesPtBr(pendingPhoto.sizeBytes)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => batchAddMoreInputRef.current?.click()}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20"
              title="Adicionar mais fotos ou vídeos (até 100)"
              aria-label="Adicionar mais fotos ou vídeos"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center p-3">
            <img
              src={pendingPhoto.previewUrl}
              alt="Prévia da foto"
              className="max-h-full max-w-full rounded-xl object-contain"
            />
          </div>

          <form
            onSubmit={handleConfirmSendPendingPhoto}
            className="flex shrink-0 items-end gap-2 border-t border-white/10 bg-black/90 px-3 pt-3 pb-safe sm:px-5"
          >
            <textarea
              rows={1}
              enterKeyHint="enter"
              value={pendingPhoto.caption}
              onChange={(e) => {
                const el = e.currentTarget;
                el.style.height = 'auto';
                el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
                setPendingPhoto((prev) =>
                  prev ? { ...prev, caption: e.target.value } : null
                );
              }}
              placeholder="Adicione uma legenda..."
              className="min-h-[44px] max-h-[120px] min-w-0 flex-1 resize-none overflow-y-auto rounded-[22px] border border-white/20 bg-white/10 px-4 py-2.5 text-sm leading-5 text-white placeholder:text-white/55 focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow-lg transition hover:bg-[#0B5D27] active:scale-95"
              aria-label="Confirmar envio da foto"
            >
              <Send className="h-5 w-5" />
            </button>
          </form>
        </div>
      )}

      {/* WhatsApp-style Video Caption Preview Modal (before sending) */}
      {pendingVideo && (
        <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-black text-white">
          <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-safe">
            <button
              type="button"
              onClick={closePendingVideo}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              aria-label="Cancelar envio de vídeo"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="text-center">
              <p className="text-sm font-bold">Enviar vídeo</p>
              <p className="text-[11px] text-white/70">
                Para {peer.name}
                {pendingVideo.durationLabel ? ` · ${pendingVideo.durationLabel}` : ''} ·{' '}
                {formatBytesPtBr(pendingVideo.sizeBytes)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => batchAddMoreInputRef.current?.click()}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20"
              title="Adicionar mais fotos ou vídeos (até 100)"
              aria-label="Adicionar mais fotos ou vídeos"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-3">
            <video
              data-chatfi-media="1"
              src={pendingVideo.previewUrl}
              controls
              playsInline
              onLoadedMetadata={(e) => {
                const secs = Number.isFinite(e.currentTarget.duration)
                  ? Math.max(0, Math.round(e.currentTarget.duration))
                  : 0;
                if (secs > 0) {
                  const mins = Math.floor(secs / 60);
                  const rem = secs % 60;
                  const label = `${mins}:${rem.toString().padStart(2, '0')}`;
                  setPendingVideo((prev) =>
                    prev && !prev.durationLabel ? { ...prev, durationLabel: label } : prev
                  );
                }
              }}
              onPlay={(e) => stopAllChatMediaExcept(e.currentTarget)}
              className="max-h-full max-w-full rounded-xl bg-black"
            />
            {pendingVideo.sizeBytes > MAX_VIDEO_RELAY_BYTES && (
              <div className="max-w-md rounded-xl border border-emerald-400/35 bg-emerald-950/80 px-3.5 py-2 text-center text-[11px] leading-relaxed text-emerald-100">
                Vídeo grande ({formatBytesPtBr(pendingVideo.sizeBytes)}): será salvo em qualidade
                original no seu aparelho sem travar e sem custo em nuvem, registrado na conversa
                com botão <strong>Compartilhar</strong> para envio direto.
              </div>
            )}
          </div>

          <form
            onSubmit={handleConfirmSendPendingVideo}
            className="flex shrink-0 items-end gap-2 border-t border-white/10 bg-black/90 px-3 pt-3 pb-safe sm:px-5"
          >
            <textarea
              rows={1}
              enterKeyHint="enter"
              value={pendingVideo.caption}
              onChange={(e) => {
                const el = e.currentTarget;
                el.style.height = 'auto';
                el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
                setPendingVideo((prev) =>
                  prev ? { ...prev, caption: e.target.value } : null
                );
              }}
              placeholder="Adicione uma legenda para o vídeo..."
              className="min-h-[44px] max-h-[120px] min-w-0 flex-1 resize-none overflow-y-auto rounded-[22px] border border-white/20 bg-white/10 px-4 py-2.5 text-sm leading-5 text-white placeholder:text-white/55 focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow-lg transition hover:bg-[#0B5D27] active:scale-95"
              aria-label="Confirmar envio do vídeo"
            >
              <Send className="h-5 w-5" />
            </button>
          </form>
        </div>
      )}

      {/* WhatsApp-style Multi-Media Batch Preview Modal (up to 100 photos, videos & files at once) */}
      {pendingMediaBatch.length > 0 && (() => {
        const safeIdx = Math.min(activeBatchIndex, pendingMediaBatch.length - 1);
        const activeItem = pendingMediaBatch[safeIdx];
        if (!activeItem) return null;
        return (
          <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-black text-white">
            {/* Top Bar */}
            <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-3 pt-safe">
              <button
                type="button"
                onClick={closePendingMediaBatch}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                aria-label="Cancelar envio em lote"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="min-w-0 text-center">
                <p className="truncate text-sm font-bold">
                  Enviar {pendingMediaBatch.length}{' '}
                  {pendingMediaBatch.length === 1 ? 'mídia' : 'mídias'}
                </p>
                <p className="truncate text-[11px] text-white/70">
                  Para {peer.name} · {safeIdx + 1} de {pendingMediaBatch.length} ·{' '}
                  {formatBytesPtBr(activeItem.sizeBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => removeBatchItemAt(safeIdx)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-red-300 hover:bg-red-500/25 hover:text-red-200"
                title="Remover esta mídia do lote"
                aria-label="Remover esta mídia do lote"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            {/* Center Preview Stage (mounts only 1 active photo/video at a time for low RAM on 100-item batches) */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 py-2">
              {pendingMediaBatch.length > 1 && safeIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveBatchIndex((i) => Math.max(0, i - 1))}
                  className="absolute left-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 transition hover:bg-black/75 active:scale-95"
                  aria-label="Mídia anterior"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}

              {activeItem.kind === 'image' ? (
                <img
                  key={activeItem.id}
                  src={activeItem.previewUrl}
                  alt={`Prévia ${safeIdx + 1}`}
                  className="max-h-full max-w-full rounded-xl object-contain"
                />
              ) : activeItem.kind === 'video' ? (
                <div className="flex max-h-full max-w-full flex-col items-center justify-center gap-2">
                  <video
                    key={activeItem.id}
                    data-chatfi-media="1"
                    src={activeItem.previewUrl}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      const secs = Number.isFinite(e.currentTarget.duration)
                        ? Math.max(0, Math.round(e.currentTarget.duration))
                        : 0;
                      if (secs > 0) {
                        const mins = Math.floor(secs / 60);
                        const rem = secs % 60;
                        const label = `${mins}:${rem.toString().padStart(2, '0')}`;
                        setPendingMediaBatch((prev) =>
                          prev.map((it) =>
                            it.id === activeItem.id && !it.durationLabel
                              ? { ...it, durationLabel: label }
                              : it
                          )
                        );
                      }
                    }}
                    onPlay={(e) => stopAllChatMediaExcept(e.currentTarget)}
                    className="max-h-[60dvh] max-w-full rounded-xl bg-black"
                  />
                  {activeItem.sizeBytes > MAX_VIDEO_RELAY_BYTES && (
                    <span className="rounded-lg bg-emerald-950/85 px-3 py-1 text-[11px] text-emerald-200 ring-1 ring-emerald-500/30">
                      Vídeo grande ({formatBytesPtBr(activeItem.sizeBytes)}) · salvo em qualidade original
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex max-w-xs flex-col items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-6 py-8 text-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0E7A34] text-white shadow-md">
                    {activeItem.kind === 'audio' ? (
                      <Mic className="h-7 w-7" />
                    ) : (
                      <FileText className="h-7 w-7" />
                    )}
                  </span>
                  <p className="break-all text-sm font-bold text-white">{activeItem.name}</p>
                  <p className="text-xs text-white/70">{formatBytesPtBr(activeItem.sizeBytes)}</p>
                </div>
              )}

              {pendingMediaBatch.length > 1 && safeIdx < pendingMediaBatch.length - 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setActiveBatchIndex((i) => Math.min(pendingMediaBatch.length - 1, i + 1))
                  }
                  className="absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 transition hover:bg-black/75 active:scale-95"
                  aria-label="Próxima mídia"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>

            {/* Memory-Safe Horizontal Thumbnail Strip (+ Add more up to 100) */}
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-white/10 bg-black/80 px-3 py-2.5 sm:px-5">
              {pendingMediaBatch.length < MAX_BATCH_MEDIA_FILES && (
                <button
                  type="button"
                  onClick={() => batchAddMoreInputRef.current?.click()}
                  className="flex h-14 w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-white/35 bg-white/10 text-white/90 transition hover:border-emerald-400 hover:bg-white/15 active:scale-95"
                  title={`Adicionar mais mídias (até ${MAX_BATCH_MEDIA_FILES})`}
                  aria-label="Adicionar mais mídias"
                >
                  <Plus className="h-5 w-5" />
                  <span className="text-[9px] font-bold">
                    {pendingMediaBatch.length}/{MAX_BATCH_MEDIA_FILES}
                  </span>
                </button>
              )}

              {pendingMediaBatch.map((item, idx) => {
                const isSelected = idx === safeIdx;
                // Decode at most ~25 nearby image thumbnails at once so 100 high-res photos stay light on iOS RAM
                const shouldDecodeThumb =
                  item.kind === 'image' && Math.abs(idx - safeIdx) <= 12;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveBatchIndex(idx)}
                    className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-xl transition ${
                      isSelected
                        ? 'ring-2 ring-[#4ADE80] scale-[1.03]'
                        : 'opacity-75 ring-1 ring-white/20 hover:opacity-100'
                    }`}
                    aria-label={`Ver mídia ${idx + 1}`}
                  >
                    {shouldDecodeThumb ? (
                      <img
                        src={item.previewUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : item.kind === 'video' ? (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-slate-900 text-emerald-300">
                        <Film className="h-5 w-5" />
                        <span className="mt-0.5 text-[9px] font-bold text-white/80">
                          {item.durationLabel || 'Vídeo'}
                        </span>
                      </div>
                    ) : item.kind === 'image' ? (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-slate-900 text-white/75">
                        <ImageIcon className="h-4 w-4" />
                        <span className="mt-0.5 text-[9px] font-bold">{idx + 1}</span>
                      </div>
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-slate-900 text-indigo-300">
                        <FileText className="h-5 w-5" />
                        <span className="mt-0.5 text-[9px] font-bold text-white/80">{idx + 1}</span>
                      </div>
                    )}
                    <span className="pointer-events-none absolute top-0.5 left-0.5 rounded bg-black/65 px-1 text-[9px] font-bold text-white">
                      {idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Per-item Caption Input + Batch Send Button with Count */}
            <form
              onSubmit={handleConfirmSendPendingMediaBatch}
              className="flex shrink-0 items-end gap-2 border-t border-white/10 bg-black/95 px-3 pt-3 pb-safe sm:px-5"
            >
              <textarea
                rows={1}
                enterKeyHint="enter"
                value={activeItem.caption}
                onChange={(e) => {
                  const val = e.target.value;
                  const el = e.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
                  setPendingMediaBatch((prev) =>
                    prev.map((it) => (it.id === activeItem.id ? { ...it, caption: val } : it))
                  );
                }}
                placeholder={`Legenda para a mídia ${safeIdx + 1} (opcional)...`}
                className="min-h-[44px] max-h-[110px] min-w-0 flex-1 resize-none overflow-y-auto rounded-[22px] border border-white/20 bg-white/10 px-4 py-2.5 text-sm leading-5 text-white placeholder:text-white/55 focus:border-emerald-400 focus:outline-none"
              />
              <button
                type="submit"
                className="relative flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0E7A34] px-4 text-sm font-bold text-white shadow-lg transition hover:bg-[#0B5D27] active:scale-95"
                aria-label={`Enviar ${pendingMediaBatch.length} mídias`}
              >
                <span>{pendingMediaBatch.length}</span>
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        );
      })()}

      {/* Live Video Recorder Modal */}
      {liveVideoRecorderOpen && (
        <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-black text-white">
          <div className="flex shrink-0 items-center justify-between px-4 pb-3 pt-safe">
            <button
              type="button"
              onClick={closeLiveVideoRecorder}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              aria-label="Fechar câmera de vídeo"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="flex flex-col items-center text-center">
              {videoRecording ? (
                <div className="flex items-center gap-2 rounded-full bg-red-600/90 px-3 py-1 text-xs font-bold shadow-sm">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                  <span className="font-mono tabular-nums">
                    {Math.floor(videoRecordSeconds / 60)}:
                    {(videoRecordSeconds % 60).toString().padStart(2, '0')}
                  </span>
                </div>
              ) : (
                <>
                  <p className="text-sm font-bold">Gravar vídeo</p>
                  <p className="text-[11px] text-white/70">Para {peer.name}</p>
                </>
              )}
            </div>
            {!videoRecording ? (
              <button
                type="button"
                onClick={() =>
                  void openLiveVideoRecorder(
                    videoFacingMode === 'environment' ? 'user' : 'environment'
                  )
                }
                title="Alternar câmera"
                aria-label="Alternar câmera frontal ou traseira"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <RefreshCw className="h-4.5 w-4.5" />
              </button>
            ) : (
              <div className="h-10 w-10" />
            )}
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
            <video
              ref={liveVideoPreviewRef}
              autoPlay
              playsInline
              muted
              className={`max-h-full max-w-full rounded-2xl bg-black object-contain ${
                videoFacingMode === 'user' ? '-scale-x-100' : ''
              }`}
            />
          </div>

          <div className="flex shrink-0 items-center justify-center gap-6 border-t border-white/10 bg-black/90 px-4 pt-4 pb-safe">
            {videoRecording ? (
              <>
                <button
                  type="button"
                  onClick={() => stopLiveVideoRecording(true)}
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-red-600/80 active:scale-95"
                  aria-label="Descartar vídeo"
                  title="Descartar gravação"
                >
                  <Trash2 className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => stopLiveVideoRecording(false)}
                  className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white bg-red-600 shadow-lg transition hover:bg-red-700 active:scale-95"
                  aria-label="Parar gravação e continuar"
                  title="Parar e continuar"
                >
                  <span className="h-6 w-6 rounded-md bg-white" />
                </button>
                <div className="h-12 w-12" />
              </>
            ) : (
              <button
                type="button"
                onClick={startLiveVideoRecording}
                className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white bg-white/15 p-1 shadow-lg transition hover:bg-white/25 active:scale-95"
                aria-label="Iniciar gravação de vídeo"
                title="Iniciar gravação de vídeo"
              >
                <span className="h-full w-full rounded-full bg-red-600" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-Screen WhatsApp-Style Photo & Sticker Viewer (Save + Favorites + Share + Forward) */}
      {lightboxMsg &&
        !isPdfMessage(lightboxMsg, resolvedMedia[lightboxMsg.id]?.mimeType) &&
        getResolvedMediaUrl(lightboxMsg) && (() => {
          const isLightboxSticker = isStickerMessage(lightboxMsg);
          const lightboxFp = msgFingerprintById[lightboxMsg.id];
          const isLightboxStickerSaved = Boolean(
            lightboxFp && savedStickerFingerprints.has(lightboxFp)
          );
          const isLightboxSavingSticker = Boolean(savingStickerMsgIds[lightboxMsg.id]);
          return (
        <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-black text-white">
          {/* Viewer Top Bar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black px-3 pb-3 header-pt-safe sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLightboxMsg(null)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                aria-label="Fechar visualização"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">
                  {isLightboxSticker
                    ? `Figurinha · ${lightboxMsg.senderId === myUid ? myName || 'Você' : peer.name}`
                    : lightboxMsg.senderId === myUid
                      ? myName || 'Você'
                      : peer.name}
                </p>
                <p className="text-[11px] text-white/70">
                  {typeof lightboxMsg.createdAtMs === 'number'
                    ? `${formatMessageShortDate(lightboxMsg.createdAtMs)} ${formatMessageClockTime(
                        lightboxMsg.createdAtMs,
                        lightboxMsg.timestamp
                      )}`
                    : lightboxMsg.timestamp}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void handleSaveMedia(getResolvedMediaUrl(lightboxMsg), 'image')
                }
                disabled={mediaBusy}
                title={isLightboxSticker ? 'Baixar imagem da figurinha' : 'Salvar foto'}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <Download className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleShareMedia(
                    getResolvedMediaUrl(lightboxMsg),
                    'image',
                    lightboxMsg.text &&
                      lightboxMsg.text !== 'Foto' &&
                      lightboxMsg.text !== 'Figurinha'
                      ? lightboxMsg.text
                      : undefined
                  )
                }
                disabled={mediaBusy}
                title={isLightboxSticker ? 'Compartilhar figurinha' : 'Compartilhar foto'}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <Share2 className="h-5 w-5" />
              </button>
              {onForwardMessage && (
                <button
                  type="button"
                  onClick={() => handleOpenForward(lightboxMsg)}
                  title={isLightboxSticker ? 'Encaminhar figurinha' : 'Encaminhar foto'}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                >
                  <Forward className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>

          {/* Center Photo / Sticker Canvas */}
          <div className="flex min-h-0 flex-1 items-center justify-center p-2 sm:p-6">
            <img
              src={getResolvedMediaUrl(lightboxMsg)}
              alt={isLightboxSticker ? 'Visualização da figurinha' : lightboxMsg.text || 'Visualização da foto'}
              className={
                isLightboxSticker
                  ? 'max-h-[300px] max-w-[300px] object-contain drop-shadow-xl'
                  : 'max-h-full max-w-full object-contain'
              }
            />
          </div>

          {/* Bottom Caption + Clear Thumb-Friendly Action Bar */}
          <div className="shrink-0 border-t border-white/10 bg-black px-4 pt-3 pb-safe">
            {lightboxMsg.text &&
              lightboxMsg.text.trim() !== 'Foto' &&
              lightboxMsg.text.trim() !== 'Figurinha' &&
              !/^[\w-]+\.(jpe?g|png|webp|heic|gif)$/i.test(lightboxMsg.text.trim()) && (
                <p className="mb-3 text-center text-sm text-white/95">
                  {lightboxMsg.text}
                </p>
              )}
            <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
              {isLightboxSticker ? (
                <button
                  type="button"
                  onClick={() => {
                    if (isLightboxStickerSaved) {
                      void handleRemoveSavedStickerFromMessage(lightboxMsg);
                    } else {
                      void handleSaveStickerMessage(lightboxMsg);
                    }
                  }}
                  disabled={isLightboxSavingSticker}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition active:scale-95 ${
                    isLightboxStickerSaved
                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/35'
                      : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
                  }`}
                >
                  {isLightboxSavingSticker ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : isLightboxStickerSaved ? (
                    <Check className="h-4 w-4 shrink-0" />
                  ) : (
                    <Star className="h-4 w-4 shrink-0" />
                  )}
                  <span className="truncate">
                    {isLightboxStickerSaved ? 'Salva · Remover' : 'Salvar figurinha'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void handleSaveMedia(getResolvedMediaUrl(lightboxMsg), 'image')
                  }
                  disabled={mediaBusy}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25 active:scale-95"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span>Salvar</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  void handleShareMedia(
                    getResolvedMediaUrl(lightboxMsg),
                    'image',
                    lightboxMsg.text &&
                      lightboxMsg.text !== 'Foto' &&
                      lightboxMsg.text !== 'Figurinha'
                      ? lightboxMsg.text
                      : undefined
                  )
                }
                disabled={mediaBusy}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0E7A34] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#0B5D27] active:scale-95"
              >
                <Share2 className="h-4 w-4 shrink-0" />
                <span>Compartilhar</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onForwardMessage
                    ? handleOpenForward(lightboxMsg)
                    : setLightboxMsg(null)
                }
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25 active:scale-95"
              >
                <Forward className="h-4 w-4 shrink-0" />
                <span>Encaminhar</span>
              </button>
            </div>
          </div>
        </div>
          );
        })()}

      {/* Full-Screen PDF Attachment Viewer (Visualizar + Imprimir + Salvar + Compartilhar) */}
      {pdfViewerMsg && getResolvedMediaUrl(pdfViewerMsg) && (
        <div className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col bg-slate-900 text-white">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0D2B3E] px-3 pb-2.5 header-pt-safe sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPdfViewerMsg(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                aria-label="Fechar PDF"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">
                  {pdfViewerMsg.text && pdfViewerMsg.text !== 'Foto'
                    ? pdfViewerMsg.text
                    : 'Documento.pdf'}
                </p>
                <p className="text-[11px] text-slate-300">
                  {pdfViewerMsg.senderId === myUid ? myName || 'Você' : peer.name} ·{' '}
                  {pdfViewerMsg.timestamp}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void handlePrintPdf(
                    getResolvedMediaUrl(pdfViewerMsg),
                    pdfViewerMsg.text && pdfViewerMsg.text !== 'Foto'
                      ? pdfViewerMsg.text
                      : 'Documento.pdf',
                    pdfViewerMsg.id
                  )
                }
                disabled={printingMsgId === pdfViewerMsg.id}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
              >
                {printingMsgId === pdfViewerMsg.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Printer className="h-4 w-4" />
                )}
                <span>Imprimir</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleSaveMedia(
                    getResolvedMediaUrl(pdfViewerMsg),
                    'pdf',
                    pdfViewerMsg.text && pdfViewerMsg.text !== 'Foto'
                      ? pdfViewerMsg.text
                      : 'Documento.pdf'
                  )
                }
                disabled={mediaBusy}
                title="Salvar PDF"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <Download className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleShareMedia(
                    getResolvedMediaUrl(pdfViewerMsg),
                    'pdf',
                    pdfViewerMsg.text && pdfViewerMsg.text !== 'Foto'
                      ? pdfViewerMsg.text
                      : 'Documento.pdf'
                  )
                }
                disabled={mediaBusy}
                title="Compartilhar PDF"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <Share2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            <PdfViewerCanvas
              mediaUrl={getResolvedMediaUrl(pdfViewerMsg)!}
              fileName={
                pdfViewerMsg.text && pdfViewerMsg.text !== 'Foto'
                  ? pdfViewerMsg.text
                  : 'Documento.pdf'
              }
              onDownload={() =>
                void handleSaveMedia(
                  getResolvedMediaUrl(pdfViewerMsg),
                  'pdf',
                  pdfViewerMsg.text && pdfViewerMsg.text !== 'Foto'
                    ? pdfViewerMsg.text
                    : 'Documento.pdf'
                )
              }
            />
          </div>
        </div>
      )}

      {/* WhatsApp-Style Message Action Sheet (Responder, Encaminhar, Salvar, Compartilhar, Copiar) */}
      {actionSheetMsg && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center"
          onClick={() => setActionSheetMsg(null)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl pb-safe sm:pb-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900">Opções da mensagem</p>
                <p className="truncate text-[11px] text-slate-500">
                  {actionSheetMsg.deletedForAll
                    ? actionSheetMsg.senderId === myUid
                      ? 'Você apagou esta mensagem'
                      : 'Esta mensagem foi apagada'
                    : getReplySnippet(actionSheetMsg)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionSheetMsg(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {!actionSheetMsg.deletedForAll && (
                <button
                  type="button"
                  onClick={() => handleStartReply(actionSheetMsg)}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Reply className="h-4 w-4 text-[#0E7A34]" />
                  <span>Responder</span>
                </button>
              )}

              {!actionSheetMsg.deletedForAll &&
                onForwardMessage &&
                (actionSheetMsg.type === 'text' ||
                  ((actionSheetMsg.type === 'image' ||
                    actionSheetMsg.type === 'audio' ||
                    actionSheetMsg.type === 'video') &&
                    Boolean(getResolvedMediaUrl(actionSheetMsg)))) && (
                  <button
                    type="button"
                    onClick={() => handleOpenForward(actionSheetMsg)}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Forward className="h-4 w-4 text-[#0D2B3E]" />
                    <span>Encaminhar para contato</span>
                  </button>
                )}

              {!actionSheetMsg.deletedForAll &&
                actionSheetMsg.type === 'image' &&
                isPdfMessage(actionSheetMsg, resolvedMedia[actionSheetMsg.id]?.mimeType) &&
                getResolvedMediaUrl(actionSheetMsg) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const url = getResolvedMediaUrl(actionSheetMsg);
                        const name =
                          actionSheetMsg.text && actionSheetMsg.text !== 'Foto'
                            ? actionSheetMsg.text
                            : 'Documento.pdf';
                        const id = actionSheetMsg.id;
                        setActionSheetMsg(null);
                        void handlePrintPdf(url, name, id);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Printer className="h-4 w-4 text-[#0D2B3E]" />
                      <span>Imprimir PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const targetMsg = actionSheetMsg;
                        setActionSheetMsg(null);
                        setPdfViewerMsg(targetMsg);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Eye className="h-4 w-4 text-[#0E7A34]" />
                      <span>Visualizar PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = getResolvedMediaUrl(actionSheetMsg);
                        const name =
                          actionSheetMsg.text && actionSheetMsg.text !== 'Foto'
                            ? actionSheetMsg.text
                            : 'Documento.pdf';
                        setActionSheetMsg(null);
                        void handleSaveMedia(url, 'pdf', name);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Download className="h-4 w-4 text-[#0E7A34]" />
                      <span>Salvar PDF no aparelho</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = getResolvedMediaUrl(actionSheetMsg);
                        const cap = actionSheetMsg.text;
                        setActionSheetMsg(null);
                        void handleShareMedia(url, 'pdf', cap);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Share2 className="h-4 w-4 text-[#0E7A34]" />
                      <span>Compartilhar PDF</span>
                    </button>
                  </>
                )}

              {!actionSheetMsg.deletedForAll &&
                actionSheetMsg.type === 'image' &&
                isStickerMessage(actionSheetMsg) &&
                getResolvedMediaUrl(actionSheetMsg) && (() => {
                  const fp = msgFingerprintById[actionSheetMsg.id];
                  const alreadySaved = Boolean(fp && savedStickerFingerprints.has(fp));
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const targetMsg = actionSheetMsg;
                          setActionSheetMsg(null);
                          if (alreadySaved) {
                            void handleRemoveSavedStickerFromMessage(targetMsg);
                          } else {
                            void handleSaveStickerMessage(targetMsg);
                          }
                        }}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Star
                          className={`h-4 w-4 text-[#0E7A34] ${alreadySaved ? 'fill-[#0E7A34]' : ''}`}
                        />
                        <span>
                          {alreadySaved
                            ? 'Remover figurinha dos favoritos'
                            : 'Salvar figurinha nos favoritos'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const url = getResolvedMediaUrl(actionSheetMsg);
                          setActionSheetMsg(null);
                          void handleSaveMedia(url, 'image', 'chatfi-figurinha');
                        }}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Download className="h-4 w-4 text-[#0E7A34]" />
                        <span>Baixar figurinha no aparelho</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const url = getResolvedMediaUrl(actionSheetMsg);
                          setActionSheetMsg(null);
                          void handleShareMedia(url, 'image');
                        }}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Share2 className="h-4 w-4 text-[#0E7A34]" />
                        <span>Compartilhar figurinha</span>
                      </button>
                    </>
                  );
                })()}

              {!actionSheetMsg.deletedForAll &&
                actionSheetMsg.type === 'image' &&
                !isPdfMessage(actionSheetMsg, resolvedMedia[actionSheetMsg.id]?.mimeType) &&
                !isStickerMessage(actionSheetMsg) &&
                getResolvedMediaUrl(actionSheetMsg) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const url = getResolvedMediaUrl(actionSheetMsg);
                      setActionSheetMsg(null);
                      void handleSaveMedia(url, 'image');
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Download className="h-4 w-4 text-[#0E7A34]" />
                    <span>Salvar foto no aparelho</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = getResolvedMediaUrl(actionSheetMsg);
                      const cap = actionSheetMsg.text;
                      setActionSheetMsg(null);
                      void handleShareMedia(url, 'image', cap);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Share2 className="h-4 w-4 text-[#0E7A34]" />
                    <span>Compartilhar foto</span>
                  </button>
                </>
              )}

              {!actionSheetMsg.deletedForAll &&
                actionSheetMsg.type === 'video' &&
                getResolvedMediaUrl(actionSheetMsg) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const url = getResolvedMediaUrl(actionSheetMsg);
                      setActionSheetMsg(null);
                      void handleSaveMedia(url, 'video');
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Download className="h-4 w-4 text-[#0E7A34]" />
                    <span>Salvar vídeo no aparelho</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = getResolvedMediaUrl(actionSheetMsg);
                      const cap = actionSheetMsg.text;
                      setActionSheetMsg(null);
                      void handleShareMedia(url, 'video', cap);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Share2 className="h-4 w-4 text-[#0E7A34]" />
                    <span>Compartilhar vídeo</span>
                  </button>
                </>
              )}

              {!actionSheetMsg.deletedForAll &&
                actionSheetMsg.type === 'audio' &&
                getResolvedMediaUrl(actionSheetMsg) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const url = getResolvedMediaUrl(actionSheetMsg);
                      setActionSheetMsg(null);
                      void handleSaveMedia(url, 'audio');
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Download className="h-4 w-4 text-[#0E7A34]" />
                    <span>Salvar áudio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = getResolvedMediaUrl(actionSheetMsg);
                      setActionSheetMsg(null);
                      void handleShareMedia(url, 'audio');
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Share2 className="h-4 w-4 text-[#0E7A34]" />
                    <span>Compartilhar áudio</span>
                  </button>
                </>
              )}

              {!actionSheetMsg.deletedForAll && actionSheetMsg.type === 'text' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = actionSheetMsg.text;
                      setActionSheetMsg(null);
                      void handleCopyText(txt);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Copy className="h-4 w-4 text-slate-600" />
                    <span>Copiar mensagem</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const txt = actionSheetMsg.text;
                      setActionSheetMsg(null);
                      void handleShareText(txt);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Share2 className="h-4 w-4 text-[#0E7A34]" />
                    <span>Compartilhar texto</span>
                  </button>
                </>
              )}

              {(onDeleteMessagesForMe || onDeleteMessagesForAll) && (
                <>
                  <button
                    type="button"
                    onClick={() => enterSelectionMode(actionSheetMsg.id)}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <CheckSquare className="h-4 w-4 text-[#0E7A34]" />
                    <span>Selecionar várias</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openDeleteConfirmForMessages([actionSheetMsg])}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4 text-red-600" />
                    <span>Apagar mensagem</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp-Style Delete Confirmation Modal ("Apagar para mim" / "Apagar para todos") */}
      {deleteConfirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
          onClick={() => !deletingBusy && setDeleteConfirmTarget(null)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-slate-900">
                  {deleteConfirmTarget.messages.length === 1
                    ? 'Apagar mensagem?'
                    : `Apagar ${deleteConfirmTarget.messages.length} mensagens?`}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {deleteConfirmTarget.allowForAll
                    ? 'Escolha se deseja remover apenas para você ou apagar para todos na conversa.'
                    : 'Essas mensagens serão removidas apenas da sua visualização neste aparelho.'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-2">
              {deleteConfirmTarget.allowForAll && onDeleteMessagesForAll && (
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => void handleConfirmDeleteForAll()}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-60"
                >
                  {deletingBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {deleteConfirmTarget.messages.length === 1
                      ? 'Apagar para todos'
                      : `Apagar para todos (${deleteConfirmTarget.messages.length})`}
                  </span>
                </button>
              )}

              {onDeleteMessagesForMe && (
                <button
                  type="button"
                  disabled={deletingBusy}
                  onClick={() => void handleConfirmDeleteForMe()}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 text-sm font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-60"
                >
                  {deletingBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>
                    {deleteConfirmTarget.messages.length === 1
                      ? 'Apagar para mim'
                      : `Apagar para mim (${deleteConfirmTarget.messages.length})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeleteConfirmTarget(null)}
                className="flex h-11 w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp-Style Forward Picker Modal */}
      {forwardMsg && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={() => setForwardMsg(null)}
        >
          <div
            className="flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3.5">
              <div>
                <h3 className="text-base font-bold text-slate-900">Encaminhar para...</h3>
                <p className="text-xs text-slate-500">{getReplySnippet(forwardMsg)}</p>
              </div>
              <button
                type="button"
                onClick={() => setForwardMsg(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="shrink-0 border-b border-slate-100 px-4 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  inputMode="search"
                  autoComplete="off"
                  value={forwardSearch}
                  onChange={(e) => setForwardSearch(e.target.value)}
                  placeholder="Buscar pessoa no ChatFi..."
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto pb-safe">
              {filteredForwardTargets.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Nenhum contato encontrado no ChatFi.
                </div>
              ) : (
                filteredForwardTargets.map((target) => (
                  <button
                    key={target.uid}
                    type="button"
                    disabled={Boolean(forwardingUid)}
                    onClick={() => void handleConfirmForward(target)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-emerald-50/50 disabled:opacity-50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {target.avatarUrl ? (
                        <img
                          src={target.avatarUrl}
                          alt={target.name}
                          className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                        />
                      ) : (
                        <div
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                          style={{ backgroundColor: target.avatarBg || '#0E7A34' }}
                        >
                          {target.initials}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {target.name}
                        </p>
                        {target.subtitle && (
                          <p className="truncate text-xs text-slate-500">
                            {target.subtitle}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg bg-[#0E7A34] px-2.5 py-1.5 text-xs font-semibold text-white">
                      {forwardingUid === target.uid ? 'Enviando...' : 'Enviar'}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Single shared blessed voice audio element for guaranteed sequential playback on Desktop, iOS PWA & Android */}
      <audio
        ref={sharedVoiceAudioRef}
        data-chatfi-voice="1"
        preload="metadata"
        playsInline
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          const id = activeVoiceIdRef.current;
          if (id && Number.isFinite(el.duration) && el.duration > 0) {
            setVoiceDurationsById((prev) =>
              prev[id] === el.duration ? prev : { ...prev, [id]: el.duration }
            );
          }
          if (voicePendingSeekRef.current !== null) {
            const target = voicePendingSeekRef.current;
            voicePendingSeekRef.current = null;
            if (Number.isFinite(el.duration) && target < el.duration) {
              try {
                el.currentTime = target;
              } catch {
                // Ignore
              }
            }
          }
        }}
        onDurationChange={(e) => {
          const el = e.currentTarget;
          const id = activeVoiceIdRef.current;
          if (id && Number.isFinite(el.duration) && el.duration > 0) {
            setVoiceDurationsById((prev) =>
              prev[id] === el.duration ? prev : { ...prev, [id]: el.duration }
            );
          }
        }}
        onPlay={(e) => {
          isSwitchingVoiceTrackRef.current = false;
          const el = e.currentTarget;
          if (activeChatAudioElement !== el) {
            const tok = stopAllChatMediaExcept(el, voiceEngineKeyRef.current);
            voicePlayTokenRef.current = tok;
          }
          setIsVoicePlaying(true);
          if (activeVoiceIdRef.current) {
            handleMarkAudioListenedRef.current(activeVoiceIdRef.current);
          }
        }}
        onPause={() => {
          if (isSwitchingVoiceTrackRef.current || webAudioActiveRef.current) {
            return;
          }
          if (voiceStallTimerRef.current !== null) {
            window.clearTimeout(voiceStallTimerRef.current);
            voiceStallTimerRef.current = null;
          }
          setIsVoicePlaying(false);
        }}
        onEnded={() => {
          if (webAudioActiveRef.current) return;
          handleVoiceTrackEnded(activeVoiceIdRef.current);
        }}
        onTimeUpdate={(e) => {
          if (voiceDraggingRef.current || webAudioActiveRef.current) return;
          const el = e.currentTarget;
          const id = activeVoiceIdRef.current;
          if (id && Number.isFinite(el.duration) && el.duration > 0) {
            setVoiceDurationsById((prev) =>
              prev[id] === el.duration ? prev : { ...prev, [id]: el.duration }
            );
          }
          if (el.currentTime > 0.02 && voiceStallTimerRef.current !== null) {
            window.clearTimeout(voiceStallTimerRef.current);
            voiceStallTimerRef.current = null;
          }
          if (id && el.currentTime > 0.15) {
            handleMarkAudioListenedRef.current(id);
          }
          setActiveVoiceTimeSec(el.currentTime);
        }}
        onError={() => {
          if (webAudioActiveRef.current) return;
          const el = sharedVoiceAudioRef.current;
          const tok = voicePlayTokenRef.current;
          const activeId = activeVoiceIdRef.current;
          if (
            el &&
            activeId &&
            tok > 0 &&
            tok === activeChatAudioToken &&
            activeChatAudioElement === el &&
            !voiceRetriedOnceRef.current
          ) {
            const resumeSec = voicePositionsRef.current.get(activeId) || 0;
            const fallbackUrl = resolvedMediaRef.current[activeId]?.url || el.src || '';
            reloadAndPlayVoiceOnce(el, resumeSec, tok, fallbackUrl);
          } else {
            clearVoiceTimers();
            setIsVoicePlaying(false);
          }
        }}
        className="sr-only"
      />

      {showLocationPicker && (
        <LocationPickerModal
          peerName={peer.name}
          onClose={() => setShowLocationPicker(false)}
          onSendLocation={handleSendSharedLocation}
          onSendReferenceText={handleSendReferenceLocation}
        />
      )}

      {showContactPicker && (
        <ContactShareModal
          peerName={peer.name}
          savedContacts={savedContacts}
          onClose={() => setShowContactPicker(false)}
          onSendContacts={handleSendSharedContacts}
        />
      )}

      {viewingLocation && (
        <LocationViewerModal
          location={viewingLocation.location}
          senderName={viewingLocation.senderName}
          onClose={() => setViewingLocation(null)}
        />
      )}

      {groupInfo && (
        <CreateGroupPollModal
          open={showCreatePollModal}
          onClose={() => setShowCreatePollModal(false)}
          onCreatePoll={groupInfo.onCreatePoll}
        />
      )}
    </div>
  );
};
