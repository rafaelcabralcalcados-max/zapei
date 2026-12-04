import React, { useState } from 'react';
import { BarChart3, Check, ChevronDown, ChevronUp, Lock, Plus, Trash2, Users, X } from 'lucide-react';
import type { GroupPoll, GroupPollVote } from '../types/zapei';
import { closeGroupPoll, togglePollVote } from '../lib/groupService';

interface GroupPollCardProps {
  poll?: GroupPoll;
  fallbackQuestion: string;
  votes: GroupPollVote[];
  myUid: string;
  myName: string;
  isMine: boolean;
  isAdmin: boolean;
  onNotify?: (msg: string) => void;
}

export const GroupPollCard: React.FC<GroupPollCardProps> = ({
  poll,
  fallbackQuestion,
  votes,
  myUid,
  myName,
  isMine,
  isAdmin,
  onNotify,
}) => {
  const [busyOption, setBusyOption] = useState<number | null>(null);
  const [closing, setClosing] = useState(false);
  const [showVoters, setShowVoters] = useState(false);

  if (!poll) {
    return (
      <div className="w-[min(240px,100%)] max-w-full pr-6 py-1">
        <div className="flex items-center gap-1.5 text-xs font-bold opacity-80">
          <BarChart3 className="h-4 w-4 shrink-0" />
          <span>Enquete</span>
        </div>
        <p className="mt-1 text-sm font-semibold">{fallbackQuestion}</p>
        <p className="mt-1 text-[11px] opacity-70">Carregando opções...</p>
      </div>
    );
  }

  const myVote = votes.find((v) => v.voterUid === myUid);
  const mySelected = myVote?.selectedIndices || [];
  const totalVoters = votes.filter((v) => v.selectedIndices.length > 0).length;
  const totalSelections = votes.reduce((acc, v) => acc + v.selectedIndices.length, 0);
  const canClose = !poll.closed && (poll.creatorId === myUid || isAdmin);

  const handleToggleOption = async (idx: number) => {
    if (poll.closed || busyOption !== null) return;
    setBusyOption(idx);
    try {
      await togglePollVote({
        poll,
        voterUid: myUid,
        voterName: myName,
        optionIndex: idx,
        currentSelectedIndices: mySelected,
      });
    } catch {
      onNotify?.('Não foi possível registrar seu voto agora.');
    } finally {
      setBusyOption(null);
    }
  };

  const handleClosePoll = async () => {
    if (!canClose || closing) return;
    setClosing(true);
    try {
      await closeGroupPoll(poll.groupId, poll.pollId);
      onNotify?.('Enquete encerrada.');
    } catch {
      onNotify?.('Não foi possível encerrar a enquete.');
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="w-[min(290px,100%)] max-w-full pr-5">
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide opacity-85">
        <BarChart3 className="h-3.5 w-3.5 shrink-0" />
        <span>Enquete</span>
        <span className="opacity-70">•</span>
        <span>{poll.closed ? 'Encerrada' : poll.allowMultiple ? 'Múltipla escolha' : '1 opção'}</span>
      </div>

      <p className="mt-1.5 text-sm font-bold leading-snug">{poll.question}</p>

      <div className="mt-2.5 space-y-1.5">
        {poll.options.map((optionLabel, idx) => {
          const optionVoters = votes.filter((v) => v.selectedIndices.includes(idx));
          const count = optionVoters.length;
          const pct = totalSelections > 0 ? Math.round((count / totalSelections) * 100) : 0;
          const isSelectedByMe = mySelected.includes(idx);

          return (
            <button
              key={idx}
              type="button"
              disabled={poll.closed || busyOption !== null}
              onClick={() => void handleToggleOption(idx)}
              className={`relative flex min-h-[44px] w-full flex-col justify-center overflow-hidden rounded-xl border px-3 py-2 text-left transition ${
                isMine
                  ? isSelectedByMe
                    ? 'border-white/60 bg-white/20 text-white'
                    : 'border-white/20 bg-black/15 text-white hover:bg-black/25'
                  : isSelectedByMe
                    ? 'border-[#0E7A34] bg-[#0E7A34]/10 text-slate-900'
                    : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
              } disabled:cursor-default`}
            >
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-300 ${
                  isMine ? 'bg-white/15' : 'bg-[#0E7A34]/15'
                }`}
                style={{ width: `${pct}%` }}
              />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border ${
                      isMine
                        ? isSelectedByMe
                          ? 'border-white bg-white text-[#0E7A34]'
                          : 'border-white/60'
                        : isSelectedByMe
                          ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                          : 'border-slate-400'
                    }`}
                  >
                    {isSelectedByMe && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <span className="truncate text-xs font-semibold">{optionLabel}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums opacity-90">
                  {count} ({pct}%)
                </span>
              </div>
              {showVoters && optionVoters.length > 0 && (
                <p className="relative z-10 mt-1 truncate pl-6 text-[10px] opacity-80">
                  {optionVoters.map((v) => v.voterName).join(', ')}
                </p>
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-85">
        <button
          type="button"
          onClick={() => setShowVoters((prev) => !prev)}
          className="inline-flex min-h-[28px] items-center gap-1 font-semibold underline-offset-2 hover:underline"
        >
          <Users className="h-3 w-3" />
          <span>
            {totalVoters} {totalVoters === 1 ? 'voto' : 'votos'}
          </span>
          {totalVoters > 0 &&
            (showVoters ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
        </button>

        {canClose && (
          <button
            type="button"
            disabled={closing}
            onClick={() => void handleClosePoll()}
            className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
              isMine
                ? 'bg-white/20 text-white hover:bg-white/30'
                : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
            }`}
          >
            <Lock className="h-3 w-3" />
            <span>{closing ? 'Encerrando...' : 'Encerrar'}</span>
          </button>
        )}
      </div>
    </div>
  );
};

interface CreateGroupPollModalProps {
  open: boolean;
  onClose: () => void;
  onCreatePoll: (params: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) => Promise<void>;
}

export const CreateGroupPollModal: React.FC<CreateGroupPollModalProps> = ({
  open,
  onClose,
  onCreatePoll,
}) => {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!open) return null;

  const validOptions = options.map((o) => o.trim()).filter(Boolean);
  const canSubmit = question.trim().length > 0 && validOptions.length >= 2 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onCreatePoll({
        question: question.trim(),
        options: validOptions,
        allowMultiple,
      });
      setQuestion('');
      setOptions(['', '']);
      setAllowMultiple(false);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao criar enquete.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
              <BarChart3 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Criar enquete</h3>
              <p className="text-xs text-slate-500">Votação leve em tempo real no grupo</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-700">Pergunta</label>
            <input
              type="text"
              maxLength={200}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ex.: Qual horário preferem para a entrega?"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-[#0E7A34]"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">Opções ({options.length}/6)</label>
              {options.length < 6 && (
                <button
                  type="button"
                  onClick={() => setOptions((prev) => [...prev, ''])}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-[#0E7A34] hover:bg-emerald-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Adicionar opção</span>
                </button>
              )}
            </div>

            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={opt}
                  onChange={(e) =>
                    setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  placeholder={`Opção ${idx + 1}`}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-[#0E7A34]"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remover opção"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2">
            <span className="text-sm font-medium text-slate-700">Permitir várias respostas</span>
            <input
              type="checkbox"
              checked={allowMultiple}
              onChange={(e) => setAllowMultiple(e.target.checked)}
              className="h-4 w-4 accent-[#0E7A34]"
            />
          </label>

          {errorMsg && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="min-h-[44px] rounded-xl bg-[#0E7A34] px-5 text-sm font-bold text-white transition hover:bg-[#0B6129] disabled:opacity-50"
            >
              {submitting ? 'Enviando...' : 'Enviar enquete'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
