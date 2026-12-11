import type { ProductColorVariant } from '../types/zapei';

export interface PresetColorOption {
  name: string;
  hex: string;
}

export const PRESET_PRODUCT_COLORS: PresetColorOption[] = [
  { name: 'Preto', hex: '#111827' },
  { name: 'Branco', hex: '#FFFFFF' },
  { name: 'Azul Marinho', hex: '#1E3A8A' },
  { name: 'Azul', hex: '#2563EB' },
  { name: 'Vermelho', hex: '#DC2626' },
  { name: 'Rosa', hex: '#EC4899' },
  { name: 'Bege', hex: '#D6C4A8' },
  { name: 'Off-White', hex: '#F5F1E6' },
  { name: 'Cinza', hex: '#6B7280' },
  { name: 'Marrom', hex: '#78350F' },
  { name: 'Caramelo', hex: '#B45309' },
  { name: 'Verde', hex: '#15803D' },
  { name: 'Amarelo', hex: '#EAB308' },
  { name: 'Lilás', hex: '#A855F7' },
  { name: 'Dourado', hex: '#D97706' },
  { name: 'Prata', hex: '#CBD5E1' },
];

export const MAX_PRODUCT_COLOR_VARIANTS = 24;

export function normalizeColorKey(name?: string | null): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function inferPresetColorHex(name: string): string {
  const key = normalizeColorKey(name);
  const found = PRESET_PRODUCT_COLORS.find((c) => normalizeColorKey(c.name) === key);
  if (found) return found.hex;
  if (key.includes('pret')) return '#111827';
  if (key.includes('branc') || key.includes('gelo')) return '#FFFFFF';
  if (key.includes('azul')) return '#2563EB';
  if (key.includes('vermelh') || key.includes('vinho') || key.includes('bord')) return '#DC2626';
  if (key.includes('ros') || key.includes('pink')) return '#EC4899';
  if (key.includes('verd')) return '#15803D';
  if (key.includes('amarel')) return '#EAB308';
  if (key.includes('laranj')) return '#F97316';
  if (key.includes('rox') || key.includes('lilas')) return '#9333EA';
  if (key.includes('marrom') || key.includes('cafe')) return '#78350F';
  if (key.includes('bege') || key.includes('nude') || key.includes('areia')) return '#D6C4A8';
  if (key.includes('cinz') || key.includes('grafite')) return '#6B7280';
  if (key.includes('dourad') || key.includes('ouro')) return '#D97706';
  if (key.includes('prat')) return '#CBD5E1';
  return '#0E7A34';
}

export function sanitizeProductColorVariants(
  raw: unknown
): ProductColorVariant[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ProductColorVariant[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name || '').trim().slice(0, 40);
    if (!name) continue;
    const key = normalizeColorKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const rawHex = typeof obj.hex === 'string' ? obj.hex.trim().slice(0, 16) : '';
    const validHex = /^#[0-9a-fA-F]{3,8}$/.test(rawHex)
      ? rawHex
      : inferPresetColorHex(name);
    const parsedStock = Number(obj.stockBoxes ?? 0);
    const stockBoxes = Number.isFinite(parsedStock)
      ? Math.min(100000, Math.max(0, Math.round(parsedStock)))
      : 0;

    out.push({
      name,
      hex: validHex,
      stockBoxes,
    });
    if (out.length >= MAX_PRODUCT_COLOR_VARIANTS) break;
  }

  return out;
}

export function sumColorVariantsStock(
  variants?: ProductColorVariant[]
): number {
  if (!Array.isArray(variants) || variants.length === 0) return 0;
  return Math.min(
    100000,
    variants.reduce((acc, v) => acc + Math.max(0, Math.round(v.stockBoxes || 0)), 0)
  );
}

export function findColorVariant(
  variants: ProductColorVariant[] | undefined,
  colorName?: string
): ProductColorVariant | undefined {
  if (!Array.isArray(variants) || variants.length === 0 || !colorName) return undefined;
  const targetKey = normalizeColorKey(colorName);
  return variants.find((v) => normalizeColorKey(v.name) === targetKey);
}

export function getFirstAvailableColorVariant(
  variants?: ProductColorVariant[]
): ProductColorVariant | undefined {
  if (!Array.isArray(variants) || variants.length === 0) return undefined;
  return variants.find((v) => v.stockBoxes > 0) || variants[0];
}

export function adjustColorVariantsStock(
  variants: ProductColorVariant[],
  deltasByColorKey: Map<string, number>,
  mode: 'deduct' | 'restore'
): {
  nextVariants: ProductColorVariant[];
  nextTotalStock: number;
  insufficientColor?: { name: string; available: number; requested: number };
} {
  const nextVariants = variants.map((v) => ({ ...v }));

  for (const [colorKey, qty] of deltasByColorKey.entries()) {
    if (!colorKey || qty <= 0) continue;
    const idx = nextVariants.findIndex((v) => normalizeColorKey(v.name) === colorKey);
    if (idx === -1) continue;
    if (mode === 'deduct') {
      if (nextVariants[idx].stockBoxes < qty) {
        return {
          nextVariants,
          nextTotalStock: sumColorVariantsStock(nextVariants),
          insufficientColor: {
            name: nextVariants[idx].name,
            available: nextVariants[idx].stockBoxes,
            requested: qty,
          },
        };
      }
      nextVariants[idx].stockBoxes = Math.max(0, nextVariants[idx].stockBoxes - qty);
    } else {
      nextVariants[idx].stockBoxes = Math.min(100000, nextVariants[idx].stockBoxes + qty);
    }
  }

  return {
    nextVariants,
    nextTotalStock: sumColorVariantsStock(nextVariants),
  };
}
