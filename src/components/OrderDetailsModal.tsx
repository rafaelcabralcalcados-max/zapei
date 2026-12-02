import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Image as ImageIcon,
  Lock,
  MapPin,
  Package,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Store,
  Tag,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type { MixedOrder } from '../types/zapei';
import { formatAsaasStatusLabel, isAsaasChargePaid } from '../lib/asaasService';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';

interface OrderDetailsModalProps {
  order: MixedOrder | null;
  myUid: string;
  onClose: () => void;
  onPayOrder?: (order: MixedOrder) => Promise<void> | void;
  onRefreshPaymentStatus?: (order: MixedOrder) => Promise<void> | void;
  onConfirmDelivered?: (order: MixedOrder) => Promise<void> | void;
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
  onClose,
  onPayOrder,
  onRefreshPaymentStatus,
  onConfirmDelivered,
}) => {
  const [zoomReceiptUrl, setZoomReceiptUrl] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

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
  const stockConfirmed =
    order.status !== 'pending_inquiry' &&
    order.status !== 'checking_stock' &&
    !isCancelled;
  const paid = isAsaasChargePaid(order.asaasChargeStatus);
  const asaasStatusInfo = formatAsaasStatusLabel(order.asaasChargeStatus);

  const savedAddress = order.deliveryAddress?.trim() || '';
  const savedVolumeNote = order.volumeMarkingNote?.trim() || '';
  const hasSavedAddress = savedAddress.length >= 8;
  const hasDeliveryInfo = hasSavedAddress && savedVolumeNote.length >= 2;

  const savedReceiptUrl =
    order.shippingReceiptUrl ||
    visibleSubOrders.find((s) => s.receiptUrl)?.receiptUrl ||
    '';
  const savedReceiptNote =
    order.shippingReceiptNote ||
    visibleSubOrders.find((s) => s.receiptNote)?.receiptNote ||
    '';
  const hasShippingProof = Boolean(savedReceiptUrl) || isDispatched;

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
      : isDispatched
        ? {
            label: 'Enviado',
            className: 'bg-teal-50 text-teal-800 border-teal-200',
          }
        : paid && hasDeliveryInfo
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
            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#0E7A34]" />
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    Entrega e identificação nos volumes
                  </h3>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    hasSavedAddress
                      ? 'bg-emerald-50 text-[#0E7A34]'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {hasSavedAddress ? 'Salvo e enviado' : 'Pendente'}
                </span>
              </div>

              {hasSavedAddress ? (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-bold text-[#0B5D27]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                    <span>
                      {isBuyer
                        ? 'Endereço salvo e enviado para o revendedor'
                        : 'Endereço de entrega enviado pelo cliente'}
                      {order.deliveryAddressSubmittedAtMs
                        ? ` · ${formatDateTimeMs(order.deliveryAddressSubmittedAtMs)}`
                        : ''}
                    </span>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      Endereço de entrega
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
                  O cliente ainda não informou o endereço de entrega e a observação do que escrever
                  nos volumes.
                </p>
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
                  {isCompleted ? 'Entregue' : hasShippingProof ? 'Enviado' : 'Aguardando envio'}
                </span>
              </div>

              {hasShippingProof ? (
                <div className="space-y-2">
                  {savedReceiptNote && (
                    <p className="text-xs font-medium text-slate-700">{savedReceiptNote}</p>
                  )}
                  {order.shippingDispatchedAtMs && (
                    <p className="text-[10px] text-slate-400">
                      Despachado em {formatDateTimeMs(order.shippingDispatchedAtMs)}
                    </p>
                  )}
                  {savedReceiptUrl && (
                    <button
                      type="button"
                      onClick={() => setZoomReceiptUrl(savedReceiptUrl)}
                      className="group relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left"
                    >
                      <img
                        src={savedReceiptUrl}
                        alt="Comprovante de envio"
                        className="max-h-56 w-full object-contain bg-white"
                      />
                      <span className="flex items-center justify-center gap-1.5 border-t border-slate-100 bg-white px-3 py-2 text-[11px] font-bold text-[#0D2B3E] group-hover:bg-slate-50">
                        <ImageIcon className="h-3.5 w-3.5" />
                        Toque para ampliar comprovante de envio
                      </span>
                    </button>
                  )}

                  {isBuyer && isDispatched && !isCompleted && onConfirmDelivered && (
                    <button
                      type="button"
                      disabled={busyAction === 'deliver'}
                      onClick={async () => {
                        setBusyAction('deliver');
                        try {
                          await onConfirmDelivered(order);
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
                  )}
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs text-slate-600">
                  {!stockConfirmed || !paid || !hasDeliveryInfo ? (
                    <>
                      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>
                        O envio do comprovante de postagem é liberado somente após confirmação de
                        estoque, pagamento confirmado e endereço + observação nos volumes.
                      </span>
                    </>
                  ) : (
                    <>
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                      <span>
                        Todas as etapas anteriores concluídas! Aguardando o anexo do comprovante de
                        postagem.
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
