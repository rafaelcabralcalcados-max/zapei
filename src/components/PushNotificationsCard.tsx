import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Loader2,
  Send,
  Smartphone,
  X,
} from 'lucide-react';
import {
  enableRealBackgroundCallPush,
  getBackgroundPushStatus,
  isIOSDevice,
  sendTestPushNotification,
  type BackgroundPushStatus,
} from '../lib/pushService';

const BANNER_DISMISS_SESSION_KEY = 'chatfi_push_banner_dismissed_v1';

interface PushGuideModalProps {
  mode: 'ios_install' | 'denied';
  onClose: () => void;
}

const PushGuideModal: React.FC<PushGuideModalProps> = ({ mode, onClose }) => {
  const isIOS = isIOSDevice();

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
              {mode === 'ios_install' ? (
                <Smartphone className="h-5 w-5" />
              ) : (
                <BellRing className="h-5 w-5" />
              )}
            </div>
            <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
              {mode === 'ios_install'
                ? 'Ativar notificações no iPhone'
                : 'Como liberar notificações neste aparelho'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === 'ios_install' ? (
          <div className="mt-3.5 space-y-2.5 text-xs leading-relaxed text-slate-600">
            <p>
              No iPhone, a Apple só permite notificações instantâneas quando o ChatFi é aberto pelo ícone da Tela de Início:
            </p>
            <ol className="list-decimal space-y-1.5 pl-4 text-slate-700">
              <li>
                Toque no botão <strong>Compartilhar</strong> (quadrado com seta para cima) na barra inferior do Safari.
              </li>
              <li>
                Role e toque em <strong>Adicionar à Tela de Início</strong> e depois em <strong>Adicionar</strong>.
              </li>
              <li>
                Abra o ChatFi pelo ícone criado na tela inicial e toque em <strong>Permitir</strong> quando solicitado.
              </li>
            </ol>
          </div>
        ) : (
          <div className="mt-3.5 space-y-2.5 text-xs leading-relaxed text-slate-600">
            <p>
              As notificações do ChatFi foram bloqueadas anteriormente neste navegador ou aparelho. Para reativar:
            </p>
            {isIOS ? (
              <ol className="list-decimal space-y-1.5 pl-4 text-slate-700">
                <li>
                  Abra os <strong>Ajustes</strong> do iPhone e procure por <strong>Notificações</strong>.
                </li>
                <li>
                  Selecione o aplicativo <strong>ChatFi</strong> na lista.
                </li>
                <li>
                  Ative <strong>Permitir Notificações</strong>, <strong>Sons</strong> e <strong>Banners</strong>.
                </li>
              </ol>
            ) : (
              <ol className="list-decimal space-y-1.5 pl-4 text-slate-700">
                <li>
                  Toque no <strong>cadeado</strong> (ou ícone de ajustes) ao lado do endereço no topo do navegador, ou segure o ícone do <strong>ChatFi</strong> na tela inicial e toque em <strong>Informações do app</strong>.
                </li>
                <li>
                  Entre em <strong>Permissões → Notificações</strong> e marque como <strong>Permitir</strong>.
                </li>
                <li>
                  Volte para o ChatFi e toque em <strong>Testar notificação</strong> para confirmar.
                </li>
              </ol>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white transition hover:bg-[#0B5D27]"
        >
          Entendi
        </button>
      </div>
    </div>
  );
};

interface PushActivationBannerProps {
  authUser: User | null;
  onNotify?: (message: string) => void;
}

/**
 * Compact WhatsApp-style 1-tap notification activation banner shown at the top of Conversas
 * ONLY when background notifications are not yet active on this device.
 */
export const PushActivationBanner: React.FC<PushActivationBannerProps> = ({
  authUser,
  onNotify,
}) => {
  const [status, setStatus] = useState<BackgroundPushStatus | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(BANNER_DISMISS_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [guideMode, setGuideMode] = useState<'ios_install' | 'denied' | null>(null);

  const refreshStatus = useCallback(async () => {
    const next = await getBackgroundPushStatus();
    setStatus(next);
  }, []);

  useEffect(() => {
    void refreshStatus();
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshStatus();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshStatus, authUser]);

  if (
    dismissed ||
    status === 'loading' ||
    status === 'enabled' ||
    status === 'unsupported'
  ) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(BANNER_DISMISS_SESSION_KEY, '1');
    } catch {
      // ignore
    }
  };

  const handleActivate = async () => {
    if (!authUser || busy) return;
    if (status === 'ios_needs_install') {
      setGuideMode('ios_install');
      return;
    }
    if (status === 'denied') {
      setGuideMode('denied');
      return;
    }
    setBusy(true);
    try {
      const res = await enableRealBackgroundCallPush(authUser);
      setStatus(res.status);
      onNotify?.(res.message);
      if (res.status === 'denied') {
        setGuideMode('denied');
      } else if (res.status === 'ios_needs_install') {
        setGuideMode('ios_install');
      }
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : 'Não foi possível ativar notificações agora. Tente novamente.'
      );
    } finally {
      setBusy(false);
    }
  };

  const isDenied = status === 'denied';
  const isIosInstall = status === 'ios_needs_install';

  return (
    <>
      <div className="mx-3 mt-2.5 mb-1 flex items-center gap-2.5 rounded-2xl border border-emerald-200/90 bg-emerald-50/90 px-3 py-2.5 shadow-2xs">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            isDenied
              ? 'bg-amber-100 text-amber-700'
              : 'bg-[#0E7A34] text-white'
          }`}
        >
          {isDenied ? (
            <BellOff className="h-4 w-4" />
          ) : isIosInstall ? (
            <Smartphone className="h-4 w-4" />
          ) : (
            <BellRing className="h-4 w-4" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold leading-tight text-slate-900">
            {isDenied
              ? 'Notificações bloqueadas'
              : isIosInstall
                ? 'Receber alertas no iPhone'
                : 'Ativar alertas de mensagens'}
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
            {isDenied
              ? 'Libere nas configurações para o celular bipar na hora.'
              : isIosInstall
                ? 'Adicione o ChatFi à Tela de Início para receber na hora.'
                : 'Receba mensagens e ligações na hora, mesmo com o app fechado.'}
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleActivate()}
          className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 rounded-xl bg-[#0E7A34] px-3 text-[11px] font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : isDenied ? (
            'Liberar'
          ) : isIosInstall ? (
            'Como instalar'
          ) : (
            'Ativar'
          )}
        </button>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dispensar aviso"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-emerald-100/80 hover:text-slate-700"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {guideMode && (
        <PushGuideModal mode={guideMode} onClose={() => setGuideMode(null)} />
      )}
    </>
  );
};

interface PushNotificationsCardProps {
  authUser: User | null;
  onNotify?: (message: string) => void;
}

/**
 * Settings card inside "Notificações e Aparência" for 1-tap activation,
 * live status, Android/iOS battery tips, and real end-to-end test push dispatch.
 */
export const PushNotificationsCard: React.FC<PushNotificationsCardProps> = ({
  authUser,
  onNotify,
}) => {
  const [status, setStatus] = useState<BackgroundPushStatus | 'loading'>('loading');
  const [activating, setActivating] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [guideMode, setGuideMode] = useState<'ios_install' | 'denied' | null>(null);

  const refreshStatus = useCallback(async () => {
    const next = await getBackgroundPushStatus();
    setStatus(next);
  }, []);

  useEffect(() => {
    void refreshStatus();
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshStatus();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshStatus, authUser]);

  const handleActivate = async () => {
    if (!authUser || activating) return;
    if (status === 'ios_needs_install') {
      setGuideMode('ios_install');
      return;
    }
    if (status === 'denied') {
      setGuideMode('denied');
      return;
    }
    setActivating(true);
    setTestFeedback(null);
    try {
      const res = await enableRealBackgroundCallPush(authUser);
      setStatus(res.status);
      onNotify?.(res.message);
      setTestFeedback({ ok: res.status === 'enabled', text: res.message });
      if (res.status === 'denied') {
        setGuideMode('denied');
      } else if (res.status === 'ios_needs_install') {
        setGuideMode('ios_install');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível ativar as notificações neste aparelho.';
      onNotify?.(msg);
      setTestFeedback({ ok: false, text: msg });
    } finally {
      setActivating(false);
    }
  };

  const handleSendTest = async () => {
    if (!authUser || testing) return;
    setTesting(true);
    setTestFeedback(null);
    try {
      const res = await sendTestPushNotification(authUser);
      await refreshStatus();
      setTestFeedback({ ok: res.ok, text: res.message });
      onNotify?.(res.message);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Falha ao enviar notificação de teste.';
      setTestFeedback({ ok: false, text: msg });
      onNotify?.(msg);
    } finally {
      setTesting(false);
    }
  };

  const statusMeta = (() => {
    switch (status) {
      case 'enabled':
        return {
          label: 'Ativadas neste aparelho',
          badgeClass: 'bg-emerald-100 text-[#0E7A34]',
          icon: <CheckCircle2 className="h-5 w-5 text-[#0E7A34]" />,
          description:
            'Este aparelho está registrado para receber alertas de mensagens e ligações mesmo com o ChatFi fechado ou a tela bloqueada.',
        };
      case 'ios_needs_install':
        return {
          label: 'Instale na Tela de Início (iPhone)',
          badgeClass: 'bg-amber-100 text-amber-900',
          icon: <Smartphone className="h-5 w-5 text-amber-600" />,
          description:
            'No iPhone, as notificações só funcionam quando o ChatFi é adicionado à Tela de Início pelo Safari e aberto pelo ícone.',
        };
      case 'denied':
        return {
          label: 'Bloqueadas no aparelho',
          badgeClass: 'bg-red-100 text-red-700',
          icon: <BellOff className="h-5 w-5 text-red-600" />,
          description:
            'A permissão de notificações está negada no navegador ou nos ajustes do celular. Libere para voltar a receber alertas na hora.',
        };
      case 'unsupported':
        return {
          label: 'Indisponível neste navegador',
          badgeClass: 'bg-slate-100 text-slate-600',
          icon: <AlertCircle className="h-5 w-5 text-slate-500" />,
          description:
            'Este navegador não oferece suporte a notificações em segundo plano. Use Chrome no Android ou Safari (Tela de Início) no iPhone.',
        };
      default:
        return {
          label: 'Aguardando ativação',
          badgeClass: 'bg-amber-100 text-amber-900',
          icon: <Bell className="h-5 w-5 text-[#0E7A34]" />,
          description:
            'Ative em 1 toque para que o celular bipe e mostre suas mensagens e ligações imediatamente, mesmo com o aplicativo fechado.',
        };
    }
  })();

  return (
    <>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50">
              {statusMeta.icon}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Notificações em Tempo Real (Tela Bloqueada)
                </h3>
                {status !== 'loading' && (
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}
                  >
                    {statusMeta.label}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                {statusMeta.description}
              </p>
            </div>
          </div>
        </div>

        {testFeedback && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              testFeedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-[#0E7A34]'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {testFeedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {status !== 'enabled' && status !== 'unsupported' && (
            <button
              type="button"
              disabled={activating || !authUser}
              onClick={() => void handleActivate()}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
            >
              {activating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <BellRing className="h-4 w-4" />
              )}
              <span>
                {status === 'ios_needs_install'
                  ? 'Ver passo a passo no iPhone'
                  : status === 'denied'
                    ? 'Ver como liberar'
                    : 'Ativar notificações agora'}
              </span>
            </button>
          )}

          {status === 'enabled' && (
            <button
              type="button"
              disabled={testing || !authUser}
              onClick={() => void handleSendTest()}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>{testing ? 'Enviando teste...' : 'Testar notificação neste aparelho'}</span>
            </button>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          Dica no Android (Samsung, Xiaomi, Motorola): se o celular atrasar alertas com a tela apagada, abra <strong>Informações do app (Chrome / ChatFi) → Bateria</strong> e marque <strong>Sem restrições</strong>.
        </p>
      </section>

      {guideMode && (
        <PushGuideModal mode={guideMode} onClose={() => setGuideMode(null)} />
      )}
    </>
  );
};
