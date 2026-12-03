import { auth } from './firebase';
import type {
  AsaasSplitEntry,
  OrderSplitBreakdown,
  SplitPaymentMethod,
} from '../types/zapei';

export interface CreateAsaasChargeResult {
  ok: boolean;
  mode: 'live' | 'preview';
  asaasConfigured: boolean;
  chargeId: string;
  status: string;
  mappedPaymentStatus?: 'Aguardando' | 'Parcial' | 'Quitado' | 'Em Atraso';
  invoiceUrl?: string;
  pixQrCode?: string;
  pixCopyPaste?: string;
  message?: string;
  missingWallets?: Array<{ role: 'manufacturer' | 'reseller'; uid: string; label: string }>;
  splitBreakdown: OrderSplitBreakdown;
  splitRecipients: AsaasSplitEntry[];
  asaasPayload: {
    billingType: 'PIX' | 'CREDIT_CARD';
    value: number;
    dueDate: string;
    description: string;
    externalReference: string;
    installmentCount?: number;
    totalValue?: number;
    split: Array<{ walletId: string; fixedValue: number }>;
  };
}

export interface AsaasOrderStatusResult {
  ok: boolean;
  found: boolean;
  orderId: string;
  chargeId?: string;
  asaasStatus?: string;
  mappedPaymentStatus?: 'Aguardando' | 'Parcial' | 'Quitado' | 'Em Atraso';
  invoiceUrl?: string;
  pixCopyPaste?: string;
  pixQrCode?: string;
  splitBreakdown?: OrderSplitBreakdown;
  splitRecipients?: AsaasSplitEntry[];
  lastWebhookEvent?: string;
  confirmedAtMs?: number;
}

export class AsaasChargeError extends Error {
  errorCode?: string;
  splitDisabled?: boolean;
  alreadyPaid?: boolean;
  chargeId?: string;
  asaasStatus?: string;
  missingWallets?: Array<{ role: 'manufacturer' | 'reseller'; uid: string; label: string }>;

  constructor(
    message: string,
    options?: {
      errorCode?: string;
      splitDisabled?: boolean;
      alreadyPaid?: boolean;
      chargeId?: string;
      asaasStatus?: string;
      missingWallets?: Array<{ role: 'manufacturer' | 'reseller'; uid: string; label: string }>;
    }
  ) {
    super(message);
    this.name = 'AsaasChargeError';
    this.errorCode = options?.errorCode;
    this.splitDisabled = options?.splitDisabled;
    this.alreadyPaid = options?.alreadyPaid;
    this.chargeId = options?.chargeId;
    this.asaasStatus = options?.asaasStatus;
    this.missingWallets = options?.missingWallets;
  }
}

export function isRealPixCopyPastePayload(value?: string | null): boolean {
  const trimmed = (value || '').trim();
  if (!trimmed) return false;
  if (/^(PIX-PEDIDO|ASAAS-SPLIT-PREVIEW):/i.test(trimmed)) return false;
  // Real Brazilian EMV Pix Copia e Cola payloads start with "000201" and are >= 32 chars
  return trimmed.startsWith('000201') && trimmed.length >= 32;
}

export function normalizePixQrImageSrc(value?: string | null): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)) {
    return trimmed;
  }
  // Raw base64 encodedImage returned by Asaas /pixQrCode
  if (/^[A-Za-z0-9+/=\s]{64,}$/.test(trimmed)) {
    return `data:image/png;base64,${trimmed.replace(/\s+/g, '')}`;
  }
  return '';
}

export function isAsaasSplitDisabledMessage(
  message?: string,
  errorCode?: string
): boolean {
  if (errorCode === 'ASAAS_SPLIT_DISABLED') return true;
  const text = (message || '').toLowerCase();
  if (!text.includes('split')) return false;
  return /(desabilitad|habilitar\s+split|seguran[cç]a|token\s*app|disabled|não\s+habilitad|nao\s+habilitad)/i.test(
    text
  );
}

export async function createAsaasSplitCharge(params: {
  orderId: string;
  paymentMethod: SplitPaymentMethod;
  installments?: number;
  customerInfo?: {
    name?: string;
    email?: string;
    cpfCnpj?: string;
    phone?: string;
  };
}): Promise<CreateAsaasChargeResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Faça login antes de gerar uma cobrança Asaas.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch('/api/payments/asaas/create-charge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<CreateAsaasChargeResult> & {
    error?: string;
    errorCode?: string;
    splitDisabled?: boolean;
    alreadyPaid?: boolean;
    asaasStatus?: string;
  };
  if (!res.ok) {
    const message = data.error || `Falha ao gerar cobrança Asaas (${res.status}).`;
    const splitDisabled = Boolean(
      data.splitDisabled || isAsaasSplitDisabledMessage(message, data.errorCode)
    );
    const alreadyPaid = Boolean(
      data.alreadyPaid || data.errorCode === 'ASAAS_ORDER_ALREADY_PAID'
    );
    throw new AsaasChargeError(message, {
      errorCode: alreadyPaid
        ? 'ASAAS_ORDER_ALREADY_PAID'
        : splitDisabled
          ? 'ASAAS_SPLIT_DISABLED'
          : data.errorCode,
      splitDisabled,
      alreadyPaid,
      chargeId: data.chargeId,
      asaasStatus: data.asaasStatus,
      missingWallets: data.missingWallets,
    });
  }
  return data as CreateAsaasChargeResult;
}

export async function fetchAsaasOrderStatus(
  orderId: string
): Promise<AsaasOrderStatusResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/payments/asaas/status/${encodeURIComponent(orderId)}`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AsaasOrderStatusResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Falha ao consultar status Asaas (${res.status}).`);
  }
  return data as AsaasOrderStatusResult;
}

export type OrderCancelReason =
  | 'buyer_cancelled'
  | 'reseller_cancelled'
  | 'factory_cancelled'
  | 'expired_2h';

export interface CancelOrderResult {
  ok: boolean;
  alreadyCancelled?: boolean;
  pendingRulesSync?: boolean;
  orderId: string;
  asaasCancelled?: boolean;
  stockRestored?: boolean;
  cancelReason?: string;
  cancelledAtMs?: number;
  asaasChargeStatus?: string;
  restoredItems?: Array<{
    productId: string;
    productName: string;
    boxesRestored: number;
    newStockBoxes: number;
  }>;
}

export interface CancelledOrderOverride {
  orderId: string;
  orderCode?: string;
  status: 'cancelled';
  stockRestored: boolean;
  cancelledAtMs?: number;
  cancelReason?: string;
  asaasChargeStatus?: string;
}

export async function fetchCancelledOrderOverrides(): Promise<CancelledOrderOverride[]> {
  const user = auth.currentUser;
  if (!user) return [];
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/orders/cancelled-overrides', {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as {
      overrides?: CancelledOrderOverride[];
    };
    return Array.isArray(data.overrides) ? data.overrides : [];
  } catch {
    return [];
  }
}

export interface PaidOrderOverride {
  orderId: string;
  orderCode?: string;
  chargeId?: string;
  asaasStatus: string;
  mappedPaymentStatus: 'Quitado';
  confirmedAtMs?: number;
}

export async function fetchPaidOrderOverrides(): Promise<PaidOrderOverride[]> {
  const user = auth.currentUser;
  if (!user) return [];
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/orders/paid-overrides', {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as {
      overrides?: PaidOrderOverride[];
    };
    return Array.isArray(data.overrides) ? data.overrides : [];
  } catch {
    return [];
  }
}

export interface DeliveryOrderOverride {
  orderId: string;
  orderCode?: string;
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
  mirroredToCustomer?: boolean;
  pendingRulesSync?: boolean;
}

export interface ResellerShippingProfile {
  uid?: string;
  address: string;
  volumeNote: string;
  defaultMode: 'reseller_address' | 'customer_address';
  updatedAtMs?: number;
}

export async function submitOrderDeliveryDetails(
  orderId: string,
  payload: { deliveryAddress: string; volumeMarkingNote: string }
): Promise<DeliveryOrderOverride> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login novamente para salvar o endereço.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/delivery-details`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DeliveryOrderOverride> & {
    error?: string;
  };
  if (!res.ok || !data.deliveryAddress) {
    throw new Error(data.error || `Falha ao salvar endereço (${res.status}).`);
  }
  return {
    orderId: data.orderId || orderId,
    orderCode: data.orderCode,
    deliveryAddress: data.deliveryAddress,
    volumeMarkingNote: data.volumeMarkingNote || payload.volumeMarkingNote.trim(),
    deliveryAddressSubmittedAtMs: data.deliveryAddressSubmittedAtMs || Date.now(),
    factoryDeliveryMode: data.factoryDeliveryMode,
    factoryDeliveryAddress: data.factoryDeliveryAddress,
    factoryVolumeMarkingNote: data.factoryVolumeMarkingNote,
    factoryDeliverySubmittedAtMs: data.factoryDeliverySubmittedAtMs,
    pendingRulesSync: data.pendingRulesSync,
  };
}

export async function submitOrderFactoryDeliveryDetails(
  orderId: string,
  payload: {
    mode: 'reseller_address' | 'customer_address';
    factoryDeliveryAddress?: string;
    factoryVolumeMarkingNote?: string;
    saveAsResellerDefault?: boolean;
  }
): Promise<DeliveryOrderOverride> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login novamente.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/factory-delivery-details`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DeliveryOrderOverride> & {
    error?: string;
  };
  if (!res.ok || !data.factoryDeliveryAddress) {
    throw new Error(data.error || `Falha ao enviar endereço para o anunciante (${res.status}).`);
  }
  return {
    orderId: data.orderId || orderId,
    orderCode: data.orderCode,
    factoryDeliveryMode: data.factoryDeliveryMode || payload.mode,
    factoryDeliveryAddress: data.factoryDeliveryAddress,
    factoryVolumeMarkingNote: data.factoryVolumeMarkingNote,
    factoryDeliverySubmittedAtMs: data.factoryDeliverySubmittedAtMs || Date.now(),
    pendingRulesSync: data.pendingRulesSync,
  };
}

export async function submitOrderShippingProof(
  orderId: string,
  payload: {
    leg?: 'factory' | 'customer';
    receiptNote: string;
    receiptUrl: string;
  }
): Promise<DeliveryOrderOverride> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login novamente.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/shipping-proof`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DeliveryOrderOverride> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Falha ao registrar comprovante de envio (${res.status}).`);
  }
  return {
    orderId: data.orderId || orderId,
    orderCode: data.orderCode,
    factoryShippingReceiptNote: data.factoryShippingReceiptNote,
    factoryShippingReceiptUrl: data.factoryShippingReceiptUrl,
    factoryShippingDispatchedAtMs: data.factoryShippingDispatchedAtMs,
    shippingReceiptNote: data.shippingReceiptNote,
    shippingReceiptUrl: data.shippingReceiptUrl,
    shippingDispatchedAtMs: data.shippingDispatchedAtMs,
    customerDispatched: data.customerDispatched,
    mirroredToCustomer: data.mirroredToCustomer,
    pendingRulesSync: data.pendingRulesSync,
  };
}

export async function confirmOrderDeliveryOnServer(
  orderId: string,
  payload?: {
    actorName?: string;
    subOrderIds?: string[];
    autoCompletedAfter20Days?: boolean;
  }
): Promise<DeliveryOrderOverride> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login novamente.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/confirm-delivery`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload || {}),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<DeliveryOrderOverride> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Falha ao confirmar recebimento (${res.status}).`);
  }
  return {
    orderId: data.orderId || orderId,
    orderCode: data.orderCode,
    customerDispatched: true,
    customerCompleted: true,
    completedAtMs: data.completedAtMs || Date.now(),
    completedByUid: data.completedByUid,
    resellerShareReleaseStatus: data.resellerShareReleaseStatus,
    resellerShareReleasedAtMs: data.resellerShareReleasedAtMs,
    resellerShareReleasedByUid: data.resellerShareReleasedByUid,
    pendingRulesSync: data.pendingRulesSync,
  };
}

export async function fetchDeliveryOrderOverrides(): Promise<DeliveryOrderOverride[]> {
  const user = auth.currentUser;
  if (!user) return [];
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/orders/delivery-overrides', {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as {
      overrides?: DeliveryOrderOverride[];
    };
    return Array.isArray(data.overrides) ? data.overrides : [];
  } catch {
    return [];
  }
}

export async function fetchResellerShippingProfile(): Promise<ResellerShippingProfile | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/reseller/shipping-profile', {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      shippingProfile?: ResellerShippingProfile | null;
    };
    return data.shippingProfile || null;
  } catch {
    return null;
  }
}

export async function saveResellerShippingProfile(
  payload: ResellerShippingProfile
): Promise<ResellerShippingProfile> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login novamente.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch('/api/reseller/shipping-profile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    shippingProfile?: ResellerShippingProfile;
    error?: string;
  };
  if (!res.ok || !data.shippingProfile) {
    throw new Error(data.error || `Falha ao salvar endereço do revendedor (${res.status}).`);
  }
  return data.shippingProfile;
}

export async function cancelOrderAndReleaseStock(
  orderId: string,
  reason: OrderCancelReason
): Promise<CancelOrderResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login para cancelar o pedido.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ reason }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<CancelOrderResult> & {
    error?: string;
    alreadyPaid?: boolean;
    chargeId?: string;
    asaasStatus?: string;
    errorCode?: string;
  };
  if (!res.ok) {
    const err = new Error(
      data.error || `Falha ao cancelar pedido (${res.status}).`
    ) as Error & {
      status?: number;
      alreadyPaid?: boolean;
      chargeId?: string;
      asaasStatus?: string;
      errorCode?: string;
    };
    err.status = res.status;
    err.alreadyPaid = Boolean(data.alreadyPaid);
    err.chargeId = data.chargeId;
    err.asaasStatus = data.asaasStatus;
    err.errorCode = data.errorCode;
    throw err;
  }
  return data as CancelOrderResult;
}

export const ORDER_RESERVATION_DURATION_MS = 2 * 60 * 60 * 1000;

export function isAsaasChargePaid(rawStatus?: string): boolean {
  const normalized = (rawStatus || '').trim().toUpperCase();
  return (
    normalized === 'CONFIRMED' ||
    normalized === 'RECEIVED' ||
    normalized === 'RECEIVED_IN_CASH' ||
    normalized === 'PAYMENT_CONFIRMED' ||
    normalized === 'PAYMENT_RECEIVED' ||
    normalized === 'PAYMENT_ANTICIPATED' ||
    normalized === 'QUITADO' ||
    normalized === 'PAID'
  );
}

export function isOrderPaid(
  order: {
    asaasChargeStatus?: string;
    status?: string;
    resellerShareReleaseStatus?: string;
    shippingReceiptUrl?: string;
    factoryShippingReceiptUrl?: string;
    subOrders?: Array<{ status?: string; receiptUrl?: string; shippingReceiptUrl?: string }>;
  },
  payments?: Array<{ orderId: string; status: string; asaasChargeStatus?: string }>
): boolean {
  if (isAsaasChargePaid(order.asaasChargeStatus)) return true;
  if (
    order.status === 'logistics_sent' ||
    order.status === 'dispatched' ||
    order.status === 'completed'
  ) {
    return true;
  }
  if (
    order.resellerShareReleaseStatus === 'held' ||
    order.resellerShareReleaseStatus === 'released_on_receipt' ||
    order.resellerShareReleaseStatus === 'released_on_delivery'
  ) {
    return true;
  }
  if (
    Boolean(order.shippingReceiptUrl?.trim()) ||
    Boolean(order.factoryShippingReceiptUrl?.trim()) ||
    Boolean(
      order.subOrders?.some(
        (s) =>
          s.status === 'logistics_sent' ||
          s.status === 'dispatched' ||
          s.status === 'completed' ||
          Boolean(s.receiptUrl?.trim()) ||
          Boolean(s.shippingReceiptUrl?.trim())
      )
    )
  ) {
    return true;
  }
  if (payments && payments.length > 0) {
    return payments.some(
      (p) =>
        p.status === 'Quitado' ||
        isAsaasChargePaid(p.asaasChargeStatus)
    );
  }
  return false;
}

export function isOrderStockConfirmedStatus(
  order?: {
    status?: string;
    asaasChargeStatus?: string;
    resellerShareReleaseStatus?: string;
    shippingReceiptUrl?: string;
    factoryShippingReceiptUrl?: string;
    subOrders?: Array<{ status?: string; receiptUrl?: string; shippingReceiptUrl?: string }>;
  } | null,
  payments?: Array<{ orderId: string; status: string; asaasChargeStatus?: string }>
): boolean {
  if (!order || order.status === 'cancelled') return false;
  if (order.status !== 'pending_inquiry' && order.status !== 'checking_stock') {
    return true;
  }
  if (isOrderPaid(order, payments)) return true;
  if (
    Array.isArray(order.subOrders) &&
    order.subOrders.length > 0 &&
    order.subOrders.every(
      (s) =>
        s.status !== 'pending_inquiry' &&
        s.status !== 'checking_stock' &&
        s.status !== 'cancelled'
    )
  ) {
    return true;
  }
  return false;
}

export function canCancelUnpaidOrder(
  order: {
    id: string;
    status: string;
    asaasChargeStatus?: string;
    resellerShareReleaseStatus?: string;
    shippingReceiptUrl?: string;
    factoryShippingReceiptUrl?: string;
    subOrders?: Array<{ status?: string; receiptUrl?: string; shippingReceiptUrl?: string }>;
  },
  orderPayments?: Array<{ orderId: string; status: string; asaasChargeStatus?: string }>
): boolean {
  if (
    order.status === 'cancelled' ||
    order.status === 'logistics_sent' ||
    order.status === 'dispatched' ||
    order.status === 'completed'
  ) {
    return false;
  }
  return !isOrderPaid(order, orderPayments);
}

export function getOrderReservationDeadlineMs(order: {
  createdAtMs?: number;
  reservationExpiresAtMs?: number;
}): number | null {
  if (typeof order.reservationExpiresAtMs === 'number' && order.reservationExpiresAtMs > 0) {
    return order.reservationExpiresAtMs;
  }
  if (typeof order.createdAtMs === 'number' && order.createdAtMs > 0) {
    return order.createdAtMs + ORDER_RESERVATION_DURATION_MS;
  }
  return null;
}

export function formatReservationRemaining(
  deadlineMs: number | null,
  nowMs = Date.now()
): { expired: boolean; label: string } {
  if (!deadlineMs) {
    return { expired: false, label: 'Reserva válida por 2h' };
  }
  const diff = deadlineMs - nowMs;
  if (diff <= 0) {
    return { expired: true, label: 'Reserva de 2h expirada — liberando estoque' };
  }
  const totalMinutes = Math.max(1, Math.ceil(diff / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return {
      expired: false,
      label: `${hours}h ${mins.toString().padStart(2, '0')}m restantes`,
    };
  }
  return {
    expired: false,
    label: `${mins} min restantes`,
  };
}

export interface FormattedAsaasStatus {
  label: string;
  shortLabel: string;
  tone: 'pending' | 'confirmed' | 'partial' | 'overdue';
}

export function formatAsaasStatusLabel(rawStatus?: string): FormattedAsaasStatus {
  const normalized = (rawStatus || '').trim().toUpperCase();

  if (isAsaasChargePaid(normalized)) {
    return {
      label: 'Pago · Pagamento Confirmado',
      shortLabel: 'Pago',
      tone: 'confirmed',
    };
  }

  if (normalized === 'CANCELLED_EXPIRED') {
    return {
      label: 'Cancelado (Reserva 2h Expirada)',
      shortLabel: 'Expirado',
      tone: 'overdue',
    };
  }

  if (
    normalized === 'DELETED' ||
    normalized === 'CANCELLED' ||
    normalized === 'CANCELADO'
  ) {
    return {
      label: 'Cancelado',
      shortLabel: 'Cancelado',
      tone: 'overdue',
    };
  }

  if (normalized === 'OVERDUE' || normalized === 'PAYMENT_OVERDUE' || normalized === 'EM ATRASO') {
    return {
      label: 'Em Atraso',
      shortLabel: 'Em Atraso',
      tone: 'overdue',
    };
  }

  if (
    normalized === 'PARTIALLY_REFUNDED' ||
    normalized === 'PAYMENT_PARTIALLY_REFUNDED' ||
    normalized === 'PARCIAL'
  ) {
    return {
      label: 'Parcial',
      shortLabel: 'Parcial',
      tone: 'partial',
    };
  }

  if (normalized === 'PENDING_GATEWAY_KEY') {
    return {
      label: 'Aguardando (Prévia)',
      shortLabel: 'Aguardando',
      tone: 'pending',
    };
  }

  return {
    label: 'Aguardando Pagamento',
    shortLabel: 'Aguardando',
    tone: 'pending',
  };
}

export interface SubscriptionChargeData {
  chargeId: string;
  paymentMethod: 'pix' | 'credit_card';
  amount: number;
  mode: 'live' | 'preview';
  asaasConfigured: boolean;
  status: string;
  paidVerified: boolean;
  appliedToPlan: boolean;
  appliedEndsAtMs?: number;
  appliedAtMs?: number;
  invoiceUrl?: string;
  pixCopyPaste?: string;
  pixQrCode?: string;
  dueDate: string;
  expectedNextEndsAtMs: number;
  createdAtMs: number;
  confirmedAtMs?: number;
  reused?: boolean;
  message?: string;
}

export interface SubscriptionVerifyResult {
  ok: boolean;
  confirmed: boolean;
  alreadyApplied?: boolean;
  mode?: 'live' | 'preview';
  chargeId: string;
  asaasStatus?: string;
  subscriptionStatus?: 'active';
  subscriptionEndsAt?: number;
  lastPlanPaymentAt?: number;
  message?: string;
}

export async function fetchPendingSubscriptionCharge(): Promise<SubscriptionChargeData | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/subscriptions/asaas/pending', {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      found?: boolean;
      charge?: SubscriptionChargeData;
    };
    return data.found && data.charge ? data.charge : null;
  } catch {
    return null;
  }
}

export async function createSubscriptionAsaasCharge(params: {
  paymentMethod: 'pix' | 'credit_card';
  forceNew?: boolean;
  customerInfo?: {
    name?: string;
    cpfCnpj?: string;
    email?: string;
    phone?: string;
  };
}): Promise<SubscriptionChargeData> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Faça login antes de iniciar o pagamento da assinatura.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch('/api/subscriptions/asaas/create-charge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SubscriptionChargeData> & {
    error?: string;
  };
  if (!res.ok || !data.chargeId) {
    throw new Error(
      data.error || `Falha ao gerar cobrança da assinatura (${res.status}).`
    );
  }
  return data as SubscriptionChargeData;
}

export async function verifySubscriptionAsaasPayment(
  chargeId: string
): Promise<SubscriptionVerifyResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sessão inválida. Faça login novamente.');
  }
  const idToken = await user.getIdToken();
  const res = await fetch('/api/subscriptions/asaas/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ chargeId }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SubscriptionVerifyResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(
      data.error || `Falha ao verificar confirmação do pagamento (${res.status}).`
    );
  }
  return data as SubscriptionVerifyResult;
}

export const CANCELLED_ORDER_RETENTION_MS = 24 * 60 * 60 * 1000;

export function isCancelledOrderExpired24h(
  order?: {
    status?: string;
    cancelledAtMs?: number;
    createdAtMs?: number;
    asaasChargeStatus?: string;
    resellerShareReleaseStatus?: string;
    shippingReceiptUrl?: string;
    factoryShippingReceiptUrl?: string;
  } | null,
  nowMs: number = Date.now()
): boolean {
  if (!order || order.status !== 'cancelled') return false;
  if (isOrderPaid(order)) return false;
  const refMs =
    typeof order.cancelledAtMs === 'number' && order.cancelledAtMs > 0
      ? order.cancelledAtMs
      : typeof order.createdAtMs === 'number' && order.createdAtMs > 0
        ? order.createdAtMs
        : 0;
  if (refMs <= 0) return false;
  return nowMs - refMs >= CANCELLED_ORDER_RETENTION_MS;
}

export async function purgeCancelledOrderOnServer(orderId: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !orderId) return false;
  try {
    const idToken = await user.getIdToken();
    const res = await fetch(
      `/api/orders/${encodeURIComponent(orderId)}/purge-cancelled`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}
