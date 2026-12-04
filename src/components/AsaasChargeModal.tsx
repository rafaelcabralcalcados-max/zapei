import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { OrderSplitBreakdown, SplitPaymentMethod } from '../types/zapei';
import { formatBRL } from '../lib/gradeParser';
import {
  formatAsaasStatusLabel,
  isAsaasChargePaid,
  isAsaasSplitDisabledMessage,
  isRealPixCopyPastePayload,
  normalizePixQrImageSrc,
  type AsaasOrderStatusResult,
  type CreateAsaasChargeResult,
} from '../lib/asaasService';
import { CHATFI_COMMISSION_PERCENT_LABEL } from '../lib/splitCalculator';
import { SplitStepsGuide } from './SplitStepsGuide';

export interface AsaasChargeModalData {
  orderId: string;
  orderCode: string;
  mode: 'live' | 'preview';
  chargeId: string;
  asaasStatus?: string;
  invoiceUrl?: string;
  pixQrCode?: string;
  pixCopyPaste?: string;
  message?: string;
  errorMessage?: string;
  errorCode?: string;
  splitDisabled?: boolean;
  isLoading?: boolean;
  missingWallets?: Array<{ role: 'manufacturer' | 'reseller'; uid: string; label: string }>;
  splitBreakdown: OrderSplitBreakdown;
  hideResellerShare?: boolean;
  hideSplitExtract?: boolean;
}

interface AsaasChargeModalProps {
  isOpen: boolean;
  data: AsaasChargeModalData | null;
  onClose: () => void;
  onVerifyStatus: (orderId: string) => Promise<AsaasOrderStatusResult | null>;
  onCopySuccess?: (message: string) => void;
  onRetryGenerate?: (options: {
    orderId: string;
    paymentMethod: SplitPaymentMethod;
    installments: number;
    cpfCnpj?: string;
  }) => Promise<void>;
}

export const AsaasChargeModal: React.FC<AsaasChargeModalProps> = ({
  isOpen,
  data,
  onClose,
  onVerifyStatus,
  onCopySuccess,
  onRetryGenerate,
}) => {
  const [generatedQrUrl, setGeneratedQrUrl] = useState<string>('');
  const [copiedPix, setCopiedPix] = useState(false);
  const [checking, setChecking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [cpfDraft, setCpfDraft] = useState('');
  const [retryMethod, setRetryMethod] = useState<SplitPaymentMethod>('pix');
  const [retryInstallments, setRetryInstallments] = useState<number>(1);
  const [statusFeedback, setStatusFeedback] = useState('');
  const [liveOverride, setLiveOverride] = useState<{
    asaasStatus?: string;
    invoiceUrl?: string;
    pixQrCode?: string;
    pixCopyPaste?: string;
  } | null>(null);

  useEffect(() => {
    setLiveOverride(null);
    setStatusFeedback('');
    setCopiedPix(false);
    if (data?.splitBreakdown) {
      setRetryMethod(data.splitBreakdown.paymentMethod || 'pix');
      setRetryInstallments(data.splitBreakdown.installments || 1);
    }
  }, [data?.orderId, data?.chargeId, data?.splitBreakdown?.paymentMethod, data?.splitBreakdown?.installments]);

  const effectiveStatus = liveOverride?.asaasStatus ?? data?.asaasStatus;
  const rawInvoiceUrl = (liveOverride?.invoiceUrl ?? data?.invoiceUrl ?? '').trim();
  const effectiveInvoiceUrl = /^https?:\/\//i.test(rawInvoiceUrl) ? rawInvoiceUrl : '';
  const effectivePixQr = normalizePixQrImageSrc(liveOverride?.pixQrCode ?? data?.pixQrCode);
  const rawPixCopyPaste = liveOverride?.pixCopyPaste ?? data?.pixCopyPaste;
  const effectivePixCopyPaste = isRealPixCopyPastePayload(rawPixCopyPaste)
    ? String(rawPixCopyPaste).trim()
    : '';
  const hasRealPixPayload = effectivePixCopyPaste.length > 0;

  useEffect(() => {
    let active = true;
    if (!isOpen || !data) {
      setGeneratedQrUrl('');
      return;
    }

    if (effectivePixQr) {
      setGeneratedQrUrl(effectivePixQr);
      return;
    }

    if (effectivePixCopyPaste) {
      QRCode.toDataURL(effectivePixCopyPaste, {
        width: 240,
        margin: 1,
        color: { dark: '#0D2B3E', light: '#FFFFFF' },
      })
        .then((url) => {
          if (active) setGeneratedQrUrl(url);
        })
        .catch(() => {
          if (active) setGeneratedQrUrl('');
        });
    } else {
      setGeneratedQrUrl('');
    }

    return () => {
      active = false;
    };
  }, [isOpen, data, effectivePixQr, effectivePixCopyPaste]);

  // Lightweight event-driven payment check: when the user returns from their bank app
  // or Asaas invoice tab while the modal is open and unpaid, sync the order automatically
  // without background polling intervals (zero battery drain).
  const lastAutoCheckAtRef = React.useRef<number>(0);
  const onVerifyStatusRef = React.useRef(onVerifyStatus);
  onVerifyStatusRef.current = onVerifyStatus;

  useEffect(() => {
    if (!isOpen || !data?.orderId || !data?.chargeId || data.isLoading) return undefined;
    const alreadyPaid = isAsaasChargePaid(effectiveStatus);
    if (alreadyPaid) return undefined;

    let cancelled = false;
    const runSilentVerify = async () => {
      if (cancelled) return;
      const now = Date.now();
      if (now - lastAutoCheckAtRef.current < 4000) return;
      lastAutoCheckAtRef.current = now;
      try {
        const res = await onVerifyStatusRef.current(data.orderId);
        if (!cancelled && res && res.found) {
          const nextRaw = res.asaasStatus || res.mappedPaymentStatus;
          setLiveOverride({
            asaasStatus: nextRaw,
            invoiceUrl: res.invoiceUrl || effectiveInvoiceUrl,
            pixQrCode: res.pixQrCode || effectivePixQr,
            pixCopyPaste: res.pixCopyPaste || effectivePixCopyPaste,
          });
          if (isAsaasChargePaid(nextRaw)) {
            setStatusFeedback('Pagamento confirmado automaticamente! Pedido atualizado.');
          }
        }
      } catch {
        // Ignore transient network errors on passive return check
      }
    };

    const handleReturnToApp = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void runSilentVerify();
    };

    const delayedTimer = window.setTimeout(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void runSilentVerify();
      }
    }, 9000);

    window.addEventListener('focus', handleReturnToApp);
    document.addEventListener('visibilitychange', handleReturnToApp);
    return () => {
      cancelled = true;
      window.clearTimeout(delayedTimer);
      window.removeEventListener('focus', handleReturnToApp);
      document.removeEventListener('visibilitychange', handleReturnToApp);
    };
  }, [
    isOpen,
    data?.orderId,
    data?.chargeId,
    data?.isLoading,
    effectiveStatus,
    effectiveInvoiceUrl,
    effectivePixQr,
    effectivePixCopyPaste,
  ]);

  if (!isOpen || !data) return null;

  const statusInfo = formatAsaasStatusLabel(effectiveStatus);
  const isPaidConfirmed = Boolean(
    isAsaasChargePaid(effectiveStatus) || statusInfo.tone === 'confirmed'
  );
  const breakdown = data.splitBreakdown;

  const handleCopyPix = async () => {
    if (!hasRealPixPayload) {
      setStatusFeedback(
        'O Pix Copia e Cola não foi retornado pelo gateway Asaas para esta cobrança. Use "Abrir Fatura / Pagar com Cartão".'
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(effectivePixCopyPaste);
      setCopiedPix(true);
      onCopySuccess?.('Código Pix Copia e Cola real copiado!');
      window.setTimeout(() => setCopiedPix(false), 2500);
    } catch {
      setStatusFeedback('Não foi possível acessar a área de transferência.');
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setStatusFeedback('');
    try {
      const res = await onVerifyStatus(data.orderId);
      if (res && res.found) {
        setLiveOverride({
          asaasStatus: res.asaasStatus || res.mappedPaymentStatus,
          invoiceUrl: res.invoiceUrl || effectiveInvoiceUrl,
          pixQrCode: res.pixQrCode || effectivePixQr,
          pixCopyPaste: res.pixCopyPaste || effectivePixCopyPaste,
        });
        const nextStatus = formatAsaasStatusLabel(
          res.asaasStatus || res.mappedPaymentStatus
        );
        setStatusFeedback(
          `Status consultado no servidor Asaas: ${nextStatus.label}`
        );
      } else {
        setStatusFeedback(
          'Cobrança ainda não encontrada no servidor Asaas para este pedido.'
        );
      }
    } catch (err) {
      setStatusFeedback(
        err instanceof Error ? err.message : 'Erro ao consultar status no Asaas.'
      );
    } finally {
      setChecking(false);
    }
  };

  const isGenerating = Boolean(data.isLoading || retrying);
  const isSplitDisabledError = Boolean(
    data.splitDisabled || isAsaasSplitDisabledMessage(data.errorMessage, data.errorCode)
  );
  const needsCpfPrompt = Boolean(
    !isSplitDisabledError &&
      data.errorMessage &&
      /cpf|cnpj|cliente/i.test(data.errorMessage)
  );

  const handleRetryClick = async () => {
    if (!onRetryGenerate || isGenerating) return;
    const cleanedCpf = cpfDraft.replace(/\D/g, '');
    if (needsCpfPrompt && cleanedCpf.length < 11) {
      setStatusFeedback(
        'Informe um CPF (11 números) ou CNPJ (14 números) válido para gerar a cobrança.'
      );
      return;
    }
    setRetrying(true);
    setLiveOverride(null);
    setCopiedPix(false);
    setStatusFeedback('');
    try {
      await onRetryGenerate({
        orderId: data.orderId,
        paymentMethod: retryMethod,
        installments: retryMethod === 'credit_card' ? retryInstallments : 1,
        cpfCnpj: cleanedCpf || undefined,
      });
    } catch (err) {
      setStatusFeedback(
        err instanceof Error ? err.message : 'Não foi possível gerar a cobrança agora.'
      );
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/65 p-3.5 pt-safe pb-safe sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asaas-modal-title"
    >
      <div className="relative flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 shrink-0 text-[#0E7A34]" />
              <h2
                id="asaas-modal-title"
                className="truncate text-base font-bold text-slate-900"
              >
                {data.hideSplitExtract
                  ? `Pagamento · Pedido ${data.orderCode}`
                  : `Pagamento Asaas · Pedido ${data.orderCode}`}
              </h2>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
              {isGenerating
                ? 'Preparando cobrança...'
                : data.chargeId
                  ? `Cobrança: ${data.chargeId}`
                  : 'Escolha ou tente gerar o pagamento abaixo'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de pagamento"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Amount & Status Summary */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {breakdown.paymentMethod === 'credit_card'
                  ? `Cartão de Crédito (${breakdown.installments}x)`
                  : 'Pix à vista'}
              </span>
              <span className="font-mono text-2xl font-extrabold text-[#0E7A34] tabular-nums">
                {formatBRL(breakdown.buyerChargedTotal)}
              </span>
              {breakdown.paymentMethod === 'credit_card' && breakdown.installments > 1 && (
                <span className="block font-mono text-[11px] text-slate-600 tabular-nums">
                  {breakdown.installments}x de {formatBRL(breakdown.installmentValue)}
                </span>
              )}
            </div>

            <div className="text-right">
              <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Status Asaas
              </span>
              <span
                className={`mt-1 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${
                  statusInfo.tone === 'confirmed'
                    ? 'bg-emerald-100 text-[#0E7A34]'
                    : statusInfo.tone === 'overdue'
                      ? 'bg-red-100 text-red-700'
                      : statusInfo.tone === 'partial'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-200/80 text-slate-800'
                }`}
              >
                {statusInfo.tone === 'confirmed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : statusInfo.tone === 'overdue' ? (
                  <AlertTriangle className="h-3.5 w-3.5" />
                ) : (
                  <Clock className="h-3.5 w-3.5" />
                )}
                {statusInfo.label}
              </span>
            </div>
          </div>

          {isPaidConfirmed ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-300 bg-emerald-50/80 px-5 py-6 text-center space-y-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow-sm">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <div className="space-y-1">
                <p className="text-base font-extrabold text-[#0B5D27]">
                  Pago · Pagamento Confirmado
                </p>
                <p className="max-w-sm text-xs leading-relaxed text-emerald-950">
                  O pagamento deste pedido já foi confirmado pelo Asaas. Os botões de cobrança
                  foram bloqueados para evitar pagamento em duplicidade.
                </p>
              </div>
              <div className="w-full rounded-xl border border-emerald-200 bg-white/95 px-3.5 py-2.5 text-left text-[11px] leading-relaxed text-slate-700">
                <strong className="text-slate-900">Próxima etapa na conversa:</strong> informe ou
                confirme o <strong>endereço de entrega</strong> e a{' '}
                <strong>observação do que escrever nos volumes</strong> para liberar o envio.
              </div>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white transition hover:bg-[#0B5D27]"
              >
                <CheckCircle2 className="h-4 w-4" />
                Voltar ao pedido
              </button>
            </div>
          ) : isGenerating ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50/50 px-4 py-8 text-center space-y-2.5">
              <Loader2 className="h-8 w-8 animate-spin text-[#0E7A34]" />
              <p className="text-sm font-bold text-slate-900">
                Gerando pagamento do pedido {data.orderCode}...
              </p>
              <p className="max-w-xs text-xs text-slate-600">
                Aguarde um instante enquanto preparamos o QR Code Pix ou link da fatura.
              </p>
            </div>
          ) : data.errorMessage ? (
            <div className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-bold text-amber-950">
                    {isSplitDisabledError && !data.hideSplitExtract
                      ? 'Split de pagamento desabilitado no Asaas'
                      : 'Não foi possível gerar a cobrança automaticamente'}
                  </p>
                  {isSplitDisabledError ? (
                    <p className="text-xs leading-relaxed text-amber-900">
                      {data.hideSplitExtract ? (
                        'Não foi possível concluir a cobrança neste momento. Avise o vendedor para verificar a conta de recebimento.'
                      ) : (
                        <>
                          O ChatFi mantém a <strong>separação automática de valores</strong>{' '}
                          (anunciante, revendedor e plataforma) para não sobrecarregar o faturamento
                          do revendedor. Para que o sistema não gere erros,{' '}
                          <strong>todas as contas Asaas envolvidas precisam estar habilitadas</strong>{' '}
                          para Split.
                        </>
                      )}
                    </p>
                  ) : (
                    <p className="text-xs leading-relaxed text-amber-900">
                      {data.errorMessage}
                    </p>
                  )}
                </div>
              </div>

              {isSplitDisabledError && !data.hideSplitExtract && (
                <SplitStepsGuide
                  title="Passo a passo para ativar e usar o Split"
                  collapsible={false}
                  tone="amber"
                  showAllAccountsNote
                  showAsaasLink
                />
              )}

              {onRetryGenerate && (
                <div className="space-y-2.5 pt-1">
                  {needsCpfPrompt && (
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-slate-700">
                        Informe seu CPF ou CNPJ para emitir o Pix / Cartão *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={cpfDraft}
                        onChange={(e) => setCpfDraft(e.target.value)}
                        placeholder="000.000.000-00"
                        className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRetryMethod('pix');
                        setRetryInstallments(1);
                      }}
                      className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition ${
                        retryMethod === 'pix'
                          ? 'border-[#0E7A34] bg-[#0E7A34]/10 text-[#0E7A34]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      Pix à vista
                    </button>
                    <button
                      type="button"
                      onClick={() => setRetryMethod('credit_card')}
                      className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition ${
                        retryMethod === 'credit_card'
                          ? 'border-[#0E7A34] bg-[#0E7A34]/10 text-[#0E7A34]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Cartão
                    </button>
                  </div>

                  {retryMethod === 'credit_card' && (
                    <select
                      value={retryInstallments}
                      onChange={(e) => setRetryInstallments(Number(e.target.value) || 1)}
                      className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#0E7A34] focus:outline-none"
                    >
                      {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                        <option key={n} value={n}>
                          {n === 1 ? '1x à vista no cartão' : `${n}x no cartão`}
                        </option>
                      ))}
                    </select>
                  )}

                  {statusFeedback && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                      {statusFeedback}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRetryClick()}
                    disabled={isGenerating}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-4 w-4 ${isGenerating ? 'animate-spin' : ''}`} />
                    Gerar cobrança agora
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {data.message && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                  {data.hideSplitExtract &&
                  /split|wallet|fabricante|vendedor|revendedor/i.test(data.message)
                    ? 'Pagamento pronto. Utilize o QR Code Pix ou abra a fatura abaixo para concluir seu pedido.'
                    : data.message}
                </div>
              )}

              {!data.hideSplitExtract && data.missingWallets && data.missingWallets.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Wallet ID Asaas pendente para:{' '}
                    <strong>{data.missingWallets.map((w) => w.label).join(', ')}</strong>.
                  </span>
                </div>
              )}

              {/* QR Code Pix Display */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-4 text-center space-y-2.5">
                {generatedQrUrl ? (
                  <>
                    <img
                      src={generatedQrUrl}
                      alt="QR Code Pix Asaas"
                      className="h-48 w-48 rounded-xl border border-slate-100 object-contain p-1"
                    />
                    <p className="text-xs font-medium text-slate-600">
                      Aponte a câmera do app do seu banco para pagar via Pix.
                    </p>
                    {hasRealPixPayload && (
                      <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left">
                        <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Pix Copia e Cola (Asaas)
                        </span>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-slate-800 select-all">
                          {effectivePixCopyPaste}
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex flex-col items-center py-3 space-y-2">
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-slate-400">
                      {breakdown.paymentMethod === 'credit_card' ? (
                        <CreditCard className="h-8 w-8" />
                      ) : (
                        <QrCode className="h-8 w-8" />
                      )}
                    </div>
                    <p className="text-xs font-bold text-slate-900">
                      {data.mode === 'preview'
                        ? 'Cobrança em modo de preparação (aguardando chave Asaas ativa no servidor)'
                        : breakdown.paymentMethod === 'credit_card'
                          ? 'Pagamento via Cartão de Crédito selecionado'
                          : 'Pix Copia e Cola não retornado pelo gateway Asaas'}
                    </p>
                    <p className="max-w-xs text-[11px] leading-relaxed text-slate-600">
                      {breakdown.paymentMethod === 'credit_card'
                        ? 'Toque em "Abrir Fatura / Pagar com Cartão" abaixo para concluir o pagamento com segurança no Asaas.'
                        : effectiveInvoiceUrl
                          ? 'O Asaas não retornou o QR Code/código Pix direto para esta cobrança. Use o botão "Abrir Fatura / Pagar com Cartão" abaixo para pagar pela fatura oficial do Asaas.'
                          : 'O gateway Asaas não forneceu QR Code nem código Pix Copia e Cola para esta cobrança. Verifique o status ou tente gerar uma nova cobrança.'}
                    </p>
                  </div>
                )}
              </div>

              {/* Primary Action Buttons */}
              <div
                className={`grid grid-cols-1 gap-2.5 ${
                  hasRealPixPayload ? 'sm:grid-cols-2' : ''
                }`}
              >
                {hasRealPixPayload && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPix()}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-semibold text-white transition hover:bg-[#0B5D27]"
                  >
                    {copiedPix ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        Código Pix Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        Copiar Código Pix
                      </>
                    )}
                  </button>
                )}

                {effectiveInvoiceUrl ? (
                  <a
                    href={effectiveInvoiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold text-white transition ${
                      hasRealPixPayload
                        ? 'bg-[#0D2B3E] hover:bg-[#143d57]'
                        : 'bg-[#0E7A34] hover:bg-[#0B5D27]'
                    }`}
                  >
                    <CreditCard className="h-4 w-4" />
                    Abrir Fatura / Pagar com Cartão
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Link da fatura indisponível para esta cobrança"
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-4 text-xs font-semibold text-slate-500 cursor-not-allowed"
                  >
                    <CreditCard className="h-4 w-4" />
                    Abrir Fatura / Pagar com Cartão
                  </button>
                )}
              </div>

              {!hasRealPixPayload && breakdown.paymentMethod === 'pix' && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] leading-relaxed text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    O código Pix Copia e Cola bancário só é exibido quando retornado oficialmente
                    pelo Asaas. Enquanto indisponível, utilize{' '}
                    <strong>Abrir Fatura / Pagar com Cartão</strong> ou toque em{' '}
                    <strong>Já paguei / Verificar Status</strong> para consultar novamente.
                  </span>
                </div>
              )}

              {/* Real-time Status Polling Button */}
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleCheckStatus()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#0D2B3E]/20 bg-slate-50 px-4 text-xs font-bold text-[#0D2B3E] transition hover:bg-slate-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                {checking ? 'Consultando Asaas...' : 'Já paguei / Verificar Status'}
              </button>

              {statusFeedback && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-[#0E7A34]">
                  {statusFeedback}
                </div>
              )}
            </>
          )}

          {/* Split Transparency Extract (Internal Seller Panels Only — hidden for buyers) */}
          {!data.hideSplitExtract && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
              <p className="font-bold text-slate-900">
                Extrato Transparente do Split Asaas
              </p>
              <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200 bg-white px-3">
                <div className="flex items-center justify-between py-2">
                  <span className="text-slate-600">Líquido Fabricante</span>
                  <span className="font-mono font-bold text-[#0D2B3E] tabular-nums">
                    {formatBRL(breakdown.factoryNetTotal)}
                  </span>
                </div>
                {!(breakdown.isDirectManufacturerSale && data.hideResellerShare) && (
                  <div className="flex items-center justify-between py-2">
                    <span className="text-slate-600">Líquido Vendedor</span>
                    <span className="font-mono font-bold text-[#0E7A34] tabular-nums">
                      {formatBRL(breakdown.resellerNetTotal)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between py-2">
                  <span className="text-slate-600">
                    Taxa ChatFi (
                    {breakdown.minimumRuleApplied ? 'tarifa mínima' : CHATFI_COMMISSION_PERCENT_LABEL})
                  </span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {formatBRL(breakdown.platformGrossFee)}
                  </span>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
};

export function toAsaasChargeModalData(
  res: CreateAsaasChargeResult,
  orderCode: string,
  orderId: string,
  hideResellerShare = false,
  hideSplitExtract = false
): AsaasChargeModalData {
  return {
    orderId,
    orderCode,
    mode: res.mode,
    chargeId: res.chargeId,
    asaasStatus: res.status,
    invoiceUrl: res.invoiceUrl,
    pixQrCode: res.pixQrCode,
    pixCopyPaste: res.pixCopyPaste,
    message: res.message,
    missingWallets: res.missingWallets,
    splitBreakdown: res.splitBreakdown,
    hideResellerShare,
    hideSplitExtract,
  };
}
