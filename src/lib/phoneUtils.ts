/**
 * Real phone normalization, SHA-256 hashing for privacy-preserving Firestore lookup,
 * real W3C Contact Picker API + real vCard (.vcf) phonebook import,
 * real image compression, and real audio/file helpers.
 */

export function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  // Strip leading 0 from Brazilian national format (e.g. 037984128682)
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    return `55${digits.slice(1)}`;
  }
  // Strip Brazilian carrier selection prefix (e.g. 01537984128682 or 02137984128682)
  if (digits.startsWith('0') && (digits.length === 13 || digits.length === 14)) {
    return `55${digits.slice(3)}`;
  }
  // Default Brazil country code (55) when 10 or 11 local digits are provided
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

export function formatPhoneDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return raw.trim();
}

export async function hashPhoneNumber(rawPhone: string): Promise<string> {
  const normalized = normalizePhoneDigits(rawPhone);
  if (!normalized) return '';
  const data = new TextEncoder().encode(`zapei_phone_v1:${normalized}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface ImportedPhonebookContact {
  name: string;
  phone: string;
  email?: string;
}

interface NavigatorWithContacts extends Navigator {
  contacts?: {
    getProperties?: () => Promise<string[]>;
    select: (
      properties: string[],
      options?: { multiple?: boolean }
    ) => Promise<Array<{ name?: string[]; tel?: string[]; email?: string[] }>>;
  };
}

export type NativeContactPickerStatus =
  | 'supported'
  | 'iframe_blocked'
  | 'unsupported_ios'
  | 'unsupported_browser';

export function isRunningInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isIOSMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function getNativeContactPickerStatus(): NativeContactPickerStatus {
  if (typeof navigator === 'undefined') return 'unsupported_browser';
  const hasApi =
    'contacts' in navigator &&
    typeof (navigator as NavigatorWithContacts).contacts?.select === 'function';
  if (isRunningInsideIframe()) {
    return hasApi ? 'iframe_blocked' : isIOSMobileBrowser() ? 'unsupported_ios' : 'iframe_blocked';
  }
  if (hasApi) return 'supported';
  if (isIOSMobileBrowser()) return 'unsupported_ios';
  return 'unsupported_browser';
}

export function supportsNativeContactPicker(): boolean {
  return getNativeContactPickerStatus() === 'supported';
}

export function getNativeContactPickerHint(status: NativeContactPickerStatus): string {
  switch (status) {
    case 'iframe_blocked':
      return 'O navegador bloqueia a agenda nativa dentro da tela de prévia (iframe). Abra o link direto do ChatFi no Chrome do celular (ou instale como app) para abrir sua lista de contatos, ou use "Importar .vcf" agora.';
    case 'unsupported_ios':
      return 'No iPhone/iPad (Safari), o sistema não libera acesso direto à agenda para sites. Exporte o contato como .vcf ou adicione/convide abaixo.';
    case 'unsupported_browser':
      return 'Este navegador não suporta a abertura direta da agenda (disponível no Chrome/Edge do Android). Use "Importar .vcf" ou escolha nos contatos salvos abaixo.';
    default:
      return 'Selecione um ou mais contatos diretamente da agenda do seu aparelho.';
  }
}

/**
 * Invokes the real browser/mobile Contact Picker API (Android Chrome / Edge / supported PWAs).
 * CRITICAL: calls nav.contacts.select() synchronously on the click gesture with zero
 * preceding awaits so Android Chrome never drops transient user activation.
 */
export async function pickRealDeviceContacts(): Promise<ImportedPhonebookContact[]> {
  const status = getNativeContactPickerStatus();
  const nav = navigator as NavigatorWithContacts;
  if (!nav.contacts?.select) {
    throw new Error(
      status === 'unsupported_ios' ? 'UNSUPPORTED_IOS_PICKER' : 'UNSUPPORTED_CONTACT_PICKER'
    );
  }
  if (status === 'iframe_blocked') {
    throw new Error('IFRAME_CONTACT_PICKER_BLOCKED');
  }

  let picked: Array<{ name?: string[]; tel?: string[]; email?: string[] }>;
  try {
    // Call select() immediately (no await before it!) to preserve transient user gesture
    picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : '';
    if (name === 'SecurityError' || /iframe|top-level|browsing context/i.test(message)) {
      throw new Error('IFRAME_CONTACT_PICKER_BLOCKED');
    }
    if (name === 'AbortError' || name === 'InvalidStateError') {
      throw new Error('USER_CANCELLED_CONTACT_PICKER');
    }
    throw err;
  }

  const results: ImportedPhonebookContact[] = [];
  for (const entry of picked) {
    const name = entry.name?.[0]?.trim() || '';
    const email = entry.email?.[0]?.trim() || undefined;
    const phones = entry.tel ?? [];
    for (const tel of phones) {
      const cleaned = tel.trim();
      if (cleaned && normalizePhoneDigits(cleaned).length >= 8) {
        results.push({
          name: name || formatPhoneDisplay(cleaned),
          phone: formatPhoneDisplay(cleaned),
          ...(email ? { email } : {}),
        });
        break;
      }
    }
  }
  return results;
}

/**
 * Parses a real .vcf (vCard 2.1 / 3.0 / 4.0) file exported from Android, iOS, or Google Contacts.
 */
export function parseVCardText(vcfContent: string): ImportedPhonebookContact[] {
  const cards = vcfContent.split(/BEGIN:VCARD/i).slice(1);
  const parsed: ImportedPhonebookContact[] = [];

  for (const card of cards) {
    const lines = card.replace(/\r\n[ \t]/g, '').split(/\r?\n/);
    let name = '';
    let phone = '';
    let email = '';

    for (const line of lines) {
      const upper = line.toUpperCase();
      if (upper.startsWith('FN:') || upper.startsWith('FN;')) {
        const idx = line.indexOf(':');
        if (idx >= 0) name = line.slice(idx + 1).trim();
      } else if (!name && (upper.startsWith('N:') || upper.startsWith('N;'))) {
        const idx = line.indexOf(':');
        if (idx >= 0) {
          const parts = line
            .slice(idx + 1)
            .split(';')
            .map((p) => p.trim())
            .filter(Boolean);
          name = parts.reverse().join(' ').trim();
        }
      } else if (!phone && (upper.startsWith('TEL:') || upper.startsWith('TEL;'))) {
        const idx = line.indexOf(':');
        if (idx >= 0) {
          const rawTel = line.slice(idx + 1).trim();
          if (normalizePhoneDigits(rawTel).length >= 8) {
            phone = formatPhoneDisplay(rawTel);
          }
        }
      } else if (!email && (upper.startsWith('EMAIL:') || upper.startsWith('EMAIL;'))) {
        const idx = line.indexOf(':');
        if (idx >= 0) {
          const rawEmail = line.slice(idx + 1).trim();
          if (rawEmail.includes('@')) {
            email = rawEmail;
          }
        }
      }
    }

    if (phone) {
      parsed.push({
        name: name || phone,
        phone,
        ...(email ? { email } : {}),
      });
    }
  }

  return parsed;
}

function drawImageHighQuality(
  img: HTMLImageElement,
  targetWidth: number,
  targetHeight: number
): HTMLCanvasElement {
  // Multi-step halving downscale prevents aliasing/blurriness when resizing
  // high-megapixel phone camera photos (e.g. 4000px -> 1080px).
  let currentSource: CanvasImageSource = img;
  let curW = img.naturalWidth || img.width;
  let curH = img.naturalHeight || img.height;

  while (curW > targetWidth * 2 && curH > targetHeight * 2) {
    const nextW = Math.max(targetWidth, Math.round(curW / 2));
    const nextH = Math.max(targetHeight, Math.round(curH / 2));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(currentSource, 0, 0, nextW, nextH);
    currentSource = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = targetWidth;
  finalCanvas.height = targetHeight;
  const ctx = finalCanvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(currentSource, 0, 0, targetWidth, targetHeight);
  }
  return finalCanvas;
}

/**
 * Compresses a real uploaded image File into a crisp JPEG data URL using
 * high-quality multi-step resampling suitable for Retina displays and Firestore persistence.
 */
export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 960,
  quality = 0.78
): Promise<string> {
  const loadImageSrc = (): Promise<{ src: string; revoke?: () => void }> =>
    new Promise((resolve, reject) => {
      try {
        const objectUrl = URL.createObjectURL(file);
        resolve({ src: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) });
      } catch {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Formato de imagem inválido.'));
        reader.onload = () => {
          if (typeof reader.result === 'string' && reader.result) {
            resolve({ src: reader.result });
          } else {
            reject(new Error('Formato de imagem inválido.'));
          }
        };
        reader.readAsDataURL(file);
      }
    });

  const renderFromSrc = (src: string, revoke?: () => void): Promise<string> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onerror = () => {
        revoke?.();
        reject(new Error('Formato de imagem inválido.'));
      };
      img.onload = () => {
        revoke?.();
        let { width, height } = img;
        if (!width || !height) {
          reject(new Error('Dimensões de imagem inválidas.'));
          return;
        }
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.max(1, Math.round((height * maxDimension) / width));
            width = maxDimension;
          } else {
            width = Math.max(1, Math.round((width * maxDimension) / height));
            height = maxDimension;
          }
        }
        const canvas = drawImageHighQuality(img, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.src = src;
    });

  const primary = await loadImageSrc();
  try {
    return await renderFromSrc(primary.src, primary.revoke);
  } catch (err) {
    if (!primary.revoke) throw err;
    // Retry via FileReader if blob object URL fails in WebView
    const fallbackSrc = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(err);
      reader.onload = () =>
        typeof reader.result === 'string' && reader.result ? resolve(reader.result) : reject(err);
      reader.readAsDataURL(file);
    });
    return renderFromSrc(fallbackSrc);
  }
}

/**
 * Encodes a user profile avatar at Full HD (up to 1080px, high JPEG quality)
 * so enlarged profile views look razor sharp on Retina phones while staying
 * safely below Firestore's 450,000-char avatar field cap.
 */
export async function compressAvatarImageHD(
  file: File,
  maxDataUrlChars = 440000
): Promise<string> {
  const attempts: Array<[number, number]> = [
    [1080, 0.9],
    [1080, 0.84],
    [960, 0.84],
    [840, 0.82],
    [720, 0.78],
    [600, 0.74],
  ];
  let lastResult = '';
  for (const [dim, q] of attempts) {
    lastResult = await compressImageFileToDataUrl(file, dim, q);
    if (lastResult.length <= maxDataUrlChars) {
      return lastResult;
    }
  }
  return lastResult;
}

/**
 * Iteratively compresses an image File until its base64 Data URL fits safely inside
 * Firestore's field size limit and local cache limits (default 240,000 chars < 350,000 limit).
 */
export async function compressImageFileToMaxBytes(
  file: File,
  maxDataUrlChars = 240000
): Promise<string> {
  const attempts: Array<[number, number]> = [
    [1400, 0.86],
    [1200, 0.82],
    [960, 0.78],
    [840, 0.72],
    [680, 0.64],
    [540, 0.56],
    [420, 0.48],
    [340, 0.42],
    [280, 0.36],
    [220, 0.3],
  ];
  let lastResult = '';
  for (const [dim, q] of attempts) {
    lastResult = await compressImageFileToDataUrl(file, dim, q);
    if (lastResult.length <= maxDataUrlChars) {
      return lastResult;
    }
  }
  return lastResult;
}

/**
 * Re-compresses an existing data:image/* Data URL via Canvas until its length fits
 * within maxDataUrlChars, preserving aspect ratio and clean white JPEG background.
 */
export async function recompressDataUrlToMaxChars(
  dataUrl: string,
  maxDataUrlChars: number
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/') || dataUrl.length <= maxDataUrlChars) {
    return dataUrl;
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  const loadImg = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image_load_failed'));
      img.src = src;
    });

  try {
    const img = await loadImg(dataUrl);
    const attempts: Array<[number, number]> = [
      [1080, 0.8],
      [920, 0.76],
      [800, 0.72],
      [680, 0.68],
      [580, 0.62],
      [480, 0.56],
      [400, 0.5],
      [320, 0.44],
      [260, 0.38],
      [200, 0.32],
    ];
    let best = dataUrl;
    for (const [maxDim, quality] of attempts) {
      let width = img.naturalWidth || img.width || maxDim;
      let height = img.naturalHeight || img.height || maxDim;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (candidate.length < best.length) {
        best = candidate;
      }
      if (candidate.length <= maxDataUrlChars) {
        return candidate;
      }
    }
    return best;
  } catch {
    return dataUrl;
  }
}

/**
 * Ensures all 1..10 product photos fit directly inside a single Firestore product document
 * (safely below the 1 MB hard limit, accounting for imageUrl + imageUrls[0..9]),
 * while keeping HTTPS Storage URLs untouched.
 */
export async function fitProductPhotosToDocBudget(
  images: string[],
  maxTotalDocImageChars = 820000
): Promise<string[]> {
  const cleaned = images
    .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    .slice(0, 10);
  if (cleaned.length === 0) return [];

  const isInline = (u: string) => u.startsWith('data:image/');
  const computeTotalChars = (arr: string[]) => {
    if (arr.length === 0) return 0;
    // imageUrl duplicates arr[0] on the document, so count arr[0] twice.
    return arr[0].length + arr.reduce((sum, u) => sum + u.length, 0);
  };

  const fitsLimits = (arr: string[]) =>
    computeTotalChars(arr) <= maxTotalDocImageChars &&
    arr[0].length <= 340000 &&
    arr.slice(1).every((u) => !isInline(u) || u.length <= 235000);

  if (fitsLimits(cleaned)) {
    return cleaned;
  }

  let current = [...cleaned];
  for (let pass = 0; pass < 2; pass += 1) {
    let nonInlineChars = 0;
    let inlineSlotsWeight = 0;
    current.forEach((u, idx) => {
      const weight = idx === 0 ? 2 : 1;
      if (isInline(u)) {
        inlineSlotsWeight += weight;
      } else {
        nonInlineChars += u.length * weight;
      }
    });
    if (inlineSlotsWeight === 0) break;

    const safetyFactor = pass === 0 ? 0.94 : 0.78;
    const rawBudget = Math.floor(
      ((maxTotalDocImageChars - nonInlineChars) * safetyFactor) / inlineSlotsWeight
    );
    const perPhotoBudget = Math.min(230000, Math.max(24000, rawBudget));

    current = await Promise.all(
      current.map((u) =>
        isInline(u) && u.length > perPhotoBudget
          ? recompressDataUrlToMaxChars(u, perPhotoBudget)
          : Promise.resolve(u)
      )
    );

    if (fitsLimits(current)) {
      return current;
    }
  }

  return current;
}

/**
 * Compresses an uploaded image File to JPEG Blob (max width/dimension 1280px, quality 0.8)
 * for WhatsApp-style local IndexedDB storage + Firebase Storage transit delivery.
 */
export async function compressImageFileToBlob(
  file: File,
  maxWidth = 1280,
  quality = 0.8,
  targetMaxBytes?: number
): Promise<{ blob: Blob; width: number; height: number; mimeType: string }> {
  const encodeCanvas = (
    canvas: HTMLCanvasElement,
    q: number
  ): Promise<Blob | null> =>
    new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', q));

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Formato de imagem inválido.'));
    };
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      void (async () => {
        try {
          let { width, height } = img;
          if (width > maxWidth || height > maxWidth) {
            if (width >= height) {
              height = Math.max(1, Math.round((height * maxWidth) / width));
              width = maxWidth;
            } else {
              width = Math.max(1, Math.round((width * maxWidth) / height));
              height = maxWidth;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Não foi possível processar a imagem.'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);

          let blob = await encodeCanvas(canvas, quality);
          if (!blob) {
            reject(new Error('Falha ao comprimir a imagem.'));
            return;
          }

          // When targetMaxBytes is set (e.g. chat photos), adaptively tighten JPEG quality/scale
          // so 99% of phone photos stay sharp HD AND hit the 10ms instant direct-delivery fast path.
          if (targetMaxBytes && blob.size > targetMaxBytes) {
            const tighter = await encodeCanvas(canvas, Math.min(quality, 0.66));
            if (tighter && tighter.size < blob.size) {
              blob = tighter;
            }
          }
          if (targetMaxBytes && blob.size > targetMaxBytes && Math.max(width, height) > 960) {
            const scale = 960 / Math.max(width, height);
            const scaledW = Math.max(1, Math.round(width * scale));
            const scaledH = Math.max(1, Math.round(height * scale));
            const smallCanvas = document.createElement('canvas');
            smallCanvas.width = scaledW;
            smallCanvas.height = scaledH;
            const smallCtx = smallCanvas.getContext('2d');
            if (smallCtx) {
              smallCtx.drawImage(canvas, 0, 0, scaledW, scaledH);
              const scaledBlob = await encodeCanvas(smallCanvas, 0.64);
              if (scaledBlob && scaledBlob.size < blob.size) {
                blob = scaledBlob;
                width = scaledW;
                height = scaledH;
              }
            }
          }

          resolve({ blob, width, height, mimeType: 'image/jpeg' });
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Falha ao comprimir a imagem.'));
        }
      })();
    };
    img.src = objectUrl;
  });
}

/**
 * Converts a base64 Data URL (e.g. legacy media) into a binary Blob for IndexedDB storage.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const header = parts[0] || '';
  const body = parts[1] || '';
  const mimeMatch = /data:([^;]+)/i.exec(header);
  const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(body);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Reads the duration of a local video File/Blob as a short label (e.g. "0:24"),
 * with an iOS-safe 900ms timeout so picking a video never blocks the UI.
 */
export async function extractVideoDurationLabel(file: Blob): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    const finish = (label: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
      resolve(label);
    };
    const timer = window.setTimeout(() => finish(''), 900);
    video.onloadedmetadata = () => {
      const secs = Number.isFinite(video.duration) ? Math.max(0, Math.round(video.duration)) : 0;
      if (secs <= 0) {
        finish('');
        return;
      }
      const mins = Math.floor(secs / 60);
      const rem = secs % 60;
      finish(`${mins}:${rem.toString().padStart(2, '0')}`);
    };
    video.onerror = () => finish('');
    video.src = url;
  });
}

/**
 * Converts a real recorded MediaRecorder audio Blob into a base64 Data URL for real playback.
 */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao processar gravação de áudio.'));
    reader.onloadend = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

export function buildChatFiInviteMessage(contactName?: string): string {
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const greeting = contactName?.trim() ? `Oi ${contactName.trim()}!` : 'Oi!';
  return `${greeting} Estou usando o ChatFi para conversas, chamadas de áudio/vídeo e vitrines. Baixe ou acesse aqui: ${appUrl}`;
}

export function buildWhatsAppInviteUrl(contactName?: string, contactPhone?: string): string {
  const text = buildChatFiInviteMessage(contactName);
  const digits = contactPhone ? normalizePhoneDigits(contactPhone) : '';
  if (digits.length >= 10) {
    return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  }
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function buildSmsInviteUrl(contactName?: string, contactPhone?: string): string {
  const text = buildChatFiInviteMessage(contactName);
  const digits = contactPhone ? normalizePhoneDigits(contactPhone) : '';
  const sep = isIOSMobileBrowser() ? '&' : '?';
  if (digits.length >= 8) {
    return `sms:+${digits}${sep}body=${encodeURIComponent(text)}`;
  }
  return `sms:${sep}body=${encodeURIComponent(text)}`;
}

/**
 * Real native invite using Web Share API, falling back to clipboard + SMS URI.
 */
export async function shareRealZapeiInvite(
  contactName = '',
  contactPhone = ''
): Promise<'shared' | 'copied'> {
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const text = buildChatFiInviteMessage(contactName);

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: 'Convite para o ChatFi',
        text,
        url: appUrl,
      });
      return 'shared';
    } catch {
      // User cancelled share sheet or unsupported in iframe; fall back to clipboard
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      // Clipboard blocked in restricted context; try SMS link if phone exists
    }
  }

  if (contactPhone) {
    const link = document.createElement('a');
    link.href = buildSmsInviteUrl(contactName, contactPhone);
    link.click();
  }
  return 'copied';
}
