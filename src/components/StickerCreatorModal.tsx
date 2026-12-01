import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ImagePlus,
  Loader2,
  RotateCcw,
  Share2,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  createStickerBlobFromFile,
  generateAiStickerBlob,
  saveStickerFromBlob,
  type StickerArtStyle,
} from '../lib/stickerCollection';
import { formatBytesPtBr } from '../lib/localMediaCache';

interface StickerCreatorModalProps {
  onClose: () => void;
  onShareSticker: (blob: Blob, savedStickerId?: string) => Promise<void> | void;
  onNotify?: (message: string) => void;
}

const STYLE_OPTIONS: ReadonlyArray<{ id: StickerArtStyle; label: string }> = [
  { id: '3d', label: 'Adesivo 3D' },
  { id: 'cartoon', label: 'Cartoon' },
  { id: 'minimal', label: 'Minimalista' },
];

export const StickerCreatorModal: React.FC<StickerCreatorModalProps> = ({
  onClose,
  onShareSticker,
  onNotify,
}) => {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState<StickerArtStyle>('3d');
  const [generating, setGenerating] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [preview, setPreview] = useState<{
    blob: Blob;
    url: string;
    label: string;
    savedId?: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const setPreviewState = (
    next: { blob: Blob; url: string; label: string; savedId?: string } | null
  ) => {
    if (previewUrlRef.current && previewUrlRef.current !== next?.url) {
      try {
        URL.revokeObjectURL(previewUrlRef.current);
      } catch {
        // ignore revoke errors
      }
    }
    previewUrlRef.current = next?.url || null;
    setPreview(next);
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        try {
          URL.revokeObjectURL(previewUrlRef.current);
        } catch {
          // ignore revoke errors
        }
        previewUrlRef.current = null;
      }
    };
  }, []);

  const handleGenerateAi = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = prompt.trim();
    if (clean.length < 2 || generating) {
      if (clean.length < 2) {
        setErrorMsg('Digite o que você quer na figurinha (mínimo 2 letras).');
      }
      return;
    }

    setErrorMsg('');
    setGenerating(true);
    try {
      const blob = await generateAiStickerBlob({ prompt: clean, style });
      const url = URL.createObjectURL(blob);
      setPreviewState({
        blob,
        url,
        label: clean.slice(0, 48),
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar a figurinha agora. Tente novamente.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleLocalFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg('');
    setGenerating(true);
    try {
      const blob = await createStickerBlobFromFile(file);
      const url = URL.createObjectURL(blob);
      const cleanName = file.name.replace(/\.[^.]+$/, '').trim() || 'Figurinha';
      setPreviewState({
        blob,
        url,
        label: cleanName.slice(0, 48),
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível carregar a imagem selecionada.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveToCollection = async () => {
    if (!preview || saving || preview.savedId) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const { record, alreadyExisted } = await saveStickerFromBlob({
        blob: preview.blob,
        label: preview.label,
      });
      setPreview((prev) => (prev ? { ...prev, savedId: record.id } : null));
      onNotify?.(
        alreadyExisted
          ? 'Essa figurinha já estava salva na sua coleção!'
          : 'Figurinha salva na sua coleção!'
      );
    } catch {
      setErrorMsg('Não foi possível salvar a figurinha na sua coleção.');
    } finally {
      setSaving(false);
    }
  };

  const handleShareInChat = async () => {
    if (!preview || sharing) return;
    setSharing(true);
    setErrorMsg('');
    try {
      await onShareSticker(preview.blob, preview.savedId);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível enviar a figurinha agora.'
      );
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={() => {
        if (!generating && !sharing) onClose();
      }}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl pb-safe sm:rounded-3xl sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => void handleLocalFilePicked(e)}
          className="hidden"
        />

        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Criar figurinha</h3>
              <p className="text-[11px] text-slate-500">
                Descreva em texto para a IA criar ou escolha uma imagem leve
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={generating || sharing}
            onClick={onClose}
            aria-label="Fechar criador de figurinhas"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[80dvh] space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {/* Prompt Form */}
          <form onSubmit={(e) => void handleGenerateAi(e)} className="space-y-3">
            <div>
              <label
                htmlFor="chatfi-sticker-prompt"
                className="mb-1.5 block text-xs font-bold text-slate-700"
              >
                O que você quer na figurinha?
              </label>
              <textarea
                id="chatfi-sticker-prompt"
                rows={2}
                maxLength={260}
                value={prompt}
                disabled={generating || sharing}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ex.: Gatinho fofo dando joinha com óculos escuros"
                className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15 disabled:opacity-60"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                <span>Estilo visual</span>
                <span>{prompt.trim().length}/260</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={generating || sharing}
                  onClick={() => setStyle(opt.id)}
                  className={`min-h-[38px] rounded-xl border px-2 text-xs font-bold transition ${
                    style === opt.id
                      ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="submit"
                disabled={generating || sharing || prompt.trim().length < 2}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] active:scale-95 disabled:opacity-55"
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Gerando imagem...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>{preview ? 'Gerar novamente' : 'Gerar figurinha'}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={generating || sharing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-55"
                title="Criar figurinha a partir de uma imagem do aparelho"
              >
                <ImagePlus className="h-4 w-4 text-[#0E7A34]" />
                <span>Imagem do aparelho</span>
              </button>
            </div>
          </form>

          {/* Clear Blocked / Error Message */}
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <p className="leading-relaxed">{errorMsg}</p>
            </div>
          )}

          {/* Lightweight Sticker Preview + Save / Share Actions */}
          {preview && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Prévia da figurinha</span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-slate-500">
                    {formatBytesPtBr(preview.blob.size)}
                  </span>
                  <button
                    type="button"
                    disabled={generating || sharing}
                    onClick={() => setPreviewState(null)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Limpar</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white py-3">
                <img
                  src={preview.url}
                  alt={preview.label || 'Prévia da figurinha'}
                  className="h-40 w-40 object-contain"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={saving || sharing || Boolean(preview.savedId)}
                  onClick={() => void handleSaveToCollection()}
                  className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition active:scale-95 ${
                    preview.savedId
                      ? 'border-emerald-300 bg-emerald-50 text-[#0E7A34]'
                      : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : preview.savedId ? (
                    <Check className="h-4 w-4 text-[#0E7A34]" />
                  ) : (
                    <Star className="h-4 w-4 text-[#0E7A34]" />
                  )}
                  <span>{preview.savedId ? 'Salva na coleção' : 'Salvar na coleção'}</span>
                </button>

                <button
                  type="button"
                  disabled={sharing}
                  onClick={() => void handleShareInChat()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#0E7A34] px-3 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] active:scale-95 disabled:opacity-60"
                >
                  {sharing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="h-4 w-4" />
                      <span>Compartilhar</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
