import type { CategoryMargin, FavoriteGrade, GradeItem } from '../types/zapei';

/**
 * Parses a grade string in canonical ("20/21:2, 22/23:5, 24/25:5")
 * or flexible user-typed rule syntax ("20/21-2, 22/23-5 24/25-5", "34-1 35-2", "P-2 M-4")
 * into structured visual grid items. Never shown raw to public buyers.
 */
export function parseGradeString(raw: string): GradeItem[] {
  if (!raw || !raw.trim()) return [];
  const chunks = raw
    .split(/[,;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const items: GradeItem[] = [];
  const indexBySize = new Map<string, number>();

  const pushItem = (sizeRaw: string, pairs: number) => {
    const cleanSize = sizeRaw.trim();
    if (!cleanSize || !Number.isFinite(pairs) || pairs <= 0) return;
    const existingIdx = indexBySize.get(cleanSize);
    if (existingIdx !== undefined) {
      items[existingIdx] = {
        size: cleanSize,
        pairs: items[existingIdx].pairs + pairs,
      };
    } else {
      indexBySize.set(cleanSize, items.length);
      items.push({ size: cleanSize, pairs });
    }
  };

  const pairRegex = /([^\s:=][^:=]*?)\s*(?::|-|–|—|=)\s*(\d+)(?=\s|$)/g;

  for (const chunk of chunks) {
    pairRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    let matchedCount = 0;
    let consumedUntil = 0;

    while ((match = pairRegex.exec(chunk)) !== null) {
      matchedCount += 1;
      consumedUntil = match.index + match[0].length;
      const sizeRaw = match[1]?.trim() ?? '';
      const pairs = Number.parseInt(match[2] ?? '', 10);
      if (sizeRaw && !Number.isNaN(pairs) && pairs > 0) {
        pushItem(sizeRaw, pairs);
      }
    }

    // Fallback for bare tokens without separators (e.g., "Único" or "34, 35")
    if (
      matchedCount === 0 &&
      !chunk.includes(':') &&
      !chunk.includes('=') &&
      !/[-–—]/.test(chunk)
    ) {
      pushItem(chunk, 1);
      continue;
    }

    // Check if there was trailing unmatched text in the chunk with another bare token? No, keep strict on malformed pairs.
    void consumedUntil;
  }
  return items;
}

export function formatCanonicalGradeString(items: GradeItem[]): string {
  return items
    .filter((item) => item.size.trim().length > 0 && Number.isFinite(item.pairs) && item.pairs > 0)
    .map((item) => `${item.size.trim()}:${Math.round(item.pairs)}`)
    .join(', ');
}

export function getTotalPairsFromGrade(raw: string): number {
  return parseGradeString(raw).reduce((sum, item) => sum + item.pairs, 0);
}

export const ANCHOR_DISCOUNT_PRESETS = [0, 10, 15, 20, 30] as const;

export function computeResellerPrice(factoryPrice: number, margin?: CategoryMargin): number {
  const safeFactoryPrice = Number.isFinite(factoryPrice) ? Math.max(0, factoryPrice) : 0;
  if (!margin) return Number(safeFactoryPrice.toFixed(2));
  const safeMarginValue = Number.isFinite(margin.value) ? Math.max(0, margin.value) : 0;
  if (margin.mode === 'fixed') {
    return Number(Math.max(safeFactoryPrice, safeFactoryPrice + safeMarginValue).toFixed(2));
  }
  return Number(
    Math.max(safeFactoryPrice, safeFactoryPrice * (1 + safeMarginValue / 100)).toFixed(2)
  );
}

/**
 * Computes the strikethrough "De" price backward from the final selling "Por" price
 * and a visual discount percentage (0..80), keeping the net selling price and Split untouched.
 */
export function computeAnchoredOriginalPrice(
  sellingPrice: number,
  discountPercent?: number
): number | null {
  const pct = Number(discountPercent ?? 0);
  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) return null;
  if (!Number.isFinite(pct) || pct <= 0 || pct >= 90) return null;
  return Number((sellingPrice / (1 - pct / 100)).toFixed(2));
}

export function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function getInitials(name: string): string {
  const parts = name
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ZP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const DEFAULT_FAVORITE_GRADES: FavoriteGrade[] = [
  {
    id: 'fav-fem-12',
    label: 'Feminino 34–39 (12 pares)',
    raw: '34:1, 35:2, 36:3, 37:3, 38:2, 39:1',
  },
  {
    id: 'fav-inf-12',
    label: 'Infantil Duplo 26/27–32/33 (12 pares)',
    raw: '26/27:3, 28/29:3, 30/31:3, 32/33:3',
  },
  {
    id: 'fav-baby-cal-12',
    label: 'Calçados Baby 14–19 (12 pares)',
    raw: '14:2, 15:2, 16:2, 17:2, 18:2, 19:2',
  },
  {
    id: 'fav-baby-duplo-20-25',
    label: 'Baby Duplo 20/21–24/25 (12 pares)',
    raw: '20/21:2, 22/23:5, 24/25:5',
  },
  {
    id: 'fav-baby-roupa-8',
    label: 'Roupas Baby RN–GG (8 peças)',
    raw: 'RN:1, P (0-3m):2, M (3-6m):2, G (6-9m):2, GG (9-12m):1',
  },
  {
    id: 'fav-masc-12',
    label: 'Masculino 38–43 (12 pares)',
    raw: '38:1, 39:2, 40:3, 41:3, 42:2, 43:1',
  },
  {
    id: 'fav-bolsa-4',
    label: 'Kit Bolsas / Acessórios (4 un)',
    raw: 'Único:4',
  },
];

const BLOCKED_MODERATION_TERMS = [
  'nudez',
  'inapropriado',
  'ofensivo',
  'violencia',
  'proibido',
  'spam',
  'nsfw',
];

export function runImageModerationFilter(fileNameOrTitle: string): {
  approved: boolean;
  reason?: string;
} {
  const normalized = fileNameOrTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const hit = BLOCKED_MODERATION_TERMS.find((term) => normalized.includes(term));
  if (hit) {
    return {
      approved: false,
      reason: `Conteúdo retido pelo filtro automático de moderação de imagem (termo sinalizado: "${hit}").`,
    };
  }
  return { approved: true };
}
