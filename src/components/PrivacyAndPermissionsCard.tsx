import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { PolicyConsentRecord } from '../lib/policyConsent';

interface PrivacyAndPermissionsCardProps {
  consent: PolicyConsentRecord | null;
  onOpenPolicies: () => void;
  requiresPasswordForDeletion?: boolean;
  onDeleteAccount?: (params: { confirmText: string; password?: string }) => Promise<void>;
}

export const PrivacyAndPermissionsCard: React.FC<PrivacyAndPermissionsCardProps> = ({
  consent,
  onOpenPolicies,
  requiresPasswordForDeletion = false,
  onDeleteAccount,
}) => {
  const [showDeletePanel, setShowDeletePanel] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const phraseMatches =
    confirmText.trim().toUpperCase().replace(/\s+/g, ' ') === 'EXCLUIR CONTA';
  const canConfirm = Boolean(onDeleteAccount) && acknowledged && phraseMatches && !deleting;

  const handleConfirmDelete = async () => {
    if (!onDeleteAccount || !canConfirm) return;
    setDeleteError('');
    setDeleting(true);
    try {
      await onDeleteAccount({
        confirmText,
        password: password.trim() || undefined,
      });
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : 'Não foi possível excluir sua conta agora. Tente novamente.'
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0E7A34] text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                Privacidade e Termos de Uso
              </h2>
              {consent && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-[#0E7A34]">
                  <CheckCircle2 className="h-3 w-3" />
                  Aceito em {consent.acceptedAtLabel}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Consulte a Política de Responsabilidade, a Política de Privacidade (LGPD) ou gerencie a exclusão da sua conta no ChatFi.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPolicies}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <FileText className="h-4 w-4 text-[#0D2B3E]" />
            Ler políticas
          </button>
          {onDeleteAccount && (
            <button
              type="button"
              onClick={() => {
                setShowDeletePanel((prev) => !prev);
                setDeleteError('');
              }}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              <Trash2 className="h-4 w-4" />
              {showDeletePanel ? 'Cancelar exclusão' : 'Excluir conta'}
            </button>
          )}
        </div>
      </div>

      {onDeleteAccount && showDeletePanel && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="space-y-1">
              <p className="font-bold">Exclusão definitiva da conta e dados pessoais</p>
              <p className="leading-relaxed text-rose-800">
                Esta ação remove permanentemente seu perfil, contatos sincronizados, aparelhos conectados, diretório e sua credencial de acesso. Pedidos já pagos e eventuais bloqueios comerciais antifraude ativos são preservados conforme a lei.
              </p>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 select-none">
            <button
              type="button"
              role="checkbox"
              aria-checked={acknowledged}
              onClick={() => setAcknowledged((v) => !v)}
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                acknowledged
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-rose-300 bg-white text-transparent'
              }`}
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <span className="text-xs leading-snug text-rose-900">
              Compreendo que a exclusão é permanente e não pode ser desfeita depois de confirmada.
            </span>
          </label>

          {requiresPasswordForDeletion && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wide text-rose-900">
                Senha atual da conta (confirmação de segurança)
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Digite sua senha caso não tenha entrado agora"
                autoComplete="current-password"
                className="mt-1 h-10 w-full rounded-xl border border-rose-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-rose-500"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-rose-900">
              Digite exatamente: EXCLUIR CONTA
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="EXCLUIR CONTA"
              className="mt-1 h-10 w-full rounded-xl border border-rose-200 bg-white px-3 text-sm font-semibold uppercase tracking-wide text-slate-900 outline-none focus:border-rose-500"
            />
          </div>

          {deleteError && (
            <p className="rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-medium text-rose-700">
              {deleteError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowDeletePanel(false);
                setAcknowledged(false);
                setConfirmText('');
                setPassword('');
                setDeleteError('');
              }}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Voltar
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-50"
            >
              {deleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Excluindo conta...
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  Excluir minha conta permanentemente
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
