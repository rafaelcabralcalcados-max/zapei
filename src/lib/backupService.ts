import type { ChatMessage, ChatThreadSummary } from '../types/zapei';
import {
  getExistingLocalMessageIds,
  loadAllLocalMessagesForOwner,
  loadLocalThreads,
  upsertLocalChatMessagesBatch,
  type UpsertLocalMessageInput,
} from './localChatStore';
import {
  getAllLocalMediaRecords,
  getExistingLocalMediaIds,
  saveLocalMedia,
  type CachedMediaType,
  type LocalMediaRecord,
} from './localMediaCache';
import { blobToDataUrl, dataUrlToBlob } from './phoneUtils';

export type BackupCategory = 'texts' | 'images' | 'videos' | 'files';

export const ALL_BACKUP_CATEGORIES: readonly BackupCategory[] = [
  'texts',
  'images',
  'videos',
  'files',
] as const;

export const BACKUP_CATEGORY_LABELS: Record<BackupCategory, string> = {
  texts: 'Textos',
  images: 'Imagens',
  videos: 'Vídeos',
  files: 'Arquivos',
};

export interface CategoryStats {
  count: number;
  bytes: number;
}

export interface BackupInventory {
  byCategory: Record<BackupCategory, CategoryStats>;
  totalItems: number;
  totalBytes: number;
  threadCount: number;
}

export interface LastBackupRecord {
  exportedAtIso: string;
  exportedAtMs: number;
  categories: BackupCategory[];
  totalMessages: number;
  totalMediaFiles: number;
  fileSizeBytes: number;
  fileName: string;
}

export interface PortableBackupMediaItem {
  messageId: string;
  chatId: string;
  peerUid: string;
  peerName: string;
  senderId: string;
  mediaType: CachedMediaType;
  mimeType: string;
  sizeBytes: number;
  durationLabel?: string;
  caption?: string;
  fileName?: string;
  savedAtMs: number;
  category: Exclude<BackupCategory, 'texts'>;
  dataUrl: string;
}

export interface PortableBackupFile {
  format: 'chatfi-backup';
  version: 1;
  app: 'ChatFi';
  exportedAtIso: string;
  exportedAtMs: number;
  sourceOwnerUid: string;
  sourceOwnerName: string;
  categories: BackupCategory[];
  summary: {
    textsCount: number;
    imagesCount: number;
    videosCount: number;
    filesCount: number;
    totalMessages: number;
    totalMediaFiles: number;
    totalMediaBytes: number;
    threadCount: number;
  };
  threads: ChatThreadSummary[];
  messages: ChatMessage[];
  media: PortableBackupMediaItem[];
}

export interface BackupInspectPreview {
  fileName: string;
  fileSizeBytes: number;
  backup: PortableBackupFile;
  newMessagesCount: number;
  duplicateMessagesCount: number;
  newMediaCount: number;
  duplicateMediaCount: number;
}

export interface BackupRestoreResult {
  restoredMessages: number;
  skippedMessages: number;
  restoredMedia: number;
  skippedMedia: number;
  restoredThreads: number;
  restoredByCategory: Record<BackupCategory, number>;
}

const LAST_BACKUP_STORAGE_PREFIX = 'chatfi_last_backup_v1_';
const DOCUMENT_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|txt|csv|zip|rar|7z|xml|json|odt|ods)$/i;

function isDocumentLikeMedia(mimeType?: string, fileName?: string, text?: string): boolean {
  const mime = (mimeType || '').toLowerCase().trim();
  if (mime === 'application/pdf' || mime.endsWith('/pdf')) return true;
  if (
    mime &&
    !mime.startsWith('image/') &&
    !mime.startsWith('video/') &&
    !mime.startsWith('audio/')
  ) {
    return true;
  }
  const nameToCheck = (fileName || text || '').trim().toLowerCase();
  return DOCUMENT_EXT_RE.test(nameToCheck);
}

export function classifyMessageBackupCategory(
  msg: Pick<ChatMessage, 'type' | 'mediaMimeType' | 'mediaUrl' | 'text'>,
  mediaRecord?: Pick<LocalMediaRecord, 'mediaType' | 'mimeType' | 'fileName'>
): BackupCategory {
  if (msg.type === 'video' || mediaRecord?.mediaType === 'video') {
    return 'videos';
  }
  if (msg.type === 'audio' || mediaRecord?.mediaType === 'audio') {
    return 'files';
  }
  if (msg.type === 'image') {
    const resolvedMime = mediaRecord?.mimeType || msg.mediaMimeType || '';
    const urlLower = (msg.mediaUrl || '').toLowerCase();
    if (
      urlLower.startsWith('data:application/pdf') ||
      isDocumentLikeMedia(resolvedMime, mediaRecord?.fileName, msg.text)
    ) {
      return 'files';
    }
    return 'images';
  }
  return 'texts';
}

export function classifyMediaRecordCategory(
  rec: Pick<LocalMediaRecord, 'mediaType' | 'mimeType' | 'fileName' | 'caption'>
): Exclude<BackupCategory, 'texts'> {
  if (rec.mediaType === 'video') return 'videos';
  if (rec.mediaType === 'audio') return 'files';
  if (isDocumentLikeMedia(rec.mimeType, rec.fileName, rec.caption)) {
    return 'files';
  }
  return 'images';
}

function estimateTextMessageBytes(msg: ChatMessage): number {
  const textLen = (msg.text || '').length + (msg.orderSummary || '').length;
  return Math.max(128, textLen * 2 + 180);
}

function estimateDataUrlBytes(dataUrl?: string): number {
  if (!dataUrl || !dataUrl.startsWith('data:')) return 0;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const b64Len = dataUrl.length - commaIdx - 1;
  return Math.max(0, Math.floor((b64Len * 3) / 4));
}

export function getLastBackupRecord(ownerUid: string): LastBackupRecord | null {
  if (typeof window === 'undefined' || !ownerUid) return null;
  try {
    const raw = window.localStorage.getItem(`${LAST_BACKUP_STORAGE_PREFIX}${ownerUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastBackupRecord>;
    if (!parsed || typeof parsed.exportedAtMs !== 'number' || !Array.isArray(parsed.categories)) {
      return null;
    }
    return parsed as LastBackupRecord;
  } catch {
    return null;
  }
}

export function saveLastBackupRecord(ownerUid: string, record: LastBackupRecord): void {
  if (typeof window === 'undefined' || !ownerUid) return;
  try {
    window.localStorage.setItem(`${LAST_BACKUP_STORAGE_PREFIX}${ownerUid}`, JSON.stringify(record));
  } catch {
    // Ignore storage quota issues
  }
}

export function formatBackupDateTimePtBr(ms: number): string {
  try {
    return new Date(ms).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export async function computeBackupInventory(ownerUid: string): Promise<BackupInventory> {
  const [messages, threads, mediaRecords] = await Promise.all([
    loadAllLocalMessagesForOwner(ownerUid),
    loadLocalThreads(ownerUid),
    getAllLocalMediaRecords(),
  ]);

  const mediaById = new Map<string, LocalMediaRecord>();
  for (const rec of mediaRecords) {
    mediaById.set(rec.messageId, rec);
  }

  const byCategory: Record<BackupCategory, CategoryStats> = {
    texts: { count: 0, bytes: 0 },
    images: { count: 0, bytes: 0 },
    videos: { count: 0, bytes: 0 },
    files: { count: 0, bytes: 0 },
  };

  const countedMediaIds = new Set<string>();

  for (const msg of messages) {
    const rec = mediaById.get(msg.id);
    const cat = classifyMessageBackupCategory(msg, rec);
    byCategory[cat].count += 1;

    if (cat === 'texts') {
      byCategory.texts.bytes += estimateTextMessageBytes(msg);
    } else if (rec) {
      countedMediaIds.add(rec.messageId);
      byCategory[cat].bytes += rec.sizeBytes || rec.blob?.size || 0;
    } else {
      const inlineBytes = msg.mediaSizeBytes || estimateDataUrlBytes(msg.mediaUrl);
      byCategory[cat].bytes += inlineBytes;
    }
  }

  // Also include any standalone local media records belonging to this user's chats not yet in messages
  const knownChatIds = new Set(threads.map((t) => t.id));
  for (const rec of mediaRecords) {
    if (countedMediaIds.has(rec.messageId)) continue;
    const belongsToOwner =
      rec.senderId === ownerUid ||
      rec.chatId.includes(ownerUid) ||
      knownChatIds.has(rec.chatId);
    if (!belongsToOwner) continue;
    const cat = classifyMediaRecordCategory(rec);
    byCategory[cat].count += 1;
    byCategory[cat].bytes += rec.sizeBytes || rec.blob?.size || 0;
  }

  const totalItems =
    byCategory.texts.count +
    byCategory.images.count +
    byCategory.videos.count +
    byCategory.files.count;
  const totalBytes =
    byCategory.texts.bytes +
    byCategory.images.bytes +
    byCategory.videos.bytes +
    byCategory.files.bytes;

  return {
    byCategory,
    totalItems,
    totalBytes,
    threadCount: threads.length,
  };
}

export async function exportPortableBackup(params: {
  ownerUid: string;
  ownerName: string;
  categories: BackupCategory[];
  onProgress?: (percent: number, stageLabel: string) => void;
}): Promise<{ record: LastBackupRecord; backup: PortableBackupFile }> {
  const { ownerUid, ownerName, categories, onProgress } = params;
  const uniqueCategories = ALL_BACKUP_CATEGORIES.filter((c) => categories.includes(c));
  if (uniqueCategories.length === 0) {
    throw new Error(
      'Selecione pelo menos uma categoria (Textos, Imagens, Vídeos ou Arquivos) antes de gerar o backup.'
    );
  }
  const selectedSet = new Set<BackupCategory>(uniqueCategories);

  onProgress?.(10, 'Lendo conversas e mídias deste aparelho...');
  const [allMessages, allThreads, allMedia] = await Promise.all([
    loadAllLocalMessagesForOwner(ownerUid),
    loadLocalThreads(ownerUid),
    getAllLocalMediaRecords(),
  ]);

  const mediaById = new Map<string, LocalMediaRecord>();
  for (const rec of allMedia) {
    mediaById.set(rec.messageId, rec);
  }

  const exportedMessages: ChatMessage[] = [];
  const referencedChatIds = new Set<string>();
  const mediaRecordsToEncode: Array<{
    rec: LocalMediaRecord;
    category: Exclude<BackupCategory, 'texts'>;
  }> = [];
  const queuedMediaIds = new Set<string>();

  const counts: Record<BackupCategory, number> = {
    texts: 0,
    images: 0,
    videos: 0,
    files: 0,
  };

  for (const stored of allMessages) {
    const rec = mediaById.get(stored.id);
    const cat = classifyMessageBackupCategory(stored, rec);
    if (!selectedSet.has(cat)) continue;

    const { storageKey: _sk, ownerUid: _ou, ...cleanMsg } = stored;
    exportedMessages.push(cleanMsg);
    referencedChatIds.add(cleanMsg.chatId);
    counts[cat] += 1;

    if (cat !== 'texts' && rec && !queuedMediaIds.has(rec.messageId)) {
      queuedMediaIds.add(rec.messageId);
      mediaRecordsToEncode.push({ rec, category: cat });
    }
  }

  // Also capture standalone cached media for this owner if its category is selected
  const knownChatIds = new Set(allThreads.map((t) => t.id));
  for (const rec of allMedia) {
    if (queuedMediaIds.has(rec.messageId)) continue;
    const belongsToOwner =
      rec.senderId === ownerUid ||
      rec.chatId.includes(ownerUid) ||
      knownChatIds.has(rec.chatId);
    if (!belongsToOwner) continue;
    const cat = classifyMediaRecordCategory(rec);
    if (!selectedSet.has(cat)) continue;
    queuedMediaIds.add(rec.messageId);
    mediaRecordsToEncode.push({ rec, category: cat });
    referencedChatIds.add(rec.chatId);
    counts[cat] += 1;
  }

  const exportedMedia: PortableBackupMediaItem[] = [];
  let totalMediaBytes = 0;

  for (let i = 0; i < mediaRecordsToEncode.length; i++) {
    const { rec, category } = mediaRecordsToEncode[i];
    if (mediaRecordsToEncode.length > 0) {
      const pct = 20 + Math.round(((i + 1) / mediaRecordsToEncode.length) * 65);
      onProgress?.(
        pct,
        `Empacotando mídias (${i + 1} de ${mediaRecordsToEncode.length})...`
      );
    }
    try {
      const dataUrl = await blobToDataUrl(rec.blob);
      const sizeBytes = rec.sizeBytes || rec.blob.size || 0;
      totalMediaBytes += sizeBytes;
      exportedMedia.push({
        messageId: rec.messageId,
        chatId: rec.chatId,
        peerUid: rec.peerUid,
        peerName: rec.peerName,
        senderId: rec.senderId,
        mediaType: rec.mediaType,
        mimeType: rec.mimeType || rec.blob.type || 'application/octet-stream',
        sizeBytes,
        durationLabel: rec.durationLabel,
        caption: rec.caption,
        fileName: rec.fileName,
        savedAtMs: rec.savedAtMs || Date.now(),
        category,
        dataUrl,
      });
    } catch {
      // Skip unreadable blob without aborting entire export
    }
  }

  const exportedThreads = allThreads.filter((t) => referencedChatIds.has(t.id));

  onProgress?.(90, 'Gerando arquivo de backup portátil...');
  const nowMs = Date.now();
  const nowDate = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStamp = `${nowDate.getFullYear()}-${pad(nowDate.getMonth() + 1)}-${pad(
    nowDate.getDate()
  )}_${pad(nowDate.getHours())}-${pad(nowDate.getMinutes())}`;
  const fileName = `chatfi-backup-${dateStamp}.chatfi.json`;

  const backup: PortableBackupFile = {
    format: 'chatfi-backup',
    version: 1,
    app: 'ChatFi',
    exportedAtIso: nowDate.toISOString(),
    exportedAtMs: nowMs,
    sourceOwnerUid: ownerUid,
    sourceOwnerName: ownerName || 'Usuário ChatFi',
    categories: uniqueCategories,
    summary: {
      textsCount: counts.texts,
      imagesCount: counts.images,
      videosCount: counts.videos,
      filesCount: counts.files,
      totalMessages: exportedMessages.length,
      totalMediaFiles: exportedMedia.length,
      totalMediaBytes,
      threadCount: exportedThreads.length,
    },
    threads: exportedThreads,
    messages: exportedMessages,
    media: exportedMedia,
  };

  const jsonString = JSON.stringify(backup);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  const downloadUrl = URL.createObjectURL(blob);

  try {
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 4000);
  }

  const record: LastBackupRecord = {
    exportedAtIso: backup.exportedAtIso,
    exportedAtMs: nowMs,
    categories: uniqueCategories,
    totalMessages: exportedMessages.length,
    totalMediaFiles: exportedMedia.length,
    fileSizeBytes: blob.size,
    fileName,
  };
  saveLastBackupRecord(ownerUid, record);
  onProgress?.(100, 'Backup concluído!');

  return { record, backup };
}

export async function inspectBackupFile(
  ownerUid: string,
  file: File
): Promise<BackupInspectPreview> {
  if (!file || file.size === 0) {
    throw new Error('O arquivo selecionado está vazio ou não pôde ser lido.');
  }
  let parsed: unknown;
  try {
    const text = await file.text();
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      'Arquivo inválido. Selecione um arquivo de backup gerado pelo ChatFi (.chatfi.json).'
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Estrutura de backup inválida.');
  }

  const candidate = parsed as Partial<PortableBackupFile>;
  if (
    candidate.format !== 'chatfi-backup' ||
    candidate.version !== 1 ||
    !Array.isArray(candidate.categories) ||
    !Array.isArray(candidate.messages) ||
    !Array.isArray(candidate.media)
  ) {
    throw new Error(
      'Este arquivo não é um backup compatível do ChatFi. Exporte um backup em Ajustes > Backup e Exportação.'
    );
  }

  const validCategories = ALL_BACKUP_CATEGORIES.filter((c) =>
    candidate.categories!.includes(c)
  );
  if (validCategories.length === 0) {
    throw new Error('O arquivo de backup não contém nenhuma categoria válida.');
  }

  const normalizedThreads = Array.isArray(candidate.threads) ? candidate.threads : [];
  const normalizedSummary = candidate.summary || {
    textsCount: 0,
    imagesCount: 0,
    videosCount: 0,
    filesCount: 0,
    totalMessages: candidate.messages.length,
    totalMediaFiles: candidate.media.length,
    totalMediaBytes: candidate.media.reduce((acc, m) => acc + (m.sizeBytes || 0), 0),
    threadCount: normalizedThreads.length,
  };

  const backup: PortableBackupFile = {
    format: 'chatfi-backup',
    version: 1,
    app: 'ChatFi',
    exportedAtIso: candidate.exportedAtIso || new Date().toISOString(),
    exportedAtMs:
      typeof candidate.exportedAtMs === 'number' ? candidate.exportedAtMs : Date.now(),
    sourceOwnerUid: candidate.sourceOwnerUid || '',
    sourceOwnerName: candidate.sourceOwnerName || 'Outro aparelho',
    categories: validCategories,
    summary: normalizedSummary,
    threads: normalizedThreads,
    messages: candidate.messages,
    media: candidate.media,
  };

  const [existingMsgIds, existingMediaIds] = await Promise.all([
    getExistingLocalMessageIds(ownerUid),
    getExistingLocalMediaIds(),
  ]);

  let newMessagesCount = 0;
  let duplicateMessagesCount = 0;
  for (const msg of backup.messages) {
    if (!msg || typeof msg.id !== 'string') continue;
    if (existingMsgIds.has(msg.id)) {
      duplicateMessagesCount += 1;
    } else {
      newMessagesCount += 1;
    }
  }

  let newMediaCount = 0;
  let duplicateMediaCount = 0;
  for (const item of backup.media) {
    if (!item || typeof item.messageId !== 'string') continue;
    if (existingMediaIds.has(item.messageId)) {
      duplicateMediaCount += 1;
    } else {
      newMediaCount += 1;
    }
  }

  return {
    fileName: file.name,
    fileSizeBytes: file.size,
    backup,
    newMessagesCount,
    duplicateMessagesCount,
    newMediaCount,
    duplicateMediaCount,
  };
}

export async function restorePortableBackup(params: {
  ownerUid: string;
  backup: PortableBackupFile;
  onProgress?: (percent: number, stageLabel: string) => void;
}): Promise<BackupRestoreResult> {
  const { ownerUid, backup, onProgress } = params;
  if (!ownerUid) {
    throw new Error('Faça login na sua conta ChatFi para restaurar um backup.');
  }

  onProgress?.(10, 'Verificando itens já existentes neste aparelho...');
  const [existingMsgIds, existingMediaIds, existingThreads] = await Promise.all([
    getExistingLocalMessageIds(ownerUid),
    getExistingLocalMediaIds(),
    loadLocalThreads(ownerUid),
  ]);

  const existingThreadIds = new Set(existingThreads.map((t) => t.id));
  const threadById = new Map<string, ChatThreadSummary>();
  for (const t of backup.threads) {
    if (t && typeof t.id === 'string') {
      threadById.set(t.id, t);
    }
  }

  const restoredByCategory: Record<BackupCategory, number> = {
    texts: 0,
    images: 0,
    videos: 0,
    files: 0,
  };

  // 1. Restore media blobs without duplicating already cached mediaIds
  let restoredMedia = 0;
  let skippedMedia = 0;
  const mediaCategoryById = new Map<string, Exclude<BackupCategory, 'texts'>>();

  for (let i = 0; i < backup.media.length; i++) {
    const item = backup.media[i];
    if (!item || typeof item.messageId !== 'string' || !item.dataUrl) continue;
    mediaCategoryById.set(item.messageId, item.category || classifyMediaRecordCategory(item));

    if (existingMediaIds.has(item.messageId)) {
      skippedMedia += 1;
      continue;
    }

    if (backup.media.length > 0) {
      const pct = 15 + Math.round(((i + 1) / backup.media.length) * 55);
      onProgress?.(pct, `Restaurando mídias (${i + 1} de ${backup.media.length})...`);
    }

    try {
      const rawBlob = dataUrlToBlob(item.dataUrl);
      const mimeType = item.mimeType || rawBlob.type || 'application/octet-stream';
      const typedBlob =
        rawBlob.type === mimeType ? rawBlob : new Blob([rawBlob], { type: mimeType });

      await saveLocalMedia({
        messageId: item.messageId,
        chatId: item.chatId,
        peerUid: item.peerUid || '',
        peerName: item.peerName || 'Contato',
        senderId: item.senderId || ownerUid,
        mediaType: item.mediaType,
        mimeType,
        blob: typedBlob,
        sizeBytes: item.sizeBytes || typedBlob.size,
        durationLabel: item.durationLabel,
        caption: item.caption,
        fileName: item.fileName,
        savedAtMs: item.savedAtMs || Date.now(),
      });
      existingMediaIds.add(item.messageId);
      restoredMedia += 1;
    } catch {
      // Skip malformed item without aborting restore
    }
  }

  // 2. Restore messages without duplicating existing message IDs
  onProgress?.(78, 'Restaurando conversas e mensagens...');
  let restoredMessages = 0;
  let skippedMessages = 0;
  const upsertBatch: UpsertLocalMessageInput[] = [];
  const touchedThreadIds = new Set<string>();

  for (const msg of backup.messages) {
    if (!msg || typeof msg.id !== 'string' || typeof msg.chatId !== 'string') continue;
    if (existingMsgIds.has(msg.id)) {
      skippedMessages += 1;
      continue;
    }

    const thread = threadById.get(msg.chatId);
    const otherUid =
      thread?.otherUid ||
      (msg.senderId && msg.senderId !== ownerUid ? msg.senderId : msg.chatId);
    const otherName =
      thread?.otherName ||
      (msg.senderId && msg.senderId !== ownerUid ? msg.senderName : 'Contato') ||
      'Contato';

    const createdAtMs =
      typeof msg.createdAtMs === 'number' && Number.isFinite(msg.createdAtMs)
        ? msg.createdAtMs
        : Date.now();

    upsertBatch.push({
      ownerUid,
      message: {
        ...msg,
        createdAtMs,
        mediaDelivered: msg.type === 'text' ? msg.mediaDelivered : true,
      },
      createdAtMs,
      otherUid,
      otherName,
    });

    existingMsgIds.add(msg.id);
    touchedThreadIds.add(msg.chatId);
    restoredMessages += 1;

    const catFromMedia = mediaCategoryById.get(msg.id);
    const cat = catFromMedia || classifyMessageBackupCategory(msg);
    restoredByCategory[cat] += 1;
  }

  // Include threads referenced by newly restored messages or new threads from backup
  const threadsToRestore: ChatThreadSummary[] = [];
  for (const t of backup.threads) {
    if (!t || typeof t.id !== 'string') continue;
    if (!existingThreadIds.has(t.id) || touchedThreadIds.has(t.id)) {
      threadsToRestore.push(t);
    }
  }

  if (upsertBatch.length > 0 || threadsToRestore.length > 0) {
    await upsertLocalChatMessagesBatch(ownerUid, upsertBatch, threadsToRestore);
  }

  const restoredThreads = threadsToRestore.filter((t) => !existingThreadIds.has(t.id)).length;
  onProgress?.(100, 'Restauração concluída!');

  return {
    restoredMessages,
    skippedMessages,
    restoredMedia,
    skippedMedia,
    restoredThreads,
    restoredByCategory,
  };
}
