import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Loader2,
  Lock,
  MapPin,
  Package,
  RefreshCw,
  Send,
  ShieldCheck,
  Star,
  Tag,
  Truck,
  X,
} from 'lucide-react';
import type { ChatMessage, MixedOrder } from '../types/zapei';
import { formatBRL } from '../lib/gradeParser';
import {
  isAsaasChargePaid,
  isOrderPaid,
  isOrderStockConfirmedStatus,
} from '../lib/asaasService';
import { compressImageFileToMaxBytes } from '../lib/phoneUtils';

export interface ChatOrderFlowCardProps {
  msg: ChatMessage;
  order?: MixedOrder | null;
  ordersSynced?: boolean;
  isDeletedOrder?: boolean;
  onEnsureOrderLoaded?: (orderId: string) => void;
  myUid: string;
  isMine: boolean;
  resellerSavedAddress?: string;
  resellerSavedVolumeNote?: string;
  onInspectOrder: (orderId?: string) => void;
  onConfirmOrder?: (order: MixedOrder) => Promise<void>;
  onPayOrder?: (order: MixedOrder) => Promise<void>;
  onRefreshPaymentStatus?: (order: MixedOrder) => Promise<void>;
  onSubmitDeliveryDetails?: (
    order: MixedOrder,
    payload: { deliveryAddress: string; volumeMarkingNote: string }
  ) => Promise<void>;
  onSubmitFactoryDeliveryDetails?: (
    order: MixedOrder,
    payload: {
      mode: 'reseller_address' | 'customer_address';
      factoryDeliveryAddress?: string;
      factoryVolumeMarkingNote?: string;
      saveAsResellerDefault?: boolean;
    }
  ) => Promise<void>;
  onSubmitShippingReceipt?: (
    order: MixedOrder,
    payload: { receiptNote: string; receiptUrl: string; leg?: 'factory' | 'customer' }
  ) => Promise<void>;
  onConfirmDelivered?: (order: MixedOrder) => Promise<void>;
  onRateOrder?: (order: MixedOrder) => void;
  existingReviewStars?: number | null;
  onNotify?: (message: string) => void;
}

export function isOrderStockConfirmed(order?: MixedOrder | null): boolean {
  return isOrderStockConfirmedStatus(order);
}

export function isOrderPaidStatus(order?: MixedOrder | null): boolean {
  if (!order) return false;
  return isOrderPaid(order);
}

function getOrderOverallBadge(
  order?: MixedOrder | null,
  fallbackLabel?: string,
  useFactoryAddress?: boolean,
  overrideDispatched?: boolean,
  isDeletedOrder?: boolean,
  ordersSynced?: boolean
): {
  label: string;
  className: string;
} {
  if (!order) {
    if (isDeletedOrder) {
      return {
        label: 'Removido',
        className: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    }
    if (!ordersSynced) {
      return {
        label: 'Sincronizando...',
        className: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    }
    return {
      label: fallbackLabel || 'Encerrado',
      className: 'bg-slate-100 text-slate-600 border-slate-200',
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
  const paid = isOrderPaidStatus(order);
  const hasDispatched =
    overrideDispatched ??
    (order.status === 'dispatched' ||
      Boolean(order.shippingReceiptUrl?.trim() || order.shippingDispatchedAtMs));
  if (hasDispatched) {
    return {
      label: paid ? 'Pago · Em trânsito' : 'Em trânsito',
      className: 'bg-teal-50 text-teal-800 border-teal-200',
    };
  }
  const stockOk = isOrderStockConfirmed(order);
  const hasAddress = useFactoryAddress
    ? Boolean(order.factoryDeliveryAddress?.trim())
    : Boolean(order.deliveryAddress?.trim());
  const hasVolume = useFactoryAddress
    ? Boolean(order.factoryVolumeMarkingNote?.trim())
    : Boolean(order.volumeMarkingNote?.trim());

  if (stockOk && paid && hasAddress && hasVolume) {
    return {
      label: 'Pago · Pronto p/ envio',
      className: 'bg-emerald-100 text-[#0E7A34] border-emerald-300',
    };
  }
  if (paid) {
    return {
      label: 'Pago · Confirmado',
      className: 'bg-emerald-100 text-[#0E7A34] border-emerald-300',
    };
  }
  if (stockOk) {
    return {
      label: 'Estoque confirmado',
      className: 'bg-sky-100 text-sky-800 border-sky-200',
    };
  }
  return {
    label: 'Aguardando estoque',
    className: 'bg-amber-100 text-amber-800 border-amber-200',
  };
}

export const ChatOrderFlowCard: React.FC<ChatOrderFlowCardProps> = ({
  msg,
  order,
  ordersSynced = false,
  isDeletedOrder = false,
  onEnsureOrderLoaded,
  myUid,
  resellerSavedAddress,
  resellerSavedVolumeNote,
  onInspectOrder,
  onConfirmOrder,
  onPayOrder,
  onRefreshPaymentStatus,
  onSubmitDeliveryDetails,
  onSubmitFactoryDeliveryDetails,
  onSubmitShippingReceipt,
  onConfirmDelivered,
  onRateOrder,
  existingReviewStars = null,
  onNotify,
}) => {
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const [justConfirmedStock, setJustConfirmedStock] = useState(false);
  const [payingOrder, setPayingOrder] = useState(false);
  const [refreshingPayment, setRefreshingPayment] = useState(false);
  const [addressDraft, setAddressDraft] = useState('');
  const [volumeNoteDraft, setVolumeNoteDraft] = useState('');
  const [editingDelivery, setEditingDelivery] = useState(false);
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [justSavedDelivery, setJustSavedDelivery] = useState(false);
  const [factoryModeDraft, setFactoryModeDraft] = useState<'reseller_address' | 'customer_address'>(
    () => order?.factoryDeliveryMode || 'reseller_address'
  );
  const [factoryAddressDraft, setFactoryAddressDraft] = useState(
    () => resellerSavedAddress?.trim() || ''
  );
  const [factoryVolumeNoteDraft, setFactoryVolumeNoteDraft] = useState(
    () => resellerSavedVolumeNote?.trim() || order?.storefrontName || ''
  );
  const [saveAsResellerDefault, setSaveAsResellerDefault] = useState(
    () => !resellerSavedAddress?.trim()
  );
  const [editingFactoryDelivery, setEditingFactoryDelivery] = useState(false);
  const [savingFactoryDelivery, setSavingFactoryDelivery] = useState(false);
  const [factoryDeliveryError, setFactoryDeliveryError] = useState('');
  const [justSavedFactoryDelivery, setJustSavedFactoryDelivery] = useState(false);
  const [receiptNoteDraft, setReceiptNoteDraft] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState('');
  const [compressingReceipt, setCompressingReceipt] = useState(false);
  const [submittingReceipt, setSubmittingReceipt] = useState(false);
  const [confirmingDelivery, setConfirmingDelivery] = useState(false);
  const [confirmDeliveryError, setConfirmDeliveryError] = useState('');
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [brokenReceiptUrls, setBrokenReceiptUrls] = useState<Record<string, boolean>>({});
  const receiptFileInputRef = useRef<HTMLInputElement | null>(null);

  const isBuyer = Boolean(order && order.buyerId === myUid);
  const isReseller = Boolean(order && order.resellerId === myUid);
  const isFactory = Boolean(order && order.factoryIds.includes(myUid));
  const isFactoryOnly = isFactory && !isReseller;
  const hasPartnerFactory = Boolean(
    order && order.factoryIds.some((fid) => fid !== order.resellerId)
  );
  const isResellerOnlyPartnerOrder = isReseller && !isFactory && hasPartnerFactory;

  const isCancelled = order?.status === 'cancelled';
  const isCompleted = order?.status === 'completed';

  const stockConfirmed = isOrderStockConfirmed(order);
  const paid = isOrderPaidStatus(order);
  const subLogisticsAddr = (
    order?.subOrders.find((s) => s.logisticsAddress?.trim())?.logisticsAddress || ''
  ).trim();
  const subLogisticsCompany = (
    order?.subOrders.find((s) => s.logisticsCompany?.trim())?.logisticsCompany || ''
  ).trim();
  const savedAddress = (
    order?.deliveryAddress ||
    subLogisticsAddr ||
    ''
  ).trim();
  const savedVolumeNote = (
    order?.volumeMarkingNote ||
    (subLogisticsAddr.length >= 8 ? subLogisticsCompany : '') ||
    ''
  ).trim();
  const hasDeliveryAddress = savedAddress.length >= 8;
  const hasVolumeNote = savedVolumeNote.length >= 2 || subLogisticsAddr.length >= 8;

  const savedFactoryAddress = (
    order?.factoryDeliveryAddress ||
    (order?.factoryDeliveryMode === 'customer_address' ? savedAddress : '') ||
    subLogisticsAddr ||
    ''
  ).trim();
  const savedFactoryVolumeNote = (
    order?.factoryVolumeMarkingNote ||
    (order?.factoryDeliveryMode === 'customer_address' ? savedVolumeNote : '') ||
    (subLogisticsAddr.length >= 8 ? subLogisticsCompany : '') ||
    ''
  ).trim();
  const hasFactoryAddress = savedFactoryAddress.length >= 8;
  const hasFactoryVolumeNote = savedFactoryVolumeNote.length >= 2 || subLogisticsAddr.length >= 8;

  // For partner-reseller orders, the Advertiser sees ONLY factoryDeliveryAddress (Reseller's address by default, or customer's if Reseller explicitly chose so)
  const useFactoryRouting = hasPartnerFactory && (isFactoryOnly || isResellerOnlyPartnerOrder);
  const effectiveRequiredAddressReady = useFactoryRouting ? hasFactoryAddress : hasDeliveryAddress;
  const effectiveRequiredVolumeReady = useFactoryRouting ? hasFactoryVolumeNote : hasVolumeNote;
  const step2Done =
    stockConfirmed && paid && effectiveRequiredAddressReady && effectiveRequiredVolumeReady;

  const isDirectOrMirroredToCustomer =
    !hasPartnerFactory || order?.factoryDeliveryMode === 'customer_address';
  const partnerFactorySubs = useMemo(() => {
    if (!order || !hasPartnerFactory) return [];
    return order.subOrders.filter((s) =>
      isFactoryOnly ? s.factoryId === myUid : s.factoryId !== order.resellerId
    );
  }, [order, hasPartnerFactory, isFactoryOnly, myUid]);

  const factoryReceiptNote = (
    order?.factoryShippingReceiptNote ||
    partnerFactorySubs.find((s) => s.receiptNote)?.receiptNote ||
    (isDirectOrMirroredToCustomer ? order?.shippingReceiptNote : '') ||
    ''
  ).trim();
  const factoryReceiptUrl = (
    order?.factoryShippingReceiptUrl ||
    partnerFactorySubs.find((s) => s.receiptUrl)?.receiptUrl ||
    (isDirectOrMirroredToCustomer ? order?.shippingReceiptUrl : '') ||
    ''
  ).trim();
  const hasFactoryShippingProof = Boolean(
    order &&
      (factoryReceiptUrl ||
        partnerFactorySubs.some(
          (s) => s.status === 'dispatched' || s.status === 'completed'
        ) ||
        (isDirectOrMirroredToCustomer &&
          (order.status === 'dispatched' || order.status === 'completed')))
  );

  const customerReceiptNote = (
    order?.shippingReceiptNote ||
    (!hasPartnerFactory ? order?.subOrders.find((s) => s.receiptNote)?.receiptNote : '') ||
    (hasPartnerFactory && isDirectOrMirroredToCustomer ? factoryReceiptNote : '') ||
    ''
  ).trim();
  const customerReceiptUrl = (
    order?.shippingReceiptUrl ||
    (!hasPartnerFactory ? order?.subOrders.find((s) => s.receiptUrl)?.receiptUrl : '') ||
    (hasPartnerFactory && isDirectOrMirroredToCustomer ? factoryReceiptUrl : '') ||
    ''
  ).trim();
  const isCustomerDispatchedOrDone = Boolean(
    order &&
      (order.status === 'dispatched' ||
        order.status === 'completed' ||
        (isDirectOrMirroredToCustomer &&
          order.subOrders.some(
            (s) => s.status === 'dispatched' || s.status === 'completed'
          )))
  );

  const isDispatchedOrDone =
    isFactoryOnly && hasPartnerFactory
      ? hasFactoryShippingProof
      : isCustomerDispatchedOrDone;

  // Can this user confirm stock?
  // - If I am the advertiser/manufacturer of at least one sub-order (direct sale OR mirrored resale), YES.
  // - Check whether MY factory sub-orders are already confirmed (for multi-factory orders).
  const myFactorySubOrders = useMemo(() => {
    if (!order || !isFactory) return [];
    return order.subOrders.filter((s) => s.factoryId === myUid);
  }, [order, isFactory, myUid]);

  useEffect(() => {
    if (!order && msg.orderId && ordersSynced && !isDeletedOrder && onEnsureOrderLoaded) {
      onEnsureOrderLoaded(msg.orderId);
    }
  }, [order, msg.orderId, ordersSynced, isDeletedOrder, onEnsureOrderLoaded]);

  useEffect(() => {
    setJustConfirmedStock(false);
  }, [order?.id]);

  const myFactoryStockAlreadyConfirmed = useMemo(() => {
    if (justConfirmedStock) return true;
    if (!order || !isFactory) return stockConfirmed;
    if (paid) return true;
    if (myFactorySubOrders.length === 0) return stockConfirmed;
    return myFactorySubOrders.every(
      (s) => s.status !== 'pending_inquiry' && s.status !== 'checking_stock'
    );
  }, [justConfirmedStock, order, isFactory, paid, myFactorySubOrders, stockConfirmed]);

  // Strict prerequisite gate before allowing shipping receipt image upload
  const canUploadFactoryProof =
    Boolean(order) &&
    isFactory &&
    stockConfirmed &&
    paid &&
    hasFactoryAddress &&
    hasFactoryVolumeNote &&
    !isCancelled &&
    !hasFactoryShippingProof;

  const canUploadCustomerProof =
    Boolean(order) &&
    isReseller &&
    stockConfirmed &&
    paid &&
    hasDeliveryAddress &&
    hasVolumeNote &&
    !isCancelled &&
    !isCustomerDispatchedOrDone;

  const canUploadShippingProof =
    isFactoryOnly && hasPartnerFactory
      ? canUploadFactoryProof
      : isResellerOnlyPartnerOrder
        ? order?.factoryDeliveryMode !== 'customer_address' && canUploadCustomerProof
        : Boolean(order) &&
          stockConfirmed &&
          paid &&
          effectiveRequiredAddressReady &&
          effectiveRequiredVolumeReady &&
          !isCancelled &&
          !isCustomerDispatchedOrDone;

  // Shipper who can upload the shipping proof image:
  const isShipperRole =
    isResellerOnlyPartnerOrder
      ? order?.factoryDeliveryMode !== 'customer_address'
      : isFactory || isReseller;

  // Visible items: for partner advertiser, show only their own sub-order items; otherwise show all items
  const productItems = useMemo(() => {
    if (!order || order.subOrders.length === 0) return [];
    const targetSubs = isFactoryOnly
      ? order.subOrders.filter((s) => s.factoryId === myUid)
      : order.subOrders;
    const list: Array<{ id: string; name: string; boxes: number }> = [];
    for (const sub of targetSubs) {
      for (const item of sub.items) {
        list.push({
          id: `${sub.id}_${item.id}`,
          name: item.selectedColor
            ? `${item.productName} (${item.selectedColor})`
            : item.productName,
          boxes: item.boxesRequested,
        });
      }
    }
    return list;
  }, [order, isFactoryOnly, myUid]);

  const totalBoxes = useMemo(
    () => productItems.reduce((acc, item) => acc + item.boxes, 0),
    [productItems]
  );

  // Unified customer-paid total shown consistently across buyer, reseller, and advertiser
  const displayTotal = useMemo(() => {
    if (typeof order?.buyerChargedTotal === 'number' && order.buyerChargedTotal > 0) {
      return order.buyerChargedTotal;
    }
    if (typeof order?.buyerFinalTotal === 'number' && order.buyerFinalTotal > 0) {
      return order.buyerFinalTotal;
    }
    return typeof msg.orderTotal === 'number' ? msg.orderTotal : 0;
  }, [order, msg.orderTotal]);

  const badge = getOrderOverallBadge(
    order,
    msg.orderStatusLabel,
    useFactoryRouting,
    isDispatchedOrDone,
    isDeletedOrder,
    ordersSynced
  );

  const buildProofBlockMessage = () => {
    const missing: string[] = [];
    if (!stockConfirmed) missing.push('confirmação de estoque');
    if (!paid) missing.push('confirmação de pagamento');
    if (!effectiveRequiredAddressReady) {
      missing.push(
        useFactoryRouting
          ? 'endereço para despacho definido pelo revendedor'
          : 'endereço de entrega'
      );
    }
    if (!effectiveRequiredVolumeReady) missing.push('observação dos volumes');
    if (missing.length === 0) {
      return 'Comprovante já enviado ou pedido finalizado.';
    }
    return `Envio da imagem bloqueado — falta: ${missing.join(', ')}.`;
  };

  const handlePickReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!canUploadShippingProof) {
      onNotify?.(buildProofBlockMessage());
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      const msgText = 'Envie uma imagem (JPG, PNG ou WebP) do comprovante de envio.';
      setReceiptError(msgText);
      onNotify?.(msgText);
      return;
    }
    setReceiptError('');
    setCompressingReceipt(true);
    try {
      const compressed = await compressImageFileToMaxBytes(file, 240_000);
      setReceiptPreviewUrl(compressed);
    } catch {
      const msgText = 'Não foi possível preparar a imagem do comprovante. Tente outra foto.';
      setReceiptError(msgText);
      onNotify?.(msgText);
    } finally {
      setCompressingReceipt(false);
    }
  };

  const handleSaveDeliveryDetails = async () => {
    if (!order || !onSubmitDeliveryDetails || savingDelivery) return;
    const cleanAddress = addressDraft.trim();
    const cleanVolumeNote = volumeNoteDraft.trim();
    if (cleanAddress.length < 8) {
      const msgText = 'Informe o endereço completo de entrega (mínimo 8 caracteres).';
      setDeliveryError(msgText);
      onNotify?.(msgText);
      return;
    }
    if (cleanVolumeNote.length < 2) {
      const msgText =
        'Informe a observação do que escrever nos volumes (identificação/nome/loja nos volumes).';
      setDeliveryError(msgText);
      onNotify?.(msgText);
      return;
    }
    setDeliveryError('');
    setSavingDelivery(true);
    try {
      await onSubmitDeliveryDetails(order, {
        deliveryAddress: cleanAddress,
        volumeMarkingNote: cleanVolumeNote,
      });
      setEditingDelivery(false);
      setAddressDraft('');
      setVolumeNoteDraft('');
      setJustSavedDelivery(true);
    } catch (err) {
      const msgText =
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível salvar o endereço agora. Tente novamente.';
      setDeliveryError(msgText);
      onNotify?.(msgText);
    } finally {
      setSavingDelivery(false);
    }
  };

  const handleSaveFactoryDeliveryDetails = async () => {
    if (!order || !onSubmitFactoryDeliveryDetails || savingFactoryDelivery) return;
    if (factoryModeDraft === 'customer_address') {
      if (!hasDeliveryAddress) {
        const msgText = 'O cliente ainda não informou o endereço de entrega para usar no anunciante.';
        setFactoryDeliveryError(msgText);
        onNotify?.(msgText);
        return;
      }
      setFactoryDeliveryError('');
      setSavingFactoryDelivery(true);
      try {
        await onSubmitFactoryDeliveryDetails(order, {
          mode: 'customer_address',
          factoryDeliveryAddress: savedAddress,
          factoryVolumeMarkingNote: factoryVolumeNoteDraft.trim() || savedVolumeNote,
        });
        setEditingFactoryDelivery(false);
        setJustSavedFactoryDelivery(true);
      } catch (err) {
        const msgText =
          err instanceof Error && err.message
            ? err.message
            : 'Não foi possível enviar o endereço ao anunciante agora.';
        setFactoryDeliveryError(msgText);
        onNotify?.(msgText);
      } finally {
        setSavingFactoryDelivery(false);
      }
      return;
    }

    const cleanAddr = factoryAddressDraft.trim();
    const cleanVol = factoryVolumeNoteDraft.trim();
    if (cleanAddr.length < 8) {
      const msgText = 'Informe o endereço completo do revendedor (mínimo 8 caracteres).';
      setFactoryDeliveryError(msgText);
      onNotify?.(msgText);
      return;
    }
    if (cleanVol.length < 2) {
      const msgText = 'Informe o que o anunciante deve escrever nos volumes.';
      setFactoryDeliveryError(msgText);
      onNotify?.(msgText);
      return;
    }
    setFactoryDeliveryError('');
    setSavingFactoryDelivery(true);
    try {
      await onSubmitFactoryDeliveryDetails(order, {
        mode: 'reseller_address',
        factoryDeliveryAddress: cleanAddr,
        factoryVolumeMarkingNote: cleanVol,
        saveAsResellerDefault,
      });
      setEditingFactoryDelivery(false);
      setJustSavedFactoryDelivery(true);
    } catch (err) {
      const msgText =
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível enviar seu endereço ao anunciante agora.';
      setFactoryDeliveryError(msgText);
      onNotify?.(msgText);
    } finally {
      setSavingFactoryDelivery(false);
    }
  };

  const handleSaveShippingReceipt = async () => {
    if (!order || !onSubmitShippingReceipt || submittingReceipt) return;
    if (!canUploadShippingProof) {
      onNotify?.(buildProofBlockMessage());
      return;
    }
    if (!receiptPreviewUrl) {
      onNotify?.('Anexe a imagem/foto do comprovante de envio para marcar como Enviado.');
      return;
    }
    setReceiptError('');
    setSubmittingReceipt(true);
    try {
      await onSubmitShippingReceipt(order, {
        receiptNote: receiptNoteDraft.trim() || 'Comprovante de envio anexado',
        receiptUrl: receiptPreviewUrl,
        leg: isFactoryOnly && hasPartnerFactory ? 'factory' : 'customer',
      });
      setReceiptNoteDraft('');
      setReceiptPreviewUrl(null);
    } catch (err) {
      const msgText =
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível enviar a foto do comprovante. Tente novamente.';
      setReceiptError(msgText);
      onNotify?.(msgText);
    } finally {
      setSubmittingReceipt(false);
    }
  };

  const handleCopyDeliveryInfo = async () => {
    const addr = isFactoryOnly && hasPartnerFactory ? savedFactoryAddress : savedAddress;
    const vol = isFactoryOnly && hasPartnerFactory ? savedFactoryVolumeNote : savedVolumeNote;
    if (!addr && !vol) return;
    const text = [
      addr ? `Endereço: ${addr}` : '',
      vol ? `Escrever nos volumes: ${vol}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.('Endereço e observação dos volumes copiados.');
    } catch {
      onNotify?.('Não foi possível copiar automaticamente.');
    }
  };

  return (
    <div
      data-order-card="true"
      className="w-full max-w-[min(336px,100%)] sm:max-w-[380px] rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm overflow-hidden"
    >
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
            {isFactoryOnly
              ? `Espelhado de ${order?.storefrontName || 'Revendedor'}`
              : order?.storefrontName || 'Vitrine ChatFi'}
            {!isFactoryOnly && order?.paymentMethod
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

        {/* Mirror sync indicator for Reseller & Advertiser */}
        {hasPartnerFactory && (isReseller || isFactory) && (
          <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-2 py-1 text-[10px] font-semibold text-[#0E7A34]">
            <RefreshCw className="h-3 w-3 shrink-0" />
            <span>
              {isFactoryOnly
                ? 'Pedido espelhado automaticamente · sincronizado com revendedor e cliente'
                : 'Espelhado automaticamente para o anunciante · andamento sincronizado'}
            </span>
          </div>
        )}

        {msg.id.startsWith('order_upd_') && msg.orderStatusLabel && order && (
          <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-sky-200/80 bg-sky-50/80 px-2 py-1 text-[10px] font-semibold text-sky-900">
            <CheckCircle2 className="h-3 w-3 shrink-0 text-sky-600" />
            <span>Nova atualização: {msg.orderStatusLabel}</span>
          </div>
        )}
      </div>

      {!order ? (
        <div className="p-3 text-xs">
          {isDeletedOrder ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
              <p className="font-bold text-slate-700">Pedido removido ou encerrado</p>
              <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">
                Este pedido não está mais ativo na base de dados e não pode ser pago nem alterado.
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
              <span>Verificando status atualizado do pedido...</span>
            </div>
          )}
        </div>
      ) : (
      <>
      {/* 3 Strict Ordered Visual Stage Boxes ("Quadros") */}
      <div className="space-y-2 p-2.5 text-xs">
        {/* QUADRO 1: Produto escolhido -> Confirmação de estoque */}
        <div
          className={`rounded-xl border p-2.5 transition ${
            stockConfirmed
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
                  stockConfirmed
                    ? 'bg-[#0E7A34] text-white'
                    : isCancelled
                      ? 'bg-rose-600 text-white'
                      : 'bg-amber-500 text-white'
                }`}
              >
                {stockConfirmed ? <Check className="h-3 w-3" /> : '1'}
              </span>
              <span className="text-[11px] font-bold text-slate-900">
                1. Confirmação de estoque
              </span>
            </div>
            <span
              className={`text-[10px] font-bold ${
                stockConfirmed
                  ? 'text-[#0E7A34]'
                  : isCancelled
                    ? 'text-rose-700'
                    : 'text-amber-800'
              }`}
            >
              {isCancelled
                ? 'Cancelado'
                : stockConfirmed
                  ? 'Estoque confirmado'
                  : 'Aguardando estoque'}
            </span>
          </div>

          <div className="mt-1.5 space-y-1 text-[11px] text-slate-700">
            {productItems.length > 0 ? (
              <ul className="space-y-0.5">
                {productItems.slice(0, 3).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-800">{item.name}</span>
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

          {/* Separation of values note (internal commercial roles only — never shown to final customer) */}
          {!isBuyer && hasPartnerFactory && (
            <div className="mt-1.5">
              <p className="flex items-start gap-1 rounded-lg bg-white/85 px-2 py-1 text-[10px] leading-snug text-slate-600 border border-slate-200/70">
                <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-[#0E7A34]" />
                <span>
                  Separação automática de valores (anunciante, comissão e taxas) para não sobrecarregar o faturamento do revendedor.
                </span>
              </p>
            </div>
          )}

          {/* Advertiser (direct or mirrored) confirms stock availability */}
          {order && !myFactoryStockAlreadyConfirmed && !isCancelled && isFactory && onConfirmOrder && (
            <button
              type="button"
              disabled={confirmingOrder}
              onClick={async () => {
                setConfirmingOrder(true);
                try {
                  await onConfirmOrder(order);
                  setJustConfirmedStock(true);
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
              {confirmingOrder ? 'Confirmando estoque...' : 'Confirmar disponibilidade em estoque'}
            </button>
          )}

          {/* Reseller waiting on partner advertiser confirmation */}
          {order && !stockConfirmed && !isCancelled && isResellerOnlyPartnerOrder && (
            <p className="mt-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-amber-900">
              Aguardando o anunciante confirmar a disponibilidade em estoque no pedido espelhado para liberar o pagamento do cliente.
            </p>
          )}

          {/* Buyer waiting on stock confirmation */}
          {order && !stockConfirmed && !isCancelled && isBuyer && (
            <p className="mt-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-amber-900">
              Aguardando confirmação de disponibilidade em estoque. O pagamento será liberado assim que o estoque for confirmado.
            </p>
          )}
        </div>

        {/* QUADRO 2: Pagamento (liberado só após estoque) + Endereço + Observação nos volumes */}
        {!isCancelled && (
          <div
            className={`rounded-xl border p-2.5 transition ${
              step2Done
                ? 'border-emerald-200 bg-emerald-50/50'
                : stockConfirmed
                  ? 'border-sky-200 bg-sky-50/40'
                  : 'border-slate-200 bg-slate-100/70 opacity-90'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    step2Done
                      ? 'bg-[#0E7A34] text-white'
                      : stockConfirmed
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-400 text-white'
                  }`}
                >
                  {step2Done ? <Check className="h-3 w-3" /> : stockConfirmed ? '2' : <Lock className="h-2.5 w-2.5" />}
                </span>
                <span className="text-[11px] font-bold text-slate-900">
                  2. Pagamento + Envio
                </span>
              </div>
              <span
                className={`text-[10px] font-bold ${
                  paid
                    ? 'text-[#0E7A34]'
                    : stockConfirmed
                      ? 'text-sky-700'
                      : 'text-slate-500'
                }`}
              >
                {paid
                  ? 'Pago · Confirmado'
                  : stockConfirmed
                    ? 'Pagamento liberado'
                    : 'Bloqueado até estoque'}
              </span>
            </div>

            {/* Payment Gate */}
            {!stockConfirmed ? (
              <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600">
                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  Pagamento bloqueado enquanto o estoque não for confirmado.
                </span>
              </div>
            ) : paid ? (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50/90 px-2.5 py-2 text-[11px] text-emerald-950">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-bold text-[#0B5D27]">
                    Pago · Pagamento Confirmado
                  </p>
                  <p className="text-[10px] leading-snug text-emerald-900">
                    Pagamento confirmado pelo Asaas. Nova cobrança bloqueada para evitar duplicidade.
                    {!effectiveRequiredAddressReady || !effectiveRequiredVolumeReady
                      ? isBuyer
                        ? ' Preencha abaixo o endereço de entrega e o que escrever nos volumes.'
                        : isFactoryOnly && hasPartnerFactory
                          ? ' Aguardando o revendedor enviar o endereço para despacho (endereço do revendedor ou do cliente).'
                          : isResellerOnlyPartnerOrder
                            ? ' Defina abaixo o endereço enviado para o anunciante (seu endereço ou o do cliente).'
                            : ' Aguardando o cliente enviar endereço de entrega e observação dos volumes.'
                      : !isDispatchedOrDone
                        ? ' Endereço e volumes registrados — envio liberado no Quadro 3.'
                        : ''}
                  </p>
                </div>
              </div>
            ) : (
              order &&
              !isCompleted && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {isBuyer && onPayOrder && (
                    <button
                      type="button"
                      disabled={payingOrder}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setPayingOrder(true);
                        try {
                          await onPayOrder(order);
                        } finally {
                          setPayingOrder(false);
                        }
                      }}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 text-xs font-bold text-white transition hover:bg-[#0B5D27] active:scale-[0.98] disabled:opacity-60"
                    >
                      {payingOrder ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CreditCard className="h-3.5 w-3.5" />
                      )}
                      {payingOrder
                        ? 'Abrindo pagamento...'
                        : order.asaasChargeId
                          ? 'Ver Pix / Pagar'
                          : 'Pagar agora'}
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
                      className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                      title="Verificar confirmação do pagamento"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${refreshingPayment ? 'animate-spin' : ''}`}
                      />
                      Atualizar
                    </button>
                  )}
                  {!isBuyer && (
                    <p className="w-full rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-[10px] text-sky-900">
                      Estoque confirmado — aguardando o pagamento do cliente.
                    </p>
                  )}
                </div>
              )
            )}

            {/* Delivery Address & Volume Marking Note — isolated by role for dropship/reseller privacy */}
            {isFactoryOnly && hasPartnerFactory ? (
              <div className="mt-2 rounded-lg border border-slate-200/80 bg-white p-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <MapPin className="h-3 w-3 text-[#0E7A34]" />
                    {order?.factoryDeliveryMode === 'customer_address'
                      ? 'Endereço para envio (liberado pelo revendedor)'
                      : 'Endereço do revendedor para envio'}
                  </span>
                  {(hasFactoryAddress || hasFactoryVolumeNote) && (
                    <button
                      type="button"
                      onClick={() => void handleCopyDeliveryInfo()}
                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 hover:text-slate-900"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      Copiar
                    </button>
                  )}
                </div>

                {hasFactoryAddress && hasFactoryVolumeNote ? (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-[10px] font-bold text-[#0B5D27]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                      <span>
                        {order?.factoryDeliveryMode === 'customer_address'
                          ? 'Endereço do cliente liberado pelo revendedor'
                          : 'Endereço do revendedor enviado para despacho'}
                      </span>
                    </div>
                    <div className="rounded-md bg-slate-50 px-2 py-1.5 border border-slate-200/70">
                      <span className="block text-[10px] font-bold text-slate-500">
                        Endereço para despacho:
                      </span>
                      <p className="mt-0.5 whitespace-pre-wrap break-words font-medium text-slate-800">
                        {savedFactoryAddress}
                      </p>
                    </div>
                    <div className="rounded-md bg-emerald-50/60 px-2 py-1.5 border border-emerald-200/80">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0E7A34]">
                        <Tag className="h-3 w-3" />
                        Escrever nos volumes:
                      </span>
                      <p className="mt-0.5 whitespace-pre-wrap break-words font-semibold text-slate-900">
                        {savedFactoryVolumeNote}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Aguardando o revendedor informar o endereço de recebimento (endereço do revendedor ou entrega direta ao cliente).
                  </p>
                )}
              </div>
            ) : isResellerOnlyPartnerOrder ? (
              <div className="mt-2 space-y-2">
                {/* Block A: What the reseller received from their customer */}
                <div className="rounded-lg border border-slate-200/80 bg-white p-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      <MapPin className="h-3 w-3 text-[#0E7A34]" />
                      1. Endereço do seu cliente (recebido por você)
                    </span>
                    {(hasDeliveryAddress || hasVolumeNote) && (
                      <button
                        type="button"
                        onClick={() => void handleCopyDeliveryInfo()}
                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 hover:text-slate-900"
                      >
                        <Copy className="h-2.5 w-2.5" />
                        Copiar
                      </button>
                    )}
                  </div>
                  {hasDeliveryAddress ? (
                    <div className="space-y-1 text-[11px]">
                      <p className="whitespace-pre-wrap break-words font-medium text-slate-800">
                        {savedAddress}
                      </p>
                      {hasVolumeNote && (
                        <p className="text-[10px] text-slate-600">
                          <strong>Volumes (cliente):</strong> {savedVolumeNote}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Aguardando o cliente informar o endereço de entrega.
                    </p>
                  )}
                </div>

                {/* Block B: Reseller chooses what the Advertiser sees */}
                <div className="rounded-lg border border-emerald-200 bg-white p-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#0E7A34]">
                      <Truck className="h-3 w-3" />
                      2. Endereço para o anunciante
                    </span>
                    {hasFactoryAddress && hasFactoryVolumeNote && !editingFactoryDelivery && !isDispatchedOrDone && onSubmitFactoryDeliveryDetails && (
                      <button
                        type="button"
                        onClick={() => {
                          setFactoryModeDraft(order?.factoryDeliveryMode || 'reseller_address');
                          setFactoryAddressDraft(
                            order?.factoryDeliveryMode === 'customer_address'
                              ? resellerSavedAddress?.trim() || ''
                              : savedFactoryAddress || resellerSavedAddress?.trim() || ''
                          );
                          setFactoryVolumeNoteDraft(
                            savedFactoryVolumeNote || resellerSavedVolumeNote?.trim() || order?.storefrontName || ''
                          );
                          setFactoryDeliveryError('');
                          setEditingFactoryDelivery(true);
                        }}
                        className="text-[10px] font-semibold text-[#0E7A34] hover:underline"
                      >
                        Alterar
                      </button>
                    )}
                  </div>

                  {hasFactoryAddress && hasFactoryVolumeNote && !editingFactoryDelivery ? (
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-[10px] font-bold text-[#0B5D27]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                        <span>
                          {justSavedFactoryDelivery
                            ? 'Enviado para o anunciante agora!'
                            : order?.factoryDeliveryMode === 'customer_address'
                              ? 'Usando endereço do cliente para o anunciante'
                              : 'Seu endereço (revendedor) enviado ao anunciante'}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap break-words rounded-md bg-slate-50 px-2 py-1.5 border border-slate-200/70 font-medium text-slate-800">
                        {savedFactoryAddress}
                      </p>
                      <p className="rounded-md bg-emerald-50/60 px-2 py-1 border border-emerald-200/80 text-[10px] font-semibold text-slate-900">
                        <strong className="text-[#0E7A34]">Nos volumes:</strong> {savedFactoryVolumeNote}
                      </p>
                    </div>
                  ) : order && !isDispatchedOrDone && onSubmitFactoryDeliveryDetails ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setFactoryModeDraft('reseller_address');
                            if (!factoryAddressDraft.trim() && resellerSavedAddress?.trim()) {
                              setFactoryAddressDraft(resellerSavedAddress.trim());
                            }
                            if (!factoryVolumeNoteDraft.trim()) {
                              setFactoryVolumeNoteDraft(
                                resellerSavedVolumeNote?.trim() || order.storefrontName || ''
                              );
                            }
                            setFactoryDeliveryError('');
                          }}
                          className={`min-h-[34px] rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                            factoryModeDraft === 'reseller_address'
                              ? 'border-[#0E7A34] bg-emerald-50 text-[#0B5D27]'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Meu endereço (Revendedor)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFactoryModeDraft('customer_address');
                            if (hasVolumeNote && !factoryVolumeNoteDraft.trim()) {
                              setFactoryVolumeNoteDraft(savedVolumeNote);
                            }
                            setFactoryDeliveryError('');
                          }}
                          className={`min-h-[34px] rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                            factoryModeDraft === 'customer_address'
                              ? 'border-[#0D2B3E] bg-sky-50 text-[#0D2B3E]'
                              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Usar endereço do cliente
                        </button>
                      </div>

                      {factoryModeDraft === 'reseller_address' ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[10px] font-bold text-slate-700">
                              Seu endereço (para o anunciante enviar) <span className="text-rose-600">*</span>
                            </label>
                            {resellerSavedAddress?.trim() &&
                              factoryAddressDraft.trim() !== resellerSavedAddress.trim() && (
                                <button
                                  type="button"
                                  onClick={() => setFactoryAddressDraft(resellerSavedAddress.trim())}
                                  className="text-[10px] font-semibold text-[#0E7A34] hover:underline"
                                >
                                  Usar salvo
                                </button>
                              )}
                          </div>
                          <textarea
                            rows={2}
                            value={factoryAddressDraft}
                            onChange={(e) => {
                              setFactoryAddressDraft(e.target.value);
                              if (factoryDeliveryError) setFactoryDeliveryError('');
                            }}
                            maxLength={400}
                            placeholder="Seu endereço de revendedor ou transportadora (o cliente não aparece para o anunciante)..."
                            className="w-full resize-none rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                          />
                          <input
                            type="text"
                            value={factoryVolumeNoteDraft}
                            onChange={(e) => {
                              setFactoryVolumeNoteDraft(e.target.value);
                              if (factoryDeliveryError) setFactoryDeliveryError('');
                            }}
                            maxLength={240}
                            placeholder="O que o anunciante deve escrever nos volumes (sua loja/nome)..."
                            className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                          />
                          <label className="flex items-center gap-1.5 text-[10px] text-slate-600">
                            <input
                              type="checkbox"
                              checked={saveAsResellerDefault}
                              onChange={(e) => setSaveAsResellerDefault(e.target.checked)}
                              className="accent-[#0E7A34]"
                            />
                            Salvar como meu endereço padrão de revendedor
                          </label>
                        </div>
                      ) : hasDeliveryAddress ? (
                        <div className="space-y-1.5 rounded-md border border-sky-200 bg-sky-50/60 p-2 text-[10px] text-slate-700">
                          <p className="font-bold text-[#0D2B3E]">
                            O anunciante receberá diretamente o endereço do seu cliente:
                          </p>
                          <p className="whitespace-pre-wrap break-words font-medium text-slate-900">
                            {savedAddress}
                          </p>
                          {savedVolumeNote && (
                            <p>
                              <strong>Volumes:</strong> {savedVolumeNote}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] font-semibold text-amber-900">
                          O cliente ainda não informou o endereço. Peça para ele preencher ou selecione &ldquo;Meu endereço (Revendedor)&rdquo;.
                        </p>
                      )}

                      {factoryDeliveryError && (
                        <p className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">
                          {factoryDeliveryError}
                        </p>
                      )}

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={
                            savingFactoryDelivery ||
                            (factoryModeDraft === 'customer_address' && !hasDeliveryAddress)
                          }
                          onClick={() => void handleSaveFactoryDeliveryDetails()}
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                        >
                          {savingFactoryDelivery ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          {savingFactoryDelivery
                            ? 'Enviando ao anunciante...'
                            : factoryModeDraft === 'customer_address'
                              ? 'Enviar endereço do cliente ao anunciante'
                              : 'Enviar meu endereço ao anunciante'}
                        </button>
                        {editingFactoryDelivery && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFactoryDelivery(false);
                              setFactoryDeliveryError('');
                            }}
                            className="min-h-[34px] rounded-lg border border-slate-200 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            Cancelar
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Defina no Painel do Revendedor qual endereço enviar ao anunciante.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-2 rounded-lg border border-slate-200/80 bg-white p-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    <MapPin className="h-3 w-3 text-[#0E7A34]" />
                    Endereço e identificação nos volumes
                  </span>
                  {(hasDeliveryAddress || hasVolumeNote) && !editingDelivery && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyDeliveryInfo()}
                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-600 hover:text-slate-900"
                      >
                        <Copy className="h-2.5 w-2.5" />
                        Copiar
                      </button>
                      {isBuyer && !isDispatchedOrDone && onSubmitDeliveryDetails && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddressDraft(savedAddress);
                            setVolumeNoteDraft(savedVolumeNote);
                            setDeliveryError('');
                            setEditingDelivery(true);
                          }}
                          className="text-[10px] font-semibold text-[#0E7A34] hover:underline"
                        >
                          Alterar
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {hasDeliveryAddress && hasVolumeNote && !editingDelivery ? (
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-[10px] font-bold text-[#0B5D27]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                      <span>
                        {justSavedDelivery
                          ? 'Endereço salvo e enviado para o revendedor agora!'
                          : isBuyer
                            ? 'Endereço salvo e enviado para o revendedor'
                            : 'Endereço enviado pelo cliente'}
                        {order?.deliveryAddressSubmittedAtMs
                          ? ` · ${new Date(order.deliveryAddressSubmittedAtMs).toLocaleString('pt-BR', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''}
                      </span>
                    </div>
                    <div className="rounded-md bg-slate-50 px-2 py-1.5 border border-slate-200/70">
                      <span className="block text-[10px] font-bold text-slate-500">
                        Endereço de entrega:
                      </span>
                      <p className="mt-0.5 whitespace-pre-wrap break-words font-medium text-slate-800">
                        {savedAddress}
                      </p>
                    </div>
                    <div className="rounded-md bg-emerald-50/60 px-2 py-1.5 border border-emerald-200/80">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0E7A34]">
                        <Tag className="h-3 w-3" />
                        Escrever nos volumes:
                      </span>
                      <p className="mt-0.5 whitespace-pre-wrap break-words font-semibold text-slate-900">
                        {savedVolumeNote}
                      </p>
                    </div>
                  </div>
                ) : order && isBuyer && !isDispatchedOrDone && onSubmitDeliveryDetails ? (
                  <div className="space-y-2">
                    {hasDeliveryAddress && (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-1.5 text-[10px] text-[#0B5D27]">
                        <strong>Endereço já salvo:</strong> {savedAddress}
                      </div>
                    )}
                    <div>
                      <label className="mb-0.5 block text-[10px] font-bold text-slate-700">
                        Endereço de entrega <span className="text-rose-600">*</span>
                      </label>
                      <textarea
                        rows={2}
                        value={addressDraft}
                        onChange={(e) => {
                          setAddressDraft(e.target.value);
                          if (deliveryError) setDeliveryError('');
                        }}
                        maxLength={400}
                        placeholder="Rua, nº, bairro, cidade/UF, CEP e complemento ou transportadora..."
                        className="w-full resize-none rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] font-bold text-slate-700">
                        O que escrever nos volumes (identificação){' '}
                        <span className="text-rose-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={volumeNoteDraft}
                        onChange={(e) => {
                          setVolumeNoteDraft(e.target.value);
                          if (deliveryError) setDeliveryError('');
                        }}
                        maxLength={240}
                        placeholder="Ex.: Nome do cliente / Loja - Tel (11) 99999-0000"
                        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                      />
                    </div>
                    {deliveryError && (
                      <p className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">
                        {deliveryError}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingDelivery}
                        onClick={() => void handleSaveDeliveryDetails()}
                        className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                      >
                        {savingDelivery ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        {savingDelivery ? 'Salvando e enviando...' : 'Salvar e enviar endereço'}
                      </button>
                      {editingDelivery && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDelivery(false);
                            setAddressDraft('');
                            setVolumeNoteDraft('');
                            setDeliveryError('');
                          }}
                          className="min-h-[34px] rounded-lg border border-slate-200 px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          Cancelar
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1 text-[11px] text-slate-500">
                    {hasDeliveryAddress && (
                      <p className="text-slate-700">
                        <strong>Endereço:</strong> {savedAddress}
                      </p>
                    )}
                    {hasVolumeNote && (
                      <p className="text-slate-700">
                        <strong>Nos volumes:</strong> {savedVolumeNote}
                      </p>
                    )}
                    {(!hasDeliveryAddress || !hasVolumeNote) && (
                      <p>
                        Aguardando o cliente informar{' '}
                        {!hasDeliveryAddress && !hasVolumeNote
                          ? 'o endereço de entrega e o que escrever nos volumes.'
                          : !hasDeliveryAddress
                            ? 'o endereço de entrega.'
                            : 'a observação do que escrever nos volumes.'}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* QUADRO 3: Imagem / Comprovante de envio -> Fluxo por papel e endereço */}
        {!isCancelled && (
          <div
            className={`rounded-xl border p-2.5 transition ${
              isDispatchedOrDone
                ? 'border-emerald-300 bg-emerald-50/70'
                : canUploadShippingProof
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-slate-200 bg-slate-100/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    isDispatchedOrDone
                      ? 'bg-[#0E7A34] text-white'
                      : canUploadShippingProof
                        ? 'bg-[#0E7A34] text-white'
                        : 'bg-slate-400 text-white'
                  }`}
                >
                  {isDispatchedOrDone ? (
                    <Truck className="h-3 w-3" />
                  ) : canUploadShippingProof ? (
                    '3'
                  ) : (
                    <Lock className="h-2.5 w-2.5" />
                  )}
                </span>
                <span className="text-[11px] font-bold text-slate-900">
                  3. Comprovante de envio
                </span>
              </div>
              <span
                className={`text-[10px] font-bold ${
                  isDispatchedOrDone
                    ? 'text-[#0E7A34]'
                    : canUploadShippingProof
                      ? 'text-[#0E7A34]'
                      : 'text-slate-500'
                }`}
              >
                {isCompleted
                  ? 'Entregue'
                  : isFactoryOnly && hasPartnerFactory
                    ? hasFactoryShippingProof
                      ? order?.factoryDeliveryMode === 'customer_address'
                        ? 'Espelhado ao cliente'
                        : 'Enviado ao revendedor'
                      : canUploadFactoryProof
                        ? 'Liberado p/ envio'
                        : 'Bloqueado'
                    : isCustomerDispatchedOrDone
                      ? 'Enviado'
                      : isResellerOnlyPartnerOrder &&
                          order?.factoryDeliveryMode !== 'customer_address' &&
                          hasFactoryShippingProof
                        ? 'Falta envio ao cliente'
                        : canUploadShippingProof
                          ? 'Liberado p/ envio'
                          : isResellerOnlyPartnerOrder &&
                              order?.factoryDeliveryMode === 'customer_address'
                            ? 'Aguardando anunciante'
                            : 'Bloqueado'}
              </span>
            </div>

            {isResellerOnlyPartnerOrder &&
            order?.factoryDeliveryMode !== 'customer_address' ? (
              <div className="mt-2 space-y-2">
                {/* 3A: Comprovante do anunciante -> revendedor (restrito ao revendedor e anunciante) */}
                <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold text-slate-700">
                      1. Anunciante → Você (Revendedor)
                    </span>
                    <span
                      className={`text-[10px] font-bold ${
                        hasFactoryShippingProof ? 'text-[#0E7A34]' : 'text-amber-700'
                      }`}
                    >
                      {hasFactoryShippingProof ? 'Recebido do anunciante' : 'Aguardando anunciante'}
                    </span>
                  </div>
                  {hasFactoryShippingProof ? (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-medium text-slate-600">
                        Este comprovante é exclusivo entre o anunciante e você (não aparece para o cliente final).
                      </p>
                      {factoryReceiptNote && (
                        <p className="whitespace-pre-wrap break-words text-[11px] text-slate-700">
                          {factoryReceiptNote}
                        </p>
                      )}
                      {factoryReceiptUrl ? (
                        brokenReceiptUrls[factoryReceiptUrl] ? (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] text-amber-900">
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
                            onClick={() => setLightboxImageUrl(factoryReceiptUrl)}
                            className="group relative block w-full overflow-hidden rounded-lg border border-slate-200 bg-white"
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
                              className="max-h-36 w-full object-contain bg-white transition group-hover:opacity-95"
                              loading="lazy"
                            />
                            <span className="flex items-center justify-center border-t border-slate-100 bg-white px-2 py-1 text-[10px] font-semibold text-[#0D2B3E]">
                              Ampliar comprovante do anunciante
                            </span>
                          </button>
                        )
                      ) : (
                        <p className="text-[10px] text-slate-500">
                          Despacho registrado sem foto anexada.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-500">
                      Quando o anunciante despachar para o seu endereço, a foto do comprovante dele aparecerá aqui para você.
                    </p>
                  )}
                </div>

                {/* 3B: Comprovante do revendedor -> cliente final */}
                <div className="rounded-lg border border-emerald-200 bg-white p-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold text-[#0D2B3E]">
                      2. Seu Comprovante → Cliente Final
                    </span>
                    <span
                      className={`text-[10px] font-bold ${
                        isCustomerDispatchedOrDone
                          ? 'text-[#0E7A34]'
                          : canUploadCustomerProof
                            ? 'text-[#0E7A34]'
                            : 'text-slate-500'
                      }`}
                    >
                      {isCompleted
                        ? 'Entregue'
                        : isCustomerDispatchedOrDone
                          ? 'Enviado ao cliente'
                          : canUploadCustomerProof
                            ? 'Liberado p/ enviar'
                            : 'Bloqueado'}
                    </span>
                  </div>

                  {isCustomerDispatchedOrDone ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0E7A34]">
                        <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {isCompleted
                            ? 'Pedido entregue ao cliente final'
                            : 'Comprovante enviado ao cliente final'}
                        </span>
                      </div>
                      {customerReceiptNote && (
                        <p className="whitespace-pre-wrap break-words text-[11px] text-slate-700">
                          {customerReceiptNote}
                        </p>
                      )}
                      {customerReceiptUrl ? (
                        brokenReceiptUrls[customerReceiptUrl] ? (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] text-amber-900">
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
                            onClick={() => setLightboxImageUrl(customerReceiptUrl)}
                            className="group relative block w-full overflow-hidden rounded-lg border border-slate-200 bg-white"
                          >
                            <img
                              src={customerReceiptUrl}
                              alt="Comprovante enviado ao cliente final"
                              onError={() =>
                                setBrokenReceiptUrls((prev) => ({
                                  ...prev,
                                  [customerReceiptUrl]: true,
                                }))
                              }
                              className="max-h-36 w-full object-contain bg-white transition group-hover:opacity-95"
                              loading="lazy"
                            />
                            <span className="flex items-center justify-center border-t border-slate-100 bg-white px-2 py-1 text-[10px] font-semibold text-[#0D2B3E]">
                              Ampliar comprovante do cliente
                            </span>
                          </button>
                        )
                      ) : (
                        <p className="text-[10px] text-slate-500">
                          Comprovante registrado sem foto anexada.
                        </p>
                      )}
                    </div>
                  ) : !canUploadCustomerProof ? (
                    <div className="space-y-1 text-[10px] text-slate-600">
                      <p className="flex items-center gap-1 font-semibold text-slate-700">
                        <Lock className="h-3 w-3 shrink-0 text-amber-600" />
                        <span>
                          Para enviar o comprovante ao cliente, é necessário estoque confirmado, pagamento e endereço do cliente + volumes.
                        </span>
                      </p>
                    </div>
                  ) : order && onSubmitShippingReceipt ? (
                    <div className="space-y-2">
                      <p className="text-[10px] font-semibold text-[#0E7A34]">
                        Como você usou um endereço diferente do cliente, anexe aqui o comprovante de entrega destinado ao seu cliente final.
                      </p>
                      <input
                        type="text"
                        value={receiptNoteDraft}
                        onChange={(e) => setReceiptNoteDraft(e.target.value)}
                        maxLength={240}
                        placeholder="Código de rastreio ou observação para o cliente..."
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
                            alt="Prévia do comprovante ao cliente"
                            className="max-h-28 w-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => setReceiptPreviewUrl(null)}
                            className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                            aria-label="Remover imagem do comprovante"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={compressingReceipt}
                          onClick={() => receiptFileInputRef.current?.click()}
                          className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#0E7A34] bg-emerald-50/50 px-2.5 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-50"
                        >
                          {compressingReceipt ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Camera className="h-3.5 w-3.5" />
                          )}
                          {compressingReceipt
                            ? 'Preparando imagem...'
                            : 'Anexar comprovante para o cliente *'}
                        </button>
                      )}
                      {receiptError && (
                        <p className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">
                          {receiptError}
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={submittingReceipt || compressingReceipt || !receiptPreviewUrl}
                        onClick={() => void handleSaveShippingReceipt()}
                        className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                      >
                        {submittingReceipt ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Truck className="h-3.5 w-3.5" />
                        )}
                        {submittingReceipt
                          ? 'Enviando ao cliente...'
                          : 'Enviar comprovante ao cliente (Status: Enviado)'}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : isDispatchedOrDone ? (
              (() => {
                const activeReceiptNote =
                  isFactoryOnly && hasPartnerFactory ? factoryReceiptNote : customerReceiptNote;
                const activeReceiptUrl =
                  isFactoryOnly && hasPartnerFactory ? factoryReceiptUrl : customerReceiptUrl;
                return (
                  <div className="mt-2 space-y-2">
                    <div className="rounded-lg border border-emerald-200 bg-white p-2 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0E7A34]">
                        <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {isCompleted
                            ? 'Pedido entregue e finalizado'
                            : isFactoryOnly && hasPartnerFactory
                              ? order?.factoryDeliveryMode === 'customer_address'
                                ? 'Comprovante enviado ao cliente final (espelhado)'
                                : 'Comprovante enviado para o revendedor'
                              : isResellerOnlyPartnerOrder &&
                                  order?.factoryDeliveryMode === 'customer_address'
                                ? 'Comprovante do anunciante (Espelhado p/ o cliente final)'
                                : 'Status atualizado para Enviado'}
                        </span>
                      </div>
                      {activeReceiptNote && (
                        <p className="whitespace-pre-wrap break-words text-[11px] text-slate-700">
                          {activeReceiptNote}
                        </p>
                      )}
                      {activeReceiptUrl ? (
                        brokenReceiptUrls[activeReceiptUrl] ? (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] text-amber-900">
                            Não foi possível carregar a foto do comprovante.{' '}
                            <button
                              type="button"
                              onClick={() =>
                                setBrokenReceiptUrls((prev) => ({
                                  ...prev,
                                  [activeReceiptUrl]: false,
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
                            onClick={() => setLightboxImageUrl(activeReceiptUrl)}
                            className="group relative block w-full overflow-hidden rounded-lg border border-slate-200 bg-white"
                          >
                            <img
                              src={activeReceiptUrl}
                              alt="Imagem do comprovante de envio"
                              onError={() =>
                                setBrokenReceiptUrls((prev) => ({
                                  ...prev,
                                  [activeReceiptUrl]: true,
                                }))
                              }
                              className="max-h-40 w-full object-contain bg-white transition group-hover:opacity-95"
                              loading="lazy"
                            />
                            <span className="flex items-center justify-center border-t border-slate-100 bg-white px-2 py-1 text-[10px] font-semibold text-[#0D2B3E]">
                              Ampliar comprovante
                            </span>
                          </button>
                        )
                      ) : (
                        <p className="text-[10px] text-slate-500">
                          Comprovante registrado sem foto anexada.
                        </p>
                      )}
                    </div>

                    {order &&
                      isCustomerDispatchedOrDone &&
                      !isCompleted &&
                      isBuyer &&
                      existingReviewStars && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] leading-snug text-amber-900">
                          Você já avaliou com <strong>{existingReviewStars} ★</strong>, mas este pedido ainda aparece como <strong>Em trânsito</strong> porque falta tocar em <strong>Confirmar recebimento</strong> abaixo.
                        </div>
                      )}

                    {order &&
                      isCustomerDispatchedOrDone &&
                      !isCompleted &&
                      isBuyer &&
                      onConfirmDelivered && (
                        <>
                          <button
                            type="button"
                            disabled={confirmingDelivery}
                            onClick={async () => {
                              setConfirmingDelivery(true);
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
                          {confirmDeliveryError && (
                            <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] font-semibold text-rose-700">
                              {confirmDeliveryError}
                            </p>
                          )}
                        </>
                      )}

                    {order && isBuyer && isCustomerDispatchedOrDone && !isCompleted && (
                      <p className="text-[10px] leading-snug text-slate-500">
                        O pedido segue em &ldquo;Em trânsito&rdquo; até você confirmar o recebimento acima (ou será finalizado automaticamente após 20 dias do envio).
                      </p>
                    )}

                    {order &&
                      isBuyer &&
                      (isCompleted || isCustomerDispatchedOrDone) &&
                      (existingReviewStars ? (
                        <div className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/90 px-3 text-[11px] font-bold text-amber-900">
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                          <span>Avaliado com {existingReviewStars} ★</span>
                        </div>
                      ) : (
                        onRateOrder && (
                          <button
                            type="button"
                            onClick={() => onRateOrder(order)}
                            className={`inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-center text-[11px] font-bold leading-tight transition ${
                              isCompleted
                                ? 'bg-amber-500 text-white shadow-xs hover:bg-amber-600'
                                : 'border border-amber-300 bg-white text-amber-800 hover:bg-amber-50'
                            }`}
                          >
                            <Star
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isCompleted ? 'fill-current' : ''
                              }`}
                            />
                            <span>O quanto está satisfeito com o atendimento?</span>
                          </button>
                        )
                      ))}
                  </div>
                );
              })()
            ) : !canUploadShippingProof ? (
              isResellerOnlyPartnerOrder && order?.factoryDeliveryMode === 'customer_address' ? (
                <p className="mt-1.5 text-[11px] text-slate-600">
                  Você escolheu envio direto do anunciante para o cliente final. Quando o anunciante anexar a foto do comprovante, ela será espelhada automaticamente aqui e para o seu cliente.
                </p>
              ) : isBuyer && hasPartnerFactory && effectiveRequiredAddressReady && effectiveRequiredVolumeReady ? (
                <p className="mt-1.5 text-[11px] text-slate-600">
                  Pagamento e endereço confirmados! Aguardando o comprovante de envio para atualizar o status para <strong>Enviado</strong>.
                </p>
              ) : (
                <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2 space-y-1">
                  <p className="flex items-center gap-1 text-[10px] font-bold text-slate-700">
                    <Lock className="h-3 w-3 shrink-0 text-amber-600" />
                    <span>Imagem de envio bloqueada até concluir:</span>
                  </p>
                  <ul className="space-y-0.5 pl-0.5 text-[10px]">
                    <li
                      className={`flex items-center gap-1.5 ${
                        stockConfirmed ? 'text-[#0E7A34] font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {stockConfirmed ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Lock className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                      )}
                      <span>Confirmação de disponibilidade em estoque</span>
                    </li>
                    <li
                      className={`flex items-center gap-1.5 ${
                        paid ? 'text-[#0E7A34] font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {paid ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Lock className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                      )}
                      <span>Pagamento confirmado</span>
                    </li>
                    <li
                      className={`flex items-center gap-1.5 ${
                        effectiveRequiredAddressReady ? 'text-[#0E7A34] font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {effectiveRequiredAddressReady ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Lock className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                      )}
                      <span>
                        {useFactoryRouting
                          ? 'Endereço para despacho definido pelo revendedor'
                          : 'Endereço de entrega informado'}
                      </span>
                    </li>
                    <li
                      className={`flex items-center gap-1.5 ${
                        effectiveRequiredVolumeReady ? 'text-[#0E7A34] font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {effectiveRequiredVolumeReady ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Lock className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                      )}
                      <span>Observação do que escrever nos volumes</span>
                    </li>
                  </ul>
                </div>
              )
            ) : order && isShipperRole && onSubmitShippingReceipt ? (
              <div className="mt-2 space-y-2 rounded-lg border border-emerald-200 bg-white p-2">
                <p className="text-[10px] font-semibold text-[#0E7A34]">
                  {isFactoryOnly && hasPartnerFactory
                    ? order.factoryDeliveryMode === 'customer_address'
                      ? 'Envio direto ao cliente: anexe a foto do comprovante (será espelhada para o revendedor e o cliente final).'
                      : 'Envio para o revendedor: anexe a foto do comprovante destinado ao revendedor.'
                    : 'Todas as etapas concluídas! Anexe a imagem/comprovante de envio para mudar o status para Enviado.'}
                </p>
                <input
                  type="text"
                  value={receiptNoteDraft}
                  onChange={(e) => setReceiptNoteDraft(e.target.value)}
                  maxLength={240}
                  placeholder="Código de rastreio, transportadora ou observação (opcional)..."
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
                      alt="Prévia do comprovante de envio"
                      className="max-h-28 w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setReceiptPreviewUrl(null)}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                      aria-label="Remover imagem do comprovante"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={compressingReceipt}
                    onClick={() => receiptFileInputRef.current?.click()}
                    className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#0E7A34] bg-emerald-50/50 px-2.5 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-50"
                  >
                    {compressingReceipt ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                    {compressingReceipt
                      ? 'Preparando imagem...'
                      : 'Anexar imagem/comprovante de envio *'}
                  </button>
                )}

                {receiptError && (
                  <p className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">
                    {receiptError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={submittingReceipt || compressingReceipt || !receiptPreviewUrl}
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
                    : isFactoryOnly &&
                        hasPartnerFactory &&
                        order.factoryDeliveryMode !== 'customer_address'
                      ? 'Enviar comprovante ao revendedor'
                      : 'Enviar comprovante (Status: Enviado)'}
                </button>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-600">
                Tudo pronto! Aguardando o envio da imagem/comprovante de envio para atualizar o status para <strong>Enviado</strong>.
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
      </>
      )}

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
            alt="Comprovante de envio"
            className="max-h-[85dvh] max-w-full rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
