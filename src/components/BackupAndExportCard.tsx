import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_BACKUP_CATEGORIES,
  BACKUP_CATEGORY_LABELS,
  computeBackupInventory,
  exportPortableBackup,
  formatBackupDateTimePtBr,
  getLastBackupRecord,
  inspectBackupFile,
  MAX_BACKUP_INLINE_MEDIA_BYTES,
  MAX_BACKUP_TOTAL_EMBED_BYTES,
  restorePortableBackup,
  type BackupCategory,
  type BackupInspectPreview,
  type BackupInventory,
  type BackupRestoreResult,
  type LastBackupRecord,
} from '../lib/backupService';
import { formatBytesPtBr, subscribeLocalMediaChanges } from '../lib/localMediaCache';

interface BackupAndExportCardProps {
  ownerUid: string;
  ownerName: string;
  onNotify?: (message: string) => void;
}

const CATEGORY_META: Array<{
  id: BackupCategory;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  accentBg: string;
  accentText: string;
}> = [
  {
    id: 'texts',
    label: 'Textos',
    description: 'Mensagens de texto, localizações e cartões de pedido',
    icon: MessageSquare,
    accentBg: 'bg-emerald-50',
    accentText: 'text-[#0E7A34]',
  },
  {
    id: 'images',
    label: 'Imagens',
    description: 'Fotos enviadas e recebidas nas conversas',
    icon: ImageIcon,
    accentBg: 'bg-sky-50',
    accentText: 'text-sky-700',
  },
  {
    id: 'videos',
    label: 'Vídeos',
    description: 'Vídeos gravados ou recebidos (pode aumentar o tamanho)',
    icon: Film,
    accentBg: 'bg-purple-50',
    accentText: 'text-purple-700',
  },
  {
    id: 'files',
    label: 'Arquivos',
    description: 'PDFs, documentos e mensagens de áudio/voz',
    icon: FileText,
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
  },
];

export const BackupAndExportCard: React.FC<BackupAndExportCardProps> = ({
  ownerUid,
  ownerName,
  onNotify,
}) => {
  const [inventory, setInventory] = useState<BackupInventory | null>(null);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [selectedCategories, setSelectedCategories] = useState<Set<BackupCategory>>(
    () => new Set<BackupCategory>(ALL_BACKUP_CATEGORIES)
  );
  const [lastBackup, setLastBackup] = useState<LastBackupRecord | null>(() =>
    getLastBackupRecord(ownerUid)
  );

  const [validationError, setValidationError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; label: string } | null>(null);
  const [exportSuccessText, setExportSuccessText] = useState('');
  const [exportOmittedWarning, setExportOmittedWarning] = useState('');

  const [inspectingFile, setInspectingFile] = useState(false);
  const [importError, setImportError] = useState('');
  const [importPreview, setImportPreview] = useState<BackupInspectPreview | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const refreshInventory = useCallback(async () => {
    if (!ownerUid) return;
    setLoadingInventory(true);
    try {
      const next = await computeBackupInventory(ownerUid);
      setInventory(next);
    } finally {
      setLoadingInventory(false);
    }
  }, [ownerUid]);

  useEffect(() => {
    setLastBackup(getLastBackupRecord(ownerUid));
    void refreshInventory();
    return subscribeLocalMediaChanges(() => {
      void refreshInventory();
    });
  }, [ownerUid, refreshInventory]);

  const toggleCategory = (cat: BackupCategory) => {
    setSelectedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
    setValidationError('');
    setExportSuccessText('');
  };

  const handleSelectAll = () => {
    setSelectedCategories(new Set<BackupCategory>(ALL_BACKUP_CATEGORIES));
    setValidationError('');
    setExportSuccessText('');
  };

  const handleClearSelection = () => {
    setSelectedCategories(new Set<BackupCategory>());
    setExportSuccessText('');
  };

  const selectedCount = selectedCategories.size;
  const allSelected = selectedCount === ALL_BACKUP_CATEGORIES.length;

  const selectedTotals = useMemo(() => {
    if (!inventory) return { items: 0, bytes: 0, hasVideosOrFilesSelected: false, heavyBytes: 0 };
    let items = 0;
    let bytes = 0;
    let heavyBytes = 0;
    for (const cat of selectedCategories) {
      items += inventory.byCategory[cat].count;
      bytes += inventory.byCategory[cat].bytes;
      if (cat === 'videos' || cat === 'files') {
        heavyBytes += inventory.byCategory[cat].bytes;
      }
    }
    const hasVideosOrFilesSelected =
      selectedCategories.has('videos') || selectedCategories.has('files');
    return { items, bytes, hasVideosOrFilesSelected, heavyBytes };
  }, [inventory, selectedCategories]);

  const showHeavySizeWarning = selectedTotals.hasVideosOrFilesSelected;

  const handleExportBackup = async () => {
    setExportSuccessText('');
    setExportOmittedWarning('');
    if (selectedCategories.size === 0) {
      setValidationError(
        'Selecione pelo menos uma categoria (Textos, Imagens, Vídeos ou Arquivos) antes de gerar o backup.'
      );
      return;
    }

    setValidationError('');
    setExporting(true);
    setProgressInfo({ percent: 5, label: 'Preparando backup...' });
    try {
      const orderedCats = ALL_BACKUP_CATEGORIES.filter((c) => selectedCategories.has(c));
      const { record, backup } = await exportPortableBackup({
        ownerUid,
        ownerName,
        categories: orderedCats,
        onProgress: (percent, label) => setProgressInfo({ percent, label }),
      });
      setLastBackup(record);
      const catsLabel = orderedCats.map((c) => BACKUP_CATEGORY_LABELS[c]).join(', ');
      const omittedCount = backup.summary.omittedLargeMediaCount || 0;
      const omittedBytes = backup.summary.omittedLargeMediaBytes || 0;
      const omittedVideos = backup.summary.omittedLargeVideosCount || 0;
      if (omittedCount > 0) {
        const mediaLabel =
          omittedVideos === omittedCount
            ? `${omittedVideos} vídeo${omittedVideos === 1 ? '' : 's'} grande${omittedVideos === 1 ? '' : 's'}`
            : `${omittedCount} mídia${omittedCount === 1 ? '' : 's'} grande${omittedCount === 1 ? '' : 's'}`;
        setExportOmittedWarning(
          `Aviso: ${mediaLabel} (${formatBytesPtBr(omittedBytes)}) não ${omittedCount === 1 ? 'foi embutido' : 'foram embutidos'} diretamente no arquivo .chatfi.json para evitar travar o celular/navegador. As referências na conversa foram salvas no backup e os arquivos originais continuam salvos neste aparelho.`
        );
      }
      const msg = `Backup gerado e baixado (${formatBytesPtBr(record.fileSizeBytes)}) com: ${catsLabel}.`;
      setExportSuccessText(msg);
      onNotify?.(
        omittedCount > 0
          ? `${msg} (${omittedCount} mídia${omittedCount === 1 ? '' : 's'} grande${omittedCount === 1 ? '' : 's'} mantida${omittedCount === 1 ? '' : 's'} como referência leve).`
          : msg
      );
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'Não foi possível gerar o arquivo de backup.'
      );
    } finally {
      setExporting(false);
      window.setTimeout(() => setProgressInfo(null), 1200);
    }
  };

  const handleBackupFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError('');
    setRestoreResult(null);
    setImportPreview(null);
    setInspectingFile(true);
    try {
      const preview = await inspectBackupFile(ownerUid, file);
      setImportPreview(preview);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o arquivo de backup selecionado.'
      );
    } finally {
      setInspectingFile(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!importPreview || restoring) return;
    setImportError('');
    setRestoring(true);
    setProgressInfo({ percent: 8, label: 'Iniciando restauração...' });
    try {
      const res = await restorePortableBackup({
        ownerUid,
        backup: importPreview.backup,
        onProgress: (percent, label) => setProgressInfo({ percent, label }),
      });
      setRestoreResult(res);
      setImportPreview(null);
      await refreshInventory();

      const totalRestored = res.restoredMessages + res.restoredMedia;
      const totalSkipped = res.skippedMessages + res.skippedMedia;
      const toastMsg =
        totalRestored > 0
          ? `Backup restaurado: ${res.restoredMessages} mensage${res.restoredMessages === 1 ? 'm' : 'ns'} e ${res.restoredMedia} mídia${res.restoredMedia === 1 ? '' : 's'} adicionada${res.restoredMedia === 1 ? '' : 's'}${totalSkipped > 0 ? ` (${totalSkipped} já existentes ignorados)` : ''}.`
          : 'Todos os itens deste backup já estavam presentes neste aparelho (nada foi duplicado).';
      onNotify?.(toastMsg);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Erro ao restaurar o arquivo de backup.'
      );
    } finally {
      setRestoring(false);
      window.setTimeout(() => setProgressInfo(null), 1200);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#0E7A34]">
            <Archive className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Backup e Exportação</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Escolha o que incluir no arquivo portátil do ChatFi para guardar ou restaurar em outro
              aparelho.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refreshInventory()}
          disabled={loadingInventory || exporting || restoring}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingInventory ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {/* Explicit Storefront Protection Guarantee on Backup / Device Switch */}
      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
        <p className="leading-relaxed">
          <strong>Vitrines sempre protegidas:</strong> nenhuma vitrine é apagada automaticamente —
          mesmo ao trocar de aparelho celular ou importar/restaurar um backup neste ou em outro
          dispositivo. O backup restaura apenas conversas e mídias locais, mantendo sua vitrine
          intacta.
        </p>
      </div>

      {/* Last Backup Metadata Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-slate-700">
          <Clock className="h-4 w-4 shrink-0 text-[#0E7A34]" />
          {lastBackup ? (
            <span>
              <strong className="font-semibold text-slate-900">Último backup:</strong>{' '}
              {formatBackupDateTimePtBr(lastBackup.exportedAtMs)} ·{' '}
              {lastBackup.categories.map((c) => BACKUP_CATEGORY_LABELS[c]).join(', ')} (
              {formatBytesPtBr(lastBackup.fileSizeBytes)})
            </span>
          ) : (
            <span className="text-slate-600">
              <strong className="font-semibold text-slate-900">Último backup:</strong> Nenhum backup
              exportado neste aparelho ainda.
            </span>
          )}
        </div>
        {inventory && (
          <span className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
            {inventory.threadCount}{' '}
            {inventory.threadCount === 1 ? 'conversa local' : 'conversas locais'}
          </span>
        )}
      </div>

      {/* Selection Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-800">
          Selecione as categorias do backup ({selectedCount}/4)
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSelectAll}
            disabled={allSelected || exporting}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-bold text-[#0E7A34] transition hover:bg-emerald-100 disabled:opacity-50"
          >
            Selecionar todas (4 opções)
          </button>
          <button
            type="button"
            onClick={handleClearSelection}
            disabled={selectedCount === 0 || exporting}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            Limpar seleção
          </button>
        </div>
      </div>

      {/* 4 Category Checkboxes */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {CATEGORY_META.map((cat) => {
          const Icon = cat.icon;
          const checked = selectedCategories.has(cat.id);
          const stats = inventory?.byCategory[cat.id];
          const count = stats?.count ?? 0;
          const bytes = stats?.bytes ?? 0;

          return (
            <label
              key={cat.id}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                checked
                  ? 'border-[#0E7A34]/50 bg-emerald-50/40 ring-1 ring-[#0E7A34]/20'
                  : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleCategory(cat.id)}
                disabled={exporting}
                className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-[#0E7A34] accent-[#0E7A34] focus:ring-[#0E7A34]"
              />
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${cat.accentBg} ${cat.accentText}`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">{cat.label}</span>
                  <span className="shrink-0 rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">
                    {loadingInventory ? '...' : `${count} ${count === 1 ? 'item' : 'itens'}`}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{cat.description}</p>
                <p className="mt-1 font-mono text-[11px] font-semibold text-slate-600">
                  Tamanho estimado: {loadingInventory ? '...' : formatBytesPtBr(bytes)}
                </p>
              </div>
            </label>
          );
        })}
      </div>

      {/* Size Warning when Vídeos or Arquivos are included */}
      {showHeavySizeWarning && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="space-y-0.5">
            <p className="font-bold">Aviso de tamanho do arquivo de backup</p>
            <p className="leading-relaxed text-amber-900">
              Você selecionou{' '}
              {selectedCategories.has('videos') && selectedCategories.has('files')
                ? 'Vídeos e Arquivos'
                : selectedCategories.has('videos')
                  ? 'Vídeos'
                  : 'Arquivos'}
              . O tamanho estimado atual do pacote é de{' '}
              <strong>{formatBytesPtBr(selectedTotals.bytes)}</strong> (sendo{' '}
              <strong>{formatBytesPtBr(selectedTotals.heavyBytes)}</strong> de vídeos/arquivos), o
              que pode gerar um arquivo maior e levar alguns segundos extras para exportar ou
              transferir para outro aparelho.
            </p>
            {selectedCategories.has('videos') && (
              <p className="pt-1 leading-relaxed text-amber-900/95">
                <strong>Proteção contra travamentos:</strong> vídeos maiores que{' '}
                {formatBytesPtBr(MAX_BACKUP_INLINE_MEDIA_BYTES)} (ou acima de{' '}
                {formatBytesPtBr(MAX_BACKUP_TOTAL_EMBED_BYTES)} no pacote) não são embutidos
                diretamente no arquivo <code>.chatfi.json</code> — ficam salvos como referências
                leves para que o backup e a importação em outro aparelho nunca travem o navegador.
                {inventory && inventory.largeVideosCount > 0 && (
                  <>
                    {' '}
                    Detectado(s) atualmente:{' '}
                    <strong>
                      {inventory.largeVideosCount} vídeo
                      {inventory.largeVideosCount === 1 ? '' : 's'} grande
                      {inventory.largeVideosCount === 1 ? '' : 's'} (
                      {formatBytesPtBr(inventory.largeVideosBytes)})
                    </strong>
                    .
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Zero-Selection Warning */}
      {(validationError || selectedCount === 0) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span className="font-semibold">
            {validationError ||
              'Nenhuma categoria marcada. Selecione pelo menos uma opção (Textos, Imagens, Vídeos ou Arquivos) para gerar o backup.'}
          </span>
        </div>
      )}

      {/* Progress Bar during export/restore */}
      {progressInfo && (
        <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-950">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
              {progressInfo.label}
            </span>
            <span className="font-mono">{progressInfo.percent}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-100">
            <div
              className="h-full rounded-full bg-[#0E7A34] transition-all duration-200"
              style={{ width: `${Math.min(100, Math.max(5, progressInfo.percent))}%` }}
            />
          </div>
        </div>
      )}

      {/* Export Success Feedback */}
      {exportSuccessText && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
          <span className="font-semibold">{exportSuccessText}</span>
        </div>
      )}

      {/* Large Video Omitted Notice after Export */}
      {exportOmittedWarning && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span className="leading-relaxed font-medium">{exportOmittedWarning}</span>
        </div>
      )}

      {/* Primary Action Row: Export + Import */}
      <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => void handleExportBackup()}
          disabled={exporting || restoring}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white shadow-sm transition active:scale-[0.99] disabled:opacity-55 ${
            selectedCount === 0
              ? 'bg-slate-400 hover:bg-slate-500'
              : 'bg-[#0E7A34] hover:bg-[#0B5D27]'
          }`}
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4 shrink-0" />
          )}
          <span>
            {exporting
              ? 'Gerando backup...'
              : `Gerar e baixar backup (${selectedTotals.items} ${
                  selectedTotals.items === 1 ? 'item' : 'itens'
                })`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setImportError('');
            importInputRef.current?.click();
          }}
          disabled={exporting || restoring || inspectingFile}
          className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 transition hover:bg-slate-50 active:scale-[0.99] disabled:opacity-55"
        >
          {inspectingFile ? (
            <Loader2 className="h-4 w-4 animate-spin text-[#0E7A34]" />
          ) : (
            <Upload className="h-4 w-4 shrink-0 text-[#0E7A34]" />
          )}
          <span>Importar / Restaurar backup</span>
        </button>

        <input
          ref={importInputRef}
          type="file"
          accept=".json,.chatfi.json,application/json"
          onChange={handleBackupFileChosen}
          className="hidden"
        />
      </div>

      {/* Import Error */}
      {importError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span className="font-semibold">{importError}</span>
        </div>
      )}

      {/* Import Preview Confirmation Box */}
      {importPreview && (
        <div className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Resumo do backup selecionado
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Arquivo: <strong className="font-semibold">{importPreview.fileName}</strong> (
                {formatBytesPtBr(importPreview.fileSizeBytes)})
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Exportado em {formatBackupDateTimePtBr(importPreview.backup.exportedAtMs)} · Versão{' '}
                {importPreview.backup.version} · Origem: {importPreview.backup.sourceOwnerName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImportPreview(null)}
              aria-label="Cancelar importação"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-white hover:text-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Categories included in file */}
          <div className="flex flex-wrap gap-1.5">
            {importPreview.backup.categories.map((cat) => (
              <span
                key={cat}
                className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-[#0E7A34] ring-1 ring-emerald-200"
              >
                {BACKUP_CATEGORY_LABELS[cat]}
              </span>
            ))}
          </div>

          {/* Per-category breakdown */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200">
              <p className="text-[11px] font-semibold text-slate-500">Textos</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                {importPreview.backup.summary.textsCount}
              </p>
            </div>
            <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200">
              <p className="text-[11px] font-semibold text-slate-500">Imagens</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                {importPreview.backup.summary.imagesCount}
              </p>
            </div>
            <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200">
              <p className="text-[11px] font-semibold text-slate-500">Vídeos</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                {importPreview.backup.summary.videosCount}
              </p>
            </div>
            <div className="rounded-xl bg-white p-2.5 text-center ring-1 ring-slate-200">
              <p className="text-[11px] font-semibold text-slate-500">Arquivos</p>
              <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                {importPreview.backup.summary.filesCount}
              </p>
            </div>
          </div>

          {/* Deduplication preview */}
          <div className="rounded-xl bg-white/90 px-3 py-2 text-xs text-slate-700 ring-1 ring-sky-200/80">
            <p>
              <strong className="text-slate-900">Novos neste aparelho:</strong>{' '}
              {importPreview.newMessagesCount}{' '}
              {importPreview.newMessagesCount === 1 ? 'mensagem' : 'mensagens'} e{' '}
              {importPreview.newMediaCount}{' '}
              {importPreview.newMediaCount === 1 ? 'mídia' : 'mídias'}.
            </p>
            {(importPreview.duplicateMessagesCount > 0 ||
              importPreview.duplicateMediaCount > 0) && (
              <p className="mt-0.5 text-[11px] text-slate-500">
                {importPreview.duplicateMessagesCount} mensagens e{' '}
                {importPreview.duplicateMediaCount} mídias já existem neste aparelho e serão
                mantidas sem duplicação.
              </p>
            )}
            <p className="mt-1 text-[11px] font-medium text-[#0E7A34]">
              Sua vitrine, anúncios e parcerias existentes não serão apagados nem alterados por esta restauração.
            </p>
          </div>

          {/* Omitted large media warning on Import Preview */}
          {importPreview.omittedLargeMediaCount > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p className="leading-relaxed">
                <strong>Vídeos/mídias grandes não embutidos:</strong> este backup contém referência
                de{' '}
                <strong>
                  {importPreview.omittedLargeMediaCount}{' '}
                  {importPreview.omittedLargeVideosCount === importPreview.omittedLargeMediaCount
                    ? `vídeo${importPreview.omittedLargeMediaCount === 1 ? '' : 's'} grande${importPreview.omittedLargeMediaCount === 1 ? '' : 's'}`
                    : `mídia${importPreview.omittedLargeMediaCount === 1 ? '' : 's'} grande${importPreview.omittedLargeMediaCount === 1 ? '' : 's'}`}{' '}
                  ({formatBytesPtBr(importPreview.omittedLargeMediaBytes)})
                </strong>{' '}
                que não foram embutidos diretamente no arquivo <code>.chatfi.json</code> para evitar
                travamentos. As mensagens serão restauradas como referências leves e os arquivos
                originais permanecem no aparelho de origem.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportPreview(null)}
              disabled={restoring}
              className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmRestore()}
              disabled={restoring}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#0B5D27] disabled:opacity-50"
            >
              {restoring ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              <span>{restoring ? 'Restaurando...' : 'Confirmar restauração'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Restore Result Summary */}
      {restoreResult && (
        <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950">
          <div className="flex items-center gap-2 font-bold text-[#0E7A34]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Restauração concluída com sucesso!</span>
          </div>
          <p className="text-emerald-900">
            Restaurados: <strong>{restoreResult.restoredMessages}</strong>{' '}
            {restoreResult.restoredMessages === 1 ? 'mensagem' : 'mensagens'} e{' '}
            <strong>{restoreResult.restoredMedia}</strong>{' '}
            {restoreResult.restoredMedia === 1 ? 'mídia' : 'mídias'}
            {restoreResult.restoredThreads > 0
              ? ` em ${restoreResult.restoredThreads} ${
                  restoreResult.restoredThreads === 1 ? 'nova conversa' : 'novas conversas'
                }`
              : ''}
            .
          </p>
          {(restoreResult.skippedMessages > 0 || restoreResult.skippedMedia > 0) && (
            <p className="text-[11px] text-emerald-800/85">
              Sem duplicações: {restoreResult.skippedMessages} mensagens e{' '}
              {restoreResult.skippedMedia} mídias já existentes foram preservadas.
            </p>
          )}
          {restoreResult.omittedLargeMediaCount > 0 && (
            <p className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-relaxed text-amber-950">
              <strong>Atenção:</strong> {restoreResult.omittedLargeMediaCount}{' '}
              {restoreResult.omittedLargeVideosCount === restoreResult.omittedLargeMediaCount
                ? `vídeo${restoreResult.omittedLargeMediaCount === 1 ? '' : 's'} grande${restoreResult.omittedLargeMediaCount === 1 ? '' : 's'}`
                : `mídia${restoreResult.omittedLargeMediaCount === 1 ? '' : 's'} grande${restoreResult.omittedLargeMediaCount === 1 ? '' : 's'}`}{' '}
              ({formatBytesPtBr(restoreResult.omittedLargeMediaBytes)}) não estavam embutidos no
              arquivo <code>.chatfi.json</code> e aparecem nas conversas como referências leves,
              mantidos no aparelho original.
            </p>
          )}
          <p className="text-[11px] font-medium text-[#0E7A34]">
            Todas as vitrines existentes e sua vitrine comercial permaneceram integralmente preservadas.
          </p>
        </div>
      )}
    </section>
  );
};
