import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { UserProfile } from '../types/zapei';

interface StorefrontProtectionCardProps {
  profile: UserProfile;
  onDeleteOwnStorefront?: (confirmText: string) => Promise<void>;
  compact?: boolean;
}

const CONFIRM_PHRASE = 'EXCLUIR VITRINE';

export const StorefrontProtectionCard: React.FC<StorefrontProtectionCardProps> = ({
  profile,
  onDeleteOwnStorefront,
  compact = false,
}) => {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [ownerConfirmedCheck, setOwnerConfirmedCheck] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const hasOwnedStorefront = Boolean(
    profile.hasStorefront ||
      profile.manufacturerActivated ||
      profile.resellerActivated ||
      profile.commercialMode === 'manufacturer' ||
      profile.commercialMode === 'reseller'
  );

  const normalizedInput = confirmInput.trim().toUpperCase().replace(/\s+/g, ' ');
  const canConfirmDelete =
    ownerConfirmedCheck && normalizedInput === CONFIRM_PHRASE && !deleting;

  const handleConfirmDelete = async () => {
    if (!onDeleteOwnStorefront || !canConfirmDelete) return;
    setErrorMsg('');
    setDeleting(true);
    try {
      await onDeleteOwnStorefront(confirmInput);
      setConfirmOpen(false);
      setOwnerConfirmedCheck(false);
      setConfirmInput('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível excluir sua vitrine agora. Tente novamente.'
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border border-emerald-200 bg-emerald-50/55 ${
        compact ? 'p-4' : 'p-5'
      } space-y-3`}
    >
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-[#0E7A34]">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-slate-900">
            Proteção de Vitrine · Nenhuma vitrine é apagada automaticamente
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-700">
            No ChatFi, suas vitrines e anúncios permanecem sempre protegidos e vinculados à sua conta:
          </p>
          <ul className="mt-2 space-y-1 text-xs text-slate-700">
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
              <span>
                <strong>Troca de aparelho celular:</strong> entrar em outro celular ou assumir um novo aparelho principal preserva integralmente sua vitrine.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
              <span>
                <strong>Restauração de backup:</strong> importar ou restaurar um arquivo{' '}
                <code>.chatfi.json</code> recupera apenas conversas/mídias locais e nunca apaga nem sobrescreve vitrines existentes.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
              <span>
                <strong>Desvincular parceria:</strong> encerrar ou remover uma parceria apenas{' '}
                <strong>desvincula</strong> o relacionamento comercial, sem apagar a vitrine de nenhum participante.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
              <span>
                <strong>Exclusão exclusiva pelo dono:</strong> somente o próprio dono da vitrine pode excluí-la, mediante confirmação explícita.
              </span>
            </li>
          </ul>
        </div>
      </div>

      {hasOwnedStorefront && onDeleteOwnStorefront && (
        <div className="border-t border-emerald-200/80 pt-3">
          {!confirmOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-slate-600">
                Deseja encerrar e excluir permanentemente apenas a sua vitrine comercial?
              </p>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setOwnerConfirmedCheck(false);
                  setConfirmInput('');
                  setConfirmOpen(true);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 transition hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir minha vitrine
              </button>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-red-200 bg-white p-3.5">
              <div className="flex items-start gap-2 text-xs text-red-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-bold">
                    Confirmar exclusão da sua vitrine (ação exclusiva do dono)
                  </p>
                  <p className="mt-0.5 leading-relaxed text-slate-600">
                    Ao confirmar, sua vitrine comercial (
                    <strong>{profile.storefrontName || profile.factoryName || profile.name}</strong>
                    ) será removida e sua conta voltará ao perfil pessoal. Suas conversas, contatos, ligações e avaliações permanecem intactos.
                  </p>
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={ownerConfirmedCheck}
                  onChange={(e) => setOwnerConfirmedCheck(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-red-600"
                />
                <span>
                  Confirmo que sou o próprio dono desta vitrine e desejo excluí-la explicitamente.
                </span>
              </label>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700">
                  Digite <span className="font-mono font-bold text-red-700">{CONFIRM_PHRASE}</span>{' '}
                  para confirmar:
                </label>
                <input
                  type="text"
                  value={confirmInput}
                  onChange={(e) => {
                    setConfirmInput(e.target.value);
                    setErrorMsg('');
                  }}
                  placeholder={CONFIRM_PHRASE}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 font-mono text-xs font-bold uppercase text-slate-900 focus:border-red-500 focus:bg-white focus:outline-none"
                />
              </div>

              {errorMsg && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs font-medium text-red-700">
                  {errorMsg}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setConfirmOpen(false);
                    setOwnerConfirmedCheck(false);
                    setConfirmInput('');
                    setErrorMsg('');
                  }}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!canConfirmDelete}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-3.5 text-xs font-bold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Excluindo vitrine...
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-3.5 w-3.5" />
                      Confirmar exclusão da minha vitrine
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
