import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Eye,
  Factory,
  FileText,
  Filter,
  Image as ImageIcon,
  LifeBuoy,
  Mail,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  Store,
  Tag,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AdminUserAccount,
  CommercialBanRecord,
  CommercialMode,
  DeliveryReport,
  DeliveryReportStatus,
  DualPaymentRecord,
  MixedOrder,
  OrderStatus,
  SubscriptionStatus,
  SupportTicket,
  SupportTicketStatus,
} from '../types/zapei';
import { formatBRL } from '../lib/gradeParser';
import {
  buildOrderChatGreetingPrefill,
  extractOrderParticipants,
  type OrderChatPrefillPayload,
  type OrderParticipantAction,
} from '../lib/orderParticipants';
import {
  fetchAdminUserPrivateContacts,
  getCachedAdminUserPrivateContacts,
  type AdminPrivateContactInfo,
} from '../lib/firebase';
import { isVirtualLinePrefix } from '../lib/cpfAndDeviceUtils';
import { formatPhoneDisplay, normalizePhoneDigits } from '../lib/phoneUtils';
import {
  OFFICIAL_SUPPORT_ACCESS_CODE,
  OFFICIAL_SUPPORT_EMAIL,
  OFFICIAL_SUPPORT_VIRTUAL_LINE,
} from '../lib/supportConfig';
import {
  computeNext30DayPlanEndMs,
  computeNext30DayTrialEndMs,
  endOfYesterdayMs,
  evaluateSubscriptionCycle,
  formatPlanDatePtBr,
} from '../lib/subscriptionPlanUtils';
import {
  isAsaasChargePaid,
  isOrderPaid,
  isOrderStockConfirmedStatus,
} from '../lib/asaasService';

type AdminSectionTab = 'accounts' | 'payments' | 'solutions' | 'bans';

interface AdminControlCenterViewProps {
  adminUid: string;
  adminName: string;
  adminEmail?: string;
  adminVirtualLine?: string;
  users: AdminUserAccount[];
  orders: MixedOrder[];
  payments: DualPaymentRecord[];
  supportTickets: SupportTicket[];
  deliveryReports: DeliveryReport[];
  commercialBans: CommercialBanRecord[];
  onInspectOrder?: (order: MixedOrder) => void;
  onUpdateUserPlan: (params: {
    targetUid: string;
    subscriptionStatus: SubscriptionStatus;
    trialEndsAt: number;
    subscriptionEndsAt?: number;
    lastPlanPaymentAt?: number;
  }) => Promise<void>;
  onUpdateSupportTicket: (params: {
    ticketId: string;
    status: SupportTicketStatus;
    adminNote?: string;
  }) => Promise<void>;
  onUpdateDeliveryReport: (params: {
    reportId: string;
    status: DeliveryReportStatus;
    resolutionNote?: string;
  }) => Promise<void>;
  onBanUserCommercial: (params: {
    targetUid: string;
    targetName: string;
    reason: string;
    reportId?: string;
    ticketId?: string;
    orderCode?: string;
  }) => Promise<void>;
  onLiftCommercialBan: (params: {
    targetUid: string;
    liftNote: string;
    reportId?: string;
    ticketId?: string;
  }) => Promise<void>;
  onOpenChatWithUser?: (target: {
    uid: string;
    name: string;
    initials?: string;
    avatarBg?: string;
    avatarUrl?: string;
    phone?: string;
    virtualLine?: string;
    hasStorefront?: boolean;
    storefrontName?: string;
    commercialMode?: CommercialMode;
    ratingAverage?: number;
    ratingCount?: number;
    prefillDraft?: OrderChatPrefillPayload;
  }) => void;
  onNotify: (msg: string) => void;
}

const SUBSCRIPTION_LABEL: Record<SubscriptionStatus, string> = {
  free: 'Gratuito',
  trial: 'Trial',
  active: 'Ativo',
  expired: 'Expirado',
};

const SUBSCRIPTION_STYLE: Record<SubscriptionStatus, string> = {
  free: 'bg-slate-100 text-slate-700 border-slate-200',
  trial: 'bg-amber-50 text-amber-800 border-amber-200',
  active: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  expired: 'bg-rose-50 text-rose-800 border-rose-200',
};

const ROLE_LABEL: Record<CommercialMode, string> = {
  buyer: 'Comprador',
  manufacturer: 'Anuncie',
  reseller: 'Comissão',
};

const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending_inquiry: 'Aguardando',
  checking_stock: 'Conferência',
  partial_confirmed: 'Parcial',
  confirmed: 'Confirmado',
  logistics_sent: 'Logística',
  dispatched: 'Em trânsito',
  completed: 'Concluído',
  cancelled: 'Cancelado',
};

function formatDateTimePtBr(ms?: number, fallback?: string): string {
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    try {
      return new Date(ms).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      // fallback below
    }
  }
  return fallback || '—';
}

interface AdminOrderVisualState {
  isCancelled: boolean;
  isCompleted: boolean;
  isDispatched: boolean;
  isPaid: boolean;
  stockConfirmed: boolean;
  effectiveStatus: OrderStatus;
  badgeLabel: string;
  badgeClassName: string;
  customerReceiptUrl: string;
  factoryReceiptUrl: string;
  primaryReceiptUrl: string;
  primaryReceiptNote: string;
  dispatchedAtMs?: number;
  hasAddress: boolean;
}

function resolveAdminOrderVisualState(
  order: MixedOrder,
  orderPayments: DualPaymentRecord[]
): AdminOrderVisualState {
  const isCancelled = order.status === 'cancelled';
  const isCompleted =
    !isCancelled &&
    (order.status === 'completed' ||
      (order.subOrders.length > 0 && order.subOrders.every((s) => s.status === 'completed')));

  const subReceiptUrl = order.subOrders.find((s) => s.receiptUrl?.trim())?.receiptUrl?.trim() || '';
  const subReceiptNote =
    order.subOrders.find((s) => s.receiptNote?.trim())?.receiptNote?.trim() || '';
  const customerReceiptUrl = (order.shippingReceiptUrl || '').trim();
  const factoryReceiptUrl = (order.factoryShippingReceiptUrl || '').trim();
  const primaryReceiptUrl = customerReceiptUrl || factoryReceiptUrl || subReceiptUrl;
  const primaryReceiptNote = (
    order.shippingReceiptNote ||
    order.factoryShippingReceiptNote ||
    subReceiptNote ||
    ''
  ).trim();
  const dispatchedAtMs = order.shippingDispatchedAtMs || order.factoryShippingDispatchedAtMs;

  const isDispatched =
    !isCancelled &&
    !isCompleted &&
    (order.status === 'dispatched' ||
      Boolean(primaryReceiptUrl) ||
      Boolean(dispatchedAtMs) ||
      order.subOrders.some(
        (s) => s.status === 'dispatched' || s.receiptAttached || Boolean(s.receiptUrl?.trim())
      ));

  const isPaid =
    !isCancelled &&
    (isOrderPaid(order, orderPayments) ||
      isDispatched ||
      isCompleted ||
      orderPayments.some((p) => p.status === 'Quitado' || isAsaasChargePaid(p.asaasChargeStatus)));

  const stockConfirmed =
    !isCancelled && (isOrderStockConfirmedStatus(order) || isPaid || isDispatched || isCompleted);

  const effectiveStatus: OrderStatus = isCancelled
    ? 'cancelled'
    : isCompleted
      ? 'completed'
      : isDispatched
        ? 'dispatched'
        : isPaid
          ? 'confirmed'
          : order.status;

  let badgeLabel = ORDER_STATUS_LABEL[order.status] || 'Aguardando';
  let badgeClassName = 'border-amber-200 bg-amber-50 text-amber-800';

  if (isCancelled) {
    badgeLabel = 'Cancelado';
    badgeClassName = 'border-rose-200 bg-rose-50 text-rose-700';
  } else if (isCompleted) {
    badgeLabel = 'Concluído';
    badgeClassName = 'border-emerald-200 bg-emerald-50 text-emerald-800';
  } else if (isDispatched && isPaid) {
    badgeLabel = 'Pago · Em trânsito';
    badgeClassName = 'border-teal-200 bg-teal-50 text-teal-800';
  } else if (isDispatched) {
    badgeLabel = 'Em trânsito';
    badgeClassName = 'border-teal-200 bg-teal-50 text-teal-800';
  } else if (isPaid) {
    badgeLabel = 'Pago · Preparando envio';
    badgeClassName = 'border-emerald-200 bg-emerald-50 text-emerald-800';
  } else if (stockConfirmed) {
    badgeLabel = 'Estoque confirmado';
    badgeClassName = 'border-sky-200 bg-sky-50 text-sky-800';
  }

  const hasAddress = Boolean(
    order.deliveryAddress?.trim() ||
      order.factoryDeliveryAddress?.trim() ||
      order.subOrders.some((s) => s.logisticsAddress?.trim())
  );

  return {
    isCancelled,
    isCompleted,
    isDispatched,
    isPaid,
    stockConfirmed,
    effectiveStatus,
    badgeLabel,
    badgeClassName,
    customerReceiptUrl,
    factoryReceiptUrl,
    primaryReceiptUrl,
    primaryReceiptNote,
    dispatchedAtMs,
    hasAddress,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDatePtBr(ms?: number): string {
  if (!ms || ms <= 0) return '—';
  try {
    return new Date(ms).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

export function AdminControlCenterView({
  adminUid,
  adminName,
  adminEmail,
  adminVirtualLine,
  users,
  orders,
  payments,
  supportTickets,
  deliveryReports,
  commercialBans,
  onInspectOrder,
  onUpdateUserPlan,
  onUpdateSupportTicket,
  onUpdateDeliveryReport,
  onBanUserCommercial,
  onLiftCommercialBan,
  onOpenChatWithUser,
  onNotify,
}: AdminControlCenterViewProps) {
  const [section, setSection] = useState<AdminSectionTab>('accounts');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Accounts filters
  const [accountSearch, setAccountSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | CommercialMode>('all');
  const [planFilter, setPlanFilter] = useState<'all' | SubscriptionStatus | 'due_today'>('all');
  const [numberTypeFilter, setNumberTypeFilter] = useState<'all' | 'virtual' | 'real'>('all');
  const [complianceFilter, setComplianceFilter] = useState<
    'all' | 'cpf_verified' | 'no_cpf' | 'banned'
  >('all');
  const [clockTick, setClockTick] = useState(() => Date.now());

  // Payments / Orders filters & inline review
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | OrderStatus>('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<'all' | 'pix' | 'credit_card'>(
    'all'
  );
  const [expandedOrderReviewIds, setExpandedOrderReviewIds] = useState<Record<string, boolean>>({});
  const [zoomReceiptUrl, setZoomReceiptUrl] = useState<string | null>(null);
  const [blockPromptOrderId, setBlockPromptOrderId] = useState<string | null>(null);
  const [blockSelectedTargetUid, setBlockSelectedTargetUid] = useState<string>('');
  const [blockReasonDraft, setBlockReasonDraft] = useState('');
  const [liftConfirmUid, setLiftConfirmUid] = useState<string | null>(null);

  // Solutions (Tickets + Delivery Reports) filters & notes
  const [solutionsType, setSolutionsType] = useState<'all' | 'tickets' | 'reports'>('all');
  const [solutionsStatus, setSolutionsStatus] = useState<'open' | 'all' | 'closed'>('open');
  const [solutionsSearch, setSolutionsSearch] = useState('');
  const [ticketNotes, setTicketNotes] = useState<Record<string, string>>({});
  const [reportNotes, setReportNotes] = useState<Record<string, string>>({});

  // Commercial Bans state
  const [banSearch, setBanSearch] = useState('');
  const [banTargetUid, setBanTargetUid] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banOrderCode, setBanOrderCode] = useState('');
  const [liftNotes, setLiftNotes] = useState<Record<string, string>>({});
  const [inlineBanPromptUid, setInlineBanPromptUid] = useState<string | null>(null);
  const [inlineBanReason, setInlineBanReason] = useState('');
  const [privateContacts, setPrivateContacts] = useState<Record<string, AdminPrivateContactInfo>>(
    () => getCachedAdminUserPrivateContacts(users.map((u) => u.uid))
  );

  const usersByUid = useMemo(() => new Map(users.map((u) => [u.uid, u])), [users]);
  const activeCommercialBansByUid = useMemo(() => {
    const map = new Map<
      string,
      {
        targetUid: string;
        targetName: string;
        reason: string;
        orderCode?: string;
        createdAt: string;
        identifierTypes: Set<'uid' | 'cpf' | 'phone' | 'virtualLine'>;
      }
    >();
    for (const ban of commercialBans) {
      if (ban.status !== 'active' || !ban.targetUid) continue;
      const existing = map.get(ban.targetUid);
      if (existing) {
        existing.identifierTypes.add(ban.identifierType);
        if (!existing.reason && ban.reason) existing.reason = ban.reason;
        if (!existing.orderCode && ban.orderCode) existing.orderCode = ban.orderCode;
      } else {
        map.set(ban.targetUid, {
          targetUid: ban.targetUid,
          targetName: ban.targetName || 'Usuário ChatFi',
          reason: ban.reason || 'Bloqueado para negócios no ChatFi.',
          orderCode: ban.orderCode,
          createdAt: ban.createdAt,
          identifierTypes: new Set([ban.identifierType]),
        });
      }
    }
    return map;
  }, [commercialBans]);

  const formatLockedIdentifiers = (
    types?: Set<'uid' | 'cpf' | 'phone' | 'virtualLine'>
  ): string => {
    if (!types || types.size === 0) return 'Conta · CPF · Telefone · Número virtual';
    const labels: string[] = [];
    if (types.has('cpf')) labels.push('CPF');
    if (types.has('phone')) labels.push('Telefone');
    if (types.has('virtualLine')) labels.push('Número virtual');
    if (types.has('uid') || labels.length === 0) labels.push('Conta');
    return labels.join(' · ');
  };

  const handleOpenParticipantChat = (order: MixedOrder, participant: OrderParticipantAction) => {
    if (!onOpenChatWithUser) return;
    if (participant.uid === adminUid) {
      onNotify(`Você é o ${participant.roleLabel.toLowerCase()} deste pedido.`);
      return;
    }
    const matched = usersByUid.get(participant.uid);
    const resolvedName = matched?.name || participant.name;
    const prefillDraft = buildOrderChatGreetingPrefill({
      order,
      participant: { ...participant, name: resolvedName },
      isSupportAdmin: true,
    });
    onOpenChatWithUser({
      uid: participant.uid,
      name: resolvedName,
      initials: matched?.initials,
      avatarBg: matched?.avatarBg,
      avatarUrl: matched?.avatarUrl,
      phone: matched?.phone,
      virtualLine: matched?.virtualLine,
      hasStorefront: matched?.hasStorefront,
      storefrontName: matched?.storefrontName,
      commercialMode:
        matched?.commercialMode ||
        (participant.role === 'manufacturer'
          ? 'manufacturer'
          : participant.role === 'reseller'
            ? 'reseller'
            : 'buyer'),
      ratingAverage: matched?.ratingAverage,
      ratingCount: matched?.ratingCount,
      prefillDraft,
    });
  };

  const handleOpenBlockPrompt = (order: MixedOrder, participants: OrderParticipantAction[]) => {
    if (blockPromptOrderId === order.id) {
      setBlockPromptOrderId(null);
      return;
    }
    const blockable = participants.filter((p) => p.uid !== adminUid);
    const unbanned = blockable.filter(
      (p) => !activeCommercialBansByUid.has(p.uid) && !usersByUid.get(p.uid)?.commercialBanned
    );
    const firstPick = unbanned[0] || blockable[0];
    setBlockPromptOrderId(order.id);
    setBlockSelectedTargetUid(firstPick ? firstPick.uid : '');
    setBlockReasonDraft(
      `Bloqueio para negócios no ChatFi referente ao pedido ${order.orderCode}.`
    );
  };

  const handleConfirmOrderParticipantBan = async (
    order: MixedOrder,
    participants: OrderParticipantAction[]
  ) => {
    const chosen = participants.find(
      (p) => p.uid === blockSelectedTargetUid && p.uid !== adminUid
    );
    if (!chosen) {
      onNotify('Escolha quem causou o problema para aplicar o bloqueio.');
      return;
    }
    const cleanReason =
      blockReasonDraft.trim() ||
      `Bloqueio para negócios no ChatFi referente ao pedido ${order.orderCode}.`;
    if (cleanReason.length < 3) {
      onNotify('Informe um motivo com pelo menos 3 caracteres.');
      return;
    }
    const key = `oban_${order.id}_${chosen.uid}`;
    setBusyKey(key);
    try {
      await onBanUserCommercial({
        targetUid: chosen.uid,
        targetName: usersByUid.get(chosen.uid)?.name || chosen.name,
        reason: cleanReason,
        orderCode: order.orderCode,
      });
      setBlockPromptOrderId(null);
      setBlockSelectedTargetUid('');
      setBlockReasonDraft('');
      onNotify(
        `${chosen.name} (${chosen.roleLabel}) bloqueado por conta, CPF, telefone e número virtual para não fazer negócios com ninguém no ChatFi (nenhuma vitrine foi apagada).`
      );
    } catch {
      onNotify('Não foi possível aplicar o bloqueio. Verifique suas permissões administrativas.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmLiftOrderParticipantBan = async (targetUid: string, targetName: string) => {
    const key = `olift_${targetUid}`;
    setBusyKey(key);
    try {
      await onLiftCommercialBan({
        targetUid,
        liftNote: 'Bloqueio para negócios removido na Central de Controle ChatFi.',
      });
      setLiftConfirmUid(null);
      onNotify(`Bloqueio para negócios removido de ${targetName}.`);
    } catch {
      onNotify('Não foi possível remover o bloqueio deste participante.');
    } finally {
      setBusyKey(null);
    }
  };
  const [loadingContactUids, setLoadingContactUids] = useState<Record<string, boolean>>({});
  const [deniedContactUids, setDeniedContactUids] = useState<Record<string, boolean>>({});

  // Sync only already-cached session contacts (0 Firestore reads on load)
  const userIdsKey = useMemo(() => users.map((u) => u.uid).join(','), [users]);
  useEffect(() => {
    if (users.length === 0) return;
    const cached = getCachedAdminUserPrivateContacts(users.map((u) => u.uid));
    if (Object.keys(cached).length > 0) {
      setPrivateContacts((prev) => ({ ...cached, ...prev }));
    }
  }, [userIdsKey]);

  // On-demand single-user phone reveal (1 Firestore read per clicked user, cached for the session)
  const handleRevealContact = async (uid: string, forceRefresh = false) => {
    if (!uid || loadingContactUids[uid]) return;
    setLoadingContactUids((prev) => ({ ...prev, [uid]: true }));
    setDeniedContactUids((prev) => ({ ...prev, [uid]: false }));
    try {
      const { contacts, permissionDeniedCount } = await fetchAdminUserPrivateContacts([uid], {
        forceRefresh,
      });
      if (contacts[uid]) {
        setPrivateContacts((prev) => ({ ...prev, [uid]: contacts[uid] }));
      }
      if (permissionDeniedCount > 0) {
        setDeniedContactUids((prev) => ({ ...prev, [uid]: true }));
        onNotify('Não foi possível ler o contato privado agora. Tente novamente ou atualize o login admin.');
      }
    } finally {
      setLoadingContactUids((prev) => ({ ...prev, [uid]: false }));
    }
  };

  // Zero-cost local calendar tick so due-today / next-day expiration updates automatically in UI
  useEffect(() => {
    const refreshClock = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setClockTick(Date.now());
      }
    };
    const timer = window.setInterval(refreshClock, 10 * 60 * 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setClockTick(Date.now());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const enrichedUsers = useMemo(() => {
    return users.map((u) => {
      const priv = privateContacts[u.uid];
      const rawPrivPhone = (priv?.phone || u.phone || '').trim();
      const privPhoneIsVirtual = isVirtualLinePrefix(rawPrivPhone);
      const resolvedVirtualLine =
        u.virtualLine ||
        priv?.virtualLine ||
        (privPhoneIsVirtual ? rawPrivPhone.toUpperCase() : undefined);
      const realPhoneRaw = !privPhoneIsVirtual ? rawPrivPhone : '';
      const resolvedPhone = realPhoneRaw ? formatPhoneDisplay(realPhoneRaw) : undefined;
      const resolvedEmail = (priv?.email || u.email || '').trim() || undefined;
      const cycle = evaluateSubscriptionCycle({
        rawStatus: u.rawSubscriptionStatus ?? u.subscriptionStatus,
        subscriptionEndsAt: u.subscriptionEndsAt,
        trialEndsAt: u.trialEndsAt,
        nowMs: clockTick,
      });
      return {
        ...u,
        virtualLine: resolvedVirtualLine,
        phone: resolvedPhone,
        email: resolvedEmail,
        subscriptionStatus: cycle.effectiveStatus,
        planDaysLeft: cycle.daysLeft,
        planDueToday: cycle.isDueToday,
        trialDaysLeft: cycle.effectiveStatus === 'trial' ? cycle.daysLeft : u.trialDaysLeft,
      };
    });
  }, [users, privateContacts, clockTick]);

  // --- KPIs (zero extra reads — derived strictly from loaded admin state) ---
  const kpis = useMemo(() => {
    const nowMs = clockTick;
    const totalUsers = enrichedUsers.length;
    const activeAccounts = totalUsers;
    const newAccounts7d = enrichedUsers.filter(
      (u) => u.createdAtMs > 0 && nowMs - u.createdAtMs <= 7 * 24 * 60 * 60 * 1000
    ).length;
    const onlineNowCount = enrichedUsers.filter(
      (u) =>
        Boolean(u.isOnline) &&
        (!u.lastSeenAt || nowMs - u.lastSeenAt <= 10 * 60 * 1000)
    ).length;
    const activeStorefronts = enrichedUsers.filter(
      (u) => u.hasStorefront && !u.commercialBanned
    ).length;
    const cpfVerifiedCount = enrichedUsers.filter((u) => u.cpfVerified).length;
    const commercialAccounts = enrichedUsers.filter((u) => u.commercialMode !== 'buyer').length;
    const activePlans = enrichedUsers.filter((u) => u.subscriptionStatus === 'active').length;
    const dueTodayPlans = enrichedUsers.filter((u) => Boolean(u.planDueToday)).length;
    const trialPlans = enrichedUsers.filter((u) => u.subscriptionStatus === 'trial').length;
    const expiredPlans = enrichedUsers.filter((u) => u.subscriptionStatus === 'expired').length;
    const freePlans = enrichedUsers.filter((u) => u.subscriptionStatus === 'free').length;

    const nonCancelledOrders = orders.filter((o) => o.status !== 'cancelled');
    const totalOrderVolume = nonCancelledOrders.reduce(
      (sum, o) => sum + Number(o.buyerChargedTotal ?? o.buyerFinalTotal ?? 0),
      0
    );
    const totalPlatformFeeNet = nonCancelledOrders.reduce(
      (sum, o) => sum + Number(o.platformFeeNet ?? 0),
      0
    );
    const totalPlatformFeeGross = nonCancelledOrders.reduce(
      (sum, o) => sum + Number(o.platformFeeGross ?? 0),
      0
    );
    const totalResellerCommission = nonCancelledOrders.reduce(
      (sum, o) => sum + Number(o.splitResellerNet ?? 0),
      0
    );
    const totalFactorySplit = nonCancelledOrders.reduce(
      (sum, o) => sum + Number(o.splitFactoryNet ?? 0),
      0
    );
    const totalGatewayFees = nonCancelledOrders.reduce(
      (sum, o) => sum + Number(o.gatewayFee ?? 0),
      0
    );

    const openTickets = supportTickets.filter((t) => t.status !== 'Resolvido').length;
    const openReports = deliveryReports.filter(
      (r) => r.status === 'Aberto' || r.status === 'Em análise'
    ).length;

    const activeBannedUids = new Set<string>();
    for (const b of commercialBans) {
      if (b.status === 'active' && b.targetUid) activeBannedUids.add(b.targetUid);
    }
    for (const u of enrichedUsers) {
      if (u.commercialBanned) activeBannedUids.add(u.uid);
    }

    return {
      totalUsers,
      activeAccounts,
      newAccounts7d,
      onlineNowCount,
      activeStorefronts,
      cpfVerifiedCount,
      commercialAccounts,
      activePlans,
      dueTodayPlans,
      trialPlans,
      expiredPlans,
      freePlans,
      totalOrders: orders.length,
      nonCancelledCount: nonCancelledOrders.length,
      totalOrderVolume,
      totalPlatformFeeNet,
      totalPlatformFeeGross,
      totalResellerCommission,
      totalFactorySplit,
      totalGatewayFees,
      openTickets,
      openReports,
      openCasesTotal: openTickets + openReports,
      activeBansCount: activeBannedUids.size,
    };
  }, [enrichedUsers, orders, supportTickets, deliveryReports, commercialBans, clockTick]);

  // --- Filtered Accounts ---
  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    const qDigits = normalizePhoneDigits(accountSearch);
    return enrichedUsers.filter((u) => {
      if (roleFilter !== 'all' && u.commercialMode !== roleFilter) return false;
      if (planFilter === 'due_today' && !u.planDueToday) return false;
      if (planFilter !== 'all' && planFilter !== 'due_today' && u.subscriptionStatus !== planFilter) {
        return false;
      }
      if (numberTypeFilter === 'virtual' && !u.virtualLine) return false;
      if (numberTypeFilter === 'real' && Boolean(u.virtualLine)) return false;
      if (complianceFilter === 'cpf_verified' && !u.cpfVerified) return false;
      if (complianceFilter === 'no_cpf' && u.cpfVerified) return false;
      if (complianceFilter === 'banned' && !u.commercialBanned) return false;
      if (!q) return true;
      const phoneDigits = u.phone ? normalizePhoneDigits(u.phone) : '';
      return (
        u.name.toLowerCase().includes(q) ||
        (u.virtualLine || '').toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q) ||
        (qDigits.length >= 3 && phoneDigits.includes(qDigits)) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.storefrontName.toLowerCase().includes(q) ||
        u.factoryName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [enrichedUsers, accountSearch, roleFilter, planFilter, numberTypeFilter, complianceFilter]);

  // --- Filtered Orders & Payments ---
  const paymentsByOrderId = useMemo(() => {
    const map = new Map<string, DualPaymentRecord[]>();
    for (const p of payments) {
      const list = map.get(p.orderId) || [];
      list.push(p);
      map.set(p.orderId, list);
    }
    return map;
  }, [payments]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderStatusFilter !== 'all') {
        const visual = resolveAdminOrderVisualState(o, paymentsByOrderId.get(o.id) || []);
        if (visual.effectiveStatus !== orderStatusFilter && o.status !== orderStatusFilter) {
          return false;
        }
      }
      if (paymentMethodFilter !== 'all' && o.paymentMethod !== paymentMethodFilter) return false;
      if (!q) return true;
      return (
        o.orderCode.toLowerCase().includes(q) ||
        o.buyerName.toLowerCase().includes(q) ||
        o.storefrontName.toLowerCase().includes(q) ||
        (o.asaasChargeId || '').toLowerCase().includes(q) ||
        o.id.toLowerCase().includes(q)
      );
    });
  }, [orders, paymentsByOrderId, orderSearch, orderStatusFilter, paymentMethodFilter]);

  const filteredOrdersTotals = useMemo(() => {
    let charged = 0;
    let gateway = 0;
    let platformGross = 0;
    let platformNet = 0;
    let factoryNet = 0;
    let resellerNet = 0;
    for (const o of filteredOrders) {
      if (o.status === 'cancelled') continue;
      charged += Number(o.buyerChargedTotal ?? o.buyerFinalTotal ?? 0);
      gateway += Number(o.gatewayFee ?? 0);
      platformGross += Number(o.platformFeeGross ?? 0);
      platformNet += Number(o.platformFeeNet ?? 0);
      factoryNet += Number(o.splitFactoryNet ?? 0);
      resellerNet += Number(o.splitResellerNet ?? 0);
    }
    return { charged, gateway, platformGross, platformNet, factoryNet, resellerNet };
  }, [filteredOrders]);

  // --- Filtered Tickets & Delivery Reports ---
  const filteredTickets = useMemo(() => {
    if (solutionsType === 'reports') return [];
    const q = solutionsSearch.trim().toLowerCase();
    return supportTickets.filter((t) => {
      const isClosed = t.status === 'Resolvido';
      if (solutionsStatus === 'open' && isClosed) return false;
      if (solutionsStatus === 'closed' && !isClosed) return false;
      if (!q) return true;
      return (
        t.ticketCode.toLowerCase().includes(q) ||
        t.userName.toLowerCase().includes(q) ||
        (t.userVirtualLine || '').toLowerCase().includes(q) ||
        (t.orderCode || '').toLowerCase().includes(q) ||
        t.reason.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      );
    });
  }, [supportTickets, solutionsType, solutionsStatus, solutionsSearch]);

  const filteredReports = useMemo(() => {
    if (solutionsType === 'tickets') return [];
    const q = solutionsSearch.trim().toLowerCase();
    return deliveryReports.filter((r) => {
      const isOpen = r.status === 'Aberto' || r.status === 'Em análise';
      if (solutionsStatus === 'open' && !isOpen) return false;
      if (solutionsStatus === 'closed' && isOpen) return false;
      if (!q) return true;
      return (
        r.reportCode.toLowerCase().includes(q) ||
        r.orderCode.toLowerCase().includes(q) ||
        r.reporterName.toLowerCase().includes(q) ||
        r.reportedName.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
      );
    });
  }, [deliveryReports, solutionsType, solutionsStatus, solutionsSearch]);

  // --- Grouped Commercial Bans by targetUid ---
  const groupedBans = useMemo(() => {
    const byTarget = new Map<
      string,
      {
        targetUid: string;
        targetName: string;
        status: 'active' | 'lifted';
        reason: string;
        orderCode?: string;
        reportId?: string;
        ticketId?: string;
        bannedAtMs: number;
        liftedAtMs?: number;
        liftNote?: string;
        createdAt: string;
        updatedAt: string;
        identifierTypes: Set<CommercialBanRecord['identifierType']>;
      }
    >();

    for (const rec of commercialBans) {
      const existing = byTarget.get(rec.targetUid);
      if (!existing) {
        byTarget.set(rec.targetUid, {
          targetUid: rec.targetUid,
          targetName: rec.targetName,
          status: rec.status,
          reason: rec.reason,
          orderCode: rec.orderCode,
          reportId: rec.reportId,
          ticketId: rec.ticketId,
          bannedAtMs: rec.bannedAtMs,
          liftedAtMs: rec.liftedAtMs,
          liftNote: rec.liftNote,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          identifierTypes: new Set([rec.identifierType]),
        });
      } else {
        existing.identifierTypes.add(rec.identifierType);
        if (rec.status === 'active') existing.status = 'active';
        if (rec.bannedAtMs > existing.bannedAtMs) {
          existing.bannedAtMs = rec.bannedAtMs;
          existing.reason = rec.reason;
          existing.updatedAt = rec.updatedAt;
        }
        if (rec.liftNote && !existing.liftNote) existing.liftNote = rec.liftNote;
      }
    }

    const q = banSearch.trim().toLowerCase();
    return Array.from(byTarget.values())
      .filter((b) => {
        if (!q) return true;
        return (
          b.targetName.toLowerCase().includes(q) ||
          b.targetUid.toLowerCase().includes(q) ||
          b.reason.toLowerCase().includes(q) ||
          (b.orderCode || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return b.bannedAtMs - a.bannedAtMs;
      });
  }, [commercialBans, banSearch]);

  const activeBans = useMemo(
    () => groupedBans.filter((b) => b.status === 'active'),
    [groupedBans]
  );
  const liftedBans = useMemo(
    () => groupedBans.filter((b) => b.status === 'lifted'),
    [groupedBans]
  );

  // --- Action Handlers ---
  const handlePlanChange = async (
    user: AdminUserAccount,
    nextStatus: SubscriptionStatus,
    extendDays?: number
  ) => {
    const key = `plan_${user.uid}_${nextStatus}`;
    setBusyKey(key);
    try {
      const nowMs = Date.now();
      let nextTrialEndsAt = user.trialEndsAt || 0;
      let nextSubscriptionEndsAt = user.subscriptionEndsAt || 0;
      let nextLastPlanPaymentAt: number | undefined;
      let notice = `Plano de ${user.name} atualizado para ${SUBSCRIPTION_LABEL[nextStatus]}.`;

      if (nextStatus === 'active') {
        const wasValidActive = user.subscriptionStatus === 'active';
        nextSubscriptionEndsAt = computeNext30DayPlanEndMs({
          rawStatus: user.rawSubscriptionStatus ?? user.subscriptionStatus,
          subscriptionEndsAt: user.subscriptionEndsAt,
          nowMs,
        });
        nextLastPlanPaymentAt = nowMs;
        notice = wasValidActive
          ? `Plano de ${user.name} renovado (+30 dias) até ${formatPlanDatePtBr(nextSubscriptionEndsAt)}.`
          : `Pagamento confirmado para ${user.name}: plano ativo por 30 dias até ${formatPlanDatePtBr(nextSubscriptionEndsAt)}.`;
      } else if (nextStatus === 'trial') {
        const days = extendDays ?? 30;
        nextTrialEndsAt = computeNext30DayTrialEndMs(user.trialEndsAt, nowMs, days);
        notice = `Trial de ${user.name} válido (+${days} dias) até ${formatPlanDatePtBr(nextTrialEndsAt)}.`;
      } else if (nextStatus === 'expired') {
        const yesterdayEnd = endOfYesterdayMs(nowMs);
        nextTrialEndsAt = user.trialEndsAt ? Math.min(user.trialEndsAt, yesterdayEnd) : 0;
        nextSubscriptionEndsAt = user.subscriptionEndsAt
          ? Math.min(user.subscriptionEndsAt, yesterdayEnd)
          : 0;
        notice = `Plano de ${user.name} marcado como expirado (nenhuma vitrine foi apagada).`;
      } else if (nextStatus === 'free') {
        nextTrialEndsAt = 0;
        nextSubscriptionEndsAt = 0;
      }

      await onUpdateUserPlan({
        targetUid: user.uid,
        subscriptionStatus: nextStatus,
        trialEndsAt: nextTrialEndsAt,
        subscriptionEndsAt: nextSubscriptionEndsAt,
        ...(nextLastPlanPaymentAt !== undefined
          ? { lastPlanPaymentAt: nextLastPlanPaymentAt }
          : {}),
      });
      onNotify(notice);
    } catch {
      onNotify('Não foi possível atualizar o plano. Verifique suas permissões administrativas.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveTicket = async (
    ticket: SupportTicket,
    nextStatus: SupportTicketStatus
  ) => {
    const key = `ticket_${ticket.id}`;
    setBusyKey(key);
    try {
      const note = ticketNotes[ticket.id] ?? ticket.adminNote ?? '';
      await onUpdateSupportTicket({
        ticketId: ticket.id,
        status: nextStatus,
        adminNote: note,
      });
      onNotify(`Chamado ${ticket.ticketCode} atualizado para "${nextStatus}".`);
    } catch {
      onNotify('Erro ao atualizar o chamado de suporte.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveReport = async (
    report: DeliveryReport,
    nextStatus: DeliveryReportStatus
  ) => {
    const key = `report_${report.id}`;
    setBusyKey(key);
    try {
      const note = reportNotes[report.id] ?? report.resolutionNote ?? '';
      await onUpdateDeliveryReport({
        reportId: report.id,
        status: nextStatus,
        resolutionNote: note,
      });
      onNotify(`Ocorrência ${report.reportCode} atualizada para "${nextStatus}".`);
    } catch {
      onNotify('Erro ao atualizar a ocorrência de entrega.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleApplyCommercialBan = async (params: {
    targetUid: string;
    targetName: string;
    reason: string;
    reportId?: string;
    ticketId?: string;
    orderCode?: string;
  }) => {
    const cleanReason = params.reason.trim();
    if (cleanReason.length < 3) {
      onNotify('Informe o motivo do banimento comercial (mínimo 3 caracteres).');
      return;
    }
    const key = `ban_${params.targetUid}`;
    setBusyKey(key);
    try {
      await onBanUserCommercial({
        ...params,
        reason: cleanReason,
      });
      setBanTargetUid('');
      setBanReason('');
      setBanOrderCode('');
      setInlineBanPromptUid(null);
      setInlineBanReason('');
      onNotify(
        `Banimento comercial exclusivo aplicado para ${params.targetName}. Uso comum (conversas e compras) preservado.`
      );
    } catch {
      onNotify('Não foi possível aplicar o banimento comercial.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleLiftBan = async (params: {
    targetUid: string;
    targetName: string;
    reportId?: string;
    ticketId?: string;
  }) => {
    const key = `lift_${params.targetUid}`;
    setBusyKey(key);
    try {
      const note =
        (liftNotes[params.targetUid] || '').trim() ||
        'Banimento comercial suspenso após análise na Central de Controle ChatFi.';
      await onLiftCommercialBan({
        targetUid: params.targetUid,
        liftNote: note,
        reportId: params.reportId,
        ticketId: params.ticketId,
      });
      onNotify(`Banimento comercial de ${params.targetName} suspenso com sucesso.`);
    } catch {
      onNotify('Não foi possível suspender o banimento comercial.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Zero-cost native HTML Print / Export PDF via hidden iframe ---
  const handlePrintPdfReport = () => {
    try {
      const nowLabel = new Date().toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      const accountRowsHtml = filteredAccounts
        .slice(0, 80)
        .map(
          (u) => `
          <tr>
            <td><strong>${escapeHtml(u.name)}</strong><br/><span class="muted">${escapeHtml(
            [u.virtualLine, u.phone].filter(Boolean).join(' · ') || u.email || u.uid
          )}</span></td>
            <td>${escapeHtml(ROLE_LABEL[u.commercialMode])}</td>
            <td>${escapeHtml(SUBSCRIPTION_LABEL[u.subscriptionStatus])}${
            u.subscriptionStatus === 'active' && u.subscriptionEndsAt
              ? `<br/><span class="muted">${
                  u.planDueToday
                    ? `Vence hoje (${escapeHtml(formatDatePtBr(u.subscriptionEndsAt))})`
                    : `Até ${escapeHtml(formatDatePtBr(u.subscriptionEndsAt))} (${u.planDaysLeft ?? 0}d)`
                }</span>`
              : u.subscriptionStatus === 'trial' && u.trialEndsAt
                ? `<br/><span class="muted">${
                    u.planDueToday
                      ? `Vence hoje (${escapeHtml(formatDatePtBr(u.trialEndsAt))})`
                      : `Até ${escapeHtml(formatDatePtBr(u.trialEndsAt))} (${u.planDaysLeft ?? u.trialDaysLeft}d)`
                  }</span>`
                : ''
          }</td>
            <td>${u.cpfVerified ? 'Verificado' : 'Pendente'}</td>
            <td>${u.ratingCount > 0 ? `${u.ratingAverage.toFixed(1)} ★ (${u.ratingCount})` : '—'}</td>
            <td>${u.commercialBanned ? '<span class="bad">Banido Comercial</span>' : 'Regular'}</td>
          </tr>`
        )
        .join('');

      const orderRowsHtml = filteredOrders
        .slice(0, 80)
        .map((o) => {
          const visual = resolveAdminOrderVisualState(o, paymentsByOrderId.get(o.id) || []);
          return `
          <tr>
            <td><strong>${escapeHtml(o.orderCode)}</strong><br/><span class="muted">${escapeHtml(
            o.createdAt
          )}</span></td>
            <td>${escapeHtml(o.buyerName || '—')}</td>
            <td>${escapeHtml(o.storefrontName || '—')}</td>
            <td>${escapeHtml(visual.badgeLabel)}</td>
            <td>${o.paymentMethod === 'credit_card' ? `Cartão ${o.installments || 1}x` : o.paymentMethod === 'pix' ? 'Pix' : '—'}</td>
            <td class="num">${escapeHtml(formatBRL(Number(o.buyerChargedTotal ?? o.buyerFinalTotal ?? 0)))}</td>
            <td class="num">${escapeHtml(formatBRL(Number(o.platformFeeNet ?? 0)))}</td>
            <td class="num">${escapeHtml(formatBRL(Number(o.splitResellerNet ?? 0)))}</td>
          </tr>`;
        })
        .join('');

      const ticketRowsHtml = filteredTickets
        .slice(0, 50)
        .map(
          (t) => `
          <tr>
            <td><strong>${escapeHtml(t.ticketCode)}</strong><br/><span class="muted">${escapeHtml(
            t.createdAt
          )}</span></td>
            <td>${escapeHtml(t.userName)}<br/><span class="muted">${escapeHtml(
            t.userVirtualLine || ''
          )}</span></td>
            <td>${escapeHtml(t.reason)}</td>
            <td>${escapeHtml(t.orderCode || '—')}</td>
            <td>${escapeHtml(t.status)}</td>
            <td>${escapeHtml(t.adminNote || '—')}</td>
          </tr>`
        )
        .join('');

      const reportRowsHtml = filteredReports
        .slice(0, 50)
        .map(
          (r) => `
          <tr>
            <td><strong>${escapeHtml(r.reportCode)}</strong></td>
            <td>${escapeHtml(r.orderCode)}</td>
            <td>${escapeHtml(r.reporterName)} → <strong>${escapeHtml(r.reportedName)}</strong></td>
            <td>${escapeHtml(r.reason)}</td>
            <td>${escapeHtml(r.status)}</td>
            <td>${escapeHtml(r.resolutionNote || '—')}</td>
          </tr>`
        )
        .join('');

      const banRowsHtml = activeBans
        .slice(0, 50)
        .map(
          (b) => `
          <tr>
            <td><strong>${escapeHtml(b.targetName)}</strong><br/><span class="muted">${escapeHtml(
            b.targetUid
          )}</span></td>
            <td>${escapeHtml(b.reason)}</td>
            <td>${escapeHtml(b.orderCode || '—')}</td>
            <td>${escapeHtml(Array.from(b.identifierTypes).join(', ').toUpperCase())}</td>
            <td>${escapeHtml(b.createdAt)}</td>
          </tr>`
        )
        .join('');

      const htmlDoc = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Relatório Central de Controle · ChatFi</title>
  <style>
    @page { margin: 14mm; size: A4; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11px; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0E7A34; padding-bottom: 10px; margin-bottom: 14px; }
    .brand { font-size: 18px; font-weight: 800; color: #0E7A34; }
    .subtitle { font-size: 11px; color: #475569; margin-top: 2px; }
    .meta { text-align: right; font-size: 10px; color: #475569; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 16px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px; background: #f8fafc; }
    .kpi-label { font-size: 9px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; font-weight: 700; }
    .kpi-value { font-size: 15px; font-weight: 800; color: #0f172a; margin-top: 2px; }
    .kpi-sub { font-size: 9.5px; color: #475569; margin-top: 2px; }
    h2 { font-size: 13px; font-weight: 800; color: #0B5D27; margin: 16px 0 6px; border-left: 3px solid #0E7A34; padding-left: 8px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10px; }
    th { background: #f1f5f9; color: #334155; text-align: left; padding: 6px; border-bottom: 1px solid #cbd5e1; font-weight: 700; }
    td { padding: 5px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .muted { color: #64748b; font-size: 9.5px; }
    .bad { color: #be123c; font-weight: 700; }
    .footer { margin-top: 18px; border-top: 1px solid #cbd5e1; padding-top: 8px; font-size: 9.5px; color: #64748b; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">ChatFi · Central de Controle Administrativa</div>
      <div class="subtitle">Acesso ${escapeHtml(OFFICIAL_SUPPORT_ACCESS_CODE)} · Linha Virtual ${escapeHtml(
        OFFICIAL_SUPPORT_VIRTUAL_LINE
      )} · ${escapeHtml(OFFICIAL_SUPPORT_EMAIL)}</div>
    </div>
    <div class="meta">
      <div><strong>Emitido por:</strong> ${escapeHtml(adminName)}</div>
      <div><strong>Data/Hora:</strong> ${escapeHtml(nowLabel)}</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-label">Contas ativas & CPF</div>
      <div class="kpi-value">${kpis.activeAccounts} contas ativas</div>
      <div class="kpi-sub">${kpis.cpfVerifiedCount} CPF verificado · ${kpis.activeStorefronts} vitrines ativas</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Planos</div>
      <div class="kpi-value">${kpis.activePlans} ativos</div>
      <div class="kpi-sub">${
        kpis.dueTodayPlans > 0 ? `${kpis.dueTodayPlans} vence hoje · ` : ''
      }${kpis.trialPlans} trial · ${kpis.freePlans} free · ${kpis.expiredPlans} expirados</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Volume & Comissões</div>
      <div class="kpi-value">${escapeHtml(formatBRL(kpis.totalOrderVolume))}</div>
      <div class="kpi-sub">ChatFi líq.: ${escapeHtml(formatBRL(kpis.totalPlatformFeeNet))} · Vendedores: ${escapeHtml(formatBRL(kpis.totalResellerCommission))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Suporte & Compliance</div>
      <div class="kpi-value">${kpis.openCasesTotal} em aberto</div>
      <div class="kpi-sub">${kpis.openTickets} chamados · ${kpis.openReports} ocorrências · ${kpis.activeBansCount} banidos</div>
    </div>
  </div>

  <h2>Planos e Contas (${filteredAccounts.length})</h2>
  <table>
    <thead>
      <tr><th>Conta / Linha Virtual</th><th>Papel</th><th>Plano</th><th>CPF</th><th>Avaliação</th><th>Status Comercial</th></tr>
    </thead>
    <tbody>${accountRowsHtml || '<tr><td colspan="6" class="muted">Nenhuma conta encontrada.</td></tr>'}</tbody>
  </table>

  <h2>Pagamentos e Comissões (${filteredOrders.length} pedidos)</h2>
  <table>
    <thead>
      <tr><th>Pedido</th><th>Comprador</th><th>Vitrine</th><th>Status</th><th>Meio</th><th class="num">Total Cobrado</th><th class="num">Taxa ChatFi Líq.</th><th class="num">Comissão Vendedor</th></tr>
    </thead>
    <tbody>${orderRowsHtml || '<tr><td colspan="8" class="muted">Nenhum pedido encontrado.</td></tr>'}</tbody>
  </table>

  <h2>Soluções para Clientes — Chamados (${filteredTickets.length}) e Ocorrências (${filteredReports.length})</h2>
  <table>
    <thead>
      <tr><th>Código</th><th>Cliente</th><th>Motivo</th><th>Pedido</th><th>Status</th><th>Observação Admin</th></tr>
    </thead>
    <tbody>${ticketRowsHtml || '<tr><td colspan="6" class="muted">Nenhum chamado no filtro atual.</td></tr>'}</tbody>
  </table>
  <table>
    <thead>
      <tr><th>Ocorrência</th><th>Pedido</th><th>Partes</th><th>Motivo</th><th>Status</th><th>Resolução</th></tr>
    </thead>
    <tbody>${reportRowsHtml || '<tr><td colspan="6" class="muted">Nenhuma ocorrência no filtro atual.</td></tr>'}</tbody>
  </table>

  <h2>Banimentos Comerciais Ativos (${activeBans.length})</h2>
  <table>
    <thead>
      <tr><th>Conta Bloqueada</th><th>Motivo (Má-fé na entrega)</th><th>Pedido</th><th>Identificadores</th><th>Data</th></tr>
    </thead>
    <tbody>${banRowsHtml || '<tr><td colspan="5" class="muted">Nenhum banimento comercial ativo.</td></tr>'}</tbody>
  </table>

  <div class="footer">
    <span>ChatFi · Relatório gerado localmente sem custo de API.</span>
    <span>Banimentos comerciais preservam o uso pessoal (conversas, ligações e compras).</span>
  </div>
</body>
</html>`;

      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.setAttribute('aria-hidden', 'true');
      document.body.appendChild(iframe);

      const docWin = iframe.contentWindow;
      const docRef = iframe.contentDocument || docWin?.document;
      if (!docRef || !docWin) {
        iframe.remove();
        onNotify('Não foi possível preparar a impressão neste navegador.');
        return;
      }

      docRef.open();
      docRef.write(htmlDoc);
      docRef.close();

      window.setTimeout(() => {
        try {
          docWin.focus();
          docWin.print();
        } finally {
          window.setTimeout(() => iframe.remove(), 1500);
        }
      }, 250);
    } catch {
      onNotify('Não foi possível abrir a janela de impressão/PDF.');
    }
  };

  return (
    <div className="chatfi-app-bg chatfi-admin-surface flex h-full w-full flex-col overflow-hidden">
      {/* Clean Administrative Top Bar */}
      <header className="shrink-0 border-b border-emerald-950/10 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0E7A34] text-white shadow-xs">
              <Shield className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                  Central de Controle · ChatFi
                </h1>
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-[#0E7A34]">
                  {OFFICIAL_SUPPORT_ACCESS_CODE} · {OFFICIAL_SUPPORT_VIRTUAL_LINE}
                </span>
              </div>
              <p className="truncate text-xs text-slate-500">
                Operador: <strong className="text-slate-700">{adminName}</strong>
                {adminEmail ? ` · ${adminEmail}` : ''}
                {adminVirtualLine ? ` · ${adminVirtualLine}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrintPdfReport}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0E7A34] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] active:scale-[0.98]"
          >
            <Printer className="h-4 w-4" />
            Imprimir / Exportar PDF
          </button>
        </div>
      </header>

      {/* Main Scrollable Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 pb-24 md:pb-8">
        <div className="mx-auto max-w-6xl space-y-4">
          {/* Quick Summary KPIs */}
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0E7A34]" aria-hidden="true" />
                  Contas ativas
                </span>
                <Users className="h-4 w-4 text-[#0E7A34]" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <p className="text-xl font-extrabold text-slate-900 tabular-nums">
                  {kpis.activeAccounts}
                </p>
                {kpis.onlineNowCount > 0 ? (
                  <span className="text-[11px] font-semibold text-[#0E7A34] tabular-nums">
                    · {kpis.onlineNowCount} online
                  </span>
                ) : kpis.newAccounts7d > 0 ? (
                  <span className="text-[11px] font-semibold text-[#0E7A34] tabular-nums">
                    +{kpis.newAccounts7d} (7d)
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                <strong className="text-emerald-700">{kpis.cpfVerifiedCount}</strong> CPF verificado
                {' · '}
                <strong>{kpis.activeStorefronts}</strong> vitrines ativas
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[11px] font-bold uppercase tracking-wide">
                  Planos Comerciais
                </span>
                <UserCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                {kpis.activePlans}{' '}
                <span className="text-xs font-semibold text-emerald-700">ativos</span>
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                {kpis.dueTodayPlans > 0 && (
                  <>
                    <span className="font-bold text-amber-700">
                      {kpis.dueTodayPlans} vence hoje
                    </span>
                    {' · '}
                  </>
                )}
                {kpis.trialPlans} trial · {kpis.freePlans} free ·{' '}
                <span className={kpis.expiredPlans > 0 ? 'font-bold text-rose-600' : ''}>
                  {kpis.expiredPlans} expirados
                </span>
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[11px] font-bold uppercase tracking-wide">
                  Pagamentos & Comissões
                </span>
                <TrendingUp className="h-4 w-4 text-[#0E7A34]" />
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                {formatBRL(kpis.totalOrderVolume)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                ChatFi líq.:{' '}
                <strong className="text-emerald-700">
                  {formatBRL(kpis.totalPlatformFeeNet)}
                </strong>{' '}
                · {kpis.totalOrders} pedidos
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-[11px] font-bold uppercase tracking-wide">
                  Suporte & Compliance
                </span>
                <ShieldAlert className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                {kpis.openCasesTotal}{' '}
                <span className="text-xs font-semibold text-amber-700">em aberto</span>
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                {kpis.openTickets} chamados · {kpis.openReports} ocorrências ·{' '}
                <strong className="text-rose-700">{kpis.activeBansCount} banidos</strong>
              </p>
            </div>
          </section>

          {/* 4-Module Navigation Bar */}
          <nav className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-xs sm:grid-cols-4">
            {(
              [
                {
                  id: 'accounts' as AdminSectionTab,
                  label: 'Planos e Contas',
                  icon: Users,
                  count: users.length,
                },
                {
                  id: 'payments' as AdminSectionTab,
                  label: 'Pagamentos e Comissões',
                  icon: CreditCard,
                  count: orders.length,
                },
                {
                  id: 'solutions' as AdminSectionTab,
                  label: 'Soluções para Clientes',
                  icon: LifeBuoy,
                  count: kpis.openCasesTotal,
                  highlight: kpis.openCasesTotal > 0,
                },
                {
                  id: 'bans' as AdminSectionTab,
                  label: 'Banimento Comercial',
                  icon: Ban,
                  count: kpis.activeBansCount,
                  danger: kpis.activeBansCount > 0,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = section === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSection(tab.id)}
                  className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold transition ${
                    isActive
                      ? 'bg-[#0E7A34] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'danger' in tab && tab.danger
                          ? 'bg-rose-100 text-rose-700'
                          : 'highlight' in tab && tab.highlight
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* SECTION 1: PLANOS E CONTAS */}
          {section === 'accounts' && (
            <section className="space-y-3">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#0E7A34]" aria-hidden="true" />
                    Contas ativas:{' '}
                    <strong className="font-bold text-slate-900 tabular-nums">
                      {kpis.activeAccounts}
                    </strong>
                    {kpis.onlineNowCount > 0 && (
                      <span className="text-[#0E7A34] tabular-nums">
                        · {kpis.onlineNowCount} online agora
                      </span>
                    )}
                    {kpis.newAccounts7d > 0 && (
                      <span className="text-slate-500 tabular-nums">
                        (+{kpis.newAccounts7d} nos últ. 7 dias)
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums">
                    Exibindo <strong className="text-slate-700">{filteredAccounts.length}</strong>{' '}
                    de {kpis.activeAccounts} · {kpis.activeStorefronts} vitrines ativas
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="relative md:col-span-4">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={accountSearch}
                      onChange={(e) => setAccountSearch(e.target.value)}
                      placeholder="Buscar por nome, telefone, Linha Virtual (CFI-...), vitrine ou UID"
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <select
                      value={numberTypeFilter}
                      onChange={(e) =>
                        setNumberTypeFilter(e.target.value as 'all' | 'virtual' | 'real')
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">Todos números</option>
                      <option value="virtual">Números virtuais</option>
                      <option value="real">Números reais</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <select
                      value={roleFilter}
                      onChange={(e) => setRoleFilter(e.target.value as 'all' | CommercialMode)}
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">Todos papéis</option>
                      <option value="buyer">Comprador</option>
                      <option value="manufacturer">Anuncie</option>
                      <option value="reseller">Comissão</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <select
                      value={planFilter}
                      onChange={(e) =>
                        setPlanFilter(e.target.value as 'all' | SubscriptionStatus | 'due_today')
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">Todos planos</option>
                      <option value="active">Ativo (30d)</option>
                      <option value="due_today">Vence hoje</option>
                      <option value="trial">Trial</option>
                      <option value="free">Gratuito</option>
                      <option value="expired">Expirado</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <select
                      value={complianceFilter}
                      onChange={(e) =>
                        setComplianceFilter(
                          e.target.value as 'all' | 'cpf_verified' | 'no_cpf' | 'banned'
                        )
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">CPF & Status: Todos</option>
                      <option value="cpf_verified">CPF Verificado</option>
                      <option value="no_cpf">Sem CPF Verificado</option>
                      <option value="banned">Banidos Comercialmente</option>
                    </select>
                  </div>
                </div>
              </div>

              {filteredAccounts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  Nenhuma conta encontrada para os filtros selecionados.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredAccounts.map((u) => {
                    const isSelf = u.uid === adminUid;
                    return (
                      <div
                        key={u.uid}
                        className={`rounded-2xl border bg-white p-4 shadow-xs transition ${
                          u.commercialBanned ? 'border-rose-200 bg-rose-50/20' : 'border-slate-200/80'
                        }`}
                      >
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                          <div className="flex items-start gap-3 min-w-0">
                            {u.avatarUrl ? (
                              <img
                                src={u.avatarUrl}
                                alt={u.name}
                                className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-white/10"
                              />
                            ) : (
                              <div
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white"
                                style={{ backgroundColor: u.avatarBg || '#0E7A34' }}
                              >
                                {u.initials}
                              </div>
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-extrabold text-slate-900 truncate">
                                  {u.name}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                                    SUBSCRIPTION_STYLE[u.subscriptionStatus]
                                  }`}
                                >
                                  Plano: {SUBSCRIPTION_LABEL[u.subscriptionStatus]}
                                </span>
                                {u.planDueToday && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                                    <AlertTriangle className="h-3 w-3" />
                                    Vence hoje
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                  {u.commercialMode === 'manufacturer' ? (
                                    <Factory className="h-3 w-3 text-[#0E7A34]" />
                                  ) : u.commercialMode === 'reseller' ? (
                                    <Store className="h-3 w-3 text-[#0E7A34]" />
                                  ) : null}
                                  {ROLE_LABEL[u.commercialMode]}
                                </span>
                                {u.cpfVerified ? (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                    <ShieldCheck className="h-3 w-3" />
                                    CPF Verificado
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                                    Sem CPF comercial
                                  </span>
                                )}
                                {u.commercialBanned && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-100 px-2 py-0.5 text-[10px] font-extrabold text-rose-800">
                                    <Ban className="h-3 w-3" />
                                    Banido Comercial
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                {u.virtualLine ? (
                                  <span className="font-mono font-semibold text-slate-700">
                                    {u.virtualLine}
                                  </span>
                                ) : u.phone ? (
                                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700">
                                    <Phone className="h-3 w-3 text-[#0E7A34]" />
                                    {u.phone}
                                  </span>
                                ) : Object.prototype.hasOwnProperty.call(privateContacts, u.uid) ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-slate-500">
                                    {u.email ? (
                                      <>
                                        <Mail className="h-3 w-3 text-slate-400" />
                                        {u.email}
                                      </>
                                    ) : (
                                      'Sem telefone cadastrado'
                                    )}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleRevealContact(
                                        u.uid,
                                        Boolean(deniedContactUids[u.uid])
                                      )
                                    }
                                    disabled={Boolean(loadingContactUids[u.uid])}
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-semibold text-[#0E7A34] transition hover:bg-emerald-100 disabled:opacity-60"
                                    title="Carregar telefone sob demanda (economiza leituras do banco)"
                                  >
                                    <Phone className="h-3 w-3" />
                                    {loadingContactUids[u.uid]
                                      ? 'Buscando...'
                                      : deniedContactUids[u.uid]
                                        ? 'Tentar ver número'
                                        : 'Ver número'}
                                  </button>
                                )}
                                {u.storefrontName && <span>Vitrine: {u.storefrontName}</span>}
                                {u.factoryName && <span>Fábrica: {u.factoryName}</span>}
                                {u.subscriptionStatus === 'active' &&
                                  (u.subscriptionEndsAt || 0) > 0 && (
                                    <span
                                      className={`font-semibold ${
                                        u.planDueToday ? 'text-amber-700' : 'text-emerald-700'
                                      }`}
                                    >
                                      {u.planDueToday
                                        ? `Vence hoje (${formatDatePtBr(u.subscriptionEndsAt)}) — expira amanhã`
                                        : `Vence em ${formatDatePtBr(u.subscriptionEndsAt)} (${u.planDaysLeft ?? 0}d restantes)`}
                                    </span>
                                  )}
                                {u.subscriptionStatus === 'trial' && u.trialEndsAt > 0 && (
                                  <span className="font-semibold text-amber-700">
                                    {u.planDueToday
                                      ? `Trial vence hoje (${formatDatePtBr(u.trialEndsAt)}) — expira amanhã`
                                      : `Prazo Trial: ${formatDatePtBr(u.trialEndsAt)} (${u.planDaysLeft ?? u.trialDaysLeft}d restantes)`}
                                  </span>
                                )}
                                {u.subscriptionStatus === 'expired' &&
                                  ((u.subscriptionEndsAt || 0) > 0 || u.trialEndsAt > 0) && (
                                    <span className="font-semibold text-rose-700">
                                      Venceu em{' '}
                                      {formatDatePtBr(
                                        (u.subscriptionEndsAt || 0) > 0
                                          ? u.subscriptionEndsAt
                                          : u.trialEndsAt
                                      )}
                                    </span>
                                  )}
                                {u.ratingCount > 0 && (
                                  <span className="inline-flex items-center gap-0.5 font-semibold text-amber-600">
                                    <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                                    {u.ratingAverage.toFixed(1)} ({u.ratingCount})
                                  </span>
                                )}
                                {u.asaasWalletId && (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                    <Wallet className="h-3 w-3" />
                                    Wallet Asaas configurada
                                  </span>
                                )}
                              </div>

                              {u.commercialBanned && u.commercialBanReason && (
                                <p className="mt-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-900">
                                  <strong>Motivo do bloqueio comercial:</strong>{' '}
                                  {u.commercialBanReason}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Plan & Compliance Actions */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handlePlanChange(u, 'active')}
                              title={
                                u.subscriptionStatus === 'active'
                                  ? 'Confirmar novo pagamento: estende +30 dias a partir do vencimento atual'
                                  : 'Confirmar pagamento: ativa 30 dias a partir de hoje'
                              }
                              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45"
                            >
                              {u.subscriptionStatus === 'active' ? 'Renovar +30d' : 'Pago +30d'}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handlePlanChange(u, 'trial', 30)}
                              className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-45"
                            >
                              Trial +30d
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null || u.subscriptionStatus === 'free'}
                              onClick={() => void handlePlanChange(u, 'free')}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                            >
                              Free
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null || u.subscriptionStatus === 'expired'}
                              onClick={() => void handlePlanChange(u, 'expired')}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-45"
                            >
                              Expirar
                            </button>

                            {!isSelf && (
                              <>
                                {u.commercialBanned ? (
                                  <button
                                    type="button"
                                    disabled={busyKey !== null}
                                    onClick={() =>
                                      void handleLiftBan({
                                        targetUid: u.uid,
                                        targetName: u.name,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-45"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Liberar Comercial
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busyKey !== null}
                                    onClick={() => {
                                      setInlineBanPromptUid(
                                        inlineBanPromptUid === u.uid ? null : u.uid
                                      );
                                      setInlineBanReason('');
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-45"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                    Banir Comercial
                                  </button>
                                )}

                                {onOpenChatWithUser && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenChatWithUser({
                                        uid: u.uid,
                                        name: u.name,
                                        initials: u.initials,
                                        avatarBg: u.avatarBg,
                                        avatarUrl: u.avatarUrl,
                                        phone: u.phone,
                                        virtualLine: u.virtualLine,
                                        hasStorefront: u.hasStorefront && !u.commercialBanned,
                                        storefrontName: u.storefrontName || undefined,
                                        commercialMode: u.commercialBanned
                                          ? 'buyer'
                                          : u.commercialMode,
                                        ratingAverage: u.ratingAverage,
                                        ratingCount: u.ratingCount,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                                  >
                                    <MessageSquare className="h-3.5 w-3.5" />
                                    Chat
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        {/* Inline Ban Reason Drawer */}
                        {inlineBanPromptUid === u.uid && !u.commercialBanned && (
                          <div className="mt-3 flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={inlineBanReason}
                              onChange={(e) => setInlineBanReason(e.target.value)}
                              placeholder="Motivo do banimento comercial por má-fé na entrega (ex.: Pedido não entregue após pagamento)..."
                              className="h-9 flex-1 rounded-lg border border-rose-300 bg-white px-3 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void handleApplyCommercialBan({
                                    targetUid: u.uid,
                                    targetName: u.name,
                                    reason: inlineBanReason,
                                  })
                                }
                                className="rounded-lg bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                              >
                                Confirmar Banimento Comercial
                              </button>
                              <button
                                type="button"
                                onClick={() => setInlineBanPromptUid(null)}
                                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* SECTION 2: PAGAMENTOS E COMISSÕES */}
          {section === 'payments' && (
            <section className="space-y-3">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs space-y-3">
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="relative md:col-span-6">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Buscar por código do pedido (#...), comprador, vitrine ou ID Asaas"
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <select
                      value={orderStatusFilter}
                      onChange={(e) =>
                        setOrderStatusFilter(e.target.value as 'all' | OrderStatus)
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">Status do pedido: Todos</option>
                      {Object.entries(ORDER_STATUS_LABEL).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-3">
                    <select
                      value={paymentMethodFilter}
                      onChange={(e) =>
                        setPaymentMethodFilter(
                          e.target.value as 'all' | 'pix' | 'credit_card'
                        )
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">Meio: Todos</option>
                      <option value="pix">Pix</option>
                      <option value="credit_card">Cartão de Crédito</option>
                    </select>
                  </div>
                </div>

                {/* Filtered Financial Totals */}
                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-5">
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Total Cobrado</p>
                    <p className="text-sm font-extrabold text-slate-900 tabular-nums">
                      {formatBRL(filteredOrdersTotals.charged)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Taxas Gateway</p>
                    <p className="text-sm font-extrabold text-slate-700 tabular-nums">
                      {formatBRL(filteredOrdersTotals.gateway)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-emerald-50 px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-emerald-700">
                      Comissão ChatFi (Líq.)
                    </p>
                    <p className="text-sm font-extrabold text-emerald-800 tabular-nums">
                      {formatBRL(filteredOrdersTotals.platformNet)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Split Fábrica</p>
                    <p className="text-sm font-extrabold text-slate-900 tabular-nums">
                      {formatBRL(filteredOrdersTotals.factoryNet)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      Comissão Vendedor
                    </p>
                    <p className="text-sm font-extrabold text-[#0E7A34] tabular-nums">
                      {formatBRL(filteredOrdersTotals.resellerNet)}
                    </p>
                  </div>
                </div>
              </div>

              {filteredOrders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  Nenhum pedido ou cobrança encontrado para os filtros informados.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredOrders.map((order) => {
                    const orderPayments = paymentsByOrderId.get(order.id) || [];
                    const charged = Number(order.buyerChargedTotal ?? order.buyerFinalTotal ?? 0);
                    const visual = resolveAdminOrderVisualState(order, orderPayments);
                    const isReviewOpen = Boolean(expandedOrderReviewIds[order.id]);
                    const totalBoxes = order.subOrders.reduce(
                      (sum, sub) =>
                        sum +
                        sub.items.reduce((acc, it) => acc + Number(it.boxesRequested || 0), 0),
                      0
                    );
                    const buyerAddress = (
                      order.deliveryAddress ||
                      order.subOrders.find((s) => s.logisticsAddress?.trim())?.logisticsAddress ||
                      ''
                    ).trim();
                    const buyerVolumeNote = (
                      order.volumeMarkingNote ||
                      order.subOrders.find((s) => s.logisticsCompany?.trim())?.logisticsCompany ||
                      ''
                    ).trim();
                    const factoryAddress = (order.factoryDeliveryAddress || '').trim();
                    const factoryVolumeNote = (order.factoryVolumeMarkingNote || '').trim();
                    const hasDistinctFactoryAddress =
                      Boolean(factoryAddress) && factoryAddress !== buyerAddress;
                    const paymentMethodDisplay =
                      order.paymentMethod === 'credit_card'
                        ? `Cartão ${order.installments || 1}x`
                        : order.paymentMethod === 'pix'
                          ? 'Pix'
                          : null;

                    return (
                      <div
                        key={order.id}
                        className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-extrabold text-slate-900">
                                {order.orderCode}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${visual.badgeClassName}`}
                              >
                                {visual.isDispatched && <Truck className="h-3 w-3" />}
                                {visual.isCompleted && <CheckCircle2 className="h-3 w-3" />}
                                {visual.badgeLabel}
                              </span>
                              {paymentMethodDisplay && (
                                <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  {paymentMethodDisplay}
                                </span>
                              )}
                              {visual.isPaid && (
                                <span className="rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[10px] font-bold text-[#0E7A34]">
                                  Pagamento confirmado
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-slate-600">
                              Comprador: <strong>{order.buyerName || '—'}</strong> · Vitrine:{' '}
                              <strong>{order.storefrontName || '—'}</strong> · {order.createdAt}
                            </p>
                            {visual.isDispatched && !visual.isCompleted && (
                              <p className="mt-0.5 text-[10px] font-medium text-teal-800">
                                Aguardando o comprador tocar em &ldquo;Confirmar recebimento&rdquo; no pedido (ou conclusão automática em 20 dias).
                              </p>
                            )}
                            {order.asaasChargeId && (
                              <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                                Cobrança Asaas: {order.asaasChargeId}
                                {order.asaasChargeStatus ? ` · ${order.asaasChargeStatus}` : ''}
                              </p>
                            )}
                          </div>

                          <div className="text-right">
                            <p className="text-base font-extrabold text-slate-900 tabular-nums">
                              {formatBRL(charged)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {order.subOrders.length} subpedido(s)
                              {totalBoxes > 0 ? ` · ${totalBoxes} caixa(s)` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 text-[11px] sm:grid-cols-4">
                          <div>
                            <span className="text-slate-500">Split Fábrica:</span>{' '}
                            <strong className="text-slate-900 tabular-nums">
                              {formatBRL(Number(order.splitFactoryNet ?? order.factoryCostTotal ?? 0))}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Comissão Vendedor:</span>{' '}
                            <strong className="text-[#0E7A34] tabular-nums">
                              {formatBRL(Number(order.splitResellerNet ?? 0))}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Taxa ChatFi (Bruta/Líq.):</span>{' '}
                            <strong className="text-emerald-800 tabular-nums">
                              {formatBRL(Number(order.platformFeeGross ?? 0))} /{' '}
                              {formatBRL(Number(order.platformFeeNet ?? 0))}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500">Gateway:</span>{' '}
                            <strong className="text-slate-700 tabular-nums">
                              {formatBRL(Number(order.gatewayFee ?? 0))}
                            </strong>
                          </div>
                        </div>

                        {orderPayments.length > 0 && (
                          <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5">
                            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                              Lançamentos Financeiros Vinculados ({orderPayments.length})
                            </p>
                            {orderPayments.map((p) => {
                              const effectivePaymentStatus =
                                p.status === 'Cancelado' || visual.isCancelled
                                  ? 'Cancelado'
                                  : visual.isPaid || p.status === 'Quitado'
                                    ? 'Quitado'
                                    : p.status;
                              const effectivePaymentMethod =
                                effectivePaymentStatus === 'Quitado' &&
                                (p.method === 'Notinha' || Boolean(order.paymentMethod))
                                  ? order.paymentMethod === 'credit_card'
                                    ? 'Cartão'
                                    : order.paymentMethod === 'pix'
                                      ? 'Pix'
                                      : p.method === 'Notinha'
                                        ? 'À vista'
                                        : p.method
                                  : p.method;
                              const isEntryPaid = effectivePaymentStatus === 'Quitado';
                              const isEntryCancelled = effectivePaymentStatus === 'Cancelado';
                              return (
                                <div
                                  key={p.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-slate-700">
                                      {p.layer === 'factory_reseller'
                                        ? 'Fábrica ↔ Vendedor'
                                        : 'Vendedor ↔ Comprador'}
                                    </span>
                                    <span className="text-slate-500">{p.counterpartyName}</span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                        isEntryPaid
                                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                          : isEntryCancelled
                                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                                            : 'border-slate-200 bg-white text-slate-600'
                                      }`}
                                    >
                                      {effectivePaymentMethod} · {effectivePaymentStatus}
                                    </span>
                                  </div>
                                  <span className="font-extrabold text-slate-900 tabular-nums">
                                    {formatBRL(p.amount)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Active participant ban banners + direct chat shortcuts + troublemaker block */}
                        {(() => {
                          const participants = extractOrderParticipants(order);
                          const blockableParticipants = participants.filter(
                            (p) => p.uid !== adminUid
                          );
                          const bannedParticipants = participants
                            .map((part) => {
                              const banInfo = activeCommercialBansByUid.get(part.uid);
                              const userFlag = usersByUid.get(part.uid);
                              if (!banInfo && !userFlag?.commercialBanned) return null;
                              return {
                                part,
                                reason:
                                  banInfo?.reason ||
                                  userFlag?.commercialBanReason ||
                                  'Bloqueado para realizar negócios no ChatFi.',
                                identifierTypes: banInfo?.identifierTypes,
                              };
                            })
                            .filter((item): item is NonNullable<typeof item> => Boolean(item));
                          const isBlockPromptOpen = blockPromptOrderId === order.id;
                          const chosenTarget = blockableParticipants.find(
                            (p) => p.uid === blockSelectedTargetUid
                          );

                          return (
                            <>
                              {bannedParticipants.length > 0 && (
                                <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5">
                                  {bannedParticipants.map(({ part, reason, identifierTypes }) => {
                                    const isLiftConfirming = liftConfirmUid === part.uid;
                                    return (
                                      <div
                                        key={`${order.id}_ban_${part.uid}`}
                                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-[11px] text-rose-900"
                                      >
                                        <div className="flex items-start gap-2 min-w-0">
                                          <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                                          <div className="min-w-0">
                                            <p className="font-bold">
                                              {part.roleLabel} bloqueado no ChatFi: {part.name}
                                            </p>
                                            <p className="text-[10px] text-rose-800">
                                              {reason} · Bloqueado em:{' '}
                                              <strong>
                                                {formatLockedIdentifiers(identifierTypes)}
                                              </strong>{' '}
                                              · Impedido de negociar com qualquer pessoa.
                                            </p>
                                          </div>
                                        </div>
                                        {isLiftConfirming ? (
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={busyKey === `olift_${part.uid}`}
                                              onClick={() =>
                                                void handleConfirmLiftOrderParticipantBan(
                                                  part.uid,
                                                  part.name
                                                )
                                              }
                                              className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                                            >
                                              Confirmar liberação
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setLiftConfirmUid(null)}
                                              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                                            >
                                              Cancelar
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setLiftConfirmUid(part.uid)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-100"
                                          >
                                            <RotateCcw className="h-3 w-3" />
                                            Desbloquear
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Direct participant chat shortcuts + Choose troublemaker to block */}
                              {participants.length > 0 && (
                                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                                  {onOpenChatWithUser && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                        Conversar:
                                      </span>
                                      {participants.map((part) => {
                                        const isSelf = part.uid === adminUid;
                                        return isSelf ? (
                                          <span
                                            key={`${order.id}_chat_${part.uid}`}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-500"
                                            title={`${part.roleLabel}: ${part.name} (sua conta)`}
                                          >
                                            {part.roleLabel} (você)
                                          </span>
                                        ) : (
                                          <button
                                            key={`${order.id}_chat_${part.uid}`}
                                            type="button"
                                            onClick={() => handleOpenParticipantChat(order, part)}
                                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-100"
                                            title={`Abrir conversa com ${part.name} (${part.roleLabel}) já mencionando o pedido ${order.orderCode}`}
                                          >
                                            <MessageSquare className="h-3 w-3 shrink-0" />
                                            <span>{part.roleLabel}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {blockableParticipants.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenBlockPrompt(order, participants)}
                                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                                        bannedParticipants.length > 0
                                          ? 'border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100'
                                          : 'border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
                                      }`}
                                    >
                                      <Ban className="h-3 w-3 shrink-0" />
                                      <span>Bloquear causador no ChatFi</span>
                                    </button>
                                  )}
                                </div>
                              )}

                              {/* Inline picker drawer to block the specific troublemaker globally */}
                              {isBlockPromptOpen && blockableParticipants.length > 0 && (
                                <div className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50/60 p-3 space-y-2.5 text-xs">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-start gap-2">
                                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                                      <div>
                                        <p className="font-bold text-rose-900">
                                          Escolher quem causou o problema para bloquear no ChatFi
                                        </p>
                                        <p className="mt-0.5 text-[11px] text-rose-800">
                                          Bloqueia a conta, o <strong>CPF</strong>, o{' '}
                                          <strong>telefone</strong> e o{' '}
                                          <strong>número virtual</strong> da pessoa escolhida para
                                          que ela não faça negócios com ninguém no ChatFi (comprar,
                                          vender, anunciar ou firmar parcerias). Nenhuma vitrine
                                          será apagada.
                                        </p>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setBlockPromptOrderId(null)}
                                      className="rounded-lg p-1 text-rose-700 hover:bg-rose-100"
                                      aria-label="Fechar seleção de bloqueio"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>

                                  <div className="space-y-1.5">
                                    <p className="text-[10px] font-bold uppercase tracking-wide text-rose-800">
                                      Selecione o participante causador do problema:
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {blockableParticipants.map((part) => {
                                        const alreadyBanned =
                                          activeCommercialBansByUid.has(part.uid) ||
                                          Boolean(usersByUid.get(part.uid)?.commercialBanned);
                                        const checked = blockSelectedTargetUid === part.uid;
                                        return (
                                          <button
                                            key={`${order.id}_pick_${part.uid}`}
                                            type="button"
                                            onClick={() => setBlockSelectedTargetUid(part.uid)}
                                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                                              checked
                                                ? 'border-rose-600 bg-rose-600 text-white'
                                                : 'border-rose-200 bg-white text-rose-900 hover:bg-rose-50'
                                            }`}
                                          >
                                            <span>
                                              {part.roleLabel}: {part.name}
                                            </span>
                                            {alreadyBanned && (
                                              <span
                                                className={`rounded px-1 text-[9px] ${
                                                  checked
                                                    ? 'bg-white/20 text-white'
                                                    : 'bg-rose-100 text-rose-700'
                                                }`}
                                              >
                                                Já bloqueado
                                              </span>
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  <input
                                    type="text"
                                    value={blockReasonDraft}
                                    onChange={(e) => setBlockReasonDraft(e.target.value)}
                                    placeholder="Motivo do bloqueio (ex: golpe, não entregou, má-fé no pedido)..."
                                    className="h-9 w-full rounded-lg border border-rose-200 bg-white px-2.5 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
                                  />

                                  <div className="flex flex-wrap items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setBlockPromptOrderId(null)}
                                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        !chosenTarget ||
                                        busyKey === `oban_${order.id}_${chosenTarget.uid}`
                                      }
                                      onClick={() =>
                                        void handleConfirmOrderParticipantBan(order, participants)
                                      }
                                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                                    >
                                      <Ban className="h-3.5 w-3.5" />
                                      {chosenTarget &&
                                      busyKey === `oban_${order.id}_${chosenTarget.uid}`
                                        ? 'Bloqueando...'
                                        : chosenTarget
                                          ? `Bloquear ${chosenTarget.roleLabel}: ${chosenTarget.name}`
                                          : 'Confirmar bloqueio'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </>
                          );
                        })()}

                        {/* Review actions bar */}
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedOrderReviewIds((prev) => ({
                                ...prev,
                                [order.id]: !prev[order.id],
                              }))
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-[#0E7A34]"
                          >
                            {isReviewOpen ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {isReviewOpen
                                ? 'Ocultar revisão do pedido'
                                : 'Revisar pedido, pagamento e comprovante'}
                            </span>
                            {visual.primaryReceiptUrl && (
                              <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800 border border-teal-200">
                                Comprovante
                              </span>
                            )}
                          </button>

                          {onInspectOrder && (
                            <button
                              type="button"
                              onClick={() => onInspectOrder(order)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Abrir ficha do pedido
                            </button>
                          )}
                        </div>

                        {/* Expandable 3-part review drawer */}
                        {isReviewOpen && (
                          <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-3 md:grid-cols-3">
                            {/* Block 1: Dados do pedido e entrega */}
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
                                <Package className="h-3.5 w-3.5 text-[#0E7A34]" />
                                <span>1. Pedido e entrega</span>
                              </div>
                              <div className="space-y-1.5 text-[11px] text-slate-700">
                                {order.subOrders.map((sub) => (
                                  <div
                                    key={sub.id}
                                    className="rounded-lg border border-slate-200/70 bg-white p-2 space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-1 text-[10px]">
                                      <span className="font-bold text-slate-800 truncate">
                                        {sub.factoryName || order.storefrontName}
                                      </span>
                                      <span className="font-mono text-slate-400">
                                        {sub.subOrderCode}
                                      </span>
                                    </div>
                                    {sub.items.map((it) => (
                                      <div
                                        key={it.id}
                                        className="flex items-start justify-between gap-2 text-[11px]"
                                      >
                                        <span className="text-slate-700 leading-snug">
                                          {it.boxesRequested}x {it.productName}
                                          {it.gradeRaw ? ` (${it.gradeRaw})` : ''}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                ))}

                                {buyerAddress ? (
                                  <div className="rounded-lg border border-slate-200/70 bg-white p-2 space-y-1">
                                    <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-slate-400">
                                      <MapPin className="h-3 w-3 text-[#0E7A34]" />
                                      Endereço de entrega
                                    </p>
                                    <p className="whitespace-pre-wrap text-[11px] font-medium text-slate-800">
                                      {buyerAddress}
                                    </p>
                                    {buyerVolumeNote && (
                                      <p className="inline-flex items-start gap-1 text-[10px] text-slate-600">
                                        <Tag className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                                        <span>
                                          <strong>Volumes:</strong> {buyerVolumeNote}
                                        </span>
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-slate-500">
                                    Endereço de entrega ainda não registrado.
                                  </p>
                                )}

                                {hasDistinctFactoryAddress && (
                                  <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/40 p-2 space-y-1">
                                    <p className="text-[10px] font-bold uppercase text-[#0E7A34]">
                                      Despacho ao anunciante
                                    </p>
                                    <p className="whitespace-pre-wrap text-[11px] text-slate-800">
                                      {factoryAddress}
                                    </p>
                                    {factoryVolumeNote && (
                                      <p className="text-[10px] text-slate-600">
                                        <strong>Volumes:</strong> {factoryVolumeNote}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Block 2: Confirmação de pagamento e divisão */}
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                              <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
                                <Receipt className="h-3.5 w-3.5 text-[#0E7A34]" />
                                <span>2. Pagamento</span>
                              </div>
                              <div className="rounded-lg border border-slate-200/70 bg-white p-2.5 space-y-1.5 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-500">Situação</span>
                                  <span
                                    className={`font-bold ${
                                      visual.isPaid
                                        ? 'text-[#0E7A34]'
                                        : visual.isCancelled
                                          ? 'text-rose-700'
                                          : 'text-amber-700'
                                    }`}
                                  >
                                    {visual.isPaid
                                      ? 'Pago e confirmado'
                                      : visual.isCancelled
                                        ? 'Cancelado'
                                        : 'Aguardando pagamento'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-500">Meio</span>
                                  <span className="font-semibold text-slate-800">
                                    {paymentMethodDisplay || 'Não informado'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
                                  <span className="font-bold text-slate-700">Total cobrado</span>
                                  <span className="font-mono font-extrabold text-[#0E7A34] tabular-nums">
                                    {formatBRL(charged)}
                                  </span>
                                </div>
                              </div>
                              <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/50 p-2 text-[10px] leading-relaxed text-slate-700">
                                <strong className="text-[#0B5D27]">Separação automática:</strong> o
                                Split direciona separadamente o repasse da fábrica (
                                {formatBRL(
                                  Number(order.splitFactoryNet ?? order.factoryCostTotal ?? 0)
                                )}
                                ) e a comissão do revendedor (
                                {formatBRL(Number(order.splitResellerNet ?? 0))}) sem sobrecarregar
                                o faturamento do revendedor.
                              </div>
                            </div>

                            {/* Block 3: Comprovante de envio */}
                            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
                                  <Truck className="h-3.5 w-3.5 text-[#0E7A34]" />
                                  <span>3. Comprovante de envio</span>
                                </div>
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    visual.isCompleted
                                      ? 'bg-emerald-50 text-[#0E7A34]'
                                      : visual.isDispatched
                                        ? 'bg-teal-50 text-teal-800'
                                        : 'bg-slate-200/70 text-slate-600'
                                  }`}
                                >
                                  {visual.isCompleted
                                    ? 'Entregue'
                                    : visual.isDispatched
                                      ? 'Em trânsito'
                                      : 'Aguardando envio'}
                                </span>
                              </div>

                              {visual.isDispatched || visual.isCompleted || visual.primaryReceiptUrl ? (
                                <div className="space-y-2">
                                  {visual.dispatchedAtMs && (
                                    <p className="text-[10px] text-slate-500">
                                      Enviado em {formatDateTimePtBr(visual.dispatchedAtMs)}
                                    </p>
                                  )}
                                  {visual.primaryReceiptNote && (
                                    <p className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 text-[11px] text-slate-700">
                                      {visual.primaryReceiptNote}
                                    </p>
                                  )}
                                  {visual.primaryReceiptUrl ? (
                                    <button
                                      type="button"
                                      onClick={() => setZoomReceiptUrl(visual.primaryReceiptUrl)}
                                      className="group block w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-left transition hover:border-emerald-300"
                                    >
                                      <img
                                        src={visual.primaryReceiptUrl}
                                        alt={`Comprovante de envio do pedido ${order.orderCode}`}
                                        className="max-h-36 w-full object-contain bg-white"
                                      />
                                      <span className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[10px] font-bold text-[#0D2B3E] group-hover:bg-emerald-50 group-hover:text-[#0E7A34]">
                                        <ImageIcon className="h-3 w-3" />
                                        Ampliar comprovante de envio
                                      </span>
                                    </button>
                                  ) : (
                                    <p className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-2 text-[11px] text-slate-500">
                                      Envio registrado sem foto anexada neste pedido.
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <div className="rounded-lg border border-dashed border-slate-300 bg-white p-2.5 text-[11px] text-slate-500">
                                  O comprovante de envio aparecerá aqui assim que o produto for
                                  despachado.
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* SECTION 3: SOLUÇÕES PARA CLIENTES (TICKETS + OCORRÊNCIAS) */}
          {section === 'solutions' && (
            <section className="space-y-3">
              <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="relative md:col-span-6">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={solutionsSearch}
                      onChange={(e) => setSolutionsSearch(e.target.value)}
                      placeholder="Buscar por código (SUP-..., OCO-...), pedido (#...), cliente ou descrição"
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <select
                      value={solutionsType}
                      onChange={(e) =>
                        setSolutionsType(e.target.value as 'all' | 'tickets' | 'reports')
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="all">Tipo: Todos os casos</option>
                      <option value="tickets">Chamados de Suporte ({supportTickets.length})</option>
                      <option value="reports">
                        Ocorrências de Entrega ({deliveryReports.length})
                      </option>
                    </select>
                  </div>
                  <div className="md:col-span-3">
                    <select
                      value={solutionsStatus}
                      onChange={(e) =>
                        setSolutionsStatus(e.target.value as 'open' | 'all' | 'closed')
                      }
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 focus:border-[#0E7A34] focus:outline-none"
                    >
                      <option value="open">Abertos / Em análise</option>
                      <option value="all">Todos os status</option>
                      <option value="closed">Resolvidos / Encerrados</option>
                    </select>
                  </div>
                </div>
              </div>

              {filteredTickets.length === 0 && filteredReports.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  Nenhum chamado ou ocorrência neste filtro.
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Delivery Bad-Faith Reports */}
                  {filteredReports.length > 0 && (
                    <div className="space-y-2.5">
                      <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-rose-700">
                        <AlertTriangle className="h-4 w-4" />
                        Ocorrências de Entrega / Má-fé ({filteredReports.length})
                      </h2>
                      {filteredReports.map((rep) => {
                        const currentNote = reportNotes[rep.id] ?? rep.resolutionNote ?? '';
                        const targetUser = users.find((u) => u.uid === rep.reportedUid);
                        const isTargetBanned = Boolean(targetUser?.commercialBanned);
                        return (
                          <div
                            key={rep.id}
                            className="rounded-2xl border border-rose-200/80 bg-white p-4 shadow-xs space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs font-extrabold text-rose-800">
                                    {rep.reportCode}
                                  </span>
                                  <span className="rounded-md bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                                    {rep.status}
                                  </span>
                                  <span className="font-mono text-[11px] font-bold text-slate-700">
                                    Pedido {rep.orderCode}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs text-slate-700">
                                  Denunciante: <strong>{rep.reporterName}</strong> (
                                  {rep.reporterRole === 'buyer' ? 'Comprador' : 'Vendedor'}) →{' '}
                                  Denunciado: <strong className="text-rose-800">{rep.reportedName}</strong> (
                                  {rep.reportedRole === 'manufacturer' ? 'Fabricante' : 'Vendedor'})
                                </p>
                                <p className="mt-0.5 text-xs font-semibold text-slate-800">
                                  Motivo: {rep.reason}
                                </p>
                              </div>
                              <span className="text-[11px] text-slate-400">{rep.createdAt}</span>
                            </div>

                            <p className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                              {rep.description}
                            </p>

                            <div className="space-y-2">
                              <input
                                type="text"
                                value={currentNote}
                                onChange={(e) =>
                                  setReportNotes((prev) => ({
                                    ...prev,
                                    [rep.id]: e.target.value,
                                  }))
                                }
                                placeholder="Registrar observação / conclusão da análise..."
                                className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                              />
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSaveReport(rep, 'Em análise')}
                                  className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                >
                                  Em análise
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSaveReport(rep, 'Resolvido')}
                                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  Marcar Resolvido
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSaveReport(rep, 'Improcedente')}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                >
                                  Improcedente
                                </button>
                                {isTargetBanned ? (
                                  <button
                                    type="button"
                                    disabled={busyKey !== null}
                                    onClick={() =>
                                      void handleLiftBan({
                                        targetUid: rep.reportedUid,
                                        targetName: rep.reportedName,
                                        reportId: rep.id,
                                        ticketId: rep.ticketId,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Suspender Banimento Comercial
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busyKey !== null}
                                    onClick={() =>
                                      void handleApplyCommercialBan({
                                        targetUid: rep.reportedUid,
                                        targetName: rep.reportedName,
                                        reason:
                                          currentNote.trim() ||
                                          `${rep.reason} (Pedido ${rep.orderCode})`,
                                        reportId: rep.id,
                                        ticketId: rep.ticketId,
                                        orderCode: rep.orderCode,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                    Aplicar Banimento Comercial
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Support Tickets */}
                  {filteredTickets.length > 0 && (
                    <div className="space-y-2.5">
                      <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-[#0E7A34]">
                        <FileText className="h-4 w-4" />
                        Chamados de Suporte ({filteredTickets.length})
                      </h2>
                      {filteredTickets.map((ticket) => {
                        const currentNote = ticketNotes[ticket.id] ?? ticket.adminNote ?? '';
                        return (
                          <div
                            key={ticket.id}
                            className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs font-extrabold text-slate-900">
                                    {ticket.ticketCode}
                                  </span>
                                  <span
                                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                                      ticket.status === 'Resolvido'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                        : ticket.status === 'Em análise'
                                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                                          : 'border-blue-200 bg-blue-50 text-blue-800'
                                    }`}
                                  >
                                    {ticket.status}
                                  </span>
                                  <span className="text-xs font-bold text-slate-700">
                                    {ticket.reason}
                                  </span>
                                  {ticket.orderCode && (
                                    <span className="font-mono text-[11px] font-semibold text-slate-500">
                                      Pedido {ticket.orderCode}
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1 text-xs text-slate-600">
                                  Cliente: <strong>{ticket.userName}</strong> (
                                  {ROLE_LABEL[ticket.userRole]})
                                  {ticket.userVirtualLine ? ` · ${ticket.userVirtualLine}` : ''}
                                </p>
                              </div>
                              <span className="text-[11px] text-slate-400">{ticket.createdAt}</span>
                            </div>

                            <p className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                              {ticket.description}
                            </p>

                            <div className="space-y-2">
                              <input
                                type="text"
                                value={currentNote}
                                onChange={(e) =>
                                  setTicketNotes((prev) => ({
                                    ...prev,
                                    [ticket.id]: e.target.value,
                                  }))
                                }
                                placeholder="Registrar observação administrativa / solução para o cliente..."
                                className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                              />
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSaveTicket(ticket, 'Aberto')}
                                  className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                                >
                                  Aberto
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSaveTicket(ticket, 'Em análise')}
                                  className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                >
                                  Em análise
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() => void handleSaveTicket(ticket, 'Resolvido')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Salvar & Resolver
                                </button>
                                {onOpenChatWithUser && ticket.userId !== adminUid && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const matchedAccount = enrichedUsers.find(
                                        (acc) => acc.uid === ticket.userId
                                      );
                                      onOpenChatWithUser({
                                        uid: ticket.userId,
                                        name: matchedAccount?.name || ticket.userName,
                                        initials: matchedAccount?.initials,
                                        avatarBg: matchedAccount?.avatarBg,
                                        avatarUrl: matchedAccount?.avatarUrl,
                                        phone: matchedAccount?.phone,
                                        virtualLine:
                                          matchedAccount?.virtualLine || ticket.userVirtualLine,
                                        hasStorefront:
                                          matchedAccount && !matchedAccount.commercialBanned
                                            ? matchedAccount.hasStorefront
                                            : false,
                                        storefrontName: matchedAccount?.storefrontName || undefined,
                                        commercialMode:
                                          matchedAccount && !matchedAccount.commercialBanned
                                            ? matchedAccount.commercialMode
                                            : 'buyer',
                                        ratingAverage: matchedAccount?.ratingAverage,
                                        ratingCount: matchedAccount?.ratingCount,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                                  >
                                    <MessageSquare className="h-3.5 w-3.5" />
                                    Responder no Chat
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* SECTION 4: BANIMENTO COMERCIAL EXCLUSIVO */}
          {section === 'bans' && (
            <section className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
                <div>
                  <p className="font-bold">
                    Banimento exclusivo de papéis comerciais por má-fé na entrega
                  </p>
                  <p className="mt-0.5 text-emerald-900/90">
                    Ao banir uma conta comercial, apenas os painéis de{' '}
                    <strong>Anuncie</strong> e <strong>Comissão</strong> (por UID,
                    CPF, telefone e Linha Virtual) ficam suspensos. O acesso comum do usuário
                    (conversas, ligações e compras) permanece intacto, sem custos extras de API.
                  </p>
                </div>
              </div>

              {/* Apply Ban Form */}
              <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3">
                <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-rose-700">
                  <Ban className="h-4 w-4" />
                  Aplicar Banimento Comercial
                </h2>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="md:col-span-4">
                    <select
                      value={banTargetUid}
                      onChange={(e) => setBanTargetUid(e.target.value)}
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-rose-500 focus:outline-none"
                    >
                      <option value="">Selecione a conta comercial...</option>
                      {users
                        .filter((u) => u.uid !== adminUid && !u.commercialBanned)
                        .map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.name} ({u.virtualLine || u.uid.slice(0, 8)}) —{' '}
                            {ROLE_LABEL[u.commercialMode]}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="md:col-span-5">
                    <input
                      type="text"
                      value={banReason}
                      onChange={(e) => setBanReason(e.target.value)}
                      placeholder="Motivo da má-fé na entrega (obrigatório)"
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-3 flex gap-2">
                    <input
                      type="text"
                      value={banOrderCode}
                      onChange={(e) => setBanOrderCode(e.target.value)}
                      placeholder="Pedido (#...)"
                      className="h-10 w-24 shrink-0 rounded-xl border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyKey !== null || !banTargetUid || banReason.trim().length < 3}
                      onClick={() => {
                        const target = users.find((u) => u.uid === banTargetUid);
                        if (!target) return;
                        void handleApplyCommercialBan({
                          targetUid: target.uid,
                          targetName: target.name,
                          reason: banReason,
                          orderCode: banOrderCode.trim() || undefined,
                        });
                      }}
                      className="h-10 flex-1 rounded-xl bg-rose-700 px-3 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-45"
                    >
                      Aplicar
                    </button>
                  </div>
                </div>
              </div>

              {/* Search Bans */}
              <div className="relative">
                <Filter className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={banSearch}
                  onChange={(e) => setBanSearch(e.target.value)}
                  placeholder="Filtrar banimentos por nome, UID, motivo ou código do pedido"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                />
              </div>

              {/* Active Bans */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                  Banimentos Comerciais Ativos ({activeBans.length})
                </h3>
                {activeBans.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                    Nenhum banimento comercial ativo no momento.
                  </div>
                ) : (
                  activeBans.map((ban) => (
                    <div
                      key={ban.targetUid}
                      className="rounded-2xl border border-rose-200 bg-white p-4 shadow-xs space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-slate-900">
                              {ban.targetName}
                            </span>
                            <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[10px] font-extrabold text-rose-800">
                              ATIVO
                            </span>
                            {ban.orderCode && (
                              <span className="font-mono text-[11px] font-bold text-slate-600">
                                Pedido {ban.orderCode}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-700">
                            <strong>Motivo:</strong> {ban.reason}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Identificadores bloqueados:{' '}
                            <span className="font-mono font-semibold text-slate-700">
                              {Array.from(ban.identifierTypes).join(', ').toUpperCase()}
                            </span>{' '}
                            · Aplicado em {ban.createdAt}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={liftNotes[ban.targetUid] || ''}
                          onChange={(e) =>
                            setLiftNotes((prev) => ({
                              ...prev,
                              [ban.targetUid]: e.target.value,
                            }))
                          }
                          placeholder="Observação para suspensão do banimento (opcional)..."
                          className="h-9 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleLiftBan({
                              targetUid: ban.targetUid,
                              targetName: ban.targetName,
                              reportId: ban.reportId,
                              ticketId: ban.ticketId,
                            })
                          }
                          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Suspender Banimento
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Lifted Bans History */}
              {liftedBans.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">
                    Histórico de Banimentos Suspensos ({liftedBans.length})
                  </h3>
                  {liftedBans.map((ban) => (
                    <div
                      key={`lifted_${ban.targetUid}`}
                      className="rounded-2xl border border-slate-200 bg-white/80 p-3.5 text-xs text-slate-600"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <strong className="text-slate-800">{ban.targetName}</strong>
                          <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            SUSPENSO / LIBERADO
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">{ban.updatedAt}</span>
                      </div>
                      <p className="mt-1">Motivo original: {ban.reason}</p>
                      {ban.liftNote && (
                        <p className="mt-0.5 text-emerald-800">
                          <strong>Observação de liberação:</strong> {ban.liftNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Fullscreen shipping receipt lightbox */}
      {zoomReceiptUrl && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setZoomReceiptUrl(null)}
        >
          <button
            type="button"
            onClick={() => setZoomReceiptUrl(null)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            aria-label="Fechar comprovante ampliado"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={zoomReceiptUrl}
            alt="Comprovante de envio ampliado"
            className="max-h-[90vh] max-w-full rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
