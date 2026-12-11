import React, { useRef, useState } from 'react';
import {
  Ban,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Image as ImageIcon,
  Lock,
  MapPin,
  MessageSquare,
  Package,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Star,
  Store,
  Tag,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type { CommercialBanRecord, CommercialMode, MixedOrder } from '../types/zapei';
import {
  buildOrderChatGreetingPrefill,
  extractOrderParticipants,
  type OrderChatPrefillPayload,
} from '../lib/orderParticipants';
import {
  formatAsaasStatusLabel,
  isOrderPaid,
  isOrderStockConfirmedStatus,
} from '../lib/asaasService';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';
import { compressImageFileToMaxBytes } from '../lib/phoneUtils';

interface OrderDetailsModalProps {
  order: MixedOrder | null;
  myUid: string;
  resellerSavedAddress?: string;
  resellerSavedVolumeNote?: string;
  onClose: () => void;
  onPayOrder?: (order: MixedOrder) => Promise<void> | void;
  onRefreshPaymentStatus?: (order: MixedOrder) => Promise<void> | void;
  onConfirmDelivered?: (order: MixedOrder) => Promise<void> | void;
  onRateOrder?: (order: MixedOrder) => void;
  existingReviewStars?: number | null;
  onSubmitFactoryDeliveryDetails?: (
    order: MixedOrder,
    payload: {
      mode: 'reseller_address' | 'customer_address';
      factoryDeliveryAddress: string;
      factoryVolumeMarkingNote: string;
      saveAsResellerDefault?: boolean;
    }
  ) => Promise<void>;
  onSubmitShippingReceipt?: (
    order: MixedOrder,
    payload: { receiptNote: string; receiptUrl: string; leg?: 'factory' | 'customer' }
  ) => Promise<void>;
  isAdmin?: boolean;
  commercialBans?: CommercialBanRecord[];
  onOpenChatWithUser?: (target: {
    uid: string;
    name: string;
    commercialMode?: CommercialMode;
    prefillDraft?: OrderChatPrefillPayload;
  }) => void;
  onBanUserCommercial?: (params: {
    targetUid: string;
    targetName: string;
    reason: string;
    orderCode?: string;
  }) => Promise<void>;
  onLiftCommercialBan?: (params: {
    targetUid: string;
    liftNote: string;
  }) => Promise<void>;
}

function formatBRL(value: number): string {
  return (Number.isFinite(value) ? value : 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function formatDateTimeMs(ms?: number, fallback?: string): string {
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

export const OrderDetailsModal: React.FC<OrderDetailsModalProps> = ({
  order,
  myUid,
  resellerSavedAddress = '',
  resellerSavedVolumeNote = '',
  onClose,
  onPayOrder,
  onRefreshPaymentStatus,
  onConfirmDelivered,
  onRateOrder,
  existingReviewStars = null,
  onSubmitFactoryDeliveryDetails,
  onSubmitShippingReceipt,
  isAdmin = false,
  commercialBans = [],
  onOpenChatWithUser,
  onBanUserCommercial,
  onLiftCommercialBan,
}) => {
  const [zoomReceiptUrl, setZoomReceiptUrl] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [factoryModeDraft, setFactoryModeDraft] = useState<'reseller_address' | 'customer_address'>('reseller_address');
  const [factoryAddressDraft, setFactoryAddressDraft] = useState('');
  const [factoryVolumeDraft, setFactoryVolumeDraft] = useState('');
  const [saveAsDefaultDraft, setSaveAsDefaultDraft] = useState(true);
  const [editingFactoryDelivery, setEditingFactoryDelivery] = useState(false);
  const [factoryFormError, setFactoryFormError] = useState('');
  const [receiptNoteDraft, setReceiptNoteDraft] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState('');
  const [compressingReceipt, setCompressingReceipt] = useState(false);
  const [brokenReceiptUrls, setBrokenReceiptUrls] = useState<Record<string, boolean>>({});
  const [blockPromptOpen, setBlockPromptOpen] = useState(false);
  const [selectedBanTargetUid, setSelectedBanTargetUid] = useState<string>('');
  const [blockReasonDraft, setBlockReasonDraft] = useState('');
  const [blockFeedbackError, setBlockFeedbackError] = useState('');
  const [liftConfirmUid, setLiftConfirmUid] = useState<string | null>(null);
  const [confirmDeliveryError, setConfirmDeliveryError] = useState('');
  const receiptFileInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!order) return;
    const mode = order.factoryDeliveryMode || 'reseller_address';
    setFactoryModeDraft(mode);
    if (order.factoryDeliveryAddress?.trim()) {
      setFactoryAddressDraft(order.factoryDeliveryAddress);
    } else if (mode === 'customer_address') {
      setFactoryAddressDraft(order.deliveryAddress || '');
    } else {
      setFactoryAddressDraft(resellerSavedAddress || '');
    }
    if (order.factoryVolumeMarkingNote?.trim()) {
      setFactoryVolumeDraft(order.factoryVolumeMarkingNote);
    } else if (mode === 'customer_address') {
      setFactoryVolumeDraft(order.volumeMarkingNote || '');
    } else {
      setFactoryVolumeDraft(resellerSavedVolumeNote || order.volumeMarkingNote || '');
    }
    setEditingFactoryDelivery(false);
    setFactoryFormError('');
    setConfirmDeliveryError('');
    setBlockPromptOpen(false);
    setSelectedBanTargetUid('');
    setBlockReasonDraft('');
    setBlockFeedbackError('');
    setLiftConfirmUid(null);
  }, [
    order?.id,
    order?.factoryDeliveryMode,
    order?.factoryDeliveryAddress,
    order?.factoryVolumeMarkingNote,
    resellerSavedAddress,
    resellerSavedVolumeNote,
  ]);

  useSystemBackHandler(
    Boolean(zoomReceiptUrl),
    () => setZoomReceiptUrl(null),
    BACK_PRIORITY.LIGHTBOX
  );

  useSystemBackHandler(
    Boolean(order) && !zoomReceiptUrl,
    onClose,
    BACK_PRIORITY.MODAL
  );

  if (!order) return null;

  const isBuyer = order.buyerId === myUid;
  const isReseller = order.resellerId === myUid;
  const isFactory = order.factoryIds.includes(myUid);
  const isFactoryOnly = isFactory && !isReseller && !isBuyer;
  const hasPartnerFactory = order.factoryIds.some((fid) => fid && fid !== order.resellerId);

  const visibleSubOrders = isFactoryOnly
    ? order.subOrders.filter((sub) => sub.factoryId === myUid)
    : order.subOrders;

  const isCancelled = order.status === 'cancelled';
  const isCompleted = order.status === 'completed';
  const isDispatched = order.status === 'dispatched' || isCompleted;
  const asaasStatusInfo = formatAsaasStatusLabel(order.asaasChargeStatus);

  const subLogisticsAddr =
    visibleSubOrders.find((s) => s.logisticsAddress?.trim())?.logisticsAddress?.trim() || '';
  const subLogisticsCompany =
    visibleSubOrders.find((s) => s.logisticsCompany?.trim())?.logisticsCompany?.trim() || '';

  const savedAddress = (order.deliveryAddress?.trim() || subLogisticsAddr).trim();
  const savedVolumeNote = (
    order.volumeMarkingNote?.trim() ||
    (subLogisticsAddr.length >= 8 ? subLogisticsCompany : '')
  ).trim();
  const hasSavedAddress = savedAddress.length >= 8;
  const hasDeliveryInfo =
    hasSavedAddress && (savedVolumeNote.length >= 2 || subLogisticsAddr.length >= 8);

  const savedFactoryAddress = (
    order.factoryDeliveryAddress?.trim() ||
    (order.factoryDeliveryMode === 'customer_address' ? savedAddress : '') ||
    subLogisticsAddr
  ).trim();
  const savedFactoryVolumeNote = (
    order.factoryVolumeMarkingNote?.trim() ||
    (order.factoryDeliveryMode === 'customer_address' ? savedVolumeNote : '') ||
    (subLogisticsAddr.length >= 8 ? subLogisticsCompany : '')
  ).trim();
  const hasSavedFactoryAddress = savedFactoryAddress.length >= 8;
  const hasFactoryDeliveryInfo =
    hasSavedFactoryAddress &&
    (savedFactoryVolumeNote.length >= 2 || subLogisticsAddr.length >= 8);
  const effectiveDeliveryReady =
    hasPartnerFactory && isFactoryOnly
      ? hasFactoryDeliveryInfo
      : hasPartnerFactory && isReseller
        ? hasDeliveryInfo && hasFactoryDeliveryInfo
        : hasDeliveryInfo;
  const section3BadgeSaved =
    hasPartnerFactory && isFactoryOnly ? hasSavedFactoryAddress : hasSavedAddress;

  const isDirectOrMirroredToCustomer =
    !hasPartnerFactory || order.factoryDeliveryMode === 'customer_address';
  const partnerFactorySubs = hasPartnerFactory
    ? visibleSubOrders.filter((s) =>
        isFactoryOnly ? s.factoryId === myUid : s.factoryId !== order.resellerId
      )
    : [];

  const factoryReceiptUrl = (
    order.factoryShippingReceiptUrl ||
    partnerFactorySubs.find((s) => s.receiptUrl)?.receiptUrl ||
    (isDirectOrMirroredToCustomer ? order.shippingReceiptUrl : '') ||
    ''
  ).trim();
  const factoryReceiptNote = (
    order.factoryShippingReceiptNote ||
    partnerFactorySubs.find((s) => s.receiptNote)?.receiptNote ||
    (isDirectOrMirroredToCustomer ? order.shippingReceiptNote : '') ||
    ''
  ).trim();
  const hasFactoryProof = Boolean(
    factoryReceiptUrl ||
      partnerFactorySubs.some((s) => s.status === 'dispatched' || s.status === 'completed') ||
      (isDirectOrMirroredToCustomer && isDispatched)
  );

  const customerReceiptUrl = (
    order.shippingReceiptUrl ||
    (!hasPartnerFactory ? visibleSubOrders.find((s) => s.receiptUrl)?.receiptUrl : '') ||
    (hasPartnerFactory && isDirectOrMirroredToCustomer ? factoryReceiptUrl : '') ||
    ''
  ).trim();
  const customerReceiptNote = (
    order.shippingReceiptNote ||
    (!hasPartnerFactory ? visibleSubOrders.find((s) => s.receiptNote)?.receiptNote : '') ||
    (hasPartnerFactory && isDirectOrMirroredToCustomer ? factoryReceiptNote : '') ||
    ''
  ).trim();
  const isCustomerDispatched =
    isDispatched ||
    Boolean(customerReceiptUrl) ||
    Boolean(order.shippingDispatchedAtMs) ||
    (isDirectOrMirroredToCustomer &&
      visibleSubOrders.some(
        (s) => s.status === 'dispatched' || s.status === 'completed' || s.receiptAttached
      ));
  const hasCustomerProof = Boolean(customerReceiptUrl) || isCustomerDispatched;

  const isEffectiveDispatchedForViewer =
    isFactoryOnly && hasPartnerFactory ? hasFactoryProof : isCustomerDispatched;
  const savedReceiptUrl =
    isFactoryOnly && hasPartnerFactory ? factoryReceiptUrl : customerReceiptUrl;
  const savedReceiptNote =
    isFactoryOnly && hasPartnerFactory ? factoryReceiptNote : customerReceiptNote;
  const hasShippingProof =
    isFactoryOnly && hasPartnerFactory ? hasFactoryProof : hasCustomerProof;

  const paid =
    !isCancelled && (isOrderPaid(order) || isEffectiveDispatchedForViewer || isCompleted);
  const stockConfirmed =
    !isCancelled &&
    (isOrderStockConfirmedStatus(order) || paid || isEffectiveDispatchedForViewer || isCompleted);

  const totalBoxes = visibleSubOrders.reduce(
    (sum, sub) => sum + sub.items.reduce((acc, it) => acc + Number(it.boxesRequested || 0), 0),
    0
  );
  // Single unified customer-paid total shown consistently for everyone (buyer, reseller, advertiser)
  const displayTotal = Number(order.buyerChargedTotal ?? order.buyerFinalTotal ?? 0);

  // Allocate the exact customer-paid total proportionally across items so there are never two conflicting product prices
  const allocatedItemTotals = new Map<string, number>();
  const allOrderItems = order.subOrders.flatMap((sub) =>
    sub.items.map((item) => ({
      key: `${sub.id}__${item.id}`,
      weight:
        Number(item.unitBuyerPrice || 0) * Math.max(1, Number(item.boxesRequested || 1)),
      boxes: Math.max(1, Number(item.boxesRequested || 1)),
    }))
  );
  const totalWeight = allOrderItems.reduce((acc, it) => acc + it.weight, 0);
  const fallbackWeight = allOrderItems.reduce((acc, it) => acc + it.boxes, 0);
  const totalCents = Math.round(Math.max(0, displayTotal) * 100);
  let remainingCents = totalCents;
  allOrderItems.forEach((it, idx) => {
    if (allOrderItems.length === 1) {
      allocatedItemTotals.set(it.key, totalCents / 100);
      return;
    }
    if (idx === allOrderItems.length - 1) {
      allocatedItemTotals.set(it.key, Math.max(0, remainingCents) / 100);
      return;
    }
    const shareRatio =
      totalWeight > 0
        ? it.weight / totalWeight
        : fallbackWeight > 0
          ? it.boxes / fallbackWeight
          : 1 / allOrderItems.length;
    const itemCents = Math.round(totalCents * shareRatio);
    remainingCents -= itemCents;
    allocatedItemTotals.set(it.key, itemCents / 100);
  });

  const overallBadge = isCancelled
    ? {
        label: 'Cancelado',
        className: 'bg-rose-50 text-rose-700 border-rose-200',
      }
    : isCompleted
      ? {
          label: 'Concluído',
          className: 'bg-emerald-50 text-[#0E7A34] border-emerald-200',
        }
      : isEffectiveDispatchedForViewer && paid
        ? {
            label: 'Pago · Em trânsito',
            className: 'bg-teal-50 text-teal-800 border-teal-200',
          }
        : isEffectiveDispatchedForViewer
          ? {
              label: 'Em trânsito',
              className: 'bg-teal-50 text-teal-800 border-teal-200',
            }
          : paid && effectiveDeliveryReady
            ? {
                label: 'Pago · Pronto p/ envio',
                className: 'bg-emerald-50 text-[#0E7A34] border-emerald-200',
              }
            : paid
              ? {
                  label: 'Pago · Confirmado',
                  className: 'bg-emerald-50 text-[#0E7A34] border-emerald-200',
                }
              : stockConfirmed
                ? {
                    label: 'Estoque confirmado',
                    className: 'bg-sky-50 text-sky-800 border-sky-200',
                  }
                : {
                    label: 'Aguardando estoque',
                    className: 'bg-amber-50 text-amber-800 border-amber-200',
                  };

  const paymentMethodLabel =
    order.paymentMethod === 'credit_card'
      ? `Cartão de Crédito (${order.installments || 1}x)`
      : 'Pix Instantâneo';

  const advertiserNames = Array.from(
    new Set(visibleSubOrders.map((s) => s.factoryName).filter(Boolean))
  );

  return (
    <>
      <div
        className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
        onClick={onClose}
      >
        <div
          className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/90 px-4 py-3.5 sm:px-5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
                  <Package className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-900 sm:text-base">
                      Pedido {order.orderCode}
                    </h2>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${overallBadge.className}`}
                    >
                      {overallBadge.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Criado em {formatDateTimeMs(order.createdAtMs, order.createdAt)}
                    {totalBoxes > 0 ? ` · ${totalBoxes} caixa(s)` : ''}
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100"
              aria-label="Fechar detalhes do pedido"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable body */}
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            {/* Cancelled banner if applicable */}
            {isCancelled && (
              <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <p className="font-bold">Pedido cancelado</p>
                  {order.cancelReason && (
                    <p className="mt-0.5 text-[11px] text-rose-800">{order.cancelReason}</p>
                  )}
                </div>
              </div>
            )}

            {/* Participants summary */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {!isFactoryOnly && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                  <User className="h-4 w-4 shrink-0 text-slate-500" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Cliente
                    </p>
                    <p className="truncate text-xs font-bold text-slate-900">
                      {order.buyerName || 'Cliente ChatFi'}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                <Store className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                    {isFactoryOnly ? 'Revendedor (Pedido Espelhado)' : 'Vitrine / Vendedor'}
                  </p>
                  <p className="truncate text-xs font-bold text-slate-900">
                    {order.storefrontName || 'Vitrine ChatFi'}
                  </p>
                </div>
              </div>

              {hasPartnerFactory && !isBuyer && advertiserNames.length > 0 && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5 sm:col-span-2">
                  <RefreshCw className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-[#0E7A34]">
                      Anunciante(s) no espelhamento
                    </p>
                    <p className="truncate text-xs font-bold text-slate-900">
                      {advertiserNames.join(' · ')}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Direct chat shortcuts & Mutual Business Block management */}
            {(() => {
              const allParticipants = extractOrderParticipants(order);
              const visibleChatParticipants = allParticipants.filter((p) => {
                if (isAdmin) return true;
                if (isFactoryOnly && hasPartnerFactory) {
                  // Partner advertiser never opens direct chat with reseller's private buyer
                  return p.uid === order.resellerId;
                }
                if (isBuyer && !isReseller && hasPartnerFactory) {
                  // Final buyer talks to storefront/reseller only (partner factory stays isolated)
                  return p.uid === order.resellerId;
                }
                return true;
              });
              const activeBansByUid = new Map<
                string,
                {
                  reason: string;
                  identifierTypes: Set<'uid' | 'cpf' | 'phone' | 'virtualLine'>;
                }
              >();
              for (const ban of commercialBans) {
                if (ban.status !== 'active' || !ban.targetUid) continue;
                const existing = activeBansByUid.get(ban.targetUid);
                if (existing) {
                  existing.identifierTypes.add(ban.identifierType);
                  if (!existing.reason && ban.reason) existing.reason = ban.reason;
                } else {
                  activeBansByUid.set(ban.targetUid, {
                    reason: ban.reason || 'Bloqueado para realizar negócios no ChatFi.',
                    identifierTypes: new Set([ban.identifierType]),
                  });
                }
              }

              const formatIdentifiers = (
                types: Set<'uid' | 'cpf' | 'phone' | 'virtualLine'>
              ): string => {
                const labels: string[] = [];
                if (types.has('cpf')) labels.push('CPF');
                if (types.has('phone')) labels.push('Telefone');
                if (types.has('virtualLine')) labels.push('Número virtual');
                if (types.has('uid') || labels.length === 0) labels.push('Conta');
                return labels.join(' · ');
              };

              const blockableParticipants = allParticipants.filter((p) => p.uid !== myUid);
              const bannedParticipants = allParticipants
                .map((part) => {
                  const info = activeBansByUid.get(part.uid);
                  if (!info) return null;
                  return { part, info };
                })
                .filter((item): item is NonNullable<typeof item> => Boolean(item));

              const hasChatActions =
                Boolean(onOpenChatWithUser) &&
                visibleChatParticipants.some((p) => p.uid !== myUid);
              const canManageBan =
                isAdmin && Boolean(onBanUserCommercial) && blockableParticipants.length > 0;
              const chosenBanTarget = blockableParticipants.find(
                (p) => p.uid === selectedBanTargetUid
              );

              if (!hasChatActions && !canManageBan && bannedParticipants.length === 0) {
                return null;
              }

              return (
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  {bannedParticipants.length > 0 && (
                    <div className="space-y-1.5">
                      {bannedParticipants.map(({ part, info }) => (
                        <div
                          key={`modal_ban_${part.uid}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-900"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                            <div className="min-w-0">
                              <p className="font-bold">
                                {part.roleLabel} bloqueado no ChatFi: {part.name}
                              </p>
                              <p className="text-[10px] text-rose-800">
                                {info.reason} · Bloqueado em:{' '}
                                <strong>{formatIdentifiers(info.identifierTypes)}</strong> ·
                                Impedido de negociar com qualquer pessoa.
                              </p>
                            </div>
                          </div>
                          {isAdmin && onLiftCommercialBan && (
                            liftConfirmUid === part.uid ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyAction === `lift_${part.uid}`}
                                  onClick={async () => {
                                    setBusyAction(`lift_${part.uid}`);
                                    try {
                                      await onLiftCommercialBan({
                                        targetUid: part.uid,
                                        liftNote:
                                          'Bloqueio para negócios removido na ficha do pedido.',
                                      });
                                      setLiftConfirmUid(null);
                                    } finally {
                                      setBusyAction(null);
                                    }
                                  }}
                                  className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setLiftConfirmUid(null)}
                                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600"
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
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {hasChatActions && onOpenChatWithUser && (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Abrir conversa direta
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {visibleChatParticipants.map((part) => {
                          if (part.uid === myUid) {
                            return (
                              <span
                                key={`modal_chat_${part.uid}`}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-500"
                              >
                                {part.roleLabel} (você)
                              </span>
                            );
                          }
                          return (
                            <button
                              key={`modal_chat_${part.uid}`}
                              type="button"
                              onClick={() => {
                                const prefillDraft = buildOrderChatGreetingPrefill({
                                  order,
                                  participant: part,
                                  isSupportAdmin: isAdmin,
                                });
                                onClose();
                                onOpenChatWithUser({
                                  uid: part.uid,
                                  name: part.name,
                                  commercialMode:
                                    part.role === 'manufacturer'
                                      ? 'manufacturer'
                                      : part.role === 'reseller'
                                        ? 'reseller'
                                        : 'buyer',
                                  prefillDraft,
                                });
                              }}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-50"
                            >
                              <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                {part.roleLabel}: {part.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {canManageBan && onBanUserCommercial && (
                    <div className="border-t border-slate-200/80 pt-2">
                      {!blockPromptOpen ? (
                        <button
                          type="button"
                          onClick={() => {
                            const unbanned = blockableParticipants.filter(
                              (p) => !activeBansByUid.has(p.uid)
                            );
                            const firstPick = unbanned[0] || blockableParticipants[0];
                            setSelectedBanTargetUid(firstPick ? firstPick.uid : '');
                            setBlockReasonDraft(
                              `Bloqueio para negócios no ChatFi referente ao pedido ${order.orderCode}.`
                            );
                            setBlockFeedbackError('');
                            setBlockPromptOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-bold text-rose-700 transition hover:bg-rose-50"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>Bloquear causador no ChatFi</span>
                        </button>
                      ) : (
                        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 space-y-2 text-xs">
                          <div className="flex items-start gap-2">
                            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                            <div>
                              <p className="font-bold text-rose-900">
                                Escolher quem causou o problema para bloquear no ChatFi
                              </p>
                              <p className="mt-0.5 text-[11px] text-rose-800">
                                Bloqueia a conta, o <strong>CPF</strong>, o{' '}
                                <strong>telefone</strong> e o <strong>número virtual</strong> da
                                pessoa escolhida para que ela não faça negócios com ninguém no
                                ChatFi. Nenhuma vitrine será apagada.
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {blockableParticipants.map((part) => {
                              const alreadyBanned = activeBansByUid.has(part.uid);
                              const checked = selectedBanTargetUid === part.uid;
                              return (
                                <button
                                  key={`modal_pick_${part.uid}`}
                                  type="button"
                                  onClick={() => setSelectedBanTargetUid(part.uid)}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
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

                          <input
                            type="text"
                            value={blockReasonDraft}
                            onChange={(e) => setBlockReasonDraft(e.target.value)}
                            placeholder="Motivo do bloqueio (ex: golpe, não entregou, má-fé no pedido)..."
                            className="h-9 w-full rounded-lg border border-rose-200 bg-white px-2.5 text-xs focus:border-rose-500 focus:outline-none"
                          />

                          {blockFeedbackError && (
                            <p className="text-[11px] font-semibold text-rose-700">
                              {blockFeedbackError}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setBlockPromptOpen(false)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={busyAction === 'participant_ban' || !chosenBanTarget}
                              onClick={async () => {
                                if (!chosenBanTarget) {
                                  setBlockFeedbackError('Escolha quem causou o problema.');
                                  return;
                                }
                                const cleanReason =
                                  blockReasonDraft.trim() ||
                                  `Bloqueio para negócios no ChatFi referente ao pedido ${order.orderCode}.`;
                                if (cleanReason.length < 3) {
                                  setBlockFeedbackError('Informe um motivo (mín. 3 caracteres).');
                                  return;
                                }
                                setBlockFeedbackError('');
                                setBusyAction('participant_ban');
                                try {
                                  await onBanUserCommercial({
                                    targetUid: chosenBanTarget.uid,
                                    targetName: chosenBanTarget.name,
                                    reason: cleanReason,
                                    orderCode: order.orderCode,
                                  });
                                  setBlockPromptOpen(false);
                                } catch {
                                  setBlockFeedbackError(
                                    'Não foi possível aplicar o bloqueio agora.'
                                  );
                                } finally {
                                  setBusyAction(null);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              {busyAction === 'participant_ban'
                                ? 'Bloqueando...'
                                : chosenBanTarget
                                  ? `Bloquear ${chosenBanTarget.roleLabel}: ${chosenBanTarget.name}`
                                  : 'Confirmar bloqueio'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Scannable 3-part review summary: Pedido, Pagamento e Comprovante de envio */}
            {!isCancelled && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <Package className="h-3.5 w-3.5 text-[#0E7A34]" />
                    <span>Pedido</span>
                  </div>
                  <p className="mt-1 text-xs font-extrabold text-slate-900">
                    {totalBoxes} caixa(s)
                  </p>
                  <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                    {section3BadgeSaved ? 'Endereço e volumes salvos' : 'Endereço pendente'}
                  </p>
                </div>

                <div
                  className={`rounded-2xl border px-3 py-2.5 ${
                    paid
                      ? 'border-emerald-200/90 bg-emerald-50/60'
                      : 'border-slate-200/80 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <Receipt className="h-3.5 w-3.5 text-[#0E7A34]" />
                    <span>Pagamento</span>
                  </div>
                  <p
                    className={`mt-1 text-xs font-extrabold ${
                      paid ? 'text-[#0E7A34]' : 'text-slate-900'
                    }`}
                  >
                    {paid ? 'Pago e confirmado' : asaasStatusInfo.label}
                  </p>
                  <p className="mt-0.5 text-[10px] font-medium text-slate-600">
                    {order.paymentMethod === 'credit_card'
                      ? `Cartão ${order.installments || 1}x`
                      : 'Pix'}{' '}
                    · {formatBRL(displayTotal)}
                  </p>
                </div>

                <div
                  className={`rounded-2xl border px-3 py-2.5 ${
                    isEffectiveDispatchedForViewer || isCompleted
                      ? 'border-teal-200/90 bg-teal-50/60'
                      : 'border-slate-200/80 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <Truck className="h-3.5 w-3.5 text-[#0E7A34]" />
                    <span>Envio</span>
                  </div>
                  <p
                    className={`mt-1 text-xs font-extrabold ${
                      isCompleted
                        ? 'text-[#0E7A34]'
                        : isEffectiveDispatchedForViewer
                          ? 'text-teal-800'
                          : 'text-slate-900'
                    }`}
                  >
                    {isCompleted
                      ? 'Entregue'
                      : isEffectiveDispatchedForViewer
                        ? 'Em trânsito'
                        : 'Aguardando envio'}
                  </p>
                  {savedReceiptUrl ? (
                    <button
                      type="button"
                      onClick={() => setZoomReceiptUrl(savedReceiptUrl)}
                      className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-[#0E7A34] underline hover:text-[#0B5D27]"
                    >
                      <ImageIcon className="h-3 w-3" />
                      Ver comprovante
                    </button>
                  ) : (
                    <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                      {hasShippingProof ? 'Despacho registrado' : 'Sem comprovante ainda'}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* 1. Purchased items */}
            <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-[#0E7A34]" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    Itens comprados neste pedido
                  </h3>
                </div>
                <span className="font-mono text-xs font-bold text-[#0E7A34]">
                  {totalBoxes} caixa(s)
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {visibleSubOrders.length === 0 ? (
                  <p className="px-3.5 py-3 text-xs text-slate-500">
                    Nenhum item detalhado encontrado neste pedido.
                  </p>
                ) : (
                  visibleSubOrders.map((sub) => (
                    <div key={sub.id} className="p-3.5 space-y-2.5">
                      {visibleSubOrders.length > 1 && (
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-slate-700">
                            {isBuyer ? sub.anonymousGroupLabel || 'Lote do pedido' : sub.factoryName}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {sub.subOrderCode}
                          </span>
                        </div>
                      )}

                      {sub.items.map((item) => {
                        const boxes = Math.max(1, Number(item.boxesRequested || 1));
                        const lineTotal =
                          allocatedItemTotals.get(`${sub.id}__${item.id}`) ?? displayTotal;
                        const unitPrice = lineTotal / boxes;
                        return (
                          <div
                            key={item.id}
                            className="flex items-start gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-2.5"
                          >
                            {item.imageUrl ? (
                              <img
                                src={item.imageUrl}
                                alt={item.productName}
                                className="h-14 w-14 shrink-0 rounded-xl border border-slate-200 bg-white object-cover"
                              />
                            ) : (
                              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400">
                                <Package className="h-5 w-5" />
                              </div>
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs font-bold text-slate-900 leading-snug">
                                  {item.productName}
                                  {item.selectedColor && (
                                    <span className="ml-1.5 inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7A34]">
                                      Cor: {item.selectedColor}
                                    </span>
                                  )}
                                </p>
                                <span className="shrink-0 font-mono text-xs font-bold text-[#0E7A34] tabular-nums">
                                  {formatBRL(lineTotal)}
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                                <span className="font-semibold text-slate-800">
                                  {item.boxesRequested}x caixa(s)
                                </span>
                                {boxes > 1 && <span>· {formatBRL(unitPrice)} / caixa</span>}
                                {item.category && <span>· {item.category}</span>}
                              </div>

                              {item.gradeRaw && (
                                <p className="mt-1 text-[10px] text-slate-500">
                                  Grade: <span className="font-medium text-slate-700">{item.gradeRaw}</span>
                                </p>
                              )}

                              <div className="mt-1.5">
                                {item.availability === 'available' || stockConfirmed ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-[#0E7A34]">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Disponível em estoque
                                  </span>
                                ) : item.availability === 'unavailable' ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                    <XCircle className="h-3 w-3" />
                                    Indisponível
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                    <Clock className="h-3 w-3" />
                                    Aguardando confirmação de estoque
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* 2. Financial summary */}
            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-[#0E7A34]" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    Resumo financeiro e pagamento
                  </h3>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                    paid
                      ? 'border-emerald-200 bg-emerald-50 text-[#0E7A34]'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  {paid ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                  {paid ? 'Pago · Pagamento Confirmado' : asaasStatusInfo.label}
                </span>
              </div>

              <div className="space-y-1.5 text-xs text-slate-600">
                <div className="flex items-center justify-between">
                  <span>Forma de pagamento</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                    {order.paymentMethod === 'credit_card' ? (
                      <CreditCard className="h-3.5 w-3.5 text-slate-500" />
                    ) : (
                      <QrCode className="h-3.5 w-3.5 text-[#0E7A34]" />
                    )}
                    {paymentMethodLabel}
                  </span>
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-sm font-extrabold text-slate-900">
                  <span>Total do pedido</span>
                  <span className="font-mono text-[#0E7A34] tabular-nums">
                    {formatBRL(displayTotal)}
                  </span>
                </div>

                {!isBuyer && hasPartnerFactory && (
                  <div className="mt-1 flex items-start gap-1.5 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-2.5 py-2 text-[11px] text-slate-700">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                    <span>
                      Separação automática de valores via Split Asaas (anunciante, comissão e taxas)
                      para não sobrecarregar o faturamento do revendedor.
                    </span>
                  </div>
                )}

                {order.asaasChargeId && (
                  <p className="pt-0.5 font-mono text-[10px] text-slate-400">
                    Cobrança Asaas: {order.asaasChargeId}
                  </p>
                )}
              </div>

              {!paid && !isCancelled && stockConfirmed && isBuyer && onPayOrder && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyAction === 'pay'}
                    onClick={async () => {
                      setBusyAction('pay');
                      try {
                        onClose();
                        await onPayOrder(order);
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0E7A34] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#0B5D27] disabled:opacity-60"
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    {order.asaasChargeId ? 'Abrir pagamento' : 'Pagar agora'}
                  </button>
                  {order.asaasChargeId && onRefreshPaymentStatus && (
                    <button
                      type="button"
                      disabled={busyAction === 'refresh'}
                      onClick={async () => {
                        setBusyAction('refresh');
                        try {
                          await onRefreshPaymentStatus(order);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
                      />
                      Verificar status
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* 3. Delivery address & volume marking note */}
            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#0E7A34]" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    {isFactoryOnly && hasPartnerFactory
                      ? 'Endereço de despacho (definido pelo Revendedor)'
                      : 'Entrega e identificação nos volumes'}
                  </h3>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    section3BadgeSaved
                      ? 'bg-emerald-50 text-[#0E7A34]'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {section3BadgeSaved ? 'Salvo e enviado' : 'Pendente'}
                </span>
              </div>

              {isFactoryOnly && hasPartnerFactory ? (
                hasSavedFactoryAddress ? (
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-bold text-[#0B5D27]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                      <span>
                        {order.factoryDeliveryMode === 'customer_address'
                          ? 'Endereço do cliente liberado pelo revendedor para envio direto'
                          : 'Endereço do revendedor enviado para despacho'}
                        {order.factoryDeliverySubmittedAtMs
                          ? ` · ${formatDateTimeMs(order.factoryDeliverySubmittedAtMs)}`
                          : ''}
                      </span>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        {order.factoryDeliveryMode === 'customer_address'
                          ? 'Endereço para despacho (Cliente liberado)'
                          : 'Endereço do revendedor para despacho'}
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap font-medium text-slate-800">
                        {savedFactoryAddress}
                      </p>
                    </div>
                    {savedFactoryVolumeNote && (
                      <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                        <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                          <Tag className="h-3 w-3" />
                          O que escrever nos volumes
                        </p>
                        <p className="mt-0.5 whitespace-pre-wrap font-semibold text-slate-900">
                          {savedFactoryVolumeNote}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Aguardando o revendedor definir e enviar o endereço de despacho para o
                    anunciante (o endereço particular do cliente do revendedor permanece restrito ao
                    revendedor).
                  </p>
                )
              ) : (
                <>
                  {hasSavedAddress ? (
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-bold text-[#0B5D27]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                        <span>
                          {isBuyer
                            ? 'Endereço salvo e enviado para o revendedor'
                            : isReseller && hasPartnerFactory
                              ? '1. Endereço do seu cliente (recebido apenas por você)'
                              : 'Endereço de entrega enviado pelo cliente'}
                          {order.deliveryAddressSubmittedAtMs
                            ? ` · ${formatDateTimeMs(order.deliveryAddressSubmittedAtMs)}`
                            : ''}
                        </span>
                      </div>
                      <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                          {isReseller && hasPartnerFactory
                            ? 'Endereço do cliente'
                            : 'Endereço de entrega'}
                        </p>
                        <p className="mt-0.5 whitespace-pre-wrap font-medium text-slate-800">
                          {savedAddress}
                        </p>
                      </div>
                      {savedVolumeNote && (
                        <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                          <p className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            <Tag className="h-3 w-3" />
                            O que escrever nos volumes
                          </p>
                          <p className="mt-0.5 whitespace-pre-wrap font-semibold text-slate-900">
                            {savedVolumeNote}
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      O cliente ainda não informou o endereço de entrega e a observação do que
                      escrever nos volumes.
                    </p>
                  )}

                  {isReseller && hasPartnerFactory && !isCancelled && (
                    <div className="mt-2 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0D2B3E]">
                          <Building2 className="h-3.5 w-3.5 text-[#0E7A34]" />
                          2. Endereço enviado ao anunciante (Sua escolha)
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            hasSavedFactoryAddress
                              ? 'bg-emerald-100 text-[#0B5D27]'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {hasSavedFactoryAddress
                            ? order.factoryDeliveryMode === 'customer_address'
                              ? 'Cliente liberado'
                              : 'Meu endereço enviado'
                            : 'Aguardando sua escolha'}
                        </span>
                      </div>

                      {hasSavedFactoryAddress && !editingFactoryDelivery ? (
                        <div className="space-y-1.5">
                          <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                            <p className="text-[10px] font-bold uppercase text-slate-400">
                              {order.factoryDeliveryMode === 'customer_address'
                                ? 'Endereço do cliente enviado ao anunciante'
                                : 'Seu endereço enviado ao anunciante'}
                            </p>
                            <p className="mt-0.5 whitespace-pre-wrap font-medium text-slate-800">
                              {savedFactoryAddress}
                            </p>
                            {savedFactoryVolumeNote && (
                              <p className="mt-1 text-[11px] text-slate-600">
                                <strong>Volumes:</strong> {savedFactoryVolumeNote}
                              </p>
                            )}
                          </div>
                          {!isDispatched && onSubmitFactoryDeliveryDetails && (
                            <button
                              type="button"
                              onClick={() => setEditingFactoryDelivery(true)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Alterar endereço do anunciante
                            </button>
                          )}
                        </div>
                      ) : !isDispatched && onSubmitFactoryDeliveryDetails ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setFactoryModeDraft('reseller_address');
                                setFactoryAddressDraft(resellerSavedAddress || '');
                                setFactoryVolumeDraft(
                                  resellerSavedVolumeNote || savedVolumeNote || ''
                                );
                                setFactoryFormError('');
                              }}
                              className={`rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                                factoryModeDraft === 'reseller_address'
                                  ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Meu endereço (Revendedor)
                            </button>
                            <button
                              type="button"
                              disabled={!hasSavedAddress}
                              onClick={() => {
                                setFactoryModeDraft('customer_address');
                                setFactoryAddressDraft(savedAddress);
                                setFactoryVolumeDraft(savedVolumeNote);
                                setFactoryFormError('');
                              }}
                              className={`rounded-lg border px-2 py-1.5 text-[11px] font-bold transition disabled:opacity-50 ${
                                factoryModeDraft === 'customer_address'
                                  ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Usar endereço do cliente
                            </button>
                          </div>

                          <textarea
                            rows={2}
                            value={factoryAddressDraft}
                            onChange={(e) => setFactoryAddressDraft(e.target.value)}
                            placeholder={
                              factoryModeDraft === 'reseller_address'
                                ? 'Seu endereço completo para o anunciante despachar...'
                                : 'Endereço do cliente para envio direto pelo anunciante...'
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-[#0E7A34] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={factoryVolumeDraft}
                            onChange={(e) => setFactoryVolumeDraft(e.target.value)}
                            placeholder="O que escrever nos volumes (ex.: nome, pedido, cidade)"
                            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-[#0E7A34] focus:outline-none"
                          />

                          {factoryModeDraft === 'reseller_address' && (
                            <label className="flex items-center gap-2 text-[11px] text-slate-600">
                              <input
                                type="checkbox"
                                checked={saveAsDefaultDraft}
                                onChange={(e) => setSaveAsDefaultDraft(e.target.checked)}
                                className="h-3.5 w-3.5 rounded accent-[#0E7A34]"
                              />
                              <span>Salvar como meu endereço padrão de revendedor</span>
                            </label>
                          )}

                          {factoryFormError && (
                            <p className="text-[11px] font-semibold text-rose-600">
                              {factoryFormError}
                            </p>
                          )}

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyAction === 'factory_delivery'}
                              onClick={async () => {
                                const cleanAddr = factoryAddressDraft.trim();
                                const cleanVol = factoryVolumeDraft.trim();
                                if (cleanAddr.length < 8) {
                                  setFactoryFormError(
                                    'Informe o endereço completo para o anunciante (mín. 8 caracteres).'
                                  );
                                  return;
                                }
                                if (cleanVol.length < 2) {
                                  setFactoryFormError(
                                    'Informe o que o anunciante deve escrever nos volumes.'
                                  );
                                  return;
                                }
                                setFactoryFormError('');
                                setBusyAction('factory_delivery');
                                try {
                                  await onSubmitFactoryDeliveryDetails(order, {
                                    mode: factoryModeDraft,
                                    factoryDeliveryAddress: cleanAddr,
                                    factoryVolumeMarkingNote: cleanVol,
                                    saveAsResellerDefault:
                                      factoryModeDraft === 'reseller_address' &&
                                      saveAsDefaultDraft,
                                  });
                                  setEditingFactoryDelivery(false);
                                } catch (err) {
                                  setFactoryFormError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Não foi possível enviar o endereço ao anunciante.'
                                  );
                                } finally {
                                  setBusyAction(null);
                                }
                              }}
                              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 py-2 text-xs font-bold text-white hover:bg-[#0B5D27] disabled:opacity-60"
                            >
                              <Send className="h-3.5 w-3.5" />
                              {busyAction === 'factory_delivery'
                                ? 'Enviando ao anunciante...'
                                : 'Enviar endereço ao anunciante'}
                            </button>
                            {editingFactoryDelivery && (
                              <button
                                type="button"
                                onClick={() => setEditingFactoryDelivery(false)}
                                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Cancelar
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          Defina o endereço de despacho na conversa com o anunciante ou no Painel do
                          Revendedor.
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>

            {/* 4. Shipping proof & dispatch */}
            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Truck className="h-4 w-4 text-[#0E7A34]" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    Envio e comprovante de postagem
                  </h3>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isCompleted
                      ? 'bg-emerald-50 text-[#0E7A34]'
                      : hasShippingProof
                        ? 'bg-teal-50 text-teal-800'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isCompleted
                    ? 'Entregue'
                    : isFactoryOnly && hasPartnerFactory
                      ? hasFactoryProof
                        ? order.factoryDeliveryMode === 'customer_address'
                          ? 'Espelhado ao cliente'
                          : 'Enviado ao revendedor'
                        : 'Aguardando envio'
                      : isCustomerDispatched
                        ? 'Em trânsito'
                        : isReseller &&
                            hasPartnerFactory &&
                            order.factoryDeliveryMode !== 'customer_address' &&
                            hasFactoryProof
                          ? 'Falta envio ao cliente'
                          : 'Aguardando envio'}
                </span>
              </div>

              {isReseller &&
              !isFactoryOnly &&
              hasPartnerFactory &&
              order.factoryDeliveryMode !== 'customer_address' ? (
                <div className="space-y-3">
                  {/* Leg 1: Advertiser -> Reseller */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#0D2B3E]">
                        1. Comprovante do Anunciante → Você (Revendedor)
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          hasFactoryProof
                            ? 'bg-emerald-100 text-[#0E7A34]'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {hasFactoryProof ? 'Recebido' : 'Aguardando'}
                      </span>
                    </div>
                    {hasFactoryProof ? (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-600">
                          Comprovante restrito entre o anunciante e você (não exibido para o cliente final).
                        </p>
                        {factoryReceiptNote && (
                          <p className="text-xs font-medium text-slate-800">{factoryReceiptNote}</p>
                        )}
                        {order.factoryShippingDispatchedAtMs && (
                          <p className="text-[10px] text-slate-400">
                            Despachado ao revendedor em{' '}
                            {formatDateTimeMs(order.factoryShippingDispatchedAtMs)}
                          </p>
                        )}
                        {factoryReceiptUrl ? (
                          brokenReceiptUrls[factoryReceiptUrl] ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                              Não foi possível carregar a foto do comprovante.{' '}
                              <button
                                type="button"
                                onClick={() =>
                                  setBrokenReceiptUrls((prev) => ({
                                    ...prev,
                                    [factoryReceiptUrl]: false,
                                  }))
                                }
                                className="font-bold underline"
                              >
                                Tentar novamente
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setZoomReceiptUrl(factoryReceiptUrl)}
                              className="group relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-left"
                            >
                              <img
                                src={factoryReceiptUrl}
                                alt="Comprovante do anunciante para o revendedor"
                                onError={() =>
                                  setBrokenReceiptUrls((prev) => ({
                                    ...prev,
                                    [factoryReceiptUrl]: true,
                                  }))
                                }
                                className="max-h-48 w-full object-contain bg-white"
                              />
                              <span className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0D2B3E] group-hover:bg-slate-50">
                                <ImageIcon className="h-3.5 w-3.5" />
                                Ampliar comprovante do anunciante
                              </span>
                            </button>
                          )
                        ) : (
                          <p className="text-[11px] text-slate-500">
                            Despacho registrado sem foto anexada.
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Aguardando o anunciante despachar para o seu endereço de revendedor.
                      </p>
                    )}
                  </div>

                  {/* Leg 2: Reseller -> Final Customer */}
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#0D2B3E]">
                        2. Seu Comprovante de Entrega → Cliente Final
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          hasCustomerProof
                            ? 'bg-emerald-100 text-[#0E7A34]'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {isCompleted
                          ? 'Entregue'
                          : hasCustomerProof
                            ? 'Enviado ao cliente'
                            : 'Pendente'}
                      </span>
                    </div>

                    {hasCustomerProof ? (
                      <div className="space-y-2">
                        {customerReceiptNote && (
                          <p className="text-xs font-medium text-slate-700">{customerReceiptNote}</p>
                        )}
                        {order.shippingDispatchedAtMs && (
                          <p className="text-[10px] text-slate-400">
                            Enviado ao cliente em {formatDateTimeMs(order.shippingDispatchedAtMs)}
                          </p>
                        )}
                        {customerReceiptUrl ? (
                          brokenReceiptUrls[customerReceiptUrl] ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                              Não foi possível carregar a foto do comprovante.{' '}
                              <button
                                type="button"
                                onClick={() =>
                                  setBrokenReceiptUrls((prev) => ({
                                    ...prev,
                                    [customerReceiptUrl]: false,
                                  }))
                                }
                                className="font-bold underline"
                              >
                                Tentar novamente
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setZoomReceiptUrl(customerReceiptUrl)}
                              className="group relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-left"
                            >
                              <img
                                src={customerReceiptUrl}
                                alt="Comprovante de entrega ao cliente"
                                onError={() =>
                                  setBrokenReceiptUrls((prev) => ({
                                    ...prev,
                                    [customerReceiptUrl]: true,
                                  }))
                                }
                                className="max-h-56 w-full object-contain bg-white"
                              />
                              <span className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-white px-3 py-2 text-[11px] font-bold text-[#0D2B3E] group-hover:bg-slate-50">
                                <ImageIcon className="h-3.5 w-3.5" />
                                Ampliar comprovante enviado ao cliente
                              </span>
                            </button>
                          )
                        ) : (
                          <p className="text-[11px] text-slate-500">
                            Comprovante registrado sem foto anexada.
                          </p>
                        )}
                      </div>
                    ) : !stockConfirmed || !paid || !hasDeliveryInfo || isCancelled ? (
                      <p className="text-xs text-slate-500">
                        Para enviar o comprovante ao cliente final, aguarde confirmação de estoque, pagamento e o endereço do cliente.
                      </p>
                    ) : onSubmitShippingReceipt ? (
                      <div className="space-y-2">
                        <p className="text-[11px] font-medium text-[#0B5D27]">
                          Como você recebeu em outro endereço, anexe o comprovante de entrega para o cliente final visualizar.
                        </p>
                        <input
                          type="text"
                          value={receiptNoteDraft}
                          onChange={(e) => {
                            setReceiptNoteDraft(e.target.value);
                            if (receiptError) setReceiptError('');
                          }}
                          maxLength={240}
                          placeholder="Código de rastreio ou observação para o cliente..."
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-[#0E7A34] focus:outline-none"
                        />
                        <input
                          ref={receiptFileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            if (file.type && !file.type.startsWith('image/')) {
                              setReceiptError('Selecione uma imagem válida (JPG, PNG ou WebP).');
                              return;
                            }
                            setReceiptError('');
                            setCompressingReceipt(true);
                            try {
                              const compressed = await compressImageFileToMaxBytes(file, 240_000);
                              setReceiptPreviewUrl(compressed);
                            } catch {
                              setReceiptError('Não foi possível processar a imagem.');
                            } finally {
                              setCompressingReceipt(false);
                            }
                          }}
                          className="hidden"
                        />
                        {receiptPreviewUrl ? (
                          <div className="relative overflow-hidden rounded-lg border border-emerald-200 bg-white">
                            <img
                              src={receiptPreviewUrl}
                              alt="Prévia do comprovante"
                              className="max-h-36 w-full object-contain"
                            />
                            <button
                              type="button"
                              onClick={() => setReceiptPreviewUrl(null)}
                              className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                              aria-label="Remover foto"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={compressingReceipt}
                            onClick={() => receiptFileInputRef.current?.click()}
                            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#0E7A34] bg-white px-3 text-xs font-bold text-[#0E7A34] hover:bg-emerald-50"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            {compressingReceipt
                              ? 'Preparando imagem...'
                              : 'Anexar foto do comprovante para o cliente'}
                          </button>
                        )}
                        {receiptError && (
                          <p className="text-[11px] font-semibold text-rose-600">{receiptError}</p>
                        )}
                        <button
                          type="button"
                          disabled={
                            busyAction === 'shipping_receipt' ||
                            compressingReceipt ||
                            !receiptPreviewUrl
                          }
                          onClick={async () => {
                            if (!receiptPreviewUrl) return;
                            setBusyAction('shipping_receipt');
                            setReceiptError('');
                            try {
                              await onSubmitShippingReceipt(order, {
                                receiptNote:
                                  receiptNoteDraft.trim() || 'Comprovante de envio anexado',
                                receiptUrl: receiptPreviewUrl,
                                leg: 'customer',
                              });
                              setReceiptNoteDraft('');
                              setReceiptPreviewUrl(null);
                            } catch (err) {
                              setReceiptError(
                                err instanceof Error
                                  ? err.message
                                  : 'Não foi possível enviar o comprovante.'
                              );
                            } finally {
                              setBusyAction(null);
                            }
                          }}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 py-2 text-xs font-bold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                        >
                          <Truck className="h-3.5 w-3.5" />
                          {busyAction === 'shipping_receipt'
                            ? 'Enviando ao cliente...'
                            : 'Enviar comprovante ao cliente (Status: Enviado)'}
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-600">
                        Envie seu comprovante para o cliente na conversa ou no Painel do Revendedor.
                      </p>
                    )}
                  </div>
                </div>
              ) : hasShippingProof ? (
                <div className="space-y-2">
                  {isReseller &&
                    hasPartnerFactory &&
                    order.factoryDeliveryMode === 'customer_address' && (
                      <p className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-[#0B5D27]">
                        Comprovante do anunciante espelhado automaticamente para você e para o cliente final.
                      </p>
                    )}
                  {savedReceiptNote && (
                    <p className="text-xs font-medium text-slate-700">{savedReceiptNote}</p>
                  )}
                  {(isFactoryOnly && hasPartnerFactory
                    ? order.factoryShippingDispatchedAtMs || order.shippingDispatchedAtMs
                    : order.shippingDispatchedAtMs) && (
                    <p className="text-[10px] text-slate-400">
                      Despachado em{' '}
                      {formatDateTimeMs(
                        isFactoryOnly && hasPartnerFactory
                          ? order.factoryShippingDispatchedAtMs || order.shippingDispatchedAtMs
                          : order.shippingDispatchedAtMs
                      )}
                    </p>
                  )}
                  {savedReceiptUrl ? (
                    brokenReceiptUrls[savedReceiptUrl] ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                        Não foi possível carregar a foto do comprovante.{' '}
                        <button
                          type="button"
                          onClick={() =>
                            setBrokenReceiptUrls((prev) => ({
                              ...prev,
                              [savedReceiptUrl]: false,
                            }))
                          }
                          className="font-bold underline"
                        >
                          Tentar novamente
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setZoomReceiptUrl(savedReceiptUrl)}
                        className="group relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left"
                      >
                        <img
                          src={savedReceiptUrl}
                          alt="Comprovante de envio"
                          onError={() =>
                            setBrokenReceiptUrls((prev) => ({
                              ...prev,
                              [savedReceiptUrl]: true,
                            }))
                          }
                          className="max-h-56 w-full object-contain bg-white"
                        />
                        <span className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-white px-3 py-2 text-[11px] font-bold text-[#0D2B3E] group-hover:bg-slate-50">
                          <ImageIcon className="h-3.5 w-3.5" />
                          Toque para ampliar comprovante de envio
                        </span>
                      </button>
                    )
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Comprovante registrado sem foto anexada.
                    </p>
                  )}

                  {isBuyer && isCustomerDispatched && !isCompleted && existingReviewStars && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-900">
                      Você já avaliou este pedido com <strong>{existingReviewStars} ★</strong>, mas o status continua <strong>Em trânsito</strong> porque falta confirmar o recebimento no botão verde abaixo.
                    </div>
                  )}

                  {isBuyer && isCustomerDispatched && !isCompleted && onConfirmDelivered && (
                    <>
                      <button
                        type="button"
                        disabled={busyAction === 'deliver'}
                        onClick={async () => {
                          setBusyAction('deliver');
                          setConfirmDeliveryError('');
                          try {
                            await onConfirmDelivered(order);
                          } catch (err) {
                            setConfirmDeliveryError(
                              err instanceof Error && err.message
                                ? err.message
                                : 'Não foi possível confirmar o recebimento agora.'
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0E7A34] px-3.5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#0B5D27] disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {busyAction === 'deliver'
                          ? 'Confirmando recebimento...'
                          : 'Confirmar recebimento do pedido'}
                      </button>
                      {confirmDeliveryError && (
                        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                          {confirmDeliveryError}
                        </p>
                      )}
                    </>
                  )}

                  {isBuyer && isCustomerDispatched && !isCompleted && (
                    <p className="text-[11px] leading-snug text-slate-500">
                      O pedido permanece como &ldquo;Em trânsito&rdquo; até você tocar em &ldquo;Confirmar recebimento do pedido&rdquo; acima (ou após 20 dias do envio sem contestação).
                    </p>
                  )}

                  {isBuyer &&
                    (isCompleted || isCustomerDispatched) &&
                    (existingReviewStars ? (
                      <div className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs font-bold text-amber-900">
                        <Star className="h-4 w-4 fill-amber-400 text-amber-500" />
                        <span>Avaliação enviada: {existingReviewStars} ★</span>
                      </div>
                    ) : (
                      onRateOrder && (
                        <button
                          type="button"
                          onClick={() => onRateOrder(order)}
                          className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-bold transition ${
                            isCompleted
                              ? 'bg-amber-500 text-white shadow-sm hover:bg-amber-600'
                              : 'border border-amber-300 bg-white text-amber-800 hover:bg-amber-50'
                          }`}
                        >
                          <Star
                            className={`h-4 w-4 shrink-0 ${isCompleted ? 'fill-current' : ''}`}
                          />
                          <span>O quanto está satisfeito com o atendimento?</span>
                        </button>
                      )
                    ))}
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs text-slate-600">
                  {!stockConfirmed || !paid || !effectiveDeliveryReady ? (
                    <>
                      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>
                        {isFactoryOnly && hasPartnerFactory
                          ? 'O envio do comprovante de postagem é liberado somente após confirmação de estoque, pagamento confirmado e o revendedor definir o endereço para despacho (do revendedor ou do cliente).'
                          : 'O envio do comprovante de postagem é liberado somente após confirmação de estoque, pagamento confirmado e endereço + observação nos volumes.'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                      <span>
                        {isReseller &&
                        hasPartnerFactory &&
                        order.factoryDeliveryMode === 'customer_address'
                          ? 'Endereço do cliente liberado para o anunciante! Aguardando o anunciante anexar o comprovante de postagem (será espelhado aqui e para o cliente).'
                          : 'Todas as etapas anteriores concluídas! Aguardando o anexo do comprovante de postagem.'}
                      </span>
                    </>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Footer */}
          <div className="border-t border-slate-100 bg-slate-50/80 px-4 py-3 sm:px-5">
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-[#0D2B3E] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#143d57]"
            >
              Voltar à conversa
            </button>
          </div>
        </div>
      </div>

      {/* Fullscreen receipt zoom lightbox */}
      {zoomReceiptUrl && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setZoomReceiptUrl(null)}
        >
          <button
            type="button"
            onClick={() => setZoomReceiptUrl(null)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            aria-label="Fechar imagem ampliada"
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
    </>
  );
};
