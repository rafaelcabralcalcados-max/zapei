import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  Send,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import type { ChatMessage, MixedOrder } from '../types/zapei';
import { formatBRL } from '../lib/gradeParser';
import { compressImageFileToMaxBytes } from '../lib/phoneUtils';

export interface ChatOrderFlowCardProps {
  msg: ChatMessage;
  order?: MixedOrder | null;
  myUid: string;
  isMine: boolean;
  onInspectOrder: (orderId?: string) => void;
  onConfirmOrder?: (order: MixedOrder) => Promise<void>;
  onPayOrder?: (order: MixedOrder) => Promise<void>;
  onRefreshPaymentStatus?: (order: MixedOrder) => Promise<void>;
  onSubmitDeliveryAddress?: (order: MixedOrder, address: string) => Promise<void>;
  onSubmitShippingReceipt?: (
    order: MixedOrder,
    payload: { receiptNote: string; receiptUrl?: string }
  ) => Promise<void>;
  onConfirmDelivered?: (order: MixedOrder) => Promise<void>;
  onNotify?: (message: string) => void;
}

function isOrderPaid(order?: MixedOrder | null): boolean {
  if (!order) return false;
  const st = (order.asaasChargeStatus || '').toUpperCase();
  return (
    st === 'RECEIVED' ||
    st === 'CONFIRMED' ||
    st === 'RECEIVED_IN_CASH' ||
    st === 'QUITADO' ||
    st === 'PAID'
  );
}

function getOrderOverallBadge(order?: MixedOrder | null, fallbackLabel?: string): {
  label: string;
  className: string;
} {
  if (!order) {
    return {
      label: fallbackLabel || 'Aguardando confirmação',
      className: 'bg-amber-100 text-amber-800 border-amber-200',
    };
  }
  if (order.status === 'cancelled') {
    return {
      label: 'Cancelado',
      className: 'bg-rose-100 text-rose-700 border-rose-200',
    };
  }
  if (order.status === 'completed') {
    return {
      label: 'Entregue',
      className: 'bg-emerald-100 text-[#0E7A34] border-emerald-200',
    };
  }
  if (order.status === 'dispatched') {
    return {
      label: 'Enviado',
      className: 'bg-emerald-100 text-[#0E7A34] border-emerald-300',
    };
  }
  if (isOrderPaid(order)) {
    return {
      label: 'Pagamento realizado',
      className: 'bg-emerald-50 text-[#0E7A34] border-emerald-200',
    };
  }
  if (
    order.status === 'confirmed' ||
    order.status === 'partial_confirmed' ||
    order.status === 'logistics_sent'
  ) {
    return {
      label: 'Confirmado',
      className: 'bg-sky-100 text-sky-800 border-sky-200',
    };
  }
  return {
    label: 'Aguardando confirmação',
    className: 'bg-amber-100 text-amber-800 border-amber-200',
  };
}

export const ChatOrderFlowCard: React.FC<ChatOrderFlowCardProps> = ({
  msg,
  order,
  myUid,
  onInspectOrder,
  onConfirmOrder,
  onPayOrder,
  onRefreshPaymentStatus,
  onSubmitDeliveryAddress,
  onSubmitShippingReceipt,
  onConfirmDelivered,
  onNotify,
}) => {
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const [payingOrder, setPayingOrder] = useState(false);
  const [refreshingPayment, setRefreshingPayment] = useState(false);
  const [addressDraft, setAddressDraft] = useState('');
  const [editingAddress, setEditingAddress] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const [receiptNoteDraft, setReceiptNoteDraft] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [compressingReceipt, setCompressingReceipt] = useState(false);
  const [submittingReceipt, setSubmittingReceipt] = useState(false);
  const [confirmingDelivery, setConfirmingDelivery] = useState(false);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const receiptFileInputRef = useRef<HTMLInputElement | null>(null);

  const isBuyer = Boolean(order && order.buyerId === myUid);
  const isSellerOrReseller = Boolean(
    order && (order.resellerId === myUid || order.factoryIds.includes(myUid))
  );
  const isCancelled = order?.status === 'cancelled';
  const isCompleted = order?.status === 'completed';

  const step1Done = Boolean(
    order &&
      order.status !== 'pending_inquiry' &&
      order.status !== 'checking_stock' &&
      order.status !== 'cancelled'
  );
  const paid = isOrderPaid(order);
  const savedAddress = (
    order?.deliveryAddress ||
    order?.subOrders.find((s) => s.logisticsAddress)?.logisticsAddress ||
    ''
  ).trim();
  const step2Done = paid && Boolean(savedAddress);

  const savedReceiptNote = (
    order?.shippingReceiptNote ||
    order?.subOrders.find((s) => s.receiptNote)?.receiptNote ||
    ''
  ).trim();
  const savedReceiptUrl = (
    order?.shippingReceiptUrl ||
    order?.subOrders.find((s) => s.receiptUrl)?.receiptUrl ||
    ''
  ).trim();
  const isDispatchedOrDone = Boolean(
    order && (order.status === 'dispatched' || order.status === 'completed')
  );

  const displayTotal =
    typeof order?.buyerChargedTotal === 'number' && order.buyerChargedTotal > 0
      ? order.buyerChargedTotal
      : typeof order?.buyerFinalTotal === 'number' && order.buyerFinalTotal > 0
        ? order.buyerFinalTotal
        : typeof msg.orderTotal === 'number'
          ? msg.orderTotal
          : 0;

  const productItems = useMemo(() => {
    if (!order || order.subOrders.length === 0) return [];
    const list: Array<{ id: string; name: string; boxes: number }> = [];
    for (const sub of order.subOrders) {
      for (const item of sub.items) {
        list.push({
          id: `${sub.id}_${item.id}`,
          name: item.productName,
          boxes: item.boxesRequested,
        });
      }
    }
    return list;
  }, [order]);

  const totalBoxes = useMemo(
    () => productItems.reduce((acc, item) => acc + item.boxes, 0),
    [productItems]
  );

  const badge = getOrderOverallBadge(order, msg.orderStatusLabel);

  const handlePickReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onNotify?.('Envie uma foto (JPG, PNG ou WebP) do comprovante de postagem.');
      return;
    }
    setCompressingReceipt(true);
    try {
      const compressed = await compressImageFileToMaxBytes(file, 260_000);
      setReceiptPreviewUrl(compressed);
    } catch {
      onNotify?.('Não foi possível preparar a imagem do comprovante. Tente outra foto.');
    } finally {
      setCompressingReceipt(false);
    }
  };

  const handleSaveAddress = async () => {
    if (!order || !onSubmitDeliveryAddress || savingAddress) return;
    const clean = addressDraft.trim();
    if (clean.length < 8) {
      onNotify?.('Informe o endereço completo de entrega (rua, número, bairro, cidade e CEP).');
      return;
    }
    setSavingAddress(true);
    try {
      await onSubmitDeliveryAddress(order, clean);
      setEditingAddress(false);
      setAddressDraft('');
    } finally {
      setSavingAddress(false);
    }
  };

  const handleSaveShippingReceipt = async () => {
    if (!order || !onSubmitShippingReceipt || submittingReceipt) return;
    const cleanNote = receiptNoteDraft.trim();
    if (!cleanNote && !receiptPreviewUrl) {
      onNotify?.('Anexe a foto do comprovante ou informe o código de rastreio/postagem.');
      return;
    }
    setSubmittingReceipt(true);
    try {
      await onSubmitShippingReceipt(order, {
        receiptNote: cleanNote || 'Comprovante de postagem anexado',
        receiptUrl: receiptPreviewUrl || undefined,
      });
      setReceiptNoteDraft('');
      setReceiptPreviewUrl(null);
    } finally {
      setSubmittingReceipt(false);
    }
  };

  const handleCopyAddress = async () => {
    if (!savedAddress) return;
    try {
      await navigator.clipboard.writeText(savedAddress);
      onNotify?.('Endereço de entrega copiado.');
    } catch {
      onNotify?.('Não foi possível copiar automaticamente.');
    }
  };

  return (
    <div className="mr-4 w-full max-w-[330px] sm:max-w-[370px] rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-100 bg-slate-50/90 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Package className="h-4 w-4 shrink-0 text-[#0E7A34]" />
            <span className="truncate text-xs font-bold uppercase tracking-wide text-slate-900">
              Pedido {order?.orderCode || msg.orderCode || ''}
            </span>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.className}`}
          >
            {badge.label}
          </span>
        </div>

        <div className="mt-1.5 flex items-baseline justify-between gap-2">
          <span className="truncate text-[11px] font-medium text-slate-500">
            {order?.storefrontName || 'Vitrine ChatFi'}
            {order?.paymentMethod
              ? ` · ${
                  order.paymentMethod === 'credit_card'
                    ? `Cartão ${order.installments || 1}x`
                    : 'Pix'
                }`
              : ''}
          </span>
          {displayTotal > 0 && (
            <span className="shrink-0 font-mono text-sm font-bold text-[#0E7A34] tabular-nums">
              {formatBRL(displayTotal)}
            </span>
          )}
        </div>
      </div>

      {/* 3 Visual Stage Boxes ("Quadros") */}
      <div className="space-y-2 p-2.5 text-xs">
        {/* QUADRO 1: Produto escolhido -> Aguardando confirmação */}
        <div
          className={`rounded-xl border p-2.5 transition ${
            step1Done
              ? 'border-emerald-200 bg-emerald-50/50'
              : isCancelled
                ? 'border-rose-200 bg-rose-50/40'
                : 'border-amber-200 bg-amber-50/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                  step1Done
                    ? 'bg-[#0E7A34] text-white'
                    : isCancelled
                      ? 'bg-rose-600 text-white'
                      : 'bg-amber-500 text-white'
                }`}
              >
                {step1Done ? <Check className="h-3 w-3" /> : '1'}
              </span>
              <span className="text-[11px] font-bold text-slate-900">
                Produto escolhido
              </span>
            </div>
            <span
              className={`text-[10px] font-bold ${
                step1Done
                  ? 'text-[#0E7A34]'
                  : isCancelled
                    ? 'text-rose-700'
                    : 'text-amber-800'
              }`}
            >
              {isCancelled
                ? 'Cancelado'
                : step1Done
                  ? 'Confirmado'
                  : 'Aguardando confirmação'}
            </span>
          </div>

          <div className="mt-1.5 space-y-1 text-[11px] text-slate-700">
            {productItems.length > 0 ? (
              <ul className="space-y-0.5">
                {productItems.slice(0, 3).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-800">
                      {item.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">
                      {item.boxes}x
                    </span>
                  </li>
                ))}
                {productItems.length > 3 && (
                  <li className="text-[10px] text-slate-500">
                    + {productItems.length - 3} item(ns) · Total: {totalBoxes} caixa(s)
                  </li>
                )}
              </ul>
            ) : (
              <p className="text-slate-700">
                {msg.orderSummary || 'Itens do pedido registrados na vitrine.'}
              </p>
            )}
          </div>

          {/* Separation of values note */}
          <p className="mt-1.5 flex items-start gap-1 rounded-lg bg-white/80 px-2 py-1 text-[10px] leading-snug text-slate-600 border border-slate-200/70">
            <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-[#0E7A34]" />
            <span>
              Separação automática de valores (anunciante, comissão e taxas) para não sobrecarregar o faturamento do revendedor.
            </span>
          </p>

          {order && !step1Done && !isCancelled && isSellerOrReseller && onConfirmOrder && (
            <button
              type="button"
              disabled={confirmingOrder}
              onClick={async () => {
                setConfirmingOrder(true);
                try {
                  await onConfirmOrder(order);
                } finally {
                  setConfirmingOrder(false);
                }
              }}
              className="mt-2 inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
            >
              {confirmingOrder ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              {confirmingOrder ? 'Confirmando...' : 'Confirmar pedido'}
            </button>
          )}
        </div>

        {/* QUADRO 2: Pagamento realizado + envio do endereço de entrega */}
        {!isCancelled && (
          <div
            className={`rounded-xl border p-2.5 transition ${
              step2Done
                ? 'border-emerald-200 bg-emerald-50/50'
                : paid || savedAddress
                  ? 'border-sky-200 bg-sky-50/40'
                  : 'border-slate-200 bg-slate-50/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    step2Done
                      ? 'bg-[#0E7A34] text-white'
                      : paid
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-400 text-white'
                  }`}
                >
                  {step2Done ? <Check className="h-3 w-3" /> : '2'}
                </span>
                <span className="text-[11px] font-bold text-slate-900">
                  Pagamento + Endereço
                </span>
              </div>
              <span
                className={`text-[10px] font-bold ${
                  paid ? 'text-[#0E7A34]' : 'text-slate-600'
                }`}
              >
                {paid ? 'Pagamento realizado' : 'Aguardando pagamento'}
              </span>
            </div>

            {/* Payment controls */}
            {order && !paid && !isCompleted && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {isBuyer && onPayOrder && (
                  <button
                    type="button"
                    disabled={payingOrder}
                    onClick={async () => {
                      setPayingOrder(true);
                      try {
                        await onPayOrder(order);
                      } finally {
                        setPayingOrder(false);
                      }
                    }}
                    className="inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0D2B3E] px-2.5 text-[11px] font-bold text-white transition hover:bg-[#143d57] disabled:opacity-60"
                  >
                    {payingOrder ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CreditCard className="h-3.5 w-3.5" />
                    )}
                    {order.asaasChargeId ? 'Ver Pix / Pagar' : 'Pagar agora'}
                  </button>
                )}
                {order.asaasChargeId && onRefreshPaymentStatus && (
                  <button
                    type="button"
                    disabled={refreshingPayment}
                    onClick={async () => {
                      setRefreshingPayment(true);
                      try {
                        await onRefreshPaymentStatus(order);
                      } finally {
                        setRefreshingPayment(false);
                      }
                    }}
                    className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                    title="Verificar status do pagamento"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${refreshingPayment ? 'animate-spin' : ''}`}
                    />
                    Atualizar
                  </button>
                )}
              </div>
            )}

            {/* Delivery Address section */}
            <div className="mt-2 rounded-lg border border-slate-200/80 bg-white p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  <MapPin className="h-3 w-3 text-[#0E7A34]" />
                  Endereço de entrega
                </span>
                {savedAddress && !editingAddress && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyAddress()}
                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 hover:text-slate-900"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      Copiar
                    </button>
                    {isBuyer && !isDispatchedOrDone && onSubmitDeliveryAddress && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddressDraft(savedAddress);
                          setEditingAddress(true);
                        }}
                        className="text-[10px] font-semibold text-[#0E7A34] hover:underline"
                      >
                        Alterar
                      </button>
                    )}
                  </div>
                )}
              </div>

              {savedAddress && !editingAddress ? (
                <p className="mt-1 whitespace-pre-wrap break-words text-[11px] font-medium text-slate-800">
                  {savedAddress}
                </p>
              ) : order && isBuyer && !isDispatchedOrDone && onSubmitDeliveryAddress ? (
                <div className="mt-1.5 space-y-1.5">
                  <textarea
                    rows={2}
                    value={addressDraft}
                    onChange={(e) => setAddressDraft(e.target.value)}
                    maxLength={400}
                    placeholder="Rua, nº, bairro, cidade/UF, CEP e complemento ou transportadora..."
                    className="w-full resize-none rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={savingAddress || addressDraft.trim().length < 8}
                      onClick={() => void handleSaveAddress()}
                      className="inline-flex min-h-[30px] flex-1 items-center justify-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                    >
                      {savingAddress ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      {savingAddress ? 'Enviando...' : 'Enviar endereço'}
                    </button>
                    {editingAddress && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAddress(false);
                          setAddressDraft('');
                        }}
                        className="min-h-[30px] rounded-lg border border-slate-200 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  {order
                    ? 'Aguardando o comprador enviar o endereço de entrega.'
                    : 'Endereço será exibido assim que o comprador informar.'}
                </p>
              )}
            </div>
          </div>
        )}

        {/* QUADRO 3: Comprovante da postagem -> Status "Enviado" */}
        {!isCancelled && (
          <div
            className={`rounded-xl border p-2.5 transition ${
              isDispatchedOrDone
                ? 'border-emerald-300 bg-emerald-50/70'
                : 'border-slate-200 bg-slate-50/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    isDispatchedOrDone
                      ? 'bg-[#0E7A34] text-white'
                      : 'bg-slate-400 text-white'
                  }`}
                >
                  {isDispatchedOrDone ? <Truck className="h-3 w-3" /> : '3'}
                </span>
                <span className="text-[11px] font-bold text-slate-900">
                  Comprovante da postagem
                </span>
              </div>
              <span
                className={`text-[10px] font-bold ${
                  isDispatchedOrDone ? 'text-[#0E7A34]' : 'text-slate-500'
                }`}
              >
                {isCompleted ? 'Entregue' : isDispatchedOrDone ? 'Enviado' : 'Aguardando envio'}
              </span>
            </div>

            {isDispatchedOrDone ? (
              <div className="mt-2 space-y-2">
                <div className="rounded-lg border border-emerald-200 bg-white p-2 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0E7A34]">
                    <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {isCompleted
                        ? 'Pedido entregue e finalizado'
                        : 'Status alterado para Enviado'}
                    </span>
                  </div>
                  {savedReceiptNote && (
                    <p className="whitespace-pre-wrap break-words text-[11px] text-slate-700">
                      {savedReceiptNote}
                    </p>
                  )}
                  {savedReceiptUrl && (
                    <button
                      type="button"
                      onClick={() => setLightboxImageUrl(savedReceiptUrl)}
                      className="group relative block w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                    >
                      <img
                        src={savedReceiptUrl}
                        alt="Comprovante da postagem"
                        className="max-h-36 w-full object-cover transition group-hover:opacity-95"
                        loading="lazy"
                      />
                      <span className="absolute bottom-1.5 right-1.5 rounded-md bg-slate-900/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                        Ampliar comprovante
                      </span>
                    </button>
                  )}
                </div>

                {order && order.status === 'dispatched' && isBuyer && onConfirmDelivered && (
                  <button
                    type="button"
                    disabled={confirmingDelivery}
                    onClick={async () => {
                      setConfirmingDelivery(true);
                      try {
                        await onConfirmDelivered(order);
                      } finally {
                        setConfirmingDelivery(false);
                      }
                    }}
                    className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
                  >
                    {confirmingDelivery ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {confirmingDelivery ? 'Confirmando...' : 'Confirmar recebimento'}
                  </button>
                )}
              </div>
            ) : order && isSellerOrReseller && onSubmitShippingReceipt ? (
              <div className="mt-2 space-y-2 rounded-lg border border-slate-200/80 bg-white p-2">
                <input
                  type="text"
                  value={receiptNoteDraft}
                  onChange={(e) => setReceiptNoteDraft(e.target.value)}
                  maxLength={240}
                  placeholder="Código de rastreio, transportadora ou nº do comprovante..."
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                />

                <input
                  ref={receiptFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handlePickReceiptFile(e)}
                  className="hidden"
                />

                {receiptPreviewUrl ? (
                  <div className="relative overflow-hidden rounded-lg border border-emerald-200 bg-slate-50">
                    <img
                      src={receiptPreviewUrl}
                      alt="Prévia do comprovante"
                      className="max-h-28 w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setReceiptPreviewUrl(null)}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                      aria-label="Remover foto do comprovante"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={compressingReceipt}
                    onClick={() => receiptFileInputRef.current?.click()}
                    className="inline-flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 transition hover:border-[#0E7A34] hover:text-[#0E7A34]"
                  >
                    {compressingReceipt ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                    {compressingReceipt
                      ? 'Preparando foto...'
                      : 'Anexar foto do comprovante'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    submittingReceipt ||
                    compressingReceipt ||
                    (!receiptNoteDraft.trim() && !receiptPreviewUrl)
                  }
                  onClick={() => void handleSaveShippingReceipt()}
                  className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                >
                  {submittingReceipt ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Truck className="h-3.5 w-3.5" />
                  )}
                  {submittingReceipt
                    ? 'Enviando comprovante...'
                    : 'Enviar comprovante (Status: Enviado)'}
                </button>
              </div>
            ) : (
              <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>
                  Assim que o vendedor/revendedor inserir o comprovante da postagem, o status muda para <strong>Enviado</strong>.
                </span>
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer action */}
      <div className="border-t border-slate-100 bg-slate-50/70 px-2.5 py-2">
        <button
          type="button"
          onClick={() => onInspectOrder(order?.id || msg.orderId)}
          className="inline-flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[11px] font-semibold text-[#0D2B3E] transition hover:bg-slate-100"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Abrir detalhes do pedido
        </button>
      </div>

      {/* Lightweight receipt lightbox */}
      {lightboxImageUrl && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightboxImageUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImageUrl(null)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            aria-label="Fechar comprovante"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxImageUrl}
            alt="Comprovante da postagem"
            className="max-h-[85dvh] max-w-full rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
