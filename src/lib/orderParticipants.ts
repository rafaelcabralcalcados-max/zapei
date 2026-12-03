import type { MixedOrder } from '../types/zapei';
import { isOrderPaid } from './asaasService';

export interface OrderParticipantAction {
  uid: string;
  name: string;
  role: 'buyer' | 'reseller' | 'manufacturer';
  roleLabel: 'Comprador' | 'Revendedor' | 'Anunciante';
}

export interface OrderChatPrefillPayload {
  text: string;
  basePrefix: string;
  orderCode: string;
  participantLabel: string;
  quickReasons: string[];
}

export const ORDER_CHAT_QUICK_REASONS: string[] = [
  'Acompanhamento do pedido',
  'Pagamento e valores',
  'Comprovante e envio da mercadoria',
  'Atraso ou problema na entrega',
  'Divergência ou ocorrência no pedido',
];

function getPtBrTimeGreeting(date: Date = new Date()): 'Bom dia' | 'Boa tarde' | 'Boa noite' {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function formatOrderTotalBRL(order: MixedOrder): string {
  const amount =
    typeof order.buyerChargedTotal === 'number' && Number.isFinite(order.buyerChargedTotal)
      ? order.buyerChargedTotal
      : order.buyerFinalTotal;
  return (Number.isFinite(amount) ? amount : 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function resolveOrderStatusSummary(order: MixedOrder): {
  statusLabel: string;
  defaultReason: string;
} {
  const paid = isOrderPaid(order);
  const hasShippingReceipt = Boolean(
    order.shippingReceiptUrl ||
      order.factoryShippingReceiptUrl ||
      order.subOrders.some((s) => s.status === 'dispatched' || s.status === 'completed')
  );

  if (order.status === 'cancelled') {
    return {
      statusLabel: 'Cancelado',
      defaultReason: 'Esclarecimento sobre o cancelamento do pedido',
    };
  }
  if (order.status === 'completed') {
    return {
      statusLabel: paid ? 'Pago · Entregue' : 'Entregue',
      defaultReason: 'Confirmação e acompanhamento do pedido entregue',
    };
  }
  if (order.status === 'dispatched' || hasShippingReceipt) {
    return {
      statusLabel: paid ? 'Pago · Em trânsito' : 'Em trânsito',
      defaultReason: 'Comprovante e envio da mercadoria',
    };
  }
  if (paid || order.status === 'logistics_sent') {
    return {
      statusLabel: paid ? 'Pago · Em preparação' : 'Logística enviada',
      defaultReason: 'Acompanhamento do pedido',
    };
  }
  if (order.status === 'confirmed' || order.status === 'partial_confirmed') {
    return {
      statusLabel: 'Estoque confirmado · Aguardando pagamento',
      defaultReason: 'Pagamento e valores',
    };
  }
  return {
    statusLabel: 'Aguardando confirmação',
    defaultReason: 'Acompanhamento do pedido',
  };
}

/**
 * Builds a ready-to-send greeting message mentioning the order code, current status,
 * value, and contact reason when opening a direct chat from an order card or modal.
 */
export function buildOrderChatGreetingPrefill(params: {
  order: MixedOrder;
  participant: OrderParticipantAction;
  isSupportAdmin?: boolean;
  customReason?: string;
}): OrderChatPrefillPayload {
  const { order, participant, isSupportAdmin = false } = params;
  const greeting = getPtBrTimeGreeting();
  const cleanName = (participant.name || '').trim() || participant.roleLabel;
  const { statusLabel, defaultReason } = resolveOrderStatusSummary(order);
  const totalLabel = formatOrderTotalBRL(order);
  const selectedReason = (params.customReason || '').trim() || defaultReason;

  const introLead = isSupportAdmin
    ? `${greeting}, ${cleanName}! Tudo bem? Aqui é o Suporte ChatFi falando referente ao pedido ${order.orderCode} (${statusLabel} · ${totalLabel}).`
    : `${greeting}, ${cleanName}! Tudo bem? Entro em contato referente ao pedido ${order.orderCode} (${statusLabel} · ${totalLabel}).`;

  const basePrefix = `${introLead} Motivo do contato: `;
  const quickReasons = Array.from(new Set([defaultReason, ...ORDER_CHAT_QUICK_REASONS]));

  return {
    basePrefix,
    text: `${basePrefix}${selectedReason}.`,
    orderCode: order.orderCode,
    participantLabel: `${participant.roleLabel}: ${cleanName}`,
    quickReasons,
  };
}

/**
 * Extracts the distinct commercial participants present in an order:
 * - Direct advertiser/manufacturer sale (resellerId === factoryId): Comprador + Anunciante
 * - Mirrored partner reseller sale (factoryId !== resellerId): Comprador + Revendedor + Anunciante(s)
 */
export function extractOrderParticipants(order: MixedOrder): OrderParticipantAction[] {
  const list: OrderParticipantAction[] = [];
  const seenUids = new Set<string>();

  const pushUnique = (item: OrderParticipantAction) => {
    const cleanUid = (item.uid || '').trim();
    if (!cleanUid || seenUids.has(cleanUid)) return;
    seenUids.add(cleanUid);
    list.push({
      ...item,
      uid: cleanUid,
      name: (item.name || '').trim() || item.roleLabel,
    });
  };

  if (order.buyerId) {
    pushUnique({
      uid: order.buyerId,
      name: order.buyerName || 'Comprador',
      role: 'buyer',
      roleLabel: 'Comprador',
    });
  }

  const partnerFactories = new Map<string, string>();
  for (const sub of order.subOrders) {
    const fid = (sub.factoryId || '').trim();
    if (fid && fid !== order.resellerId && !partnerFactories.has(fid)) {
      partnerFactories.set(fid, sub.factoryName || 'Anunciante');
    }
  }
  for (const rawFid of order.factoryIds || []) {
    const fid = (rawFid || '').trim();
    if (fid && fid !== order.resellerId && !partnerFactories.has(fid)) {
      partnerFactories.set(fid, 'Anunciante');
    }
  }

  const hasPartnerFactory = partnerFactories.size > 0;
  const isDirectManufacturerSale =
    !hasPartnerFactory &&
    ((order.factoryIds || []).includes(order.resellerId) ||
      order.subOrders.some((s) => s.factoryId === order.resellerId));

  if (order.resellerId) {
    if (isDirectManufacturerSale) {
      const directName =
        order.storefrontName ||
        order.subOrders.find((s) => s.factoryId === order.resellerId)?.factoryName ||
        'Anunciante';
      pushUnique({
        uid: order.resellerId,
        name: directName,
        role: 'manufacturer',
        roleLabel: 'Anunciante',
      });
    } else {
      pushUnique({
        uid: order.resellerId,
        name: order.storefrontName || 'Revendedor',
        role: 'reseller',
        roleLabel: 'Revendedor',
      });
    }
  }

  for (const [fid, fname] of partnerFactories.entries()) {
    pushUnique({
      uid: fid,
      name: fname,
      role: 'manufacturer',
      roleLabel: 'Anunciante',
    });
  }

  return list;
}
