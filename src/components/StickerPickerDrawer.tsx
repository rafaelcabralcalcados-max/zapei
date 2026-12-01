import React, { useEffect, useRef, useState } from 'react';
import { Check, Sparkles, Star, Sticker, Trash2, X } from 'lucide-react';
import {
  getOrCreateStickerObjectUrl,
  getStarterStickerPreviewUrl,
  type SavedStickerRecord,
  STARTER_STICKER_PACK,
  type StarterStickerDef,
} from '../lib/stickerCollection';

interface StickerPickerDrawerProps {
  open: boolean;
  savedStickers: SavedStickerRecord[];
  sending: boolean;
  onClose: () => void;
  onSendSavedSticker: (sticker: SavedStickerRecord) => Promise<void> | void;
  onSendStarterSticker: (starter: StarterStickerDef) => Promise<void> | void;
  onRemoveSavedSticker: (id: string) => Promise<void> | void;
  onOpenStickerCreator: () => void;
}

export const StickerPickerDrawer: React.FC<StickerPickerDrawerProps> = ({
  open,
  savedStickers,
  sending,
  onClose,
  onSendSavedSticker,
  onSendStarterSticker,
  onRemoveSavedSticker,
  onOpenStickerCreator,
}) => {
  const [activeTab, setActiveTab] = useState<'saved' | 'pack'>(() =>
    savedStickers.length > 0 ? 'saved' : 'pack'
  );
  const [manageMode, setManageMode] = useState(false);
  const [starterPreviews, setStarterPreviews] = useState<Record<string, string>>({});
  const prevOpenRef = useRef(false);

  // Sync sensible default tab each time the drawer opens
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setManageMode(false);
      setActiveTab(savedStickers.length > 0 ? 'saved' : 'pack');
    }
    prevOpenRef.current = open;
  }, [open, savedStickers.length]);

  // Lazily render starter sticker previews ONLY when the ChatFi pack tab is open (zero idle battery cost)
  useEffect(() => {
    if (!open || activeTab !== 'pack') return undefined;
    let cancelled = false;
    for (const item of STARTER_STICKER_PACK) {
      if (starterPreviews[item.id]) continue;
      void getStarterStickerPreviewUrl(item.id)
        .then((url) => {
          if (cancelled) return;
          setStarterPreviews((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: url }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, starterPreviews]);

  if (!open) return null;

  return (
    <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-2.5 shadow-[0_-6px_20px_rgba(15,23,42,0.06)] sm:px-5">
      {/* Drawer Header & Tabs */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('saved');
              setManageMode(false);
            }}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
              activeTab === 'saved'
                ? 'bg-[#0E7A34] text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${activeTab === 'saved' ? 'fill-white' : ''}`} />
            <span>Favoritas ({savedStickers.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('pack');
              setManageMode(false);
            }}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
              activeTab === 'pack'
                ? 'bg-[#0E7A34] text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Sticker className="h-3.5 w-3.5" />
            <span>ChatFi Pack</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeTab === 'saved' && savedStickers.length > 0 && (
            <button
              type="button"
              onClick={() => setManageMode((v) => !v)}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold transition ${
                manageMode
                  ? 'border-emerald-300 bg-emerald-50 text-[#0E7A34]'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {manageMode ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Concluir</span>
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Gerenciar</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={sending}
            onClick={onOpenStickerCreator}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-100 disabled:opacity-60"
            title="Criar figurinha com IA ou imagem do aparelho"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Criar figurinha</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar figurinhas"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sticker Grid */}
      {activeTab === 'saved' ? (
        savedStickers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-5 text-center">
            <Star className="mx-auto h-6 w-6 text-slate-300" />
            <p className="mt-1.5 text-xs font-bold text-slate-700">
              Nenhuma figurinha salva nos favoritos ainda
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Toque em <strong>Criar figurinha</strong> para gerar por texto ou salve qualquer
              figurinha recebida nas conversas.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onOpenStickerCreator}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#0E7A34] px-3 text-xs font-bold text-white hover:bg-[#0B5D27]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Criar figurinha</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('pack')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <Sticker className="h-3.5 w-3.5" />
                <span>ChatFi Pack</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-6">
            {savedStickers.map((stk) => {
              const previewUrl = getOrCreateStickerObjectUrl(stk.id, stk.blob);
              return (
                <div key={stk.id} className="relative">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      if (manageMode) {
                        void onRemoveSavedSticker(stk.id);
                      } else {
                        void onSendSavedSticker(stk);
                      }
                    }}
                    title={
                      manageMode
                        ? 'Remover dos favoritos'
                        : `Enviar ${stk.label || 'figurinha'}`
                    }
                    className={`flex aspect-square w-full items-center justify-center rounded-xl border p-1.5 transition active:scale-95 disabled:opacity-50 ${
                      manageMode
                        ? 'border-red-200 bg-red-50/50 hover:bg-red-100/70'
                        : 'border-slate-100 bg-slate-50/70 hover:border-emerald-200 hover:bg-emerald-50/60'
                    }`}
                  >
                    <img
                      src={previewUrl}
                      alt={stk.label || 'Figurinha salva'}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-contain"
                    />
                  </button>
                  {manageMode && (
                    <span className="pointer-events-none absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-white shadow-sm">
                      <X className="h-3 w-3" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-6">
          {STARTER_STICKER_PACK.map((starter) => {
            const url = starterPreviews[starter.id];
            return (
              <button
                key={starter.id}
                type="button"
                disabled={sending}
                onClick={() => void onSendStarterSticker(starter)}
                title={`Enviar figurinha "${starter.label}"`}
                className="flex aspect-square w-full flex-col items-center justify-center rounded-xl border border-slate-100 bg-slate-50/70 p-1.5 transition hover:border-emerald-200 hover:bg-emerald-50/60 active:scale-95 disabled:opacity-50"
              >
                {url ? (
                  <img
                    src={url}
                    alt={starter.label}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <span className="text-2xl">{starter.emoji}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
