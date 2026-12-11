import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  Database,
  Edit3,
  Eye,
  EyeOff,
  Factory,
  HardDrive,
  HelpCircle,
  LifeBuoy,
  LogOut,
  MessageSquare,
  ShieldCheck,
  Store,
} from 'lucide-react';
import type { PolicyConsentRecord } from '../lib/policyConsent';
import { sanitizeStatusMessage } from '../lib/presenceUtils';
import { evaluateSubscriptionCycle, formatPlanDatePtBr } from '../lib/subscriptionPlanUtils';
import type { CommercialMode, ConnectedDevice, UserProfile } from '../types/zapei';
import { AppearanceSettingsCard } from './AppearanceSettingsCard';
import { BackupAndExportCard } from './BackupAndExportCard';
import { ConnectedDevicesCard } from './ConnectedDevicesCard';
import { CustomSoundsCard } from './CustomSoundsCard';
import { MediaDownloadSettingsCard } from './MediaDownloadSettingsCard';
import { PrivacyAndPermissionsCard } from './PrivacyAndPermissionsCard';
import { PushNotificationsCard } from './PushNotificationsCard';
import { PWAInstallButton } from './PWAInstallButton';
import { StorageManagerCard } from './StorageManagerCard';
import { StorefrontProtectionCard } from './StorefrontProtectionCard';
import { WalletIdSplitCard } from './WalletIdSplitCard';
import { StarRatingBadge } from './StarRatingBadge';
import type { AvatarPreviewTarget } from './AvatarLightboxModal';

type SettingsCategoryId =
  | 'commercial'
  | 'account'
  | 'notifications'
  | 'media'
  | 'backup'
  | 'help';

interface SettingsViewProps {
  profile: UserProfile;
  authUser?: User | null;
  connectedDevices: ConnectedDevice[];
  currentDeviceId: string;
  onDisconnectDevice: (device: ConnectedDevice) => Promise<void>;
  policyConsent: PolicyConsentRecord | null;
  onOpenPolicies: () => void;
  onEditProfile: () => void;
  onPreviewAvatar?: (target: AvatarPreviewTarget) => void;
  onUpdatePresencePrivacy: (opts: {
    showOnlineStatus: boolean;
    showLastSeen: boolean;
  }) => Promise<void>;
  onSelectMode: (mode: CommercialMode) => void;
  onSaveWalletId?: (walletId: string) => Promise<void>;
  onOpenBilling: () => void;
  onOpenCommercialPanel: () => void;
  onOpenHelp?: () => void;
  onOpenCommercialAppeal?: () => void;
  onDeleteOwnStorefront?: (confirmText: string) => Promise<void>;
  requiresPasswordForDeletion?: boolean;
  onDeleteAccount?: (params: { confirmText: string; password?: string }) => Promise<void>;
  ownStorefrontItemCount?: number;
  onOpenOwnStorefront?: () => void;
  openTicketCount?: number;
  onNotify?: (message: string) => void;
  onSignOut: () => Promise<void>;
}

interface AccordionSectionProps {
  id: SettingsCategoryId;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  badgeText?: string;
  badgeTone?: 'emerald' | 'amber' | 'orange' | 'slate';
  isOpen: boolean;
  onToggle: (id: SettingsCategoryId) => void;
  children: React.ReactNode;
}

const AccordionSection: React.FC<AccordionSectionProps> = ({
  id,
  title,
  subtitle,
  icon,
  badgeText,
  badgeTone = 'emerald',
  isOpen,
  onToggle,
  children,
}) => {
  const badgeClasses =
    badgeTone === 'amber'
      ? 'bg-amber-100 text-amber-900'
      : badgeTone === 'orange'
        ? 'bg-orange-100 text-orange-800'
        : badgeTone === 'slate'
          ? 'bg-slate-100 text-slate-700'
          : 'bg-emerald-100 text-[#0E7A34]';

  return (
    <section
      className={`overflow-hidden rounded-2xl border bg-white shadow-xs transition-colors ${
        isOpen ? 'border-[#0E7A34]/35 shadow-sm' : 'border-slate-200/80'
      }`}
    >
      <button
        type="button"
        id={`settings-cat-btn-${id}`}
        aria-expanded={isOpen}
        aria-controls={`settings-cat-panel-${id}`}
        onClick={() => onToggle(id)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50/80 sm:px-5 sm:py-4"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
              isOpen
                ? 'bg-[#0E7A34] text-white'
                : 'bg-emerald-50 text-[#0E7A34]'
            }`}
          >
            {icon}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 sm:text-[15px]">
                {title}
              </h2>
              {badgeText && (
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${badgeClasses}`}
                >
                  {badgeText}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {subtitle}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-slate-400 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[#0E7A34]' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          id={`settings-cat-panel-${id}`}
          role="region"
          aria-labelledby={`settings-cat-btn-${id}`}
          className="space-y-4 border-t border-slate-100 bg-slate-50/45 p-3.5 sm:p-4"
        >
          {children}
        </div>
      )}
    </section>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  profile,
  authUser = null,
  connectedDevices,
  currentDeviceId,
  onDisconnectDevice,
  policyConsent,
  onOpenPolicies,
  onEditProfile,
  onPreviewAvatar,
  onUpdatePresencePrivacy,
  onSelectMode,
  onSaveWalletId,
  onOpenBilling,
  onOpenCommercialPanel,
  onOpenHelp,
  onOpenCommercialAppeal,
  onDeleteOwnStorefront,
  requiresPasswordForDeletion = false,
  onDeleteAccount,
  ownStorefrontItemCount = 0,
  onOpenOwnStorefront,
  openTicketCount = 0,
  onNotify,
  onSignOut,
}) => {
  const [copiedLine, setCopiedLine] = useState(false);
  const [presenceSaving, setPresenceSaving] = useState(false);
  const [openCategory, setOpenCategory] = useState<SettingsCategoryId | null>(null);

  const showOnlineStatus = profile.showOnlineStatus !== false;
  const showLastSeen = profile.showLastSeen !== false;
  const cleanStatus = sanitizeStatusMessage(profile.statusMessage);

  const hasCommercialActivation = Boolean(
    profile.manufacturerActivated || profile.resellerActivated
  );
  const planCycle = evaluateSubscriptionCycle({
    rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
    subscriptionEndsAt: profile.subscriptionEndsAt,
    trialEndsAt: profile.trialEndsAt,
  });

  const handleToggleCategory = (id: SettingsCategoryId) => {
    setOpenCategory((prev) => (prev === id ? null : id));
  };

  const handleTogglePresence = async (next: {
    showOnlineStatus: boolean;
    showLastSeen: boolean;
  }) => {
    if (presenceSaving) return;
    setPresenceSaving(true);
    try {
      await onUpdatePresencePrivacy(next);
    } finally {
      setPresenceSaving(false);
    }
  };

  const handleCopyVirtualLine = async () => {
    if (!profile.virtualLine) return;
    try {
      await navigator.clipboard.writeText(profile.virtualLine);
      setCopiedLine(true);
      window.setTimeout(() => setCopiedLine(false), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const activeModeLabel =
    profile.commercialMode === 'manufacturer'
      ? 'Anuncie'
      : profile.commercialMode === 'reseller'
        ? 'Comissão'
        : 'Uso Pessoal';

  const commercialBadge = (() => {
    if (profile.commercialBanned) {
      return { text: 'Restrição ativa', tone: 'slate' as const };
    }
    if (!hasCommercialActivation) {
      return { text: 'Gratuito', tone: 'emerald' as const };
    }
    if (planCycle.isDueToday) {
      return { text: 'Vence hoje', tone: 'amber' as const };
    }
    if (planCycle.effectiveStatus === 'expired') {
      return { text: 'Expirado', tone: 'orange' as const };
    }
    if (planCycle.effectiveStatus === 'trial') {
      return { text: `Teste · ${planCycle.daysLeft}d`, tone: 'emerald' as const };
    }
    return {
      text: planCycle.endsAt > 0 ? `Ativo · ${planCycle.daysLeft}d` : 'Ativo',
      tone: 'emerald' as const,
    };
  })();

  const presenceSummary =
    showOnlineStatus && showLastSeen
      ? 'Online visível'
      : !showOnlineStatus && !showLastSeen
        ? 'Modo invisível'
        : showOnlineStatus
          ? 'Online visível'
          : 'Visto por último';

  const deviceCountLabel = `${connectedDevices.length} ${
    connectedDevices.length === 1 ? 'aparelho' : 'aparelhos'
  }`;

  return (
    <div className="mx-auto w-full max-w-4xl overflow-x-hidden px-3.5 sm:px-5 py-4 sm:py-6 pb-safe-nav md:pb-8 space-y-3.5">
      {/* User Identity Card */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() =>
                onPreviewAvatar?.({
                  name: profile.name,
                  initials: profile.initials,
                  avatarBg: profile.avatarBg,
                  avatarUrl: profile.avatarUrl,
                  phone: profile.phone,
                  virtualLine: profile.virtualLine,
                  subtitle: cleanStatus,
                })
              }
              title="Ampliar foto de perfil"
              aria-label="Ampliar foto de perfil"
              className="shrink-0 rounded-full cursor-pointer transition hover:opacity-90 active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/40"
            >
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.name}
                  className="h-14 w-14 shrink-0 rounded-full object-cover border border-slate-200"
                />
              ) : (
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-bold text-white"
                  style={{ backgroundColor: profile.avatarBg || '#0E7A34' }}
                >
                  {profile.initials}
                </div>
              )}
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-slate-900">{profile.name}</h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  {profile.virtualLine || profile.phone}
                </p>
                {profile.virtualLine && (
                  <button
                    type="button"
                    onClick={() => void handleCopyVirtualLine()}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-[#0E7A34] transition hover:bg-emerald-100"
                  >
                    {copiedLine ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        Copiada
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Linha Virtual
                      </>
                    )}
                  </button>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{cleanStatus}</span>
                <span className="text-slate-300">•</span>
                {showOnlineStatus ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0E7A34]">
                    <span className="h-2 w-2 rounded-full bg-[#0E7A34]" />
                    online
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-medium text-slate-500">
                    <EyeOff className="h-3.5 w-3.5" />
                    Status online oculto
                  </span>
                )}
                {profile.cpfVerified && (
                  <>
                    <span className="text-slate-300">•</span>
                    <span className="inline-flex items-center gap-1 font-medium text-[#0E7A34]">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      CPF validado
                    </span>
                  </>
                )}
                {(profile.ratingCount ?? 0) > 0 && (
                  <>
                    <span className="text-slate-300">•</span>
                    <StarRatingBadge
                      average={profile.ratingAverage}
                      count={profile.ratingCount}
                    />
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onEditProfile}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Edit3 className="h-4 w-4" />
              Editar Perfil
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              <LogOut className="h-4 w-4" />
              Sair
            </button>
          </div>
        </div>
      </section>

      {/* Collapsible Settings Categories */}
      <div className="space-y-2.5">
        {/* 1. Perfis, Vitrine e Planos */}
        <AccordionSection
          id="commercial"
          title="Perfis, Vitrine e Planos"
          subtitle={`Modo atual: ${activeModeLabel} · Anuncie, Comissão, Wallet ID e proteção da vitrine`}
          icon={<Store className="h-5 w-5" />}
          badgeText={commercialBadge.text}
          badgeTone={commercialBadge.tone}
          isOpen={openCategory === 'commercial'}
          onToggle={handleToggleCategory}
        >
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Perfis e Planos
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Converse, faça chamadas e compre nas vitrines gratuitamente. Para vender ou gerenciar sua operação, selecione um perfil comercial abaixo.
                </p>
              </div>

              {hasCommercialActivation && (
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
                    planCycle.isDueToday
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : planCycle.effectiveStatus === 'expired'
                        ? 'border-orange-300 bg-orange-50 text-orange-900 hover:bg-orange-100'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <CreditCard className="h-4 w-4 text-[#0E7A34]" />
                  {planCycle.isDueToday
                    ? `Plano vence hoje (${formatPlanDatePtBr(planCycle.endsAt)}) — Renovar`
                    : planCycle.effectiveStatus === 'active'
                      ? planCycle.endsAt > 0
                        ? `Plano Ativo · ${planCycle.daysLeft}d (até ${formatPlanDatePtBr(planCycle.endsAt)})`
                        : 'Plano Ativo — R$ 59,90/mês'
                      : planCycle.effectiveStatus === 'trial'
                        ? `Teste: ${planCycle.daysLeft} dias restantes`
                        : 'Plano Expirado — Renovar +30d'}
                </button>
              )}
            </div>

            {hasCommercialActivation && planCycle.isDueToday && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    <strong>
                      Seu plano vence hoje ({formatPlanDatePtBr(planCycle.endsAt)})
                    </strong>{' '}
                    e expira amanhã ({formatPlanDatePtBr(planCycle.expiresAt)}). Renove agora para
                    estender +30 dias a partir do vencimento atual sem pausar sua vitrine.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700"
                >
                  Renovar +30 dias
                </button>
              </div>
            )}

            {hasCommercialActivation && !planCycle.isDueToday && planCycle.effectiveStatus === 'expired' && (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-orange-200 bg-orange-50 p-3.5 text-xs text-orange-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
                  <span>
                    <strong>Seu plano comercial expirou.</strong> Sua vitrine permanece salva e
                    nunca é apagada automaticamente — renove para reativar imediatamente por +30
                    dias.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className="shrink-0 rounded-lg bg-[#F97316] px-3 py-1.5 font-semibold text-white hover:bg-orange-600"
                >
                  Reativar +30 dias
                </button>
              </div>
            )}

            {profile.commercialBanned && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-900">
                    Modos Anuncie e Comissão temporariamente suspensos
                  </p>
                  <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                    Restrição comercial ativa
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  {profile.commercialBanReason
                    ? `Motivo registrado: ${profile.commercialBanReason}. `
                    : 'O acesso aos modos Anuncie e Comissão foi suspenso após ocorrência de entrega em apuração. '}
                  Suas conversas, chamadas de voz/vídeo, agenda e compras pessoais continuam funcionando normalmente.
                </p>
                {(onOpenCommercialAppeal || onOpenHelp) && (
                  <button
                    type="button"
                    onClick={onOpenCommercialAppeal || onOpenHelp}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0D2B3E] px-3.5 text-xs font-semibold text-white hover:bg-[#143d57]"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    Contatar suporte para revisão e reativação
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {/* Standard Free Mode */}
              <button
                type="button"
                onClick={() => onSelectMode('buyer')}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                  profile.commercialMode === 'buyer'
                    ? 'border-[#0E7A34] bg-emerald-50/60 ring-1 ring-[#0E7A34]'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <MessageSquare className="h-6 w-6 text-[#0E7A34]" />
                    {profile.commercialMode === 'buyer' && (
                      <CheckCircle2 className="h-5 w-5 text-[#0E7A34]" />
                    )}
                  </div>
                  <h4 className="mt-3 text-sm font-bold text-slate-900">
                    Uso Pessoal
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Mensagens instantâneas, chamadas de voz e vídeo, agenda de contatos e compras diretas nas vitrines.
                  </p>
                </div>
                <span className="mt-3 text-xs font-bold text-[#0E7A34]">
                  Gratuito para sempre
                </span>
              </button>

              {/* Manufacturer Mode */}
              <button
                type="button"
                onClick={() => onSelectMode('manufacturer')}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                  profile.commercialBanned
                    ? 'border-slate-200 bg-slate-50/80 opacity-75'
                    : profile.commercialMode === 'manufacturer'
                      ? 'border-[#0D2B3E] bg-slate-100 ring-1 ring-[#0D2B3E]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <Factory className="h-6 w-6 text-[#0D2B3E]" />
                    {profile.commercialMode === 'manufacturer' && !profile.commercialBanned && (
                      <CheckCircle2 className="h-5 w-5 text-[#0D2B3E]" />
                    )}
                  </div>
                  <h4 className="mt-3 text-sm font-bold text-slate-900">
                    Anuncie
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Anuncie produtos de qualquer categoria (veículos, eletrônicos, roupas, calçados, casa e geral), controle estoque e gerencie vendas.
                  </p>
                </div>
                <span className="mt-3 text-xs font-bold text-[#0D2B3E]">
                  {profile.commercialBanned
                    ? 'Suspenso · Em revisão pelo suporte'
                    : profile.manufacturerActivated
                      ? 'Perfil ativado • Abrir painel'
                      : 'CPF obrigatório · 30 dias grátis'}
                </span>
              </button>

              {/* Reseller Mode */}
              <button
                type="button"
                onClick={() => onSelectMode('reseller')}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                  profile.commercialBanned
                    ? 'border-slate-200 bg-slate-50/80 opacity-75'
                    : profile.commercialMode === 'reseller'
                      ? 'border-[#0E7A34] bg-emerald-50/60 ring-1 ring-[#0E7A34]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <Store className="h-6 w-6 text-[#0E7A34]" />
                    {profile.commercialMode === 'reseller' && !profile.commercialBanned && (
                      <CheckCircle2 className="h-5 w-5 text-[#0E7A34]" />
                    )}
                  </div>
                  <h4 className="mt-3 text-sm font-bold text-slate-900">
                    Comissão
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Conecte-se a anunciantes e fábricas parceiras, monte sua vitrine com cálculo automático de comissão e mantenha seus próprios anúncios visíveis juntos sem que eles sumam. O sistema separa o valor do anunciante da sua margem, ajudando a evitar que o valor do produto sobrecarregue o seu faturamento.
                  </p>
                </div>
                <span className="mt-3 text-xs font-bold text-[#0E7A34]">
                  {profile.commercialBanned
                    ? 'Suspenso · Em revisão pelo suporte'
                    : profile.resellerActivated
                      ? 'Perfil ativado • Abrir painel'
                      : 'CPF obrigatório · 30 dias grátis'}
                </span>
              </button>
            </div>

            {profile.commercialMode !== 'buyer' && (
              <div className="space-y-4 pt-1">
                {onSaveWalletId && (
                  <WalletIdSplitCard
                    currentWalletId={profile.asaasWalletId}
                    onSaveWalletId={onSaveWalletId}
                    roleHint={
                      profile.commercialMode === 'manufacturer'
                        ? 'Receba automaticamente o valor das suas vendas via Split Asaas nos pedidos.'
                        : 'Receba automaticamente sua comissão de vendas via Split Asaas nos pedidos.'
                    }
                  />
                )}

                <button
                  type="button"
                  onClick={onOpenCommercialPanel}
                  className="h-11 w-full rounded-xl bg-[#0E7A34] text-xs font-semibold text-white hover:bg-[#0B5D27]"
                >
                  Abrir Painel{' '}
                  {profile.commercialMode === 'manufacturer' ? 'Anuncie' : 'Comissão'}
                </button>
              </div>
            )}

            {profile.hasStorefront &&
              !profile.commercialBanned &&
              profile.subscriptionStatus !== 'expired' &&
              ownStorefrontItemCount > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0E7A34] text-white">
                        <Store className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {profile.commercialMode === 'manufacturer'
                            ? profile.factoryName || profile.storefrontName || 'Minha Vitrine'
                            : profile.storefrontName || 'Minha Vitrine'}
                        </p>
                        <p className="text-xs text-emerald-800">
                          Vitrine ativa · {ownStorefrontItemCount}{' '}
                          {ownStorefrontItemCount === 1
                            ? 'anúncio publicado'
                            : 'anúncios publicados'}
                        </p>
                      </div>
                    </div>
                    {onOpenOwnStorefront && (
                      <button
                        type="button"
                        onClick={onOpenOwnStorefront}
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#0E7A34] px-3.5 text-xs font-bold text-white hover:bg-[#0B5D27]"
                      >
                        <Store className="h-3.5 w-3.5" />
                        Abrir Vitrine
                      </button>
                    )}
                  </div>

                  <StorefrontProtectionCard
                    profile={profile}
                    onDeleteOwnStorefront={onDeleteOwnStorefront}
                    compact
                  />
                </div>
              )}
          </section>
        </AccordionSection>

        {/* 2. Conta e Privacidade */}
        <AccordionSection
          id="account"
          title="Conta e Privacidade"
          subtitle={`${presenceSummary} · ${deviceCountLabel} · Permissões e termos`}
          icon={<ShieldCheck className="h-5 w-5" />}
          isOpen={openCategory === 'account'}
          onToggle={handleToggleCategory}
        >
          {/* WhatsApp-Style Presence Privacy Controls (Online & Visto por último) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
                  {showOnlineStatus || showLastSeen ? (
                    <Eye className="h-5 w-5" />
                  ) : (
                    <EyeOff className="h-5 w-5 text-slate-600" />
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Visto por último e Online
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Escolha se seus contatos podem ver quando você está online ou o horário do seu último acesso.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={presenceSaving}
                onClick={() =>
                  void handleTogglePresence(
                    showOnlineStatus || showLastSeen
                      ? { showOnlineStatus: false, showLastSeen: false }
                      : { showOnlineStatus: true, showLastSeen: true }
                  )
                }
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-60 ${
                  !showOnlineStatus && !showLastSeen
                    ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34] hover:bg-emerald-100'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {!showOnlineStatus && !showLastSeen ? (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    Voltar a mostrar
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    Ficar invisível
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 transition hover:border-slate-300">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        showOnlineStatus ? 'bg-[#0E7A34]' : 'bg-slate-300'
                      }`}
                    />
                    Mostrar quando estou online
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {showOnlineStatus
                      ? 'Seus contatos veem "online" enquanto você usa o ChatFi.'
                      : 'Ninguém sabe quando você está com o ChatFi aberto.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showOnlineStatus}
                  disabled={presenceSaving}
                  onClick={() =>
                    void handleTogglePresence({
                      showOnlineStatus: !showOnlineStatus,
                      showLastSeen,
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                    showOnlineStatus ? 'bg-[#0E7A34]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      showOnlineStatus ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 transition hover:border-slate-300">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <Clock className="h-3.5 w-3.5 text-slate-600" />
                    Mostrar "visto por último"
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {showLastSeen
                      ? 'Exibe "visto por último hoje às HH:mm" ao sair.'
                      : 'O horário do seu último acesso fica oculto para todos.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showLastSeen}
                  disabled={presenceSaving}
                  onClick={() =>
                    void handleTogglePresence({
                      showOnlineStatus,
                      showLastSeen: !showLastSeen,
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                    showLastSeen ? 'bg-[#0E7A34]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      showLastSeen ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </label>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Como seus contatos veem você:</span>
              {showOnlineStatus && showLastSeen ? (
                <span className="text-[#0E7A34] font-medium">
                  online · visto por último hoje às{' '}
                  {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                </span>
              ) : showOnlineStatus ? (
                <span className="text-[#0E7A34] font-medium">
                  online (horário de último acesso oculto)
                </span>
              ) : showLastSeen ? (
                <span className="font-medium text-slate-700">
                  visto por último hoje às{' '}
                  {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}{' '}
                  (indicador online oculto)
                </span>
              ) : (
                <span className="font-medium text-slate-600">
                  Apenas "{cleanStatus}" — ninguém vê se você está online ou seu último acesso
                </span>
              )}
            </div>
          </section>

          {/* Connected Devices (Primary Session + Remote Disconnect) */}
          <ConnectedDevicesCard
            devices={connectedDevices}
            currentDeviceId={currentDeviceId}
            onDisconnectDevice={onDisconnectDevice}
          />

          {/* Privacy & Terms of Responsibility + In-App Account Deletion */}
          <PrivacyAndPermissionsCard
            consent={policyConsent}
            onOpenPolicies={onOpenPolicies}
            requiresPasswordForDeletion={requiresPasswordForDeletion}
            onDeleteAccount={onDeleteAccount}
          />
        </AccordionSection>

        {/* 3. Notificações e Aparência */}
        <AccordionSection
          id="notifications"
          title="Notificações e Aparência"
          subtitle="Alertas em tela bloqueada, tema claro/escuro, papel de parede e sons"
          icon={<Bell className="h-5 w-5" />}
          isOpen={openCategory === 'notifications'}
          onToggle={handleToggleCategory}
        >
          {/* Real-time Push Notifications Status, 1-Tap Activation & Test Dispatch */}
          <PushNotificationsCard authUser={authUser} onNotify={onNotify} />

          {/* Appearance: Light/Dark Theme & Custom Chat Wallpaper */}
          <AppearanceSettingsCard onNotify={onNotify} />

          {/* Custom Phone Sounds for Calls, Text Messages, and Audio Messages */}
          <CustomSoundsCard onNotify={onNotify} />
        </AccordionSection>

        {/* 4. Mídias e Armazenamento */}
        <AccordionSection
          id="media"
          title="Mídias e Armazenamento"
          subtitle="Download sob demanda de fotos e vídeos e espaço usado no aparelho"
          icon={<HardDrive className="h-5 w-5" />}
          isOpen={openCategory === 'media'}
          onToggle={handleToggleCategory}
        >
          {/* On-Demand vs Automatic Media Download Preference */}
          <MediaDownloadSettingsCard onNotify={onNotify} />

          {/* Local Media Storage Manager (per chat + manual cleanup) */}
          <StorageManagerCard onNotify={onNotify} />
        </AccordionSection>

        {/* 5. Backup e Dados */}
        <AccordionSection
          id="backup"
          title="Backup e Dados"
          subtitle="Salvar e restaurar conversas, fotos, vídeos e arquivos entre aparelhos"
          icon={<Database className="h-5 w-5" />}
          isOpen={openCategory === 'backup'}
          onToggle={handleToggleCategory}
        >
          {/* Portable Backup & Export with Category Selection + Cross-Device Restore */}
          <BackupAndExportCard
            ownerUid={profile.uid}
            ownerName={profile.name}
            onNotify={onNotify}
          />
        </AccordionSection>

        {/* 6. Ajuda e Sobre */}
        <AccordionSection
          id="help"
          title="Ajuda e Sobre"
          subtitle="Central de ajuda, suporte oficial ChatFi e instalar na tela inicial"
          icon={<LifeBuoy className="h-5 w-5" />}
          badgeText={
            openTicketCount > 0
              ? `${openTicketCount} chamado${openTicketCount === 1 ? '' : 's'}`
              : undefined
          }
          badgeTone="emerald"
          isOpen={openCategory === 'help'}
          onToggle={handleToggleCategory}
        >
          {/* Central de Ajuda e Suporte */}
          {onOpenHelp && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
                  <LifeBuoy className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Central de Ajuda e Suporte
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Tire dúvidas por perfil (Comprador, Comissão ou Anuncie), abra chamados ou fale diretamente com o Suporte Oficial ChatFi.
                    {openTicketCount > 0 && (
                      <span className="font-semibold text-[#0E7A34]">
                        {' '}· {openTicketCount} chamado(s) em andamento
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenHelp}
                className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0D2B3E] px-4 text-xs font-semibold text-white transition hover:bg-[#143d57]"
              >
                <HelpCircle className="h-4 w-4" />
                Abrir Ajuda e Suporte
              </button>
            </section>
          )}

          {/* PWA Install & Mobile Share Target Info */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0E7A34]" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Instalar ChatFi no Aparelho
                </h3>
                <p className="text-xs text-slate-500">
                  Adicione o ChatFi na tela inicial para abrir em tela cheia e fazê-lo aparecer automaticamente no botão <strong>Compartilhar</strong> do seu celular para enviar imagens, vídeos e áudios direto para suas conversas.
                </p>
              </div>
            </div>
            <PWAInstallButton />
          </section>
        </AccordionSection>
      </div>
    </div>
  );
};
