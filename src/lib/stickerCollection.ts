import { auth } from './firebase';
import { dataUrlToBlob } from './phoneUtils';

export type StickerArtStyle = '3d' | 'cartoon' | 'minimal';

export interface SavedStickerRecord {
  id: string;
  fingerprint: string;
  label: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  createdAtMs: number;
  lastUsedAtMs?: number;
  sourcePeerName?: string;
}

export interface StarterStickerDef {
  id: string;
  emoji: string;
  label: string;
  bgStart: string;
  bgEnd: string;
  accent: string;
}

export const STARTER_STICKER_PACK: StarterStickerDef[] = [
  { id: 'st_joinha', emoji: '👍', label: 'Joinha!', bgStart: '#ECFDF5', bgEnd: '#A7F3D0', accent: '#0E7A34' },
  { id: 'st_valeu', emoji: '🙏', label: 'Valeu!', bgStart: '#EFF6FF', bgEnd: '#BFDBFE', accent: '#1D4ED8' },
  { id: 'st_fechado', emoji: '🤝', label: 'Fechado!', bgStart: '#ECFDF5', bgEnd: '#6EE7B7', accent: '#047857' },
  { id: 'st_amei', emoji: '😍', label: 'Amei!', bgStart: '#FFF1F2', bgEnd: '#FECDD3', accent: '#BE123C' },
  { id: 'st_rindo', emoji: '😂', label: 'Hahaha', bgStart: '#FEFCE8', bgEnd: '#FDE68A', accent: '#B45309' },
  { id: 'st_top', emoji: '🔥', label: 'Top demais', bgStart: '#FFF7ED', bgEnd: '#FED7AA', accent: '#C2410C' },
  { id: 'st_bom_dia', emoji: '☀️', label: 'Bom dia!', bgStart: '#FEF9C3', bgEnd: '#FDE047', accent: '#A16207' },
  { id: 'st_boa_noite', emoji: '🌙', label: 'Boa noite', bgStart: '#EEF2FF', bgEnd: '#C7D2FE', accent: '#3730A3' },
  { id: 'st_chegou', emoji: '📦', label: 'Chegou!', bgStart: '#F0FDF4', bgEnd: '#BBF7D0', accent: '#15803D' },
  { id: 'st_pix', emoji: '💸', label: 'Pix feito!', bgStart: '#ECFEFF', bgEnd: '#A5F3FC', accent: '#0E7490' },
  { id: 'st_festa', emoji: '🎉', label: 'Parabéns!', bgStart: '#FAF5FF', bgEnd: '#E9D5FF', accent: '#7E22CE' },
  { id: 'st_abraco', emoji: '🤗', label: 'Um abraço!', bgStart: '#FFF1F2', bgEnd: '#FBCFE8', accent: '#9D174D' },
];

const DB_NAME = 'chatfi_stickers_v1';
const DB_VERSION = 1;
const STORE_NAME = 'saved_stickers';
const MAX_STICKER_OBJECT_URLS = 96;

const stickerObjectUrlMap = new Map<string, string>();
const starterBlobCache = new Map<string, Blob>();
const starterUrlCache = new Map<string, string>();
const changeListeners = new Set<() => void>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openStickersDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_fingerprint', 'fingerprint', { unique: false });
          store.createIndex('by_createdAtMs', 'createdAtMs', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function notifyStickersChanged(): void {
  changeListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeSavedStickers(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function getOrCreateStickerObjectUrl(id: string, blob: Blob): string {
  const existing = stickerObjectUrlMap.get(id);
  if (existing) {
    stickerObjectUrlMap.delete(id);
    stickerObjectUrlMap.set(id, existing);
    return existing;
  }
  const url = URL.createObjectURL(blob);
  stickerObjectUrlMap.set(id, url);
  while (stickerObjectUrlMap.size > MAX_STICKER_OBJECT_URLS) {
    const oldestKey = stickerObjectUrlMap.keys().next().value as string | undefined;
    if (!oldestKey || oldestKey === id) break;
    const oldestUrl = stickerObjectUrlMap.get(oldestKey);
    stickerObjectUrlMap.delete(oldestKey);
    if (oldestUrl) {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch {
        // ignore revoke errors
      }
    }
  }
  return url;
}

export async function computeBlobFingerprint(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const arr = Array.from(new Uint8Array(digest));
      return arr.map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // fall through to deterministic FNV-1a fallback
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 4096));
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `fnv_${bytes.length}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

export async function listSavedStickers(): Promise<SavedStickerRecord[]> {
  const db = await openStickersDb();
  if (!db) return [];

  return new Promise<SavedStickerRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as SavedStickerRecord[]) : [];
        rows.sort(
          (a, b) => (b.lastUsedAtMs || b.createdAtMs) - (a.lastUsedAtMs || a.createdAtMs)
        );
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getSavedStickerByFingerprint(
  fingerprint: string
): Promise<SavedStickerRecord | null> {
  if (!fingerprint) return null;
  const all = await listSavedStickers();
  return all.find((item) => item.fingerprint === fingerprint) || null;
}

export async function saveStickerFromBlob(params: {
  blob: Blob;
  label?: string;
  sourcePeerName?: string;
}): Promise<{ record: SavedStickerRecord; alreadyExisted: boolean }> {
  const { blob, label, sourcePeerName } = params;
  if (!blob || blob.size === 0) {
    throw new Error('Figurinha inválida ou vazia.');
  }

  const fingerprint = await computeBlobFingerprint(blob);
  const existing = await getSavedStickerByFingerprint(fingerprint);
  if (existing) {
    return { record: existing, alreadyExisted: true };
  }

  const mimeType =
    blob.type && blob.type.startsWith('image/') ? blob.type : 'image/webp';
  const typedBlob = blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
  const now = Date.now();
  const record: SavedStickerRecord = {
    id: `stk_${now}_${Math.random().toString(36).slice(2, 7)}`,
    fingerprint,
    label: (label || 'Figurinha').trim().slice(0, 48) || 'Figurinha',
    mimeType,
    sizeBytes: typedBlob.size,
    blob: typedBlob,
    createdAtMs: now,
    ...(sourcePeerName ? { sourcePeerName: sourcePeerName.trim().slice(0, 60) } : {}),
  };

  getOrCreateStickerObjectUrl(record.id, record.blob);

  const db = await openStickersDb();
  if (db) {
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error || new Error('Não foi possível salvar a figurinha no aparelho.'));
      } catch (err) {
        reject(err);
      }
    });
  }

  notifyStickersChanged();
  return { record, alreadyExisted: false };
}

export async function removeSavedSticker(id: string): Promise<void> {
  if (!id) return;
  const cachedUrl = stickerObjectUrlMap.get(id);
  if (cachedUrl) {
    stickerObjectUrlMap.delete(id);
    try {
      URL.revokeObjectURL(cachedUrl);
    } catch {
      // ignore revoke errors
    }
  }

  const db = await openStickersDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  notifyStickersChanged();
}

export async function markSavedStickerUsed(id: string): Promise<void> {
  if (!id) return;
  const db = await openStickersDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const cur = getReq.result as SavedStickerRecord | undefined;
        if (cur) {
          store.put({ ...cur, lastUsedAtMs: Date.now() });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyStickersChanged();
}

async function canvasToStickerBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const tryEncode = (type: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), type, quality);
      } catch {
        resolve(null);
      }
    });

  const webp = await tryEncode('image/webp', 0.88);
  if (webp && webp.size > 0 && webp.type === 'image/webp') {
    return webp;
  }
  const png = await tryEncode('image/png');
  if (png && png.size > 0) {
    return png;
  }
  throw new Error('Não foi possível gerar o arquivo da figurinha.');
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export async function renderStarterStickerBlob(starterId: string): Promise<Blob> {
  const cached = starterBlobCache.get(starterId);
  if (cached) return cached;

  const def = STARTER_STICKER_PACK.find((s) => s.id === starterId);
  if (!def) {
    throw new Error('Figurinha padrão não encontrada.');
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas indisponível neste navegador.');
  }

  ctx.clearRect(0, 0, size, size);

  // Outer die-cut white sticker border with soft shadow
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 8;
  drawRoundedRectPath(ctx, 36, 36, size - 72, size - 72, 108);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // Inner gradient badge
  const grad = ctx.createLinearGradient(56, 56, size - 56, size - 56);
  grad.addColorStop(0, def.bgStart);
  grad.addColorStop(1, def.bgEnd);
  drawRoundedRectPath(ctx, 54, 54, size - 108, size - 108, 92);
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle accent ring
  ctx.lineWidth = 6;
  ctx.strokeStyle = def.accent;
  ctx.globalAlpha = 0.2;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Big crisp center emoji
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '188px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.fillText(def.emoji, size / 2, size / 2 - 34);

  // Expressive Portuguese label ribbon at bottom
  const pillW = 316;
  const pillH = 74;
  const pillX = (size - pillW) / 2;
  const pillY = size - 152;
  drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 37);
  ctx.fillStyle = def.accent;
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 38px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(def.label, size / 2, pillY + pillH / 2 + 2);

  const blob = await canvasToStickerBlob(canvas);
  starterBlobCache.set(starterId, blob);
  return blob;
}

export async function getStarterStickerPreviewUrl(starterId: string): Promise<string> {
  const existing = starterUrlCache.get(starterId);
  if (existing) return existing;
  const blob = await renderStarterStickerBlob(starterId);
  const url = URL.createObjectURL(blob);
  starterUrlCache.set(starterId, url);
  return url;
}

/**
 * Converts any user-picked image into a crisp, lightweight 512x512 WebP/PNG sticker Blob locally.
 */
export async function createStickerBlobFromFile(file: File): Promise<Blob> {
  if (!file || file.size === 0 || !file.type.startsWith('image/')) {
    throw new Error('Escolha um arquivo de imagem válido (PNG, WebP, JPG).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('A imagem escolhida ultrapassa 15 MB.');
  }

  // If already a compact WebP sticker <= 220 KB, preserve transparency & animation/quality directly
  if (file.type === 'image/webp' && file.size <= 220 * 1024) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível abrir a imagem selecionada.'));
      el.src = objectUrl;
    });

    const size = 512;
    const pad = 20;
    const maxDraw = size - pad * 2;
    const nw = img.naturalWidth || size;
    const nh = img.naturalHeight || size;
    const scale = Math.min(maxDraw / nw, maxDraw / nh);
    const drawW = Math.max(1, Math.round(nw * scale));
    const drawH = Math.max(1, Math.round(nh * scale));
    const dx = Math.round((size - drawW) / 2);
    const dy = Math.round((size - drawH) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Navegador não suportou processar a figurinha.');
    }
    ctx.clearRect(0, 0, size, size);

    // Draw rounded sticker clip so rectangular photos look like crisp WhatsApp stickers
    drawRoundedRectPath(ctx, dx, dy, drawW, drawH, Math.min(48, Math.round(Math.min(drawW, drawH) * 0.14)));
    ctx.save();
    ctx.clip();
    ctx.drawImage(img, dx, dy, drawW, drawH);
    ctx.restore();

    return await canvasToStickerBlob(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Optimizes an image Blob into a compact 384x384 rounded die-cut WebP/PNG sticker Blob
 * for low battery usage, minimal memory footprint, and fast chat delivery.
 */
export async function optimizeStickerImageBlob(blob: Blob): Promise<Blob> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível processar a imagem da figurinha.'));
      el.src = objectUrl;
    });

    const size = 384;
    const pad = 12;
    const maxDraw = size - pad * 2;
    const nw = img.naturalWidth || size;
    const nh = img.naturalHeight || size;
    const scale = Math.min(maxDraw / nw, maxDraw / nh);
    const drawW = Math.max(1, Math.round(nw * scale));
    const drawH = Math.max(1, Math.round(nh * scale));
    const dx = Math.round((size - drawW) / 2);
    const dy = Math.round((size - drawH) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return blob;
    }

    ctx.clearRect(0, 0, size, size);
    drawRoundedRectPath(ctx, dx, dy, drawW, drawH, Math.round(Math.min(drawW, drawH) * 0.16));
    ctx.save();
    ctx.clip();
    ctx.drawImage(img, dx, dy, drawW, drawH);
    ctx.restore();

    return await canvasToStickerBlob(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Requests AI sticker generation from the ChatFi backend proxy (/api/stickers/generate)
 * and optimizes the returned image locally into a lightweight WebP sticker Blob.
 */
export async function generateAiStickerBlob(params: {
  prompt: string;
  style?: StickerArtStyle;
}): Promise<Blob> {
  const cleanPrompt = params.prompt.trim();
  if (cleanPrompt.length < 2) {
    throw new Error('Descreva como você quer a figurinha antes de gerar.');
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Entre na sua conta ChatFi para gerar figurinhas com IA.');
  }

  const performRequest = async (forceRefresh: boolean) => {
    const token = await currentUser.getIdToken(forceRefresh);
    return fetch('/api/stickers/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        prompt: cleanPrompt,
        style: params.style || '3d',
      }),
    });
  };

  let res = await performRequest(false);
  let data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    imageDataUrl?: string;
    error?: string;
    code?: string;
  } | null;

  if (res.status === 401 && data?.code === 'auth/id-token-expired') {
    res = await performRequest(true);
    data = (await res.json().catch(() => null)) as typeof data;
  }

  if (!res.ok || !data?.imageDataUrl) {
    throw new Error(
      data?.error || 'Não foi possível gerar a figurinha com IA neste momento.'
    );
  }

  const rawBlob = dataUrlToBlob(data.imageDataUrl);
  return await optimizeStickerImageBlob(rawBlob);
}
