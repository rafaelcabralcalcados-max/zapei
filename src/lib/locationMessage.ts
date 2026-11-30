export type SharedLocationMode = 'current' | 'fixed';

export interface SharedLocationPayload {
  mode: SharedLocationMode;
  lat: number;
  lng: number;
  label?: string;
  address?: string;
  accuracyMeters?: number;
}

export interface ParsedSharedLocation extends SharedLocationPayload {
  mapsUrl: string;
  directionsUrl: string;
  osmEmbedUrl: string;
}

export interface SavedFixedLocation {
  id: string;
  label: string;
  address: string;
  lat: number;
  lng: number;
  savedAtMs: number;
}

const SAVED_FIXED_LOCATIONS_KEY = 'chatfi_saved_fixed_locations_v1';
const CURRENT_HEADER = '📍 Localização atual';
const FIXED_HEADER = '📍 Localização fixa';

/**
 * Direct map link using plain coordinates — zero API key or paid service required.
 */
export function buildGoogleMapsViewUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * Free OpenStreetMap interactive preview iframe URL (no API key required).
 */
export function buildOsmEmbedUrl(lat: number, lng: number, delta = 0.0045): string {
  const minLng = (lng - delta).toFixed(6);
  const minLat = (lat - delta).toFixed(6);
  const maxLng = (lng + delta).toFixed(6);
  const maxLat = (lat + delta).toFixed(6);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLng}%2C${minLat}%2C${maxLng}%2C${maxLat}&layer=mapnik&marker=${lat.toFixed(
    6
  )}%2C${lng.toFixed(6)}`;
}

/**
 * Extracts latitude/longitude from plain coordinates ("-23.5505, -46.6333")
 * or from a pasted Google Maps / OpenStreetMap URL.
 */
export function extractCoordsFromText(input: string): { lat: number; lng: number } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const patterns = [
    /[?&](?:q|query|ll|destination)=(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /@(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
    /(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})/,
  ];

  for (const re of patterns) {
    const match = trimmed.match(re);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      return { lat, lng };
    }
  }
  return null;
}

export function formatLocationMessageText(loc: SharedLocationPayload): string {
  const header = loc.mode === 'current' ? CURRENT_HEADER : FIXED_HEADER;
  const lines: string[] = [header];
  const cleanLabel = (loc.label || '').replace(/\r?\n/g, ' ').trim();
  const cleanAddress = (loc.address || '').replace(/\r?\n/g, ' ').trim();

  if (cleanLabel) {
    lines.push(cleanLabel);
  }
  if (cleanAddress && cleanAddress !== cleanLabel) {
    lines.push(cleanAddress);
  }
  if (
    loc.mode === 'current' &&
    typeof loc.accuracyMeters === 'number' &&
    Number.isFinite(loc.accuracyMeters) &&
    loc.accuracyMeters > 0
  ) {
    lines.push(`Precisão: ~${Math.round(loc.accuracyMeters)} m`);
  }
  lines.push(`Coordenadas: ${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}`);
  lines.push(buildGoogleMapsViewUrl(loc.lat, loc.lng));
  return lines.join('\n');
}

export function formatReferencePointMessageText(label: string, referenceText: string): string {
  const cleanLabel = label.replace(/\r?\n/g, ' ').trim();
  const cleanRef = referenceText.trim();
  const lines: string[] = ['📍 Ponto de referência'];
  if (cleanLabel) lines.push(cleanLabel);
  if (cleanRef && cleanRef !== cleanLabel) lines.push(cleanRef);
  return lines.join('\n');
}

const MAPS_URL_COORDS_RE =
  /https:\/\/www\.google\.com\/maps(?:\/search\/\?api=1&query=|\?q=)(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i;
const COORDS_LINE_RE =
  /^Coordenadas:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/i;
const ACCURACY_LINE_RE = /^Precisão:\s*~?(\d+)\s*m$/i;

export function parseLocationMessage(rawText?: string | null): ParsedSharedLocation | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  let mode: SharedLocationMode | null = null;
  if (trimmed.startsWith(CURRENT_HEADER)) {
    mode = 'current';
  } else if (trimmed.startsWith(FIXED_HEADER)) {
    mode = 'fixed';
  } else {
    return null;
  }

  const lines = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let lat: number | null = null;
  let lng: number | null = null;
  let accuracyMeters: number | undefined;
  const descLines: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const urlMatch = line.match(MAPS_URL_COORDS_RE);
    if (urlMatch) {
      const parsedLat = Number(urlMatch[1]);
      const parsedLng = Number(urlMatch[2]);
      if (
        Number.isFinite(parsedLat) &&
        Number.isFinite(parsedLng) &&
        parsedLat >= -90 &&
        parsedLat <= 90 &&
        parsedLng >= -180 &&
        parsedLng <= 180
      ) {
        lat = parsedLat;
        lng = parsedLng;
      }
      continue;
    }
    const coordsMatch = line.match(COORDS_LINE_RE);
    if (coordsMatch) {
      const parsedLat = Number(coordsMatch[1]);
      const parsedLng = Number(coordsMatch[2]);
      if (
        lat === null &&
        lng === null &&
        Number.isFinite(parsedLat) &&
        Number.isFinite(parsedLng) &&
        parsedLat >= -90 &&
        parsedLat <= 90 &&
        parsedLng >= -180 &&
        parsedLng <= 180
      ) {
        lat = parsedLat;
        lng = parsedLng;
      }
      continue;
    }
    const accMatch = line.match(ACCURACY_LINE_RE);
    if (accMatch) {
      const parsedAcc = Number(accMatch[1]);
      if (Number.isFinite(parsedAcc) && parsedAcc > 0) {
        accuracyMeters = parsedAcc;
      }
      continue;
    }
    descLines.push(line);
  }

  if (lat === null || lng === null) return null;

  const label = descLines[0] || undefined;
  const address = descLines.length > 1 ? descLines.slice(1).join(' · ') : undefined;

  return {
    mode,
    lat,
    lng,
    label,
    address,
    accuracyMeters,
    mapsUrl: buildGoogleMapsViewUrl(lat, lng),
    directionsUrl: buildGoogleMapsDirectionsUrl(lat, lng),
    osmEmbedUrl: buildOsmEmbedUrl(lat, lng),
  };
}

export function getLocationReplySnippet(loc: ParsedSharedLocation): string {
  const prefix = loc.mode === 'current' ? '📍 Localização atual' : '📍 Localização fixa';
  const detail = loc.label || loc.address;
  return detail ? `${prefix} — ${detail}`.slice(0, 72) : prefix;
}

export function getSavedFixedLocations(): SavedFixedLocation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_FIXED_LOCATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedFixedLocation =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as SavedFixedLocation).id === 'string' &&
        typeof (item as SavedFixedLocation).label === 'string' &&
        typeof (item as SavedFixedLocation).lat === 'number' &&
        typeof (item as SavedFixedLocation).lng === 'number'
    );
  } catch {
    return [];
  }
}

export function saveFixedLocation(
  entry: Omit<SavedFixedLocation, 'id' | 'savedAtMs'>
): SavedFixedLocation[] {
  const existing = getSavedFixedLocations();
  const nextItem: SavedFixedLocation = {
    id: `fix_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: entry.label.trim().slice(0, 80) || 'Local salvo',
    address: entry.address.trim().slice(0, 180),
    lat: entry.lat,
    lng: entry.lng,
    savedAtMs: Date.now(),
  };
  const deduped = existing.filter(
    (item) =>
      !(
        Math.abs(item.lat - nextItem.lat) < 0.0001 &&
        Math.abs(item.lng - nextItem.lng) < 0.0001 &&
        item.label.toLowerCase() === nextItem.label.toLowerCase()
      )
  );
  const updated = [nextItem, ...deduped].slice(0, 8);
  try {
    window.localStorage.setItem(SAVED_FIXED_LOCATIONS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore quota errors
  }
  return updated;
}

export function removeSavedFixedLocation(id: string): SavedFixedLocation[] {
  const updated = getSavedFixedLocations().filter((item) => item.id !== id);
  try {
    window.localStorage.setItem(SAVED_FIXED_LOCATIONS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}
