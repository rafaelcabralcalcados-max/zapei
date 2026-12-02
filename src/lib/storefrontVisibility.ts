import type { CommercialMode, FactoryConnection, Product } from '../types/zapei';

export type StorefrontOwnerRoleLike =
  | CommercialMode
  | 'normal'
  | 'buyer'
  | 'manufacturer'
  | 'reseller'
  | undefined;

export function isProductVisibleInStorefront(product: Product): boolean {
  return (
    !product.isSoldOutToday &&
    product.stockBoxes > 0 &&
    product.moderationStatus === 'approved'
  );
}

export function getVisibleManufacturerProducts(
  ownerUid: string,
  products: Product[]
): Product[] {
  return products.filter(
    (p) => p.factoryId === ownerUid && isProductVisibleInStorefront(p)
  );
}

export function getVisibleResellerProducts(
  ownerUid: string,
  products: Product[],
  connections: FactoryConnection[]
): Product[] {
  const activeConns = connections.filter(
    (c) =>
      c.resellerId === ownerUid &&
      c.approvalStatus === 'approved' &&
      !c.paused
  );
  if (activeConns.length === 0) return [];

  const seen = new Set<string>();
  const items: Product[] = [];
  for (const conn of activeConns) {
    for (const p of products) {
      if (p.factoryId !== conn.factoryId) continue;
      if (!isProductVisibleInStorefront(p)) continue;
      if (conn.rejectedProductIds.includes(p.id)) continue;
      if (conn.reviewPhotos && !conn.approvedProductIds.includes(p.id)) continue;
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      items.push(p);
    }
  }
  return items;
}

export function getVisibleCombinedStorefrontProducts(
  ownerUid: string,
  products: Product[],
  connections: FactoryConnection[]
): Product[] {
  if (!ownerUid) return [];
  const seen = new Set<string>();
  const combined: Product[] = [];

  for (const p of getVisibleManufacturerProducts(ownerUid, products)) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    combined.push(p);
  }

  for (const p of getVisibleResellerProducts(ownerUid, products, connections)) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    combined.push(p);
  }

  return combined;
}

export function countVisibleStorefrontItems(
  ownerUid: string,
  roleOrMode: StorefrontOwnerRoleLike,
  products: Product[],
  connections: FactoryConnection[]
): number {
  if (!ownerUid) return 0;
  if (roleOrMode === 'manufacturer' || roleOrMode === 'reseller') {
    return getVisibleCombinedStorefrontProducts(ownerUid, products, connections).length;
  }
  return 0;
}

export function buildStorefrontItemCountMap(params: {
  products: Product[];
  connections: FactoryConnection[];
  users: Array<{
    uid: string;
    role?: StorefrontOwnerRoleLike;
    commercialMode?: StorefrontOwnerRoleLike;
  }>;
}): Map<string, number> {
  const { products, connections, users } = params;
  const visibleProducts = products.filter(isProductVisibleInStorefront);

  const mfgSeenByUid = new Map<string, Set<string>>();
  const visibleByFactoryId = new Map<string, Product[]>();
  for (const p of visibleProducts) {
    let mfgSet = mfgSeenByUid.get(p.factoryId);
    if (!mfgSet) {
      mfgSet = new Set<string>();
      mfgSeenByUid.set(p.factoryId, mfgSet);
    }
    mfgSet.add(p.id);

    const list = visibleByFactoryId.get(p.factoryId);
    if (list) {
      list.push(p);
    } else {
      visibleByFactoryId.set(p.factoryId, [p]);
    }
  }

  const resellerSeenByUid = new Map<string, Set<string>>();
  for (const conn of connections) {
    if (conn.approvalStatus !== 'approved' || conn.paused) continue;
    const factoryProducts = visibleByFactoryId.get(conn.factoryId);
    if (!factoryProducts || factoryProducts.length === 0) continue;

    let seen = resellerSeenByUid.get(conn.resellerId);
    for (const p of factoryProducts) {
      if (conn.rejectedProductIds.includes(p.id)) continue;
      if (conn.reviewPhotos && !conn.approvedProductIds.includes(p.id)) continue;
      if (!seen) {
        seen = new Set<string>();
        resellerSeenByUid.set(conn.resellerId, seen);
      }
      seen.add(p.id);
    }
  }

  const countCombinedForUid = (uid: string): number => {
    const ownSet = mfgSeenByUid.get(uid);
    const resSet = resellerSeenByUid.get(uid);
    if (!ownSet && !resSet) return 0;
    if (ownSet && !resSet) return ownSet.size;
    if (!ownSet && resSet) return resSet.size;
    const merged = new Set<string>(ownSet);
    resSet!.forEach((id) => merged.add(id));
    return merged.size;
  };

  const result = new Map<string, number>();
  for (const user of users) {
    const mode = user.commercialMode ?? user.role;
    if (mode === 'manufacturer' || mode === 'reseller') {
      result.set(user.uid, countCombinedForUid(user.uid));
    } else {
      result.set(user.uid, 0);
    }
  }

  // Fallback for any manufacturer/reseller UID present in products/connections
  // even if not yet listed in directoryUsers
  for (const uid of mfgSeenByUid.keys()) {
    if (!result.has(uid)) {
      result.set(uid, countCombinedForUid(uid));
    }
  }
  for (const uid of resellerSeenByUid.keys()) {
    if (!result.has(uid)) {
      result.set(uid, countCombinedForUid(uid));
    }
  }

  return result;
}
