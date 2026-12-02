import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Factory,
  LifeBuoy,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import type { CommercialMode, UserProfile } from '../types/zapei';
import { formatCpfMask, isValidCpf } from '../lib/cpfAndDeviceUtils';
import { formatUserFacingFirestoreError } from '../lib/firebase';
import {
  createSubscriptionAsaasCharge,
  fetchPendingSubscriptionCharge,
  formatAsaasStatusLabel,
  verifySubscriptionAsaasPayment,
  type SubscriptionChargeData,
} from '../lib/asaasService';
import {
  computeNext30DayPlanEndMs,
  evaluateSubscriptionCycle,
  formatPlanDatePtBr,
} from '../lib/subscriptionPlanUtils';
import { SplitStepsGuide } from './SplitStepsGuide';

interface CommercialTrialModalProps {
  targetRole: Extract<CommercialMode, 'manufacturer' | 'reseller'>;
  defaultBusinessName?: string;
  alreadyOnPlan?: boolean;
  planExpired?: boolean;
  cpfAlreadyVerified?: boolean;
  onConfirm: (businessName: string, cpfRaw?: string) => Promise<void>;
  onCancel: () => void;
  onOpenHelp?: () => void;
}

export const CommercialTrialModal: React.FC<CommercialTrialModalProps> = ({
  targetRole,
  defaultBusinessName = '',
  alreadyOnPlan = false,
  planExpired = false,
  cpfAlreadyVerified = false,
  onConfirm,
  onCancel,
  onOpenHelp,
}) => {
  const [businessName, setBusinessName] = useState(defaultBusinessName);
  const [cpfInput, setCpfInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isRestrictedError, setIsRestrictedError] = useState(false);
  const [busy, setBusy] = useState(false);

  const isFactory = targetRole === 'manufacturer';
  const cpfValid = cpfAlreadyVerified || isValidCpf(cpfInput);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setIsRestrictedError(false);

    const cleaned = businessName.trim();
    if (cleaned.length < 2) {
      setErrorMsg('Informe o nome comercial com pelo menos 2 caracteres.');
      return;
    }
    if (!cpfAlreadyVerified && !isValidCpf(cpfInput)) {
      setErrorMsg('Informe um CPF válido (11 dígitos) para liberar os papéis Anuncie e Comissão.');
      return;
    }

    setBusy(true);
    try {
      await onConfirm(cleaned, cpfAlreadyVerified ? undefined : cpfInput);
    } catch (err) {
      const msg = formatUserFacingFirestoreError(
        err,
        'Não foi possível ativar este modo comercial agora.'
      );
      setErrorMsg(msg);
      if (/suspens|bloquead|restri/i.test(msg)) {
        setIsRestrictedError(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-sm">
      <form
        onSubmit={handleConfirm}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-[#0E7A34]">
            {isFactory ? <Factory className="h-6 w-6" /> : <Store className="h-6 w-6" />}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <h2 className="mt-4 text-lg font-bold text-slate-900">
          {isFactory ? 'Ativar Anuncie' : 'Ativar Comissão'}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {planExpired ? (
            <>
              O período de teste grátis já foi utilizado nesta conta. Salve os dados abaixo e conclua
              o pagamento de <strong>R$ 59,90/30d</strong> para reativar seu acesso comercial.
            </>
          ) : alreadyOnPlan ? (
            <>Confirme os dados abaixo para abrir seu painel comercial agora.</>
          ) : (
            <>
              <strong>30 dias grátis sem cartão.</strong> Depois apenas{' '}
              <strong>R$ 59,90/mês</strong> — sem perder suas conversas se não renovar.
            </>
          )}
        </p>

        <div className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="zapei-business-name"
              className="block text-xs font-bold text-slate-800"
            >
              {isFactory ? 'Nome do seu negócio / perfil Anuncie' : 'Nome da sua vitrine / perfil Comissão'}
            </label>
            <input
              id="zapei-business-name"
              type="text"
              autoFocus
              required
              minLength={2}
              maxLength={80}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder={isFactory ? 'Ex: Loja Central ou João Motos' : 'Ex: Vitrine Ana'}
              className="mt-1.5 h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15"
            />
          </div>

          {!cpfAlreadyVerified ? (
            <div>
              <label
                htmlFor="zapei-commercial-cpf"
                className="block text-xs font-bold text-slate-800"
              >
                CPF do responsável <span className="text-red-600">*</span>
              </label>
              <input
                id="zapei-commercial-cpf"
                type="text"
                inputMode="numeric"
                required
                value={cpfInput}
                onChange={(e) => {
                  setErrorMsg('');
                  setCpfInput(formatCpfMask(e.target.value));
                }}
                placeholder="000.000.000-00"
                className="mt-1.5 h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15"
              />
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                Obrigatório para os papéis Anuncie e Comissão. Validado via criptografia (SHA-256) e nunca exibido publicamente. A restrição de CPF vale apenas para Linha Virtual (máx. 1 por CPF); em linhas reais de operadora você pode usar o mesmo CPF em quantas linhas quiser, mesmo que já esteja validado na sua Linha Virtual.
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-medium text-[#0E7A34]">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>CPF já validado e vinculado à sua conta.</span>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700">
            <p className="font-medium leading-relaxed break-words">{errorMsg}</p>
            {isRestrictedError && onOpenHelp && (
              <button
                type="button"
                onClick={() => {
                  onCancel();
                  onOpenHelp();
                }}
                className="mt-2 font-bold text-[#0D2B3E] underline hover:no-underline"
              >
                Solicitar revisão na Central de Ajuda
              </button>
            )}
          </div>
        )}

        <div className="mt-4 space-y-2.5">
          <div className="flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
            <span>
              {isFactory
                ? 'Seu painel já abre pronto para anunciar itens de qualquer categoria com foto, preço e detalhes sob medida.'
                : 'Seu painel já abre pronto para conectar anunciantes e fábricas parceiras, montar sua vitrine com cálculo automático de comissão e controlar seus ganhos — separando o valor do anunciante da sua margem para ajudar a evitar que o preço do produto sobrecarregue o seu faturamento.'}
            </span>
          </div>

          <SplitStepsGuide
            title="Etapas para usar o Split de pagamento"
            collapsible
            defaultOpen={false}
            compact
            showAsaasLink={false}
            showAllAccountsNote
          />
        </div>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-12 flex-1 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busy || businessName.trim().length < 2 || !cpfValid}
            className="h-12 flex-1 rounded-xl bg-[#0E7A34] text-xs font-bold text-white hover:bg-[#0B5D27] disabled:opacity-50"
          >
            {busy
              ? 'Validando...'
              : planExpired
                ? 'Salvar e ir para pagamento'
                : 'Ativar e abrir painel'}
          </button>
        </div>
      </form>
    </div>
  );
};

interface BillingManageModalProps {
  profile: UserProfile;
  onPaymentConfirmed: (result: {
    subscriptionEndsAt: number;
    lastPlanPaymentAt: number;
    alreadyApplied?: boolean;
  }) => void;
  onOpenHelp?: () => void;
  onClose: () => void;
}

function formatCpfOrCnpjInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 14);
  if (digits.length <= 11) {
    return formatCpfMask(digits);
  }
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
}

export const BillingManageModal: React.FC<BillingManageModalProps> = ({
  profile,
  onPaymentConfirmed,
  onOpenHelp,
  onClose,
}) => {
  const [step, setStep] = useState<'select' | 'payment'>('select');
  const [method, setMethod] = useState<'pix' | 'credit_card'>('pix');
  const [cpfCnpjInput, setCpfCnpjInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [charge, setCharge] = useState<SubscriptionChargeData | null>(null);
  const [copiedPix, setCopiedPix] = useState(false);
  const [confirmedEndsAt, setConfirmedEndsAt] = useState<number | null>(null);
  const verifyingRef = useRef(false);

  const cycle = evaluateSubscriptionCycle({
    rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
    subscriptionEndsAt: profile.subscriptionEndsAt,
    trialEndsAt: profile.trialEndsAt,
  });

  const nextPlanEndsAt = computeNext30DayPlanEndMs({
    rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
    subscriptionEndsAt: profile.subscriptionEndsAt,
  });

  const isExtendingActive =
    cycle.effectiveStatus === 'active' &&
    Boolean(profile.subscriptionEndsAt && profile.subscriptionEndsAt > 0);

  // Resume an open live Asaas subscription charge if the user closed the modal to pay in their bank app
  useEffect(() => {
    let active = true;
    void fetchPendingSubscriptionCharge().then((pending) => {
      if (!active || !pending) return;
      setCharge(pending);
      setMethod(pending.paymentMethod);
      setStep('payment');
    });
    return () => {
      active = false;
    };
  }, []);

  const runVerification = useCallback(
    async (targetChargeId: string, silent = false) => {
      if (!targetChargeId || verifyingRef.current) return;
      verifyingRef.current = true;
      if (!silent) {
        setVerifying(true);
        setErrorMsg('');
        setStatusNotice('');
      }
      try {
        const res = await verifySubscriptionAsaasPayment(targetChargeId);
        if (res.confirmed && res.subscriptionEndsAt) {
          setConfirmedEndsAt(res.subscriptionEndsAt);
          setCharge((prev) =>
            prev
              ? {
                  ...prev,
                  status: res.asaasStatus || 'CONFIRMED',
                  paidVerified: true,
                  appliedToPlan: true,
                }
              : prev
          );
          onPaymentConfirmed({
            subscriptionEndsAt: res.subscriptionEndsAt,
            lastPlanPaymentAt: res.lastPlanPaymentAt || Date.now(),
            alreadyApplied: res.alreadyApplied,
          });
        } else {
          if (res.asaasStatus) {
            setCharge((prev) => (prev ? { ...prev, status: res.asaasStatus! } : prev));
          }
          if (!silent) {
            setStatusNotice(
              res.message ||
                'Pagamento ainda aguardando confirmação. Assim que compensar, toque novamente em verificar.'
            );
          }
        }
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Não foi possível verificar o status do pagamento agora.'
          );
        }
      } finally {
        verifyingRef.current = false;
        if (!silent) {
          setVerifying(false);
        }
      }
    },
    [onPaymentConfirmed]
  );

  // Battery-friendly visibility-aware polling ONLY while Step 2 is open with a live unpaid charge
  useEffect(() => {
    if (
      step !== 'payment' ||
      !charge ||
      charge.mode !== 'live' ||
      confirmedEndsAt !== null
    ) {
      return;
    }

    const chargeId = charge.chargeId;
    const pollIfVisible = () => {
      if (document.hidden) return;
      void runVerification(chargeId, true);
    };

    const intervalId = window.setInterval(pollIfVisible, 12000);
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        void runVerification(chargeId, true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [step, charge, confirmedEndsAt, runVerification]);

  const handleGenerateCharge = async (forceNew = false) => {
    setErrorMsg('');
    setStatusNotice('');
    const cleanDoc = cpfCnpjInput.replace(/\D/g, '');
    if (cleanDoc.length > 0 && cleanDoc.length !== 11 && cleanDoc.length !== 14) {
      setErrorMsg('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.');
      return;
    }
    if (cleanDoc.length === 11 && !isValidCpf(cleanDoc)) {
      setErrorMsg('CPF inválido. Confira os 11 dígitos antes de gerar a cobrança.');
      return;
    }

    setBusy(true);
    try {
      const created = await createSubscriptionAsaasCharge({
        paymentMethod: method,
        forceNew,
        customerInfo: {
          name: profile.name,
          cpfCnpj: cleanDoc || undefined,
          email: profile.email || undefined,
          phone: profile.phone || undefined,
        },
      });
      setCharge(created);
      setStep('payment');
      if (created.mode === 'preview') {
        setStatusNotice(
          created.message ||
            'Gateway Asaas ainda sem chave ativa no servidor. Nenhum dia foi adicionado ao plano.'
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar a cobrança agora. Tente novamente.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopyPix = async () => {
    if (!charge?.pixCopyPaste) return;
    try {
      await navigator.clipboard.writeText(charge.pixCopyPaste);
      setCopiedPix(true);
      window.setTimeout(() => setCopiedPix(false), 2500);
    } catch {
      setErrorMsg('Não foi possível copiar automaticamente. Selecione e copie o código Pix abaixo.');
    }
  };

  const formattedChargeStatus = charge ? formatAsaasStatusLabel(charge.status) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-sm">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {step === 'payment' && confirmedEndsAt === null && (
              <button
                type="button"
                onClick={() => {
                  setStep('select');
                  setErrorMsg('');
                  setStatusNotice('');
                }}
                aria-label="Voltar"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h2 className="text-base font-bold text-slate-900">
              {step === 'payment'
                ? 'Pagamento da Assinatura'
                : 'Assinatura Comercial ChatFi'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {confirmedEndsAt !== null ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#0E7A34] text-white">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-base font-bold text-slate-900">
                Pagamento confirmado!
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                Seu plano comercial ChatFi foi liberado por <strong>+30 dias</strong> com validade
                até{' '}
                <strong className="font-mono text-[#0E7A34]">
                  {formatPlanDatePtBr(confirmedEndsAt)}
                </strong>
                .
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="h-11 w-full rounded-xl bg-[#0E7A34] text-xs font-bold text-white hover:bg-[#0B5D27]"
            >
              Concluir e voltar ao ChatFi
            </button>
          </div>
        ) : step === 'select' ? (
          <>
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">Status atual</span>
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                    cycle.isDueToday
                      ? 'bg-amber-100 text-amber-900'
                      : cycle.effectiveStatus === 'active'
                        ? 'bg-emerald-100 text-[#0E7A34]'
                        : cycle.effectiveStatus === 'trial'
                          ? 'bg-blue-100 text-[#0D2B3E]'
                          : 'bg-orange-100 text-orange-800'
                  }`}
                >
                  {cycle.isDueToday
                    ? 'Vence hoje (expira amanhã)'
                    : cycle.effectiveStatus === 'active'
                      ? cycle.endsAt > 0
                        ? `Ativo (${cycle.daysLeft} dias restantes)`
                        : 'Plano Comercial Ativo'
                      : cycle.effectiveStatus === 'trial'
                        ? `Teste Grátis (${cycle.daysLeft} dias restantes)`
                        : 'Plano Expirado — Vitrine Pausada'}
                </span>
              </div>

              {cycle.endsAt > 0 && (
                <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    {cycle.effectiveStatus === 'expired' ? 'Vencido em' : 'Vencimento atual'}
                  </span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {formatPlanDatePtBr(cycle.endsAt)}
                  </span>
                </div>
              )}

              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-xs text-slate-500">Ciclo de 30 dias (Anuncie / Comissão)</span>
                <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  R$ 59,90/30d
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Mensagens, chamadas de áudio/vídeo e sua vitrine nunca são apagados mesmo se o plano
                expirar.
              </p>
            </div>

            {cycle.isDueToday && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  <strong>Seu plano vence hoje ({formatPlanDatePtBr(cycle.endsAt)})</strong> e expira
                  amanhã ({formatPlanDatePtBr(cycle.expiresAt)}). Conclua o pagamento agora para
                  adicionar <strong>+30 dias</strong> sem pausar sua vitrine.
                </span>
              </div>
            )}

            {cycle.effectiveStatus === 'expired' && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs text-orange-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
                <span>
                  Seu plano expirou e a vitrine está temporariamente pausada (nenhuma vitrine ou
                  anúncio foi apagado). Após a confirmação real do pagamento, reativamos por{' '}
                  <strong>30 dias a partir de hoje</strong>.
                </span>
              </div>
            )}

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700">
                Escolha a forma de pagamento (R$ 59,90)
              </label>
              <div className="mt-2 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setMethod('pix');
                    setErrorMsg('');
                  }}
                  className={`flex h-12 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition ${
                    method === 'pix'
                      ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34]'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <QrCode className="h-4 w-4" />
                  Pix Instantâneo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMethod('credit_card');
                    setErrorMsg('');
                  }}
                  className={`flex h-12 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition ${
                    method === 'credit_card'
                      ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34]'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CreditCard className="h-4 w-4" />
                  Cartão de Crédito
                </button>
              </div>
            </div>

            <div className="mt-4">
              <label
                htmlFor="chatfi-sub-cpfcnpj"
                className="block text-xs font-semibold text-slate-700"
              >
                CPF ou CNPJ do pagador (para emitir a cobrança)
              </label>
              <input
                id="chatfi-sub-cpfcnpj"
                type="text"
                inputMode="numeric"
                value={cpfCnpjInput}
                onChange={(e) => {
                  setErrorMsg('');
                  setCpfCnpjInput(formatCpfOrCnpjInput(e.target.value));
                }}
                placeholder="000.000.000-00"
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Exigido pelo gateway Asaas para gerar o Pix ou link do cartão. Usado apenas nesta
                cobrança.
              </p>
            </div>

            <div className="mt-4 flex items-start gap-2 rounded-xl bg-emerald-50/70 p-3 text-xs text-[#0E7A34]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {isExtendingActive ? (
                  <>
                    Os <strong>+30 dias</strong> serão somados automaticamente{' '}
                    <strong>somente após a confirmação real do pagamento</strong> (novo vencimento
                    previsto: <strong className="font-mono">{formatPlanDatePtBr(nextPlanEndsAt)}</strong>
                    ).
                  </>
                ) : (
                  <>
                    Os <strong>30 dias</strong> são liberados{' '}
                    <strong>somente após a confirmação real do pagamento</strong> (vencimento
                    previsto: <strong className="font-mono">{formatPlanDatePtBr(nextPlanEndsAt)}</strong>
                    ).
                  </>
                )}
              </span>
            </div>

            {errorMsg && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {errorMsg}
              </div>
            )}

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-11 flex-1 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => void handleGenerateCharge(true)}
                disabled={busy}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0E7A34] text-xs font-bold text-white hover:bg-[#0B5D27] disabled:opacity-50"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Gerando cobrança...
                  </>
                ) : (
                  'Ir para pagamento · R$ 59,90'
                )}
              </button>
            </div>
          </>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  {charge?.paymentMethod === 'credit_card'
                    ? 'Cartão de Crédito'
                    : 'Pix Instantâneo'}
                </span>
                {formattedChargeStatus && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                      formattedChargeStatus.tone === 'confirmed'
                        ? 'bg-emerald-100 text-[#0E7A34]'
                        : formattedChargeStatus.tone === 'overdue'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {formattedChargeStatus.label}
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-xs text-slate-500">Valor da assinatura (30 dias)</span>
                <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  R$ 59,90
                </span>
              </div>
              {charge?.expectedNextEndsAtMs ? (
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Vencimento após confirmação</span>
                  <span className="font-mono font-semibold text-slate-700">
                    {formatPlanDatePtBr(charge.expectedNextEndsAtMs)}
                  </span>
                </div>
              ) : null}
            </div>

            {charge?.mode === 'preview' ? (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="space-y-1.5 leading-relaxed">
                    <p className="font-bold">
                      Pagamento online aguardando ativação do gateway Asaas
                    </p>
                    <p>
                      Por segurança, <strong>nenhum dia (+30 dias) foi adicionado</strong> ao seu
                      plano sem confirmação real do pagamento.
                    </p>
                    <p className="text-[11px] text-amber-900">
                      Caso já tenha realizado o pagamento direto com a equipe ChatFi, solicite a
                      liberação pela Central de Ajuda para confirmação na Central de Controle.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('select');
                      setStatusNotice('');
                    }}
                    className="h-10 flex-1 rounded-xl border border-amber-300 bg-white text-xs font-semibold text-amber-950 hover:bg-amber-100/60"
                  >
                    Voltar
                  </button>
                  {onOpenHelp && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenHelp();
                      }}
                      className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0D2B3E] text-xs font-bold text-white hover:bg-[#123A54]"
                    >
                      <LifeBuoy className="h-3.5 w-3.5" />
                      Falar com Suporte
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {charge?.paymentMethod === 'pix' ? (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-bold text-slate-800">
                      1. Pague R$ 59,90 via Pix usando o QR Code ou Copia e Cola
                    </p>
                    {charge.pixQrCode ? (
                      <div className="flex justify-center rounded-xl border border-slate-100 bg-slate-50 p-3">
                        <img
                          src={`data:image/png;base64,${charge.pixQrCode}`}
                          alt="QR Code Pix Assinatura ChatFi"
                          className="h-44 w-44 rounded-lg bg-white p-1.5"
                        />
                      </div>
                    ) : null}

                    {charge.pixCopyPaste ? (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Pix Copia e Cola
                        </label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            value={charge.pixCopyPaste}
                            className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-[11px] text-slate-700"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCopyPix()}
                            className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#0D2B3E] px-3 text-xs font-semibold text-white hover:bg-[#123A54]"
                          >
                            {copiedPix ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                Copiado
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copiar
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {charge.invoiceUrl ? (
                      <a
                        href={charge.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-[#0D2B3E] hover:bg-slate-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Abrir fatura Pix no Asaas
                      </a>
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-bold text-slate-800">
                      1. Conclua o pagamento de R$ 59,90 no checkout seguro do Asaas
                    </p>
                    <p className="text-xs leading-relaxed text-slate-600">
                      O pagamento no cartão de crédito é processado diretamente no ambiente seguro
                      Asaas. Depois de aprovado, volte para esta tela e toque em verificar.
                    </p>
                    {charge?.invoiceUrl ? (
                      <a
                        href={charge.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D2B3E] text-xs font-bold text-white hover:bg-[#123A54]"
                      >
                        <CreditCard className="h-4 w-4" />
                        Pagar R$ 59,90 no Cartão (Asaas)
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                  </div>
                )}

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-[#0E7A34]">
                  <p className="font-bold">2. Confirmação automática de +30 dias</p>
                  <p className="mt-1 leading-relaxed text-slate-700">
                    Os +30 dias são liberados somente após o Asaas confirmar o pagamento. Você pode
                    tocar no botão abaixo assim que finalizar no seu banco.
                  </p>
                </div>

                {statusNotice && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                    {statusNotice}
                  </div>
                )}

                {errorMsg && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                    {errorMsg}
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={verifying || !charge}
                    onClick={() => charge && void runVerification(charge.chargeId, false)}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0E7A34] text-xs font-bold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    {verifying ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Verificando no Asaas...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-4 w-4" />
                        Já paguei · Verificar confirmação
                      </>
                    )}
                  </button>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setStep('select');
                        setErrorMsg('');
                        setStatusNotice('');
                      }}
                      className="h-10 flex-1 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Trocar pagamento
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-10 flex-1 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Fechar
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
