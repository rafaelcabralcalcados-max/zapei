export type MediaAutoDownloadMode = 'never' | 'auto';

const STORAGE_KEY = 'chatfi_media_download_mode_v1';
export const MEDIA_DOWNLOAD_PREF_EVENT = 'chatfi:media-download-mode-changed';

export function readMediaDownloadMode(): MediaAutoDownloadMode {
  if (typeof window === 'undefined') return 'never';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto') return 'auto';
  } catch {
    // Ignore storage access errors
  }
  return 'never';
}

export function saveMediaDownloadMode(mode: MediaAutoDownloadMode): MediaAutoDownloadMode {
  const normalized: MediaAutoDownloadMode = mode === 'auto' ? 'auto' : 'never';
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // Ignore storage quota errors
    }
    window.dispatchEvent(
      new CustomEvent<MediaAutoDownloadMode>(MEDIA_DOWNLOAD_PREF_EVENT, {
        detail: normalized,
      })
    );
  }
  return normalized;
}

export function subscribeMediaDownloadMode(
  listener: (mode: MediaAutoDownloadMode) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleCustom = (ev: Event) => {
    const customEv = ev as CustomEvent<MediaAutoDownloadMode>;
    listener(customEv.detail === 'auto' ? 'auto' : readMediaDownloadMode());
  };
  const handleStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY) {
      listener(readMediaDownloadMode());
    }
  };
  window.addEventListener(MEDIA_DOWNLOAD_PREF_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(MEDIA_DOWNLOAD_PREF_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
