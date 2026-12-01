import React, { useEffect, useState } from 'react';
import { BatteryCharging, Check, Download, Hand } from 'lucide-react';
import {
  type MediaAutoDownloadMode,
  readMediaDownloadMode,
  saveMediaDownloadMode,
  subscribeMediaDownloadMode,
} from '../lib/mediaDownloadPrefs';

interface MediaDownloadSettingsCardProps {
  onNotify?: (message: string) => void;
}

export const MediaDownloadSettingsCard: React.FC<MediaDownloadSettingsCardProps> = ({
  onNotify,
}) => {
  const [mode, setMode] = useState<MediaAutoDownloadMode>(() => readMediaDownloadMode());

  useEffect(() => {
    return subscribeMediaDownloadMode(setMode);
  }, []);

  const handleSelectMode = (nextMode: MediaAutoDownloadMode) => {
    if (nextMode === mode) return;
    const saved = saveMediaDownloadMode(nextMode);
    setMode(saved);
    onNotify?.(
      saved === 'never'
        ? 'Download sob demanda ativado: áudios, vídeos, fotos e arquivos só baixam quando você clicar.'
        : 'Download automático ativado para áudios, vídeos, fotos e arquivos.'
    );
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex items-start gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
          <Download className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Download automático de mídias
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Mensagens de texto aparecem na hora. Escolha como áudios, vídeos, fotos e arquivos devem ser baixados neste aparelho.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => handleSelectMode('never')}
          aria-pressed={mode === 'never'}
          className={`flex min-h-[84px] flex-col justify-between gap-2 rounded-xl border p-3.5 text-left transition ${
            mode === 'never'
              ? 'border-[#0E7A34] bg-emerald-50/70 ring-1 ring-[#0E7A34]/30'
              : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Hand
                className={`h-4 w-4 shrink-0 ${
                  mode === 'never' ? 'text-[#0E7A34]' : 'text-slate-600'
                }`}
              />
              <span className="text-sm font-bold text-slate-900">
                Nunca baixar automaticamente
              </span>
            </div>
            {mode === 'never' && (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E7A34] text-white">
                <Check className="h-3 w-3" />
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            Baixa somente quando você tocar no arquivo. Economiza bateria, internet e memória do celular.
          </p>
        </button>

        <button
          type="button"
          onClick={() => handleSelectMode('auto')}
          aria-pressed={mode === 'auto'}
          className={`flex min-h-[84px] flex-col justify-between gap-2 rounded-xl border p-3.5 text-left transition ${
            mode === 'auto'
              ? 'border-[#0E7A34] bg-emerald-50/70 ring-1 ring-[#0E7A34]/30'
              : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Download
                className={`h-4 w-4 shrink-0 ${
                  mode === 'auto' ? 'text-[#0E7A34]' : 'text-slate-600'
                }`}
              />
              <span className="text-sm font-bold text-slate-900">
                Baixar mídias automaticamente
              </span>
            </div>
            {mode === 'auto' && (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E7A34] text-white">
                <Check className="h-3 w-3" />
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-slate-600">
            Baixa áudios, vídeos, fotos e arquivos automaticamente ao abrir a conversa para abrir direto.
          </p>
        </button>
      </div>

      <div className="flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600">
        <BatteryCharging className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
        <span>
          {mode === 'never'
            ? 'Modo econômico ativo: se o arquivo ainda estiver disponível na origem quando você tocar, o download acontece na hora no aparelho sem custo extra.'
            : 'Você pode voltar para o download sob demanda a qualquer momento para poupar bateria e espaço.'}
        </span>
      </div>
    </section>
  );
};
