import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileWarning,
  HelpCircle,
  History,
  Images,
  Loader2,
  MapPin,
  Minus,
  Package,
  Palette,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  BuyerReleaseOption,
  CartItem,
  CommercialMode,
  CommercialReview,
  FactoryConnection,
  MinimumDeliveryPolicy,
  MixedOrder,
  OrderSplitBreakdown,
  Product,
  ProductColorVariant,
  ResellerReleasePreference,
  SplitPaymentMethod,
  SubOrder,
  SubscriptionStatus,
  TargetCommercialRole,
} from '../types/zapei';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';
import {
  findColorVariant,
  getFirstAvailableColorVariant,
  inferPresetColorHex,
  normalizeColorKey,
  resolvePhotoIndexForColor,
} from '../lib/colorVariants';
import {
  MAX_PRODUCT_IMAGES,
  PRODUCT_CATEGORIES,
  type MainCategoryId,
  computeUnitPriceFromTotal,
  formatPackSummaryLabel,
  formatUnitSuffix,
  getCategoryDefinition,
  getGradeDisplayTitle,
  hasExplicitWholesalePolicy,
  hasStructuredGrade,
  inferProductSubcategory,
  isSingleAssetCategory,
  normalizeProductCategory,
  parseSpecsSummaryEntries,
  resolveMarginForProduct,
  resolveProductImages,
  resolveProductPackLabel,
  resolveProductPhotoCount,
  resolveProductQuantityPerPack,
  resolveProductUnitType,
  searchMatchesCategoryOrProduct,
} from '../lib/categories';
import { fetchProductGalleryPhotos } from '../lib/firebase';
import { CategoryIcon } from '../lib/categoryIcons';
import {
  canCancelUnpaidOrder,
  AsaasChargeError,
  formatAsaasStatusLabel,
  formatReservationRemaining,
  getOrderReservationDeadlineMs,
  isAsaasChargePaid,
  isAsaasSplitDisabledMessage,
  isOrderPaid,
  isOrderStockConfirmedStatus,
  type AsaasOrderStatusResult,
  type CancelOrderResult,
  type CreateAsaasChargeResult,
} from '../lib/asaasService';
import {
  computeAnchoredOriginalPrice,
  computeResellerPrice,
  formatBRL,
  getTotalPairsFromGrade,
} from '../lib/gradeParser';
import {
  calculateOrderSplit,
  computeBuyerDisplayPrice,
  roundBRL,
} from '../lib/splitCalculator';
import {
  AsaasChargeModal,
  toAsaasChargeModalData,
  type AsaasChargeModalData,
} from './AsaasChargeModal';
import { GradeVisualGrid } from './GradeVisualGrid';
import type { HelpCenterContext } from './HelpCenterModal';
import {
  DeliveryReportModal,
  StarReviewModal,
  type ReportModalTarget,
  type ReviewModalTarget,
} from './RatingAndReportModal';
import { formatCarrierDeadlineSummary } from '../lib/orderAgreement';
import { StarRatingBadge } from './StarRatingBadge';

export interface PublicStorefrontOwner {
  uid: string;
  displayName: string;
  commercialMode: CommercialMode;
  hasStorefront: boolean;
  storefrontName: string;
  factoryName: string;
  anchorDiscountPercent?: number;
  deliveryPolicy: MinimumDeliveryPolicy;
  subscriptionStatus: SubscriptionStatus;
  ratingAverage?: number;
  ratingCount?: number;
  commercialBanned?: boolean;
  resellerReleasePreference?: ResellerReleasePreference;
  resellerReleaseNote?: string;
  defaultCarrierDeadlineDays?: number;
}

export interface CatalogListing {
  product: Product;
  publicPrice: number;
  buyerDisplayPrice: number;
  factoryPrice: number;
  lotGroupKey: string;
  lotLabel: string;
  deliveryPolicy: MinimumDeliveryPolicy;
}

interface PublicStorefrontViewProps {
  myUid: string;
  myName: string;
  owner: PublicStorefrontOwner;
  products: Product[];
  connections: FactoryConnection[];
  orders: MixedOrder[];
  writtenReviews?: CommercialReview[];
  initialSubView?: 'catalog' | 'cart' | 'orders';
  onClose: () => void;
  onCheckoutMixedOrder: (params: {
    ownerUid: string;
    storefrontName: string;
    subOrders: SubOrder[];
    buyerSubtotal: number;
    factoryCostTotal: number;
    paymentMethod: SplitPaymentMethod;
    installments: number;
    splitBreakdown: OrderSplitBreakdown;
    resellerReleasePreference?: ResellerReleasePreference;
    resellerReleaseNote?: string;
    buyerReleaseOption: BuyerReleaseOption;
    mutualAwarenessConfirmed: boolean;
  }) => Promise<CreateAsaasChargeResult | null>;
  onUpdateBuyerReleaseOption?: (
    order: MixedOrder,
    option: BuyerReleaseOption
  ) => Promise<void>;
  onReleaseResellerShareOnReceipt?: (order: MixedOrder) => Promise<void>;
  onGenerateOrderCharge?: (
    order: MixedOrder,
    paymentMethod: SplitPaymentMethod,
    installments: number,
    extraCustomerInfo?: { cpfCnpj?: string }
  ) => Promise<CreateAsaasChargeResult>;
  onSyncOrderStatus?: (order: MixedOrder) => Promise<AsaasOrderStatusResult | null>;
  onCancelOrder?: (
    orderId: string,
    reason: 'buyer_cancelled'
  ) => Promise<CancelOrderResult>;
  onConfirmOrderDelivered?: (order: MixedOrder) => Promise<void>;
  onSubmitOrderDeliveryDetails?: (
    order: MixedOrder,
    payload: { deliveryAddress: string; volumeMarkingNote: string }
  ) => Promise<void>;
  onSubmitReview?: (params: {
    orderId: string;
    orderCode: string;
    subOrderId?: string;
    targetUid: string;
    targetName: string;
    targetRole: TargetCommercialRole;
    reviewerRole: 'buyer' | 'reseller';
    stars: 1 | 2 | 3 | 4 | 5;
    comment: string;
  }) => Promise<void>;
  onSubmitDeliveryReport?: (params: {
    orderId: string;
    orderCode: string;
    subOrderId?: string;
    subOrderCode?: string;
    reportedUid: string;
    reportedName: string;
    reportedRole: TargetCommercialRole;
    reporterRole: 'buyer' | 'reseller';
    reason: string;
    description: string;
  }) => Promise<{ reportCode: string; ticketCode: string }>;
  onDeleteOwnListing?: (listing: CatalogListing) => Promise<void>;
  onOpenHelp?: (ctx: HelpCenterContext) => void;
  hasMoreOrders?: boolean;
  loadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => void;
}

export const PublicStorefrontView: React.FC<PublicStorefrontViewProps> = ({
  myUid,
  owner,
  products,
  connections,
  orders,
  writtenReviews = [],
  initialSubView = 'catalog',
  onClose,
  onCheckoutMixedOrder,
  onGenerateOrderCharge,
  onSyncOrderStatus,
  onCancelOrder,
  onConfirmOrderDelivered,
  onSubmitOrderDeliveryDetails,
  onSubmitReview,
  onSubmitDeliveryReport,
  onDeleteOwnListing,
  onOpenHelp,
  hasMoreOrders = false,
  loadingMoreOrders = false,
  onLoadMoreOrders,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<'Todas' | MainCategoryId>('Todas');
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>('Todas');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [activeSubView, setActiveSubView] = useState<'catalog' | 'cart' | 'orders'>(
    initialSubView
  );
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedColorByProduct, setSelectedColorByProduct] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState<SplitPaymentMethod>('pix');
  const [installments, setInstallments] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteListingId, setConfirmDeleteListingId] = useState<string | null>(null);
  const [deletingListingId, setDeletingListingId] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState('');
  const [confirmDeliveryOrderId, setConfirmDeliveryOrderId] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewModalTarget | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportModalTarget | null>(null);
  const [lastChargeResult, setLastChargeResult] = useState<CreateAsaasChargeResult | null>(null);
  const [orderPayMethodMap, setOrderPayMethodMap] = useState<
    Record<string, SplitPaymentMethod>
  >({});
  const [orderInstMap, setOrderInstMap] = useState<Record<string, number>>({});
  const [orderChargeLoadingId, setOrderChargeLoadingId] = useState<string | null>(null);
  const [orderSyncLoadingId, setOrderSyncLoadingId] = useState<string | null>(null);
  const [chargeResultsByOrder, setChargeResultsByOrder] = useState<
    Record<string, CreateAsaasChargeResult>
  >({});
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [cancelLoadingOrderId, setCancelLoadingOrderId] = useState<string | null>(null);
  const [deliveryAddressDraftMap, setDeliveryAddressDraftMap] = useState<Record<string, string>>({});
  const [volumeNoteDraftMap, setVolumeNoteDraftMap] = useState<Record<string, string>>({});
  const [editingDeliveryOrderMap, setEditingDeliveryOrderMap] = useState<Record<string, boolean>>({});
  const [savingDeliveryOrderId, setSavingDeliveryOrderId] = useState<string | null>(null);
  const [deliveryErrorMap, setDeliveryErrorMap] = useState<Record<string, string>>({});
  const [savedDeliveryConfirmMap, setSavedDeliveryConfirmMap] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const hasActiveOrderCountdown = useMemo(
    () =>
      orders.some(
        (o) =>
          o.buyerId === myUid &&
          o.status !== 'cancelled' &&
          o.status !== 'completed' &&
          o.asaasChargeStatus !== 'RECEIVED' &&
          o.asaasChargeStatus !== 'CONFIRMED'
      ),
    [orders, myUid]
  );
  useEffect(() => {
    if (!hasActiveOrderCountdown) return undefined;
    const refresh = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    };
    const t = window.setInterval(refresh, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setNowMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hasActiveOrderCountdown]);
  const [activeModalCharge, setActiveModalCharge] =
    useState<AsaasChargeModalData | null>(null);
  const [selectedProductListing, setSelectedProductListing] =
    useState<CatalogListing | null>(null);
  const [detailPhotoIdx, setDetailPhotoIdx] = useState(0);
  const [loadedGalleryByProduct, setLoadedGalleryByProduct] = useState<
    Record<string, string[]>
  >({});
  const [loadingGalleryProductId, setLoadingGalleryProductId] = useState<string | null>(null);
  const [productLightboxOpen, setProductLightboxOpen] = useState(false);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isLightboxDragging, setIsLightboxDragging] = useState(false);
  const [zoomReceiptUrl, setZoomReceiptUrl] = useState<string | null>(null);
  const [brokenReceiptUrls, setBrokenReceiptUrls] = useState<Record<string, boolean>>({});
  const detailSwipeStartXRef = useRef<number | null>(null);
  const detailDidSwipeRef = useRef(false);
  const lightboxDragStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
  } | null>(null);
  const lightboxPinchRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lightboxSwipeStartXRef = useRef<number | null>(null);
  const lightboxLastTapRef = useRef<number>(0);

  const getProductGalleryCacheKey = (product: Product): string =>
    `${product.id}:${product.imageUrl.slice(-24)}:${resolveProductPhotoCount(product)}`;

  const getResolvedGalleryForProduct = (product: Product): string[] => {
    const inlineImgs = resolveProductImages(product);
    const cachedExtra = loadedGalleryByProduct[getProductGalleryCacheKey(product)];
    if (!cachedExtra || cachedExtra.length === 0) return inlineImgs;
    const merged: string[] = [];
    for (const url of [...inlineImgs, ...cachedExtra]) {
      if (url && !merged.includes(url) && merged.length < MAX_PRODUCT_IMAGES) {
        merged.push(url);
      }
    }
    return merged.length > 0 ? merged : inlineImgs;
  };

  const clampLightboxZoom = (z: number) => Math.min(4, Math.max(1, Math.round(z * 100) / 100));
  const clampLightboxPan = (x: number, y: number, zoom: number) => {
    if (zoom <= 1) return { x: 0, y: 0 };
    const maxOffset = Math.min(600, Math.round((zoom - 1) * 260));
    return {
      x: Math.max(-maxOffset, Math.min(maxOffset, x)),
      y: Math.max(-maxOffset, Math.min(maxOffset, y)),
    };
  };
  const resetLightboxTransform = () => {
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    const product = selectedProductListing?.product;
    if (product && product.colorVariants && product.colorVariants.length > 0) {
      const chosenName = selectedColorByProduct[product.id];
      const activeColor =
        (chosenName ? findColorVariant(product.colorVariants, chosenName) : undefined) ||
        getFirstAvailableColorVariant(product.colorVariants);
      const imgs = getResolvedGalleryForProduct(product);
      setDetailPhotoIdx(
        resolvePhotoIndexForColor(product.colorVariants, activeColor?.name, imgs.length)
      );
    } else {
      setDetailPhotoIdx(0);
    }
    setProductLightboxOpen(false);
    resetLightboxTransform();
  }, [selectedProductListing?.product.id]);

  useEffect(() => {
    const product = selectedProductListing?.product;
    if (!product) {
      setLoadingGalleryProductId(null);
      return;
    }
    const inlineImgs = resolveProductImages(product);
    const expectedCount = resolveProductPhotoCount(product);
    const missingCount = Math.max(0, expectedCount - inlineImgs.length);
    const cacheKey = getProductGalleryCacheKey(product);
    if (missingCount <= 0) {
      setLoadingGalleryProductId(null);
      return;
    }
    const existingLoaded = loadedGalleryByProduct[cacheKey];
    if (existingLoaded && existingLoaded.length >= missingCount) {
      setLoadingGalleryProductId(null);
      return;
    }

    let cancelled = false;
    setLoadingGalleryProductId(product.id);
    void fetchProductGalleryPhotos(product.id, missingCount)
      .then((extraUrls) => {
        if (cancelled) return;
        if (extraUrls.length > 0) {
          setLoadedGalleryByProduct((prev) => ({
            ...prev,
            [cacheKey]: extraUrls,
          }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingGalleryProductId((curr) => (curr === product.id ? null : curr));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedProductListing?.product.id,
    selectedProductListing?.product.imageUrl,
    selectedProductListing?.product.photoCount,
    loadedGalleryByProduct,
  ]);

  useEffect(() => {
    resetLightboxTransform();
  }, [detailPhotoIdx, productLightboxOpen]);

  useEffect(() => {
    if (!productLightboxOpen || !selectedProductListing) return;
    const total = getResolvedGalleryForProduct(selectedProductListing.product).length;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setProductLightboxOpen(false);
      } else if (e.key === 'ArrowLeft' && total > 1) {
        e.preventDefault();
        setDetailPhotoIdx((prev) => (prev - 1 + total) % total);
      } else if (e.key === 'ArrowRight' && total > 1) {
        e.preventDefault();
        setDetailPhotoIdx((prev) => (prev + 1) % total);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setLightboxZoom((z) => clampLightboxZoom(z + 0.5));
      } else if (e.key === '-') {
        e.preventDefault();
        setLightboxZoom((z) => {
          const next = clampLightboxZoom(z - 0.5);
          if (next <= 1) setLightboxPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === '0') {
        e.preventDefault();
        resetLightboxTransform();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [productLightboxOpen, selectedProductListing, loadedGalleryByProduct]);

  // Android system Back arrow (◀) inside Storefront: close topmost modal/detail, then sub-view, then storefront
  useSystemBackHandler(
    activeSubView !== 'catalog',
    () => setActiveSubView('catalog'),
    BACK_PRIORITY.SCREEN_SUBVIEW,
    activeSubView
  );
  useSystemBackHandler(
    Boolean(confirmDeliveryOrderId),
    () => setConfirmDeliveryOrderId(null),
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    Boolean(confirmCancelOrderId),
    () => setConfirmCancelOrderId(null),
    BACK_PRIORITY.DRAWER
  );
  useSystemBackHandler(
    Boolean(selectedProductListing),
    () => setSelectedProductListing(null),
    BACK_PRIORITY.MODAL
  );
  useSystemBackHandler(
    Boolean(activeModalCharge),
    () => setActiveModalCharge(null),
    BACK_PRIORITY.MODAL + 1
  );
  useSystemBackHandler(
    Boolean(reviewTarget),
    () => setReviewTarget(null),
    BACK_PRIORITY.MODAL + 1
  );
  useSystemBackHandler(
    Boolean(reportTarget),
    () => setReportTarget(null),
    BACK_PRIORITY.MODAL + 1
  );
  useSystemBackHandler(
    Boolean(zoomReceiptUrl),
    () => setZoomReceiptUrl(null),
    BACK_PRIORITY.LIGHTBOX
  );
  useSystemBackHandler(
    productLightboxOpen,
    () => setProductLightboxOpen(false),
    BACK_PRIORITY.LIGHTBOX + 1
  );

  const anchorDiscountPct = Math.min(
    80,
    Math.max(0, Math.round(owner.anchorDiscountPercent ?? 0))
  );

  useEffect(() => {
    setActiveSubView(initialSubView);
    setSelectedProductListing(null);
    setSelectedCategory('Todas');
    setSelectedSubcategory('Todas');
    setCatalogSearch('');
  }, [owner.uid, initialSubView]);

  const isStorefrontAvailable =
    owner.hasStorefront &&
    owner.subscriptionStatus !== 'expired' &&
    !owner.commercialBanned;

  // Compute live listings combining owner's own ads AND approved partner resold products
  // without EVER exposing factory names or "revendedor" to buyers
  const listings = useMemo<CatalogListing[]>(() => {
    if (!isStorefrontAvailable || owner.commercialMode === 'buyer') return [];

    const result: CatalogListing[] = [];
    const seenProductIds = new Set<string>();
    const lotLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let lotIdx = 0;

    // 1. Always preserve the owner's own published ads (even when also reselling in Comissão mode)
    const ownProducts = products.filter(
      (p) =>
        p.factoryId === owner.uid &&
        !p.isSoldOutToday &&
        p.stockBoxes > 0 &&
        p.moderationStatus === 'approved'
    );
    if (ownProducts.length > 0) {
      const ownLotLabel = `Lote ${lotLetters[lotIdx] || lotIdx + 1}`;
      lotIdx += 1;
      for (const p of ownProducts) {
        if (seenProductIds.has(p.id)) continue;
        seenProductIds.add(p.id);
        result.push({
          product: p,
          publicPrice: p.factoryPrice,
          buyerDisplayPrice: computeBuyerDisplayPrice(p.factoryPrice),
          factoryPrice: p.factoryPrice,
          lotGroupKey: owner.uid,
          lotLabel: ownLotLabel,
          deliveryPolicy: owner.deliveryPolicy,
        });
      }
    }

    // 2. Also include approved, non-paused partner products that the owner resells
    const activeConns = connections.filter(
      (c) =>
        c.resellerId === owner.uid &&
        c.factoryId !== owner.uid &&
        c.approvalStatus === 'approved' &&
        !c.paused
    );

    activeConns.forEach((conn) => {
      const connProds = products.filter((p) => {
        if (p.factoryId !== conn.factoryId) return false;
        if (seenProductIds.has(p.id)) return false;
        if (p.isSoldOutToday || p.stockBoxes <= 0 || p.moderationStatus !== 'approved') {
          return false;
        }
        if (conn.rejectedProductIds.includes(p.id)) return false;
        if (conn.reviewPhotos && !conn.approvedProductIds.includes(p.id)) return false;
        return true;
      });

      if (connProds.length === 0) return;
      const lotLabel = `Lote ${lotLetters[lotIdx] || lotIdx + 1}`;
      lotIdx += 1;

      for (const p of connProds) {
        seenProductIds.add(p.id);
        const margin =
          resolveMarginForProduct(conn.margins, p.category) ??
          getCategoryDefinition(p.category).defaultMargin;
        const sellerBasePrice = computeResellerPrice(p.factoryPrice, margin);
        result.push({
          product: p,
          publicPrice: sellerBasePrice,
          buyerDisplayPrice: computeBuyerDisplayPrice(sellerBasePrice),
          factoryPrice: p.factoryPrice,
          lotGroupKey: conn.factoryId,
          lotLabel,
          deliveryPolicy: conn.deliveryPolicy,
        });
      }
    });

    return result;
  }, [isStorefrontAvailable, owner, products, connections]);

  useEffect(() => {
    setSelectedProductListing((prev) => {
      if (!prev) return prev;
      const fresh = listings.find((l) => l.product.id === prev.product.id);
      return fresh && fresh !== prev ? fresh : prev;
    });
  }, [listings]);

  const distinctLotCount = useMemo(
    () => new Set(listings.map((l) => l.lotGroupKey)).size,
    [listings]
  );

  const activeCategoryDef = useMemo(
    () =>
      selectedCategory === 'Todas'
        ? null
        : PRODUCT_CATEGORIES.find((c) => c.id === selectedCategory) ?? null,
    [selectedCategory]
  );

  const filteredListings = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return listings.filter((l) => {
      const mainCat = normalizeProductCategory(l.product.category);
      const subCat = inferProductSubcategory(l.product.category, l.product.subcategory);
      if (selectedCategory !== 'Todas' && mainCat !== selectedCategory) {
        return false;
      }
      if (selectedSubcategory !== 'Todas') {
        const matchesBabyAudience =
          selectedSubcategory.toLowerCase().includes('baby') &&
          (l.product.specsSummary || '').toLowerCase().includes('público: baby');
        if (subCat !== selectedSubcategory && !matchesBabyAudience) {
          return false;
        }
      }
      if (q) {
        const nameMatch = l.product.name.toLowerCase().includes(q);
        const specsMatch = (l.product.specsSummary || '').toLowerCase().includes(q);
        const catMatch = searchMatchesCategoryOrProduct(q, l.product.category, subCat);
        if (!nameMatch && !specsMatch && !catMatch) return false;
      }
      return true;
    });
  }, [listings, selectedCategory, selectedSubcategory, catalogSearch]);

  const resolveActiveColorVariant = (product: Product): ProductColorVariant | undefined => {
    const variants = product.colorVariants;
    if (!variants || variants.length === 0) return undefined;
    const chosenName = selectedColorByProduct[product.id];
    if (chosenName) {
      const matched = findColorVariant(variants, chosenName);
      if (matched) return matched;
    }
    return getFirstAvailableColorVariant(variants);
  };

  const addToCart = (listing: CatalogListing, explicitColorName?: string) => {
    const activeColor = explicitColorName
      ? findColorVariant(listing.product.colorVariants, explicitColorName)
      : resolveActiveColorVariant(listing.product);
    const resolvedColorName = activeColor?.name;
    const maxStock = activeColor ? activeColor.stockBoxes : listing.product.stockBoxes;
    if (maxStock <= 0) return;

    const targetColorKey = normalizeColorKey(resolvedColorName);
    setCart((prev) => {
      const existing = prev.find(
        (c) =>
          c.productId === listing.product.id &&
          normalizeColorKey(c.colorName) === targetColorKey
      );
      if (existing) {
        return prev.map((c) =>
          c.productId === listing.product.id &&
          normalizeColorKey(c.colorName) === targetColorKey
            ? { ...c, boxes: Math.min(maxStock, c.boxes + 1) }
            : c
        );
      }
      return [
        ...prev,
        {
          productId: listing.product.id,
          factoryId: listing.lotGroupKey,
          boxes: 1,
          ...(resolvedColorName ? { colorName: resolvedColorName } : {}),
        },
      ];
    });
  };

  const updateCartBoxes = (
    productId: string,
    delta: number,
    maxStock: number,
    colorName?: string
  ) => {
    const targetColorKey = normalizeColorKey(colorName);
    setCart((prev) =>
      prev
        .map((c) =>
          c.productId === productId &&
          normalizeColorKey(c.colorName) === targetColorKey
            ? { ...c, boxes: Math.min(maxStock, Math.max(0, c.boxes + delta)) }
            : c
        )
        .filter((c) => c.boxes > 0)
    );
  };

  // Group cart items by anonymous dispatch lot
  const groupedCart = useMemo(() => {
    const groups = new Map<
      string,
      {
        lotGroupKey: string;
        lotLabel: string;
        deliveryPolicy: MinimumDeliveryPolicy;
        items: Array<{ listing: CatalogListing; boxes: number; colorName?: string }>;
        totalBoxes: number;
        totalPieces: number;
        buyerSubtotal: number;
        displaySubtotal: number;
        factoryCost: number;
        meetsMinimum: boolean;
      }
    >();

    for (const item of cart) {
      const listing = listings.find((l) => l.product.id === item.productId);
      if (!listing) continue;
      let grp = groups.get(listing.lotGroupKey);
      if (!grp) {
        grp = {
          lotGroupKey: listing.lotGroupKey,
          lotLabel: listing.lotLabel,
          deliveryPolicy: listing.deliveryPolicy,
          items: [],
          totalBoxes: 0,
          totalPieces: 0,
          buyerSubtotal: 0,
          displaySubtotal: 0,
          factoryCost: 0,
          meetsMinimum: true,
        };
        groups.set(listing.lotGroupKey, grp);
      }
      const pairsPerBox = Math.max(1, getTotalPairsFromGrade(listing.product.gradeRaw));
      grp.items.push({ listing, boxes: item.boxes, colorName: item.colorName });
      grp.totalBoxes += item.boxes;
      grp.totalPieces += item.boxes * pairsPerBox;
      grp.buyerSubtotal += listing.publicPrice * item.boxes;
      grp.displaySubtotal = roundBRL(grp.displaySubtotal + listing.buyerDisplayPrice * item.boxes);
      grp.factoryCost += listing.factoryPrice * item.boxes;
    }

    groups.forEach((grp) => {
      const hasWholesaleItems = grp.items.some(
        ({ listing }) =>
          !isSingleAssetCategory(listing.product.category) &&
          resolveProductQuantityPerPack(listing.product) > 1
      );
      if (!hasWholesaleItems || !hasExplicitWholesalePolicy(grp.deliveryPolicy)) {
        grp.meetsMinimum = true;
      } else if (grp.deliveryPolicy.type === 'boxes') {
        grp.meetsMinimum = grp.totalBoxes >= grp.deliveryPolicy.value;
      } else if (grp.deliveryPolicy.type === 'pieces') {
        grp.meetsMinimum = grp.totalPieces >= grp.deliveryPolicy.value;
      } else {
        grp.meetsMinimum = grp.buyerSubtotal >= grp.deliveryPolicy.value;
      }
    });

    return Array.from(groups.values());
  }, [cart, listings]);

  const totalCartBoxes = cart.reduce((acc, i) => acc + i.boxes, 0);
  const grandTotalBuyer = groupedCart.reduce((acc, g) => acc + g.buyerSubtotal, 0);
  const grandTotalFactory = groupedCart.reduce((acc, g) => acc + g.factoryCost, 0);
  const grandTotalCatalogDisplay = useMemo(
    () =>
      roundBRL(
        groupedCart.reduce(
          (acc, g) =>
            acc +
            g.items.reduce(
              (sum, { listing, boxes }) => sum + listing.buyerDisplayPrice * boxes,
              0
            ),
          0
        )
      ),
    [groupedCart]
  );

  const isCartDirectManufacturerOnly = useMemo(
    () =>
      groupedCart.length > 0
        ? groupedCart.every((g) => g.lotGroupKey === owner.uid)
        : owner.commercialMode === 'manufacturer',
    [groupedCart, owner.uid, owner.commercialMode]
  );

  const pixCartBreakdown = useMemo(
    () =>
      calculateOrderSplit({
        orderTotal: grandTotalBuyer,
        factoryCostTotal: grandTotalFactory,
        paymentMethod: 'pix',
        installments: 1,
        isDirectManufacturerSale: isCartDirectManufacturerOnly,
      }),
    [grandTotalBuyer, grandTotalFactory, isCartDirectManufacturerOnly]
  );

  const cartBreakdown = useMemo(
    () =>
      calculateOrderSplit({
        orderTotal: grandTotalBuyer,
        factoryCostTotal: grandTotalFactory,
        paymentMethod,
        installments,
        isDirectManufacturerSale: isCartDirectManufacturerOnly,
        subOrders: groupedCart.map((g, idx) => ({
          id: `cart_${idx}`,
          subOrderCode: g.lotLabel,
          factoryId: g.lotGroupKey,
          factoryName: g.lotLabel,
          factoryCost: g.factoryCost,
        })),
      }),
    [
      grandTotalBuyer,
      grandTotalFactory,
      paymentMethod,
      installments,
      isCartDirectManufacturerOnly,
      groupedCart,
    ]
  );

  const myBuyerOrders = useMemo(
    () => orders.filter((o) => o.buyerId === myUid && o.resellerId === owner.uid),
    [orders, myUid, owner.uid]
  );

  const handleCheckout = async () => {
    if (groupedCart.length === 0 || submitting) return;
    setSubmitting(true);
    setOrderNotice('');
    try {
      const orderNum = Math.floor(1000 + Math.random() * 9000);
      const orderId = `ord_${Date.now()}_${orderNum}`;
      const lotLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

      const subOrders: SubOrder[] = groupedCart.map((grp, idx) => ({
        id: `sub_${orderId}_${idx}`,
        parentOrderId: orderId,
        subOrderCode: `#${orderNum}-${lotLetters[idx] || idx + 1}`,
        factoryId: grp.lotGroupKey,
        factoryName: grp.items[0]?.listing.product.factoryName || owner.factoryName || 'Fábrica',
        resellerId: owner.uid,
        buyerId: myUid,
        anonymousGroupLabel: grp.lotLabel,
        deliveryPolicyLabel: grp.deliveryPolicy.label,
        items: grp.items.map(({ listing, boxes, colorName }, itemIdx) => ({
          id: colorName
            ? `li_${listing.product.id}_${normalizeColorKey(colorName).replace(/[^a-z0-9]/g, '') || itemIdx}`
            : `li_${listing.product.id}`,
          productId: listing.product.id,
          productName: listing.product.name,
          ...(colorName ? { selectedColor: colorName } : {}),
          category: listing.product.category,
          imageUrl: listing.product.imageUrl,
          gradeRaw: listing.product.gradeRaw,
          boxesRequested: boxes,
          unitFactoryPrice: listing.factoryPrice,
          unitBuyerPrice: listing.publicPrice,
          availability: 'pending',
        })),
        status: 'pending_inquiry',
        factoryCost: grp.factoryCost,
        buyerSubtotal: grp.buyerSubtotal,
        logisticsType: 'none',
        logisticsCompany: '',
        logisticsAddress: '',
        receiptAttached: false,
        updatedAt: 'Agora',
      }));

      const chargeResult = await onCheckoutMixedOrder({
        ownerUid: owner.uid,
        storefrontName: owner.storefrontName || owner.displayName,
        subOrders,
        buyerSubtotal: grandTotalBuyer,
        factoryCostTotal: grandTotalFactory,
        paymentMethod,
        installments,
        splitBreakdown: cartBreakdown,
        resellerReleasePreference: owner.resellerReleasePreference,
        resellerReleaseNote: owner.resellerReleaseNote,
        buyerReleaseOption: 'upon_product_in_hand',
        mutualAwarenessConfirmed: true,
      });

      setLastChargeResult(chargeResult);
      if (chargeResult) {
        setChargeResultsByOrder((prev) => ({ ...prev, [orderId]: chargeResult }));
        setActiveModalCharge(
          toAsaasChargeModalData(
            chargeResult,
            subOrders[0]?.subOrderCode.split('-')[0] || `#${orderNum}`,
            orderId,
            isCartDirectManufacturerOnly,
            true
          )
        );
      }
      setCart([]);
      setOrderNotice(
        `Pedido enviado com sucesso! Aguardando confirmação de disponibilidade em estoque na conversa para liberar o pagamento (${
          paymentMethod === 'credit_card' ? `Cartão ${installments}x` : 'Pix'
        }).`
      );
      setActiveSubView('orders');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex h-[100dvh] w-full max-w-full flex-col overflow-hidden bg-[#F8FAFC]">
      <div className="safe-top-strip w-full shrink-0 md:hidden" aria-hidden="true" />
      {/* Storefront Header */}
      <header className="shrink-0 border-b border-slate-200 bg-white px-3.5 py-3 sm:px-4 shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
              aria-label="Fechar vitrine"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                  {owner.storefrontName || owner.displayName}
                </h1>
                <StarRatingBadge
                  average={owner.ratingAverage}
                  count={owner.ratingCount}
                  variant="inline"
                />
              </div>
              <p className="text-xs text-slate-500">
                Vitrine Comercial ChatFi · Compra gratuita para clientes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubView('catalog')}
              className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition ${
                activeSubView === 'catalog'
                  ? 'bg-[#0E7A34] text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              Catálogo
            </button>
            <button
              type="button"
              onClick={() => setActiveSubView('orders')}
              className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition ${
                activeSubView === 'orders'
                  ? 'bg-[#0E7A34] text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              Pedidos ({myBuyerOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveSubView('cart')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
                activeSubView === 'cart'
                  ? 'bg-[#F97316] text-white'
                  : 'bg-[#0D2B3E] text-white'
              }`}
            >
              <ShoppingBag className="h-4 w-4" />
              <span className="font-mono tabular-nums">{totalCartBoxes}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto max-w-6xl space-y-5">
          {orderNotice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-[#0E7A34]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{orderNotice}</span>
            </div>
          )}

          {!isStorefrontAvailable ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
              <Store className="mx-auto h-10 w-10 text-slate-300" />
              <h2 className="mt-3 text-base font-bold text-slate-900">
                Vitrine temporariamente pausada
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Você pode continuar conversando e ligando normalmente para este contato pelo ChatFi.
              </p>
            </div>
          ) : activeSubView === 'catalog' ? (
            <>
              {/* Search & 10-Category Scrollable Filter Bar with Icons */}
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Buscar produto, subcategoria ou característica..."
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-9 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                  />
                  {catalogSearch && (
                    <button
                      type="button"
                      onClick={() => setCatalogSearch('')}
                      aria-label="Limpar busca"
                      className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('Todas');
                      setSelectedSubcategory('Todas');
                    }}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition ${
                      selectedCategory === 'Todas'
                        ? 'bg-[#0E7A34] text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CategoryIcon categoryId="Todas" className="h-3.5 w-3.5" />
                    Todas
                  </button>
                  {PRODUCT_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(cat.id);
                        setSelectedSubcategory('Todas');
                      }}
                      className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold transition ${
                        selectedCategory === cat.id
                          ? 'bg-[#0E7A34] text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <CategoryIcon categoryId={cat.id} className="h-3.5 w-3.5" />
                      {cat.shortLabel}
                    </button>
                  ))}
                </div>

                {/* Dynamic Subcategories for the Selected Category */}
                {activeCategoryDef && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedSubcategory('Todas')}
                      className={`min-h-[32px] shrink-0 whitespace-nowrap rounded-lg px-3 text-[11px] font-semibold transition ${
                        selectedSubcategory === 'Todas'
                          ? 'bg-[#0D2B3E] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Tudo em {activeCategoryDef.shortLabel}
                    </button>
                    {activeCategoryDef.subcategories.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => setSelectedSubcategory(sub)}
                        className={`min-h-[32px] shrink-0 whitespace-nowrap rounded-lg px-3 text-[11px] font-semibold transition ${
                          selectedSubcategory === sub
                            ? 'bg-[#0D2B3E] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {sub}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {filteredListings.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                  <Package className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 text-sm font-semibold text-slate-800">
                    Nenhum produto disponível neste filtro
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Limpe os filtros ou aguarde novos produtos publicados nesta vitrine.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredListings.map((listing) => {
                    const colorVariants = listing.product.colorVariants || [];
                    const hasColors = colorVariants.length > 0;
                    const activeColor = resolveActiveColorVariant(listing.product);
                    const activeColorStock = activeColor
                      ? activeColor.stockBoxes
                      : listing.product.stockBoxes;
                    const inCart = cart.find(
                      (c) =>
                        c.productId === listing.product.id &&
                        normalizeColorKey(c.colorName) === normalizeColorKey(activeColor?.name)
                    );
                    const qty = resolveProductQuantityPerPack(listing.product);
                    const unitType = resolveProductUnitType(listing.product);
                    const unitSuffix = formatUnitSuffix(unitType);
                    const unitPublicPrice = computeUnitPriceFromTotal(
                      listing.buyerDisplayPrice,
                      qty
                    );
                    const unitOriginalPrice = computeAnchoredOriginalPrice(
                      unitPublicPrice,
                      anchorDiscountPct
                    );
                    const packOriginalPrice = computeAnchoredOriginalPrice(
                      listing.buyerDisplayPrice,
                      anchorDiscountPct
                    );
                    const packLabel = resolveProductPackLabel(listing.product);
                    const packSummary = formatPackSummaryLabel({
                      quantityPerPack: qty,
                      unitType,
                      packLabel,
                    });
                    const mainCat = normalizeProductCategory(listing.product.category);
                    const subCat = inferProductSubcategory(
                      listing.product.category,
                      listing.product.subcategory
                    );
                    const singleAsset = isSingleAssetCategory(listing.product.category);
                    const showLotBadge = distinctLotCount > 1 && !singleAsset;
                    const showWholesalePolicy =
                      !singleAsset &&
                      qty > 1 &&
                      hasExplicitWholesalePolicy(listing.deliveryPolicy);
                    const specEntries = parseSpecsSummaryEntries(listing.product.specsSummary);
                    const showGradeGrid =
                      !singleAsset && hasStructuredGrade(listing.product.gradeRaw);
                    const cardImages = resolveProductImages(listing.product);
                    const cardPhotoCount = resolveProductPhotoCount(listing.product);
                    const cardPhotoIdx = hasColors
                      ? resolvePhotoIndexForColor(
                          colorVariants,
                          activeColor?.name,
                          cardImages.length
                        )
                      : 0;
                    const cardDisplayImage =
                      cardImages[cardPhotoIdx] || cardImages[0] || listing.product.imageUrl;

                    return (
                      <article
                        key={listing.product.id}
                        className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedProductListing(listing)}
                          className="group relative flex h-52 w-full items-center justify-center overflow-hidden bg-white p-2 text-left"
                        >
                          <img
                            src={cardDisplayImage}
                            alt={
                              activeColor
                                ? `${listing.product.name} — ${activeColor.name}`
                                : listing.product.name
                            }
                            className="h-full w-full object-contain transition duration-300 group-hover:scale-105"
                          />
                          {showLotBadge && (
                            <span className="absolute left-3 top-3 rounded-lg bg-[#0D2B3E]/90 px-2.5 py-1 text-[11px] font-semibold text-white">
                              {listing.lotLabel}
                            </span>
                          )}
                          {packOriginalPrice && (
                            <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 py-1 text-[11px] font-extrabold text-white shadow-sm">
                              <Tag className="h-3 w-3" />
                              {anchorDiscountPct}% OFF
                            </span>
                          )}
                          {cardPhotoCount > 1 && (
                            <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/75 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                              <Images className="h-3 w-3" />
                              {cardPhotoCount} fotos
                            </span>
                          )}
                          <span className="absolute bottom-2.5 right-2.5 rounded-lg bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-slate-700 opacity-0 shadow-xs transition group-hover:opacity-100">
                            Ver detalhes
                          </span>
                        </button>

                        <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedProductListing(listing)}
                                className="min-w-0 text-left hover:opacity-80"
                              >
                                <span className="block truncate text-[11px] font-semibold text-slate-400">
                                  {mainCat}
                                  {subCat ? ` · ${subCat}` : ''}
                                </span>
                                <h3 className="text-sm font-bold text-slate-900">
                                  {listing.product.name}
                                </h3>
                              </button>
                              <div className="shrink-0 text-right">
                                {qty > 1 ? (
                                  <>
                                    {unitOriginalPrice ? (
                                      <>
                                        <div className="flex items-center justify-end gap-1.5">
                                          <span className="font-mono text-[11px] text-slate-400 line-through tabular-nums">
                                            De {formatBRL(unitOriginalPrice)}
                                          </span>
                                          <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-extrabold text-[#0E7A34]">
                                            {anchorDiscountPct}% OFF
                                          </span>
                                        </div>
                                        <span className="font-mono text-base font-bold text-[#0E7A34] tabular-nums">
                                          Por {formatBRL(unitPublicPrice)}
                                          <span className="text-xs font-semibold"> / {unitSuffix}</span>
                                        </span>
                                      </>
                                    ) : (
                                      <span className="font-mono text-base font-bold text-[#0E7A34] tabular-nums">
                                        {formatBRL(unitPublicPrice)}
                                        <span className="text-xs font-semibold"> / {unitSuffix}</span>
                                      </span>
                                    )}
                                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                                      <span>{packSummary}: </span>
                                      {packOriginalPrice ? (
                                        <>
                                          <span className="line-through text-slate-400 mr-1">
                                            {formatBRL(packOriginalPrice)}
                                          </span>
                                          <strong className="text-slate-700">
                                            {formatBRL(listing.buyerDisplayPrice)}
                                          </strong>
                                        </>
                                      ) : (
                                        <strong className="text-slate-700">
                                          {formatBRL(listing.buyerDisplayPrice)}
                                        </strong>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    {packOriginalPrice ? (
                                      <>
                                        <div className="flex items-center justify-end gap-1.5">
                                          <span className="font-mono text-[11px] text-slate-400 line-through tabular-nums">
                                            De {formatBRL(packOriginalPrice)}
                                          </span>
                                          <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-extrabold text-[#0E7A34]">
                                            {anchorDiscountPct}% OFF
                                          </span>
                                        </div>
                                        <span className="font-mono text-base font-bold text-[#0E7A34] tabular-nums">
                                          Por {formatBRL(listing.buyerDisplayPrice)}
                                        </span>
                                      </>
                                    ) : (
                                      <span className="font-mono text-base font-bold text-[#0E7A34] tabular-nums">
                                        {formatBRL(listing.buyerDisplayPrice)}
                                      </span>
                                    )}
                                    {!singleAsset && unitType === 'par' && (
                                      <span className="block text-[10px] text-slate-400">
                                        / par
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>

                            {specEntries.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {specEntries.map((entry, idx) => (
                                  <span
                                    key={`${entry.label}-${idx}`}
                                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700"
                                  >
                                    {entry.label ? (
                                      <>
                                        <span className="font-semibold text-slate-500 mr-1">
                                          {entry.label}:
                                        </span>
                                        <span className="font-medium text-slate-800">
                                          {entry.value}
                                        </span>
                                      </>
                                    ) : (
                                      <span className="font-medium text-slate-800">
                                        {entry.value}
                                      </span>
                                    )}
                                  </span>
                                ))}
                              </div>
                            )}

                            {/* Visual Grade Boxes (only when product has structured sizes/numbers) */}
                            {showGradeGrid && (
                              <GradeVisualGrid
                                gradeRaw={listing.product.gradeRaw}
                                compact
                                title={getGradeDisplayTitle(listing.product.category)}
                                unitLabel={unitType === 'par' ? 'pares' : 'un'}
                              />
                            )}

                            {hasColors && (
                              <div className="space-y-1.5 pt-0.5">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                                    <Palette className="h-3 w-3 text-[#0E7A34]" />
                                    Cor: <strong className="text-slate-900">{activeColor?.name}</strong>
                                  </span>
                                  <span className="font-mono text-[10px] font-semibold text-slate-500 tabular-nums">
                                    {activeColorStock > 0 ? `${activeColorStock} disp.` : 'Esgotada'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {colorVariants.map((variant) => {
                                    const isActive =
                                      normalizeColorKey(activeColor?.name) ===
                                      normalizeColorKey(variant.name);
                                    const soldOutColor = variant.stockBoxes <= 0;
                                    const colorInCart = cart.find(
                                      (c) =>
                                        c.productId === listing.product.id &&
                                        normalizeColorKey(c.colorName) ===
                                          normalizeColorKey(variant.name)
                                    );
                                    return (
                                      <button
                                        key={`${listing.product.id}-c-${variant.name}`}
                                        type="button"
                                        disabled={soldOutColor}
                                        onClick={() =>
                                          setSelectedColorByProduct((prev) => ({
                                            ...prev,
                                            [listing.product.id]: variant.name,
                                          }))
                                        }
                                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                                          soldOutColor
                                            ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through opacity-60'
                                            : isActive
                                              ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]'
                                              : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'
                                        }`}
                                      >
                                        <span
                                          className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                                          style={{
                                            backgroundColor:
                                              variant.hex || inferPresetColorHex(variant.name),
                                          }}
                                        />
                                        <span>{variant.name}</span>
                                        <span className="font-mono text-[9px] opacity-75">
                                          ({variant.stockBoxes})
                                        </span>
                                        {colorInCart && (
                                          <span className="rounded bg-[#0E7A34] px-1 text-[9px] font-bold text-white">
                                            {colorInCart.boxes}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <p className="text-[11px] text-slate-500">
                              {hasColors
                                ? `Total: ${listing.product.stockBoxes} em estoque (${colorVariants.filter((c) => c.stockBoxes > 0).length} ${
                                    colorVariants.filter((c) => c.stockBoxes > 0).length === 1
                                      ? 'cor disponível'
                                      : 'cores disponíveis'
                                  })`
                                : singleAsset
                                  ? listing.product.stockBoxes > 1
                                    ? `${listing.product.stockBoxes} disponíveis`
                                    : 'Disponível'
                                  : qty === 1
                                    ? `${listing.product.stockBoxes} ${
                                        listing.product.stockBoxes === 1
                                          ? unitType === 'par'
                                            ? 'par disponível'
                                            : 'unidade disponível'
                                          : unitType === 'par'
                                            ? 'pares disponíveis'
                                            : 'unidades disponíveis'
                                      }`
                                    : `${listing.product.stockBoxes} ${packLabel.toLowerCase()}${
                                        listing.product.stockBoxes === 1 ? '' : 's'
                                      } em estoque`}
                              {showWholesalePolicy && ` · ${listing.deliveryPolicy.label}`}
                            </p>
                          </div>

                          {inCart ? (
                            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  updateCartBoxes(
                                    listing.product.id,
                                    -1,
                                    activeColorStock,
                                    activeColor?.name
                                  )
                                }
                                className="flex h-9 w-9 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm"
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <span className="truncate px-1 font-mono text-xs font-bold text-[#0E7A34] tabular-nums">
                                {inCart.boxes}
                                {activeColor ? ` ${activeColor.name}` : ''}{' '}
                                {!activeColor &&
                                  (qty === 1
                                    ? singleAsset
                                      ? 'no carrinho'
                                      : unitType === 'par'
                                        ? inCart.boxes === 1
                                          ? 'par no carrinho'
                                          : 'pares no carrinho'
                                        : 'unid. no carrinho'
                                    : `${packLabel.toLowerCase()}${inCart.boxes === 1 ? '' : 's'} no carrinho`)}
                              </span>
                              <button
                                type="button"
                                disabled={inCart.boxes >= activeColorStock}
                                onClick={() =>
                                  updateCartBoxes(
                                    listing.product.id,
                                    1,
                                    activeColorStock,
                                    activeColor?.name
                                  )
                                }
                                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0E7A34] text-white shadow-sm disabled:opacity-40"
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={activeColorStock <= 0}
                              onClick={() => addToCart(listing, activeColor?.name)}
                              className="h-11 w-full rounded-xl bg-[#0E7A34] px-2 text-xs font-semibold text-white transition hover:bg-[#0B5D27] disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {activeColorStock <= 0
                                ? 'Cor esgotada'
                                : activeColor
                                  ? `Adicionar ${activeColor.name}`
                                  : qty > 1
                                    ? `Adicionar ${packLabel} ao Pedido`
                                    : 'Adicionar ao Pedido'}
                            </button>
                          )}

                          {owner.uid === myUid && onDeleteOwnListing && (
                            confirmDeleteListingId === listing.product.id ? (
                              <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5">
                                <span className="text-[11px] font-semibold text-red-700">
                                  Excluir este anúncio?
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingListingId === listing.product.id}
                                    onClick={async () => {
                                      setDeletingListingId(listing.product.id);
                                      try {
                                        await onDeleteOwnListing(listing);
                                        setConfirmDeleteListingId(null);
                                      } finally {
                                        setDeletingListingId(null);
                                      }
                                    }}
                                    className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                                  >
                                    {deletingListingId === listing.product.id
                                      ? 'Excluindo...'
                                      : 'Confirmar'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingListingId === listing.product.id}
                                    onClick={() => setConfirmDeleteListingId(null)}
                                    className="rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-white"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteListingId(listing.product.id)}
                                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50/70 text-xs font-semibold text-red-700 transition hover:bg-red-100"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Excluir anúncio da vitrine
                              </button>
                            )
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          ) : activeSubView === 'cart' ? (
            <div className="space-y-4">
              {groupedCart.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                  <ShoppingBag className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-3 text-sm font-semibold text-slate-800">
                    Seu carrinho está vazio
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveSubView('catalog')}
                    className="mt-4 rounded-xl bg-[#0E7A34] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0B5D27]"
                  >
                    Voltar ao catálogo
                  </button>
                </div>
              ) : (
                <>
                  {groupedCart.map((group) => {
                    const showGroupPolicy =
                      group.items.some(
                        ({ listing }) =>
                          !isSingleAssetCategory(listing.product.category) &&
                          resolveProductQuantityPerPack(listing.product) > 1
                      ) && hasExplicitWholesalePolicy(group.deliveryPolicy);
                    return (
                    <div
                      key={group.lotGroupKey}
                      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {groupedCart.length > 1
                              ? `Grupo de Envio: ${group.lotLabel}`
                              : 'Itens do Pedido'}
                          </h3>
                          {showGroupPolicy && (
                            <p className="text-xs text-slate-500">
                              Regra de envio: {group.deliveryPolicy.label}
                            </p>
                          )}
                        </div>
                        <span className="font-mono text-sm font-bold text-[#0E7A34] tabular-nums">
                          {formatBRL(group.displaySubtotal)}
                        </span>
                      </div>

                      {showGroupPolicy && !group.meetsMinimum && (
                        <div className="flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs text-orange-900">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F97316]" />
                          <span>
                            Atenção: este pedido ainda está abaixo do mínimo configurado ({group.deliveryPolicy.label}).
                            {group.deliveryPolicy.allowCounterPickup
                              ? ' Você pode adicionar mais itens ou combinar retirada no local.'
                              : ' Adicione mais itens para liberar envio.'}
                          </span>
                        </div>
                      )}

                      <div className="divide-y divide-slate-100">
                        {group.items.map(({ listing, boxes, colorName }) => {
                          const qty = resolveProductQuantityPerPack(listing.product);
                          const unitType = resolveProductUnitType(listing.product);
                          const unitSuffix = formatUnitSuffix(unitType);
                          const unitPublicPrice = computeUnitPriceFromTotal(
                            listing.buyerDisplayPrice,
                            qty
                          );
                          const packSummary = formatPackSummaryLabel({
                            quantityPerPack: qty,
                            unitType,
                            packLabel: resolveProductPackLabel(listing.product),
                          });
                          const matchedColorVariant = colorName
                            ? findColorVariant(listing.product.colorVariants, colorName)
                            : undefined;
                          const itemMaxStock = matchedColorVariant
                            ? matchedColorVariant.stockBoxes
                            : listing.product.stockBoxes;
                          const cartItemImages = resolveProductImages(listing.product);
                          const cartItemPhotoIdx = colorName
                            ? resolvePhotoIndexForColor(
                                listing.product.colorVariants,
                                colorName,
                                cartItemImages.length
                              )
                            : 0;
                          const cartItemImageUrl =
                            cartItemImages[cartItemPhotoIdx] ||
                            cartItemImages[0] ||
                            listing.product.imageUrl;
                          return (
                            <div
                              key={`${listing.product.id}-${normalizeColorKey(colorName) || 'default'}`}
                              className="flex items-center justify-between gap-3 py-2.5"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <img
                                  src={cartItemImageUrl}
                                  alt={
                                    colorName
                                      ? `${listing.product.name} — ${colorName}`
                                      : listing.product.name
                                  }
                                  className="h-12 w-12 shrink-0 rounded-lg object-contain bg-slate-50 border border-slate-100"
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-bold text-slate-900">
                                    {listing.product.name}
                                  </p>
                                  {colorName && (
                                    <span className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7A34]">
                                      <span
                                        className="h-2.5 w-2.5 rounded-full border border-black/15"
                                        style={{
                                          backgroundColor:
                                            matchedColorVariant?.hex ||
                                            inferPresetColorHex(colorName),
                                        }}
                                      />
                                      Cor: {colorName}
                                    </span>
                                  )}
                                  <p className="font-mono text-xs text-slate-600 tabular-nums">
                                    {boxes} × {qty > 1 ? packSummary : '1 unid.'} ·{' '}
                                    <strong className="text-[#0E7A34]">
                                      {formatBRL(listing.buyerDisplayPrice)}
                                    </strong>
                                    {qty > 1 && (
                                      <span className="text-slate-400">
                                        {' '}
                                        ({formatBRL(unitPublicPrice)} / {unitSuffix})
                                      </span>
                                    )}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCartBoxes(
                                      listing.product.id,
                                      -1,
                                      itemMaxStock,
                                      colorName
                                    )
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={boxes >= itemMaxStock}
                                  onClick={() =>
                                    updateCartBoxes(
                                      listing.product.id,
                                      1,
                                      itemMaxStock,
                                      colorName
                                    )
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCartBoxes(
                                      listing.product.id,
                                      -boxes,
                                      itemMaxStock,
                                      colorName
                                    )
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    );
                  })}

                  {/* Payment Method Selection (Clean Online Store Checkout) */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Forma de Pagamento
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Escolha Pix (sem juros) ou Cartão de Crédito à vista ou parcelado em até 12x.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('pix');
                          setInstallments(1);
                        }}
                        className={`flex items-center justify-between rounded-xl border p-3.5 text-left transition ${
                          paymentMethod === 'pix'
                            ? 'border-[#0E7A34] bg-emerald-50/70 ring-1 ring-[#0E7A34]'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <QrCode
                            className={`h-5 w-5 ${
                              paymentMethod === 'pix' ? 'text-[#0E7A34]' : 'text-slate-500'
                            }`}
                          />
                          <div>
                            <p className="text-xs font-bold text-slate-900">Pix Instantâneo</p>
                            <p className="text-[11px] text-slate-500">
                              Sem juros · Confirmação rápida
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold text-[#0E7A34] tabular-nums">
                          {formatBRL(pixCartBreakdown.buyerChargedTotal)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaymentMethod('credit_card')}
                        className={`flex items-center justify-between rounded-xl border p-3.5 text-left transition ${
                          paymentMethod === 'credit_card'
                            ? 'border-[#0D2B3E] bg-slate-50 ring-1 ring-[#0D2B3E]'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <CreditCard
                            className={`h-5 w-5 ${
                              paymentMethod === 'credit_card'
                                ? 'text-[#0D2B3E]'
                                : 'text-slate-500'
                            }`}
                          />
                          <div>
                            <p className="text-xs font-bold text-slate-900">
                              Cartão de Crédito
                            </p>
                            <p className="text-[11px] text-slate-500">
                              À vista ou parcelado em até 12x
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold text-[#0D2B3E] tabular-nums">
                          {installments}x
                        </span>
                      </button>
                    </div>

                    {paymentMethod === 'credit_card' && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          Parcelamento no Cartão de Crédito
                        </label>
                        <select
                          value={installments}
                          onChange={(e) => setInstallments(Number(e.target.value) || 1)}
                          className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs font-semibold text-slate-900"
                        >
                          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => {
                            const instSplit = calculateOrderSplit({
                              orderTotal: grandTotalBuyer,
                              factoryCostTotal: grandTotalFactory,
                              paymentMethod: 'credit_card',
                              installments: n,
                              isDirectManufacturerSale: isCartDirectManufacturerOnly,
                            });
                            return (
                              <option key={n} value={n}>
                                {n === 1
                                  ? `1x à vista de ${formatBRL(instSplit.buyerChargedTotal)}`
                                  : `${n}x de ${formatBRL(instSplit.installmentValue)} (total ${formatBRL(instSplit.buyerChargedTotal)})`}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>
                        Produtos na vitrine ({totalCartBoxes}{' '}
                        {totalCartBoxes === 1 ? 'item · taxas Pix já inclusas' : 'itens'})
                      </span>
                      <span className="font-mono font-semibold text-slate-700 tabular-nums">
                        {formatBRL(grandTotalCatalogDisplay)}
                      </span>
                    </div>
                    {roundBRL(grandTotalCatalogDisplay - pixCartBreakdown.buyerChargedTotal) >= 0.01 && (
                      <div className="flex items-center justify-between text-xs text-[#0E7A34]">
                        <span>Economia na compra conjunta (taxa única)</span>
                        <span className="font-mono font-semibold tabular-nums">
                          -
                          {formatBRL(
                            roundBRL(grandTotalCatalogDisplay - pixCartBreakdown.buyerChargedTotal)
                          )}
                        </span>
                      </div>
                    )}
                    {paymentMethod === 'credit_card' &&
                      roundBRL(cartBreakdown.buyerChargedTotal - pixCartBreakdown.buyerChargedTotal) >=
                        0.01 && (
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span>
                            {installments === 1
                              ? 'Taxa do cartão de crédito (1x à vista)'
                              : `Taxa e parcelamento no cartão (${installments}x)`}
                          </span>
                          <span className="font-mono font-semibold text-[#F97316] tabular-nums">
                            +
                            {formatBRL(
                              roundBRL(
                                cartBreakdown.buyerChargedTotal - pixCartBreakdown.buyerChargedTotal
                              )
                            )}
                          </span>
                        </div>
                      )}
                    <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                      <span className="text-sm font-bold text-slate-900">
                        Total Final a Pagar
                      </span>
                      <div className="text-right">
                        <span className="font-mono text-xl font-bold text-[#0E7A34] tabular-nums">
                          {formatBRL(cartBreakdown.buyerChargedTotal)}
                        </span>
                        {paymentMethod === 'credit_card' && installments > 1 && (
                          <span className="block font-mono text-[11px] text-slate-500 tabular-nums">
                            em {installments}x de {formatBRL(cartBreakdown.installmentValue)}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-500">
                      Ao finalizar, o pedido entra em confirmação de estoque na conversa. O pagamento é liberado assim que o estoque for confirmado, seguido do endereço, observação dos volumes e comprovante de envio.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCheckout()}
                      disabled={submitting}
                      className="mt-2 h-12 w-full rounded-xl bg-[#0E7A34] text-sm font-semibold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                    >
                      {submitting
                        ? 'Finalizando pedido...'
                        : `Finalizar Pedido · ${formatBRL(cartBreakdown.buyerChargedTotal)}`}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            /* Buyer Orders View (anonymous lots only) */
            <div className="space-y-4">
              {lastChargeResult && (
                <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {lastChargeResult.mode === 'live'
                          ? 'Pagamento Emitido com Sucesso'
                          : 'Pagamento do Pedido Preparado'}
                      </h3>
                      <p className="font-mono text-[11px] text-slate-500">
                        Cobrança: {lastChargeResult.chargeId} · Status:{' '}
                        {formatAsaasStatusLabel(lastChargeResult.status).label}
                      </p>
                    </div>
                    <span className="font-mono text-base font-bold text-[#0E7A34] tabular-nums">
                      {formatBRL(lastChargeResult.splitBreakdown.buyerChargedTotal)}
                    </span>
                  </div>

                  {lastChargeResult.message && (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
                      {/split|wallet|fabricante|vendedor|revendedor/i.test(lastChargeResult.message)
                        ? 'Utilize o QR Code Pix ou abra a fatura abaixo para concluir o pagamento do seu pedido.'
                        : lastChargeResult.message}
                    </p>
                  )}

                  {lastChargeResult.pixQrCode && (
                    <div className="flex justify-center rounded-xl border border-slate-100 bg-white p-3">
                      <img
                        src={lastChargeResult.pixQrCode}
                        alt="QR Code Pix Asaas"
                        className="h-44 w-44 object-contain"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {lastChargeResult.pixCopyPaste && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(lastChargeResult.pixCopyPaste || '')
                            .then(() => setOrderNotice('Código Pix copiado!'));
                        }}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0E7A34] px-4 text-xs font-semibold text-white hover:bg-[#0B5D27]"
                      >
                        <Copy className="h-4 w-4" />
                        Copiar Código Pix
                      </button>
                    )}
                    {lastChargeResult.invoiceUrl && (
                      <a
                        href={lastChargeResult.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0D2B3E] px-4 text-xs font-semibold text-white hover:bg-[#143d57]"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Abrir Fatura / Pagar com Cartão
                      </a>
                    )}
                  </div>
                </div>
              )}

              {myBuyerOrders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
                  Você ainda não fez pedidos nesta vitrine.
                </div>
              ) : (
                myBuyerOrders.map((order) => {
                  const selectedMethod =
                    orderPayMethodMap[order.id] ?? order.paymentMethod ?? 'pix';
                  const selectedInst =
                    orderInstMap[order.id] ?? order.installments ?? 1;
                  const isDirectMfg =
                    order.subOrders.length > 0
                      ? order.subOrders.every((s) => s.factoryId === owner.uid)
                      : owner.commercialMode === 'manufacturer';
                  const orderPixBreakdown = calculateOrderSplit({
                    orderTotal: order.buyerFinalTotal,
                    factoryCostTotal: order.factoryCostTotal,
                    paymentMethod: 'pix',
                    installments: 1,
                    isDirectManufacturerSale: isDirectMfg,
                  });
                  const orderBreakdown = calculateOrderSplit({
                    orderTotal: order.buyerFinalTotal,
                    factoryCostTotal: order.factoryCostTotal,
                    paymentMethod: selectedMethod,
                    installments: selectedInst,
                    isDirectManufacturerSale: isDirectMfg,
                  });
                  const cachedCharge = chargeResultsByOrder[order.id];
                  const activeChargeId = cachedCharge?.chargeId || order.asaasChargeId;
                  const activeChargeStatus = isAsaasChargePaid(order.asaasChargeStatus)
                    ? order.asaasChargeStatus
                    : cachedCharge?.status || order.asaasChargeStatus;
                  const activeInvoiceUrl =
                    cachedCharge?.invoiceUrl || order.asaasInvoiceUrl;
                  const activePixPayload =
                    cachedCharge?.pixCopyPaste || order.asaasPixPayload;
                  const activePixQrCode = cachedCharge?.pixQrCode;
                  const statusInfo = formatAsaasStatusLabel(activeChargeStatus);
                  const isOrderPaidConfirmed =
                    isOrderPaid(order) ||
                    isAsaasChargePaid(activeChargeStatus) ||
                    statusInfo.tone === 'confirmed';
                  const isOrderConfirmed = isOrderStockConfirmedStatus(order);
                  const canPayOrder =
                    isOrderConfirmed &&
                    !isOrderPaidConfirmed &&
                    order.status !== 'cancelled' &&
                    order.status !== 'completed';
                  const canBuyerCancel =
                    Boolean(onCancelOrder) &&
                    !isOrderPaidConfirmed &&
                    canCancelUnpaidOrder(order);
                  const reservationDeadlineMs = getOrderReservationDeadlineMs(order);
                  const reservationStatus = formatReservationRemaining(
                    reservationDeadlineMs,
                    nowMs
                  );

                  return (
                    <div
                      key={order.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-slate-900">
                              Pedido {order.orderCode}
                            </h3>
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                                statusInfo.tone === 'confirmed'
                                  ? 'bg-emerald-100 text-[#0E7A34]'
                                  : statusInfo.tone === 'overdue'
                                    ? 'bg-red-100 text-red-700'
                                    : statusInfo.tone === 'partial'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {statusInfo.tone === 'confirmed' ? (
                                <CheckCircle2 className="h-3 w-3" />
                              ) : (
                                <Clock className="h-3 w-3" />
                              )}
                              Asaas: {statusInfo.shortLabel}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Realizado em {order.createdAt} ·{' '}
                            {selectedMethod === 'credit_card'
                              ? `Cartão ${selectedInst}x`
                              : 'Pix à vista'}
                            {order.status === 'completed'
                              ? ' · Entrega confirmada'
                              : isOrderConfirmed
                                ? ' · Pedido Confirmado'
                                : ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="font-mono text-base font-bold text-[#0E7A34] tabular-nums">
                            {formatBRL(
                              isOrderPaidConfirmed &&
                                typeof order.buyerChargedTotal === 'number' &&
                                order.buyerChargedTotal > 0
                                ? order.buyerChargedTotal
                                : orderBreakdown.buyerChargedTotal
                            )}
                          </span>
                          {selectedMethod === 'credit_card' && selectedInst > 1 && (
                            <span className="block font-mono text-[11px] text-slate-500 tabular-nums">
                              {selectedInst}x de {formatBRL(orderBreakdown.installmentValue)}
                            </span>
                          )}
                        </div>
                      </div>

                      {order.discountAmount > 0 && (
                        <p className="text-xs font-semibold text-[#0E7A34]">
                          Desconto aplicado: -{formatBRL(order.discountAmount)}
                        </p>
                      )}

                      {order.status === 'cancelled' && (
                        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                          <div>
                            <p className="font-bold">
                              {order.cancelReason === 'expired_2h'
                                ? 'Reserva expirada (2h) — Compra cancelada e estoque liberado'
                                : 'Compra cancelada · Estoque liberado'}
                            </p>
                            <p className="mt-0.5 text-[11px] text-red-700">
                              A cobrança pendente foi cancelada e os itens retornaram ao catálogo disponível.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Aviso de pagamento bloqueado até confirmação de estoque */}
                      {!isOrderConfirmed &&
                        order.status !== 'cancelled' &&
                        order.status !== 'completed' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950">
                            <div className="flex items-start gap-2">
                              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                              <div>
                                <p className="font-bold">
                                  Pagamento bloqueado — aguardando confirmação de estoque
                                </p>
                                <p className="mt-0.5 text-[11px] text-amber-900">
                                  Assim que a disponibilidade em estoque for confirmada, o pagamento será liberado automaticamente na conversa e aqui.
                                </p>
                              </div>
                            </div>
                            {canBuyerCancel &&
                              (confirmCancelOrderId === order.id ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={cancelLoadingOrderId === order.id}
                                    onClick={async () => {
                                      if (!onCancelOrder) return;
                                      setCancelLoadingOrderId(order.id);
                                      try {
                                        await onCancelOrder(order.id, 'buyer_cancelled');
                                        setConfirmCancelOrderId(null);
                                        setOrderNotice(
                                          `Compra ${order.orderCode} cancelada e estoque liberado.`
                                        );
                                      } catch (err) {
                                        setOrderNotice(
                                          err instanceof Error
                                            ? err.message
                                            : 'Não foi possível cancelar o pedido.'
                                        );
                                      } finally {
                                        setCancelLoadingOrderId(null);
                                      }
                                    }}
                                    className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-red-600 px-3 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    {cancelLoadingOrderId === order.id
                                      ? 'Cancelando...'
                                      : 'Confirmar Cancelamento'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cancelLoadingOrderId === order.id}
                                    onClick={() => setConfirmCancelOrderId(null)}
                                    className="inline-flex min-h-[34px] items-center rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    Manter Compra
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelOrderId(order.id)}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-red-200 bg-white px-3 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  Cancelar pedido
                                </button>
                              ))}
                          </div>
                        )}

                      {/* Confirmação clara quando o pedido já está pago (bloqueia nova cobrança) */}
                      {isOrderPaidConfirmed && order.status !== 'cancelled' && (
                        <section className="flex items-start gap-3 rounded-2xl border border-emerald-300 bg-emerald-50/80 p-4">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E7A34] text-white">
                            <CheckCircle2 className="h-5 w-5" />
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-xs sm:text-sm font-extrabold text-[#0B5D27]">
                              Pago · Pagamento Confirmado
                            </p>
                            <p className="text-[11px] leading-relaxed text-emerald-950">
                              O pagamento deste pedido foi confirmado pelo Asaas. Os botões de
                              pagamento foram ocultados para evitar cobrança em duplicidade.
                              Acompanhe o endereço de entrega, a observação dos volumes e o
                              comprovante de envio na conversa.
                            </p>
                          </div>
                        </section>
                      )}

                      {/* Checkout e Pagamento no Pedido (Comprador — liberado somente após estoque confirmado) */}
                      {canPayOrder && (
                        <section className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <ShieldCheck className="h-4 w-4 shrink-0 text-[#0E7A34]" />
                              <div>
                                <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                                  Pagamento Seguro (Pix ou Cartão)
                                </h4>
                                <p className="text-[11px] text-slate-600">
                                  {isOrderConfirmed
                                    ? 'Pedido confirmado — escolha a forma de pagamento e gere sua cobrança.'
                                    : 'Selecione Pix à vista ou Cartão em até 12x e gere sua cobrança Asaas.'}
                                </p>
                              </div>
                            </div>
                            <span className="font-mono text-sm font-extrabold text-[#0E7A34] tabular-nums">
                              {formatBRL(orderBreakdown.buyerChargedTotal)}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <button
                              type="button"
                              onClick={() => {
                                setOrderPayMethodMap((p) => ({ ...p, [order.id]: 'pix' }));
                                setOrderInstMap((p) => ({ ...p, [order.id]: 1 }));
                              }}
                              className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                                selectedMethod === 'pix'
                                  ? 'border-[#0E7A34] bg-white ring-1 ring-[#0E7A34]'
                                  : 'border-slate-200 bg-white/80 hover:bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <QrCode
                                  className={`h-4 w-4 ${
                                    selectedMethod === 'pix' ? 'text-[#0E7A34]' : 'text-slate-500'
                                  }`}
                                />
                                <div>
                                  <span className="block text-xs font-bold text-slate-900">
                                    Pix à vista
                                  </span>
                                  <span className="block text-[10px] text-slate-500">
                                    Sem juros · QR Code imediato
                                  </span>
                                </div>
                              </div>
                              <span className="font-mono text-xs font-bold text-[#0E7A34] tabular-nums">
                                {formatBRL(orderPixBreakdown.buyerChargedTotal)}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setOrderPayMethodMap((p) => ({ ...p, [order.id]: 'credit_card' }))
                              }
                              className={`flex min-h-[44px] items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                                selectedMethod === 'credit_card'
                                  ? 'border-[#0D2B3E] bg-white ring-1 ring-[#0D2B3E]'
                                  : 'border-slate-200 bg-white/80 hover:bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <CreditCard
                                  className={`h-4 w-4 ${
                                    selectedMethod === 'credit_card'
                                      ? 'text-[#0D2B3E]'
                                      : 'text-slate-500'
                                  }`}
                                />
                                <div>
                                  <span className="block text-xs font-bold text-slate-900">
                                    Cartão em até 12x
                                  </span>
                                  <span className="block text-[10px] text-slate-500">
                                    Parcelamento em até 12x
                                  </span>
                                </div>
                              </div>
                              <span className="font-mono text-xs font-bold text-[#0D2B3E] tabular-nums">
                                {selectedInst}x
                              </span>
                            </button>
                          </div>

                          {selectedMethod === 'credit_card' && (
                            <div className="space-y-1.5">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Escolha as parcelas (1x a 12x):
                              </label>
                              <select
                                value={selectedInst}
                                onChange={(e) =>
                                  setOrderInstMap((p) => ({
                                    ...p,
                                    [order.id]: Number(e.target.value) || 1,
                                  }))
                                }
                                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs font-semibold text-slate-900"
                              >
                                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => {
                                  const instSplit = calculateOrderSplit({
                                    orderTotal: order.buyerFinalTotal,
                                    factoryCostTotal: order.factoryCostTotal,
                                    paymentMethod: 'credit_card',
                                    installments: n,
                                    isDirectManufacturerSale: isDirectMfg,
                                  });
                                  return (
                                    <option key={n} value={n}>
                                      {n === 1
                                        ? `1x à vista de ${formatBRL(instSplit.buyerChargedTotal)}`
                                        : `${n}x de ${formatBRL(instSplit.installmentValue)} (total ${formatBRL(instSplit.buyerChargedTotal)})`}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {onGenerateOrderCharge && (
                              <button
                                type="button"
                                disabled={orderChargeLoadingId === order.id}
                                onClick={async () => {
                                  setOrderChargeLoadingId(order.id);
                                  setOrderNotice('');
                                  setActiveModalCharge({
                                    orderId: order.id,
                                    orderCode: order.orderCode,
                                    mode: 'live',
                                    chargeId: activeChargeId || '',
                                    asaasStatus: activeChargeStatus || 'PENDING',
                                    isLoading: true,
                                    errorMessage: undefined,
                                    errorCode: undefined,
                                    splitDisabled: false,
                                    splitBreakdown: orderBreakdown,
                                    hideResellerShare: isDirectMfg,
                                    hideSplitExtract: true,
                                  });
                                  try {
                                    const res = await onGenerateOrderCharge(
                                      order,
                                      selectedMethod,
                                      selectedInst
                                    );
                                    setChargeResultsByOrder((p) => ({ ...p, [order.id]: res }));
                                    setLastChargeResult(res);
                                    setActiveModalCharge(
                                      toAsaasChargeModalData(
                                        res,
                                        order.orderCode,
                                        order.id,
                                        isDirectMfg,
                                        true
                                      )
                                    );
                                  } catch (err) {
                                    if (err instanceof AsaasChargeError && err.alreadyPaid) {
                                      setActiveModalCharge({
                                        orderId: order.id,
                                        orderCode: order.orderCode,
                                        mode: 'live',
                                        chargeId: err.chargeId || activeChargeId || '',
                                        asaasStatus: err.asaasStatus || 'CONFIRMED',
                                        isLoading: false,
                                        splitBreakdown: orderBreakdown,
                                        hideResellerShare: isDirectMfg,
                                        hideSplitExtract: true,
                                      });
                                      setOrderNotice(
                                        `Pedido ${order.orderCode} já está pago e confirmado pelo Asaas.`
                                      );
                                      return;
                                    }
                                    const message =
                                      err instanceof Error
                                        ? err.message
                                        : 'Não foi possível gerar a cobrança.';
                                    const errorCode =
                                      err instanceof AsaasChargeError ? err.errorCode : undefined;
                                    const splitDisabled = Boolean(
                                      (err instanceof AsaasChargeError && err.splitDisabled) ||
                                        isAsaasSplitDisabledMessage(message, errorCode)
                                    );
                                    setActiveModalCharge({
                                      orderId: order.id,
                                      orderCode: order.orderCode,
                                      mode: 'live',
                                      chargeId: activeChargeId || '',
                                      asaasStatus: 'PENDING',
                                      isLoading: false,
                                      errorMessage: message,
                                      errorCode,
                                      splitDisabled,
                                      splitBreakdown: orderBreakdown,
                                      hideResellerShare: isDirectMfg,
                                      hideSplitExtract: true,
                                    });
                                  } finally {
                                    setOrderChargeLoadingId(null);
                                  }
                                }}
                                className="inline-flex h-11 flex-1 min-w-[190px] items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 text-xs font-semibold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                              >
                                {selectedMethod === 'pix' ? (
                                  <QrCode className="h-4 w-4" />
                                ) : (
                                  <CreditCard className="h-4 w-4" />
                                )}
                                {orderChargeLoadingId === order.id
                                  ? 'Gerando Cobrança Asaas...'
                                  : 'Gerar Cobrança Asaas'}
                              </button>
                            )}

                            {activeChargeId && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (cachedCharge) {
                                    setActiveModalCharge(
                                      toAsaasChargeModalData(
                                        cachedCharge,
                                        order.orderCode,
                                        order.id,
                                        isDirectMfg,
                                        true
                                      )
                                    );
                                  } else {
                                    setActiveModalCharge({
                                      orderId: order.id,
                                      orderCode: order.orderCode,
                                      mode: activeInvoiceUrl ? 'live' : 'preview',
                                      chargeId: activeChargeId,
                                      asaasStatus: activeChargeStatus,
                                      invoiceUrl: activeInvoiceUrl,
                                      pixQrCode: activePixQrCode,
                                      pixCopyPaste: activePixPayload,
                                      splitBreakdown: orderBreakdown,
                                      hideResellerShare: isDirectMfg,
                                      hideSplitExtract: true,
                                    });
                                  }
                                }}
                                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#0D2B3E] px-4 text-xs font-semibold text-white hover:bg-[#143d57]"
                              >
                                <QrCode className="h-4 w-4" />
                                QR Code Pix / Fatura
                              </button>
                            )}

                            {onSyncOrderStatus && activeChargeId && (
                              <button
                                type="button"
                                disabled={orderSyncLoadingId === order.id}
                                onClick={async () => {
                                  setOrderSyncLoadingId(order.id);
                                  try {
                                    const res = await onSyncOrderStatus(order);
                                    if (res?.found) {
                                      const fmt = formatAsaasStatusLabel(
                                        res.asaasStatus || res.mappedPaymentStatus
                                      );
                                      setOrderNotice(
                                        `Status do pedido ${order.orderCode}: ${fmt.label}`
                                      );
                                    }
                                  } catch (err) {
                                    setOrderNotice(
                                      err instanceof Error
                                        ? err.message
                                        : 'Falha ao verificar status do pagamento.'
                                    );
                                  } finally {
                                    setOrderSyncLoadingId(null);
                                  }
                                }}
                                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${
                                    orderSyncLoadingId === order.id ? 'animate-spin' : ''
                                  }`}
                                />
                                Já paguei / Verificar Status
                              </button>
                            )}
                          </div>

                          {canBuyerCancel && (
                            <div className="mt-2 flex flex-col gap-2 border-t border-emerald-200/70 pt-2.5 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                                <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                                <span>
                                  Reserva de estoque válida por 2h enquanto aguarda pagamento{' '}
                                  <strong className="font-mono text-slate-800">
                                    ({reservationStatus.label})
                                  </strong>
                                </span>
                              </div>

                              {confirmCancelOrderId === order.id ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={cancelLoadingOrderId === order.id}
                                    onClick={async () => {
                                      if (!onCancelOrder) return;
                                      setCancelLoadingOrderId(order.id);
                                      try {
                                        await onCancelOrder(order.id, 'buyer_cancelled');
                                        setConfirmCancelOrderId(null);
                                        setOrderNotice(
                                          `Compra ${order.orderCode} cancelada e estoque liberado.`
                                        );
                                      } catch (err) {
                                        setOrderNotice(
                                          err instanceof Error
                                            ? err.message
                                            : 'Não foi possível cancelar o pedido.'
                                        );
                                      } finally {
                                        setCancelLoadingOrderId(null);
                                      }
                                    }}
                                    className="inline-flex h-9 items-center gap-1 rounded-lg bg-red-600 px-3 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                  >
                                    <XCircle className="h-3.5 w-3.5" />
                                    {cancelLoadingOrderId === order.id
                                      ? 'Cancelando...'
                                      : 'Confirmar Cancelamento'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cancelLoadingOrderId === order.id}
                                    onClick={() => setConfirmCancelOrderId(null)}
                                    className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    Manter Compra
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelOrderId(order.id)}
                                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-[11px] font-semibold text-red-700 transition hover:bg-red-50"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  Desistir / Cancelar Compra
                                </button>
                              )}
                            </div>
                          )}
                        </section>
                      )}

                      {/* Clean 3-Stage Order Progress Summary */}
                      {(() => {
                        const isPaidNow =
                          order.asaasChargeStatus === 'RECEIVED' ||
                          order.asaasChargeStatus === 'CONFIRMED' ||
                          order.asaasChargeStatus === 'RECEIVED_IN_CASH' ||
                          order.asaasChargeStatus === 'PAYMENT_CONFIRMED' ||
                          order.asaasChargeStatus === 'PAYMENT_RECEIVED';
                        const hasAddress = Boolean(order.deliveryAddress?.trim());
                        const hasVolumeNote = Boolean(order.volumeMarkingNote?.trim());
                        const isSent =
                          order.status === 'dispatched' || order.status === 'completed';
                        const isConfirmed =
                          order.status !== 'pending_inquiry' &&
                          order.status !== 'checking_stock' &&
                          order.status !== 'cancelled';

                        return (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2 text-xs">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                                <span className="block text-[10px] font-bold uppercase text-slate-400">
                                  1. Confirmação de estoque
                                </span>
                                <span className="mt-0.5 block font-bold text-slate-900">
                                  {order.status === 'cancelled'
                                    ? 'Cancelado'
                                    : isConfirmed
                                      ? 'Estoque confirmado'
                                      : 'Aguardando estoque'}
                                </span>
                              </div>
                              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                                <span className="block text-[10px] font-bold uppercase text-slate-400">
                                  2. Pagamento + Envio
                                </span>
                                <span className="mt-0.5 block font-bold text-slate-900">
                                  {!isConfirmed
                                    ? 'Bloqueado até estoque'
                                    : isPaidNow
                                      ? 'Pagamento realizado'
                                      : 'Pagamento liberado'}
                                  {hasAddress && hasVolumeNote ? ' · Endereço e volumes OK' : ''}
                                </span>
                              </div>
                              <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                                <span className="block text-[10px] font-bold uppercase text-slate-400">
                                  3. Comprovante de envio
                                </span>
                                <span
                                  className={`mt-0.5 block font-bold ${
                                    isSent ? 'text-[#0E7A34]' : 'text-slate-900'
                                  }`}
                                >
                                  {order.status === 'completed'
                                    ? 'Entregue'
                                    : isSent
                                      ? 'Enviado'
                                      : isConfirmed && isPaidNow && hasAddress && hasVolumeNote
                                        ? 'Liberado p/ envio'
                                        : 'Bloqueado'}
                                </span>
                              </div>
                            </div>
                            {/* Delivery Address & Volume Marking Form / Saved Confirmation */}
                            {(() => {
                              const savedAddr = order.deliveryAddress?.trim() || '';
                              const savedVol = order.volumeMarkingNote?.trim() || '';
                              const isEditingDel = Boolean(editingDeliveryOrderMap[order.id]);
                              const canEditDel =
                                Boolean(onSubmitOrderDeliveryDetails) &&
                                order.status !== 'cancelled' &&
                                order.status !== 'dispatched' &&
                                order.status !== 'completed';
                              const draftAddr = deliveryAddressDraftMap[order.id] ?? savedAddr;
                              const draftVol = volumeNoteDraftMap[order.id] ?? savedVol;
                              const delErr = deliveryErrorMap[order.id] || '';
                              const justSaved = Boolean(savedDeliveryConfirmMap[order.id]);

                              if (savedAddr && savedVol && !isEditingDel) {
                                return (
                                  <div className="space-y-2 rounded-xl border border-emerald-200 bg-white p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0B5D27]">
                                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0E7A34]" />
                                        {justSaved
                                          ? 'Endereço salvo e enviado para o revendedor agora!'
                                          : 'Endereço salvo e enviado para o revendedor'}
                                        {order.deliveryAddressSubmittedAtMs
                                          ? ` · ${new Date(
                                              order.deliveryAddressSubmittedAtMs
                                            ).toLocaleString('pt-BR', {
                                              day: '2-digit',
                                              month: '2-digit',
                                              hour: '2-digit',
                                              minute: '2-digit',
                                            })}`
                                          : ''}
                                      </span>
                                      {canEditDel && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDeliveryAddressDraftMap((p) => ({
                                              ...p,
                                              [order.id]: savedAddr,
                                            }));
                                            setVolumeNoteDraftMap((p) => ({
                                              ...p,
                                              [order.id]: savedVol,
                                            }));
                                            setEditingDeliveryOrderMap((p) => ({
                                              ...p,
                                              [order.id]: true,
                                            }));
                                          }}
                                          className="text-[11px] font-semibold text-[#0E7A34] hover:underline"
                                        >
                                          Alterar
                                        </button>
                                      )}
                                    </div>
                                    <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
                                      <strong>Endereço de entrega:</strong> {savedAddr}
                                    </p>
                                    <p className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-2.5 py-1.5 text-[11px] text-slate-800">
                                      <strong>Escrever nos volumes:</strong> {savedVol}
                                    </p>
                                  </div>
                                );
                              }

                              if (canEditDel && onSubmitOrderDeliveryDetails) {
                                return (
                                  <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                                      <MapPin className="h-3.5 w-3.5 text-[#0E7A34]" />
                                      <span>
                                        Informe o endereço de entrega e o que escrever nos volumes
                                      </span>
                                    </div>
                                    {savedAddr && (
                                      <p className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] text-[#0B5D27]">
                                        <strong>Endereço salvo:</strong> {savedAddr}
                                      </p>
                                    )}
                                    <textarea
                                      rows={2}
                                      value={draftAddr}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setDeliveryAddressDraftMap((p) => ({
                                          ...p,
                                          [order.id]: v,
                                        }));
                                        if (delErr) {
                                          setDeliveryErrorMap((p) => ({
                                            ...p,
                                            [order.id]: '',
                                          }));
                                        }
                                      }}
                                      maxLength={400}
                                      placeholder="Endereço completo (rua, nº, bairro, cidade/UF, CEP ou transportadora)..."
                                      className="w-full resize-none rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                                    />
                                    <input
                                      type="text"
                                      value={draftVol}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setVolumeNoteDraftMap((p) => ({
                                          ...p,
                                          [order.id]: v,
                                        }));
                                        if (delErr) {
                                          setDeliveryErrorMap((p) => ({
                                            ...p,
                                            [order.id]: '',
                                          }));
                                        }
                                      }}
                                      maxLength={240}
                                      placeholder="O que escrever nos volumes (ex.: Loja / Nome / Telefone)..."
                                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
                                    />
                                    {delErr && (
                                      <p className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">
                                        {delErr}
                                      </p>
                                    )}
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={savingDeliveryOrderId === order.id}
                                        onClick={async () => {
                                          const cleanA = draftAddr.trim();
                                          const cleanV = draftVol.trim();
                                          if (cleanA.length < 8) {
                                            setDeliveryErrorMap((p) => ({
                                              ...p,
                                              [order.id]:
                                                'Informe o endereço completo de entrega (mínimo 8 caracteres).',
                                            }));
                                            return;
                                          }
                                          if (cleanV.length < 2) {
                                            setDeliveryErrorMap((p) => ({
                                              ...p,
                                              [order.id]:
                                                'Informe o que escrever nos volumes (mínimo 2 caracteres).',
                                            }));
                                            return;
                                          }
                                          setDeliveryErrorMap((p) => ({
                                            ...p,
                                            [order.id]: '',
                                          }));
                                          setSavingDeliveryOrderId(order.id);
                                          try {
                                            await onSubmitOrderDeliveryDetails(order, {
                                              deliveryAddress: cleanA,
                                              volumeMarkingNote: cleanV,
                                            });
                                            setEditingDeliveryOrderMap((p) => ({
                                              ...p,
                                              [order.id]: false,
                                            }));
                                            setSavedDeliveryConfirmMap((p) => ({
                                              ...p,
                                              [order.id]: true,
                                            }));
                                            setOrderNotice(
                                              `Endereço de entrega salvo e enviado ao revendedor no pedido ${order.orderCode}!`
                                            );
                                          } catch (err) {
                                            setDeliveryErrorMap((p) => ({
                                              ...p,
                                              [order.id]:
                                                err instanceof Error && err.message
                                                  ? err.message
                                                  : 'Não foi possível salvar o endereço agora.',
                                            }));
                                          } finally {
                                            setSavingDeliveryOrderId(null);
                                          }
                                        }}
                                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 text-[11px] font-bold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                                      >
                                        {savingDeliveryOrderId === order.id ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Send className="h-3.5 w-3.5" />
                                        )}
                                        {savingDeliveryOrderId === order.id
                                          ? 'Salvando e enviando...'
                                          : 'Salvar e enviar para o revendedor'}
                                      </button>
                                      {isEditingDel && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEditingDeliveryOrderMap((p) => ({
                                              ...p,
                                              [order.id]: false,
                                            }))
                                          }
                                          className="h-9 rounded-lg border border-slate-200 px-3 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                                        >
                                          Cancelar
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              }

                              return (
                                <>
                                  {savedAddr && (
                                    <p className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700">
                                      <strong>Endereço de entrega:</strong> {savedAddr}
                                    </p>
                                  )}
                                  {savedVol && (
                                    <p className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-2.5 py-1.5 text-[11px] text-slate-800">
                                      <strong>Escrever nos volumes:</strong> {savedVol}
                                    </p>
                                  )}
                                </>
                              );
                            })()}
                            {(() => {
                              const hasPartnerFactory = order.factoryIds.some(
                                (fid) => fid && fid !== order.resellerId
                              );
                              const isDirectOrMirrored =
                                !hasPartnerFactory ||
                                order.factoryDeliveryMode === 'customer_address';
                              const customerReceiptUrl = (
                                order.shippingReceiptUrl ||
                                (isDirectOrMirrored ? order.factoryShippingReceiptUrl : '') ||
                                (isDirectOrMirrored
                                  ? order.subOrders.find((s) => s.receiptUrl)?.receiptUrl
                                  : '') ||
                                ''
                              ).trim();
                              const customerReceiptNote = (
                                order.shippingReceiptNote ||
                                (isDirectOrMirrored ? order.factoryShippingReceiptNote : '') ||
                                (isDirectOrMirrored
                                  ? order.subOrders.find((s) => s.receiptNote)?.receiptNote
                                  : '') ||
                                ''
                              ).trim();
                              if (!customerReceiptNote && !customerReceiptUrl) return null;
                              return (
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 text-[11px] text-emerald-950 space-y-1.5">
                                  <p>
                                    <strong>Comprovante da postagem:</strong>{' '}
                                    {customerReceiptNote || 'Comprovante anexado'}
                                  </p>
                                  {customerReceiptUrl && (
                                    brokenReceiptUrls[customerReceiptUrl] ? (
                                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                                        Não foi possível exibir a foto do comprovante.{' '}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setBrokenReceiptUrls((prev) => ({
                                              ...prev,
                                              [customerReceiptUrl]: false,
                                            }))
                                          }
                                          className="font-bold underline"
                                        >
                                          Tentar novamente
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setZoomReceiptUrl(customerReceiptUrl)}
                                        className="block w-full max-w-xs overflow-hidden rounded-lg border border-emerald-200 bg-white text-left"
                                      >
                                        <img
                                          src={customerReceiptUrl}
                                          alt="Comprovante de envio"
                                          onError={() =>
                                            setBrokenReceiptUrls((prev) => ({
                                              ...prev,
                                              [customerReceiptUrl]: true,
                                            }))
                                          }
                                          className="max-h-36 w-full object-contain bg-white"
                                        />
                                        <span className="block border-t border-emerald-100 bg-white px-2.5 py-1 text-center text-[10px] font-bold text-[#0D2B3E]">
                                          Toque para ampliar comprovante
                                        </span>
                                      </button>
                                    )
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })()}

                      {(() => {
                        const hasPartnerFactory = order.factoryIds.some(
                          (fid) => fid && fid !== order.resellerId
                        );
                        const isDirectOrMirrored =
                          !hasPartnerFactory ||
                          order.factoryDeliveryMode === 'customer_address';
                        const showSubReceipts =
                          isDirectOrMirrored ||
                          order.status === 'dispatched' ||
                          order.status === 'completed';

                        return (
                          <div className="space-y-2">
                            {order.subOrders.map((sub) => (
                              <div
                                key={sub.id}
                                className="rounded-xl bg-slate-50 p-3 text-xs space-y-1.5"
                              >
                                <div className="flex items-center justify-between font-semibold text-slate-800">
                                  <span>{sub.anonymousGroupLabel}</span>
                                  <span>
                                    {sub.status === 'pending_inquiry'
                                      ? 'Em conferência de estoque'
                                      : sub.status === 'partial_confirmed'
                                        ? 'Confirmado parcialmente'
                                        : sub.status === 'confirmed'
                                          ? 'Estoque confirmado'
                                          : sub.status === 'logistics_sent'
                                            ? 'Preparando despacho'
                                            : sub.status === 'dispatched'
                                              ? showSubReceipts
                                                ? 'Despachado'
                                                : 'Em preparação de entrega'
                                              : sub.status === 'completed'
                                                ? 'Entregue'
                                                : sub.status === 'cancelled'
                                                  ? 'Cancelado'
                                                  : sub.status}
                                  </span>
                                </div>
                                {sub.logisticsType !== 'none' && (
                                  <p className="flex items-center gap-1.5 text-[11px] text-slate-600">
                                    <Truck className="h-3.5 w-3.5 shrink-0 text-[#0D2B3E]" />
                                    <span>
                                      {sub.logisticsType === 'distribuidora'
                                        ? 'Distribuidora'
                                        : 'Transportadora'}
                                      : <strong>{sub.logisticsCompany || 'A definir'}</strong>
                                      {sub.logisticsAddress ? ` · ${sub.logisticsAddress}` : ''}
                                    </span>
                                  </p>
                                )}
                                {(sub.carrierDeadlineDays || sub.carrierDeadlineAtMs) && (
                                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#0D2B3E]">
                                    <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                                    <span>
                                      {formatCarrierDeadlineSummary({
                                        deadlineDays: sub.carrierDeadlineDays,
                                        deadlineAtMs: sub.carrierDeadlineAtMs,
                                        extensions: sub.carrierDeadlineExtensions,
                                        nowMs,
                                      })}
                                    </span>
                                  </p>
                                )}
                                {showSubReceipts &&
                                  (sub.status === 'dispatched' ||
                                    sub.status === 'completed' ||
                                    sub.receiptAttached) &&
                                  sub.receiptNote && (
                                    <p className="text-[#0E7A34] font-medium">
                                      Comprovante: {sub.receiptNote}
                                    </p>
                                  )}
                                {showSubReceipts && sub.receiptUrl && (
                                  brokenReceiptUrls[sub.receiptUrl] ? (
                                    <div className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                                      Não foi possível exibir a foto do comprovante.{' '}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBrokenReceiptUrls((prev) => ({
                                            ...prev,
                                            [sub.receiptUrl!]: false,
                                          }))
                                        }
                                        className="font-bold underline"
                                      >
                                        Tentar novamente
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setZoomReceiptUrl(sub.receiptUrl || null)}
                                      className="mt-1 block w-full max-w-xs overflow-hidden rounded-lg border border-emerald-200 bg-white text-left"
                                    >
                                      <img
                                        src={sub.receiptUrl}
                                        alt="Comprovante da transportadora"
                                        onError={() =>
                                          setBrokenReceiptUrls((prev) => ({
                                            ...prev,
                                            [sub.receiptUrl!]: true,
                                          }))
                                        }
                                        className="max-h-36 w-full object-contain bg-white"
                                      />
                                    </button>
                                  )
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })()}

                      {(() => {
                        const hasPartnerFactory = order.factoryIds.some(
                          (fid) => fid && fid !== order.resellerId
                        );
                        const isDirectOrMirrored =
                          !hasPartnerFactory ||
                          order.factoryDeliveryMode === 'customer_address';
                        const hasDispatchedSub =
                          isDirectOrMirrored &&
                          (Boolean(order.factoryShippingReceiptUrl?.trim()) ||
                            order.subOrders.some(
                              (s) =>
                                s.status === 'dispatched' ||
                                s.status === 'completed' ||
                                s.receiptAttached
                            ));
                        const isCustomerDispatched =
                          order.status === 'dispatched' ||
                          Boolean(order.shippingReceiptUrl?.trim()) ||
                          Boolean(order.shippingDispatchedAtMs) ||
                          hasDispatchedSub;
                        const canConfirmDelivered =
                          Boolean(onConfirmOrderDelivered) &&
                          order.status !== 'completed' &&
                          order.status !== 'cancelled' &&
                          isCustomerDispatched;
                        const canReviewOrder =
                          Boolean(onSubmitReview) &&
                          order.status !== 'cancelled' &&
                          (order.status === 'completed' || isCustomerDispatched);
                        const canReportOrder =
                          Boolean(onSubmitDeliveryReport) &&
                          order.status !== 'cancelled' &&
                          (order.status === 'confirmed' ||
                            order.status === 'logistics_sent' ||
                            order.status === 'dispatched' ||
                            order.status === 'completed' ||
                            isOrderConfirmed ||
                            order.asaasChargeStatus === 'CONFIRMED' ||
                            order.asaasChargeStatus === 'RECEIVED');

                        const isDirectManufacturerSale =
                          order.factoryIds.length === 1 &&
                          order.factoryIds[0] === order.resellerId &&
                          Math.abs(order.buyerFinalTotal - order.factoryCostTotal) < 0.01;
                        const sellerRole: TargetCommercialRole = isDirectManufacturerSale
                          ? 'manufacturer'
                          : 'reseller';
                        const existingReview =
                          writtenReviews.find(
                            (r) =>
                              r.orderId === order.id &&
                              r.targetUid === order.resellerId &&
                              r.targetRole === sellerRole
                          ) ||
                          writtenReviews.find(
                            (r) =>
                              r.orderId === order.id &&
                              (r.targetUid === order.resellerId ||
                                order.factoryIds.includes(r.targetUid))
                          );

                        if (!canConfirmDelivered && !canReviewOrder && !canReportOrder && !onOpenHelp) {
                          return null;
                        }

                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {canConfirmDelivered && onConfirmOrderDelivered && (
                                <button
                                  type="button"
                                  disabled={confirmDeliveryOrderId === order.id}
                                  onClick={async () => {
                                    setConfirmDeliveryOrderId(order.id);
                                    try {
                                      await onConfirmOrderDelivered(order);
                                      setOrderNotice(
                                        `Entrega do pedido ${order.orderCode} confirmada. Agora você pode avaliá-lo com estrelas.`
                                      );
                                    } catch (err) {
                                      setOrderNotice(
                                        err instanceof Error && err.message
                                          ? err.message
                                          : 'Não foi possível confirmar o recebimento agora.'
                                      );
                                    } finally {
                                      setConfirmDeliveryOrderId(null);
                                    }
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#0E7A34] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0B5D27] disabled:opacity-60"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {confirmDeliveryOrderId === order.id
                                    ? 'Confirmando...'
                                    : order.buyerReleaseOption === 'upon_product_in_hand' &&
                                        order.resellerShareReleaseStatus !== 'released_on_receipt'
                                      ? 'Confirmar Produto em Mãos e Liberar'
                                      : 'Confirmar Entrega'}
                                </button>
                              )}

                              {canReviewOrder &&
                                (existingReview ? (
                                  <span className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
                                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                                    Avaliado: {existingReview.stars} ★
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReviewTarget({
                                        orderId: order.id,
                                        orderCode: order.orderCode,
                                        subOrderId: order.subOrders[0]?.id,
                                        targetUid: order.resellerId,
                                        targetName: order.storefrontName || owner.storefrontName || owner.displayName,
                                        targetRole: sellerRole,
                                        reviewerRole: 'buyer',
                                        canAlsoConfirmDelivery: order.status !== 'completed',
                                      })
                                    }
                                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-left text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
                                  >
                                    <Star className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                                    <span>O quanto está satisfeito com o atendimento?</span>
                                  </button>
                                ))}

                              {canReportOrder && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportTarget({
                                      orderId: order.id,
                                      orderCode: order.orderCode,
                                      subOrderId: order.subOrders[0]?.id,
                                      subOrderCode: order.subOrders[0]?.subOrderCode,
                                      reportedUid: order.resellerId,
                                      reportedName: order.storefrontName || owner.storefrontName || owner.displayName,
                                      reportedRole: sellerRole,
                                      reporterRole: 'buyer',
                                    })
                                  }
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                >
                                  <FileWarning className="h-3.5 w-3.5" />
                                  Ocorrência na entrega
                                </button>
                              )}
                            </div>

                            {onOpenHelp && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenHelp({
                                    defaultTab: 'ticket',
                                    orderId: order.id,
                                    orderCode: order.orderCode,
                                    reason: 'Dúvida sobre Pedido',
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#0D2B3E]"
                              >
                                <HelpCircle className="h-3.5 w-3.5" />
                                Precisa de ajuda?
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })
              )}
              {hasMoreOrders && onLoadMoreOrders && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMoreOrders}
                    onClick={onLoadMoreOrders}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#0D2B3E] shadow-xs transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    <History className="h-3.5 w-3.5 text-[#0E7A34]" />
                    {loadingMoreOrders
                      ? 'Carregando pedidos antigos...'
                      : 'Carregar pedidos mais antigos'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Product Detail Modal with Unit/Pair + Proportional Anchored "De / Por" Pricing */}
      {selectedProductListing && (() => {
        const detailListing = selectedProductListing;
        const detailColorVariants = detailListing.product.colorVariants || [];
        const detailHasColors = detailColorVariants.length > 0;
        const detailActiveColor = resolveActiveColorVariant(detailListing.product);
        const detailActiveStock = detailActiveColor
          ? detailActiveColor.stockBoxes
          : detailListing.product.stockBoxes;
        const detailInCart = cart.find(
          (c) =>
            c.productId === detailListing.product.id &&
            normalizeColorKey(c.colorName) === normalizeColorKey(detailActiveColor?.name)
        );
        const detailAllColorsInCart = cart.filter(
          (c) => c.productId === detailListing.product.id
        );
        const detailQty = resolveProductQuantityPerPack(detailListing.product);
        const detailUnitType = resolveProductUnitType(detailListing.product);
        const detailUnitSuffix = formatUnitSuffix(detailUnitType);
        const detailUnitPublic = computeUnitPriceFromTotal(
          detailListing.buyerDisplayPrice,
          detailQty
        );
        const detailUnitOriginal = computeAnchoredOriginalPrice(
          detailUnitPublic,
          anchorDiscountPct
        );
        const detailPackOriginal = computeAnchoredOriginalPrice(
          detailListing.buyerDisplayPrice,
          anchorDiscountPct
        );
        const detailPackLabel = resolveProductPackLabel(detailListing.product);
        const detailPackSummary = formatPackSummaryLabel({
          quantityPerPack: detailQty,
          unitType: detailUnitType,
          packLabel: detailPackLabel,
        });
        const detailMainCat = normalizeProductCategory(detailListing.product.category);
        const detailSubCat = inferProductSubcategory(
          detailListing.product.category,
          detailListing.product.subcategory
        );
        const detailSingleAsset = isSingleAssetCategory(detailListing.product.category);
        const detailShowLotBadge = distinctLotCount > 1 && !detailSingleAsset;
        const detailShowPolicy =
          !detailSingleAsset &&
          detailQty > 1 &&
          hasExplicitWholesalePolicy(detailListing.deliveryPolicy);
        const detailSpecEntries = parseSpecsSummaryEntries(
          detailListing.product.specsSummary
        );
        const detailShowGradeGrid =
          !detailSingleAsset && hasStructuredGrade(detailListing.product.gradeRaw);
        const detailImages = getResolvedGalleryForProduct(detailListing.product);
        const isDetailGalleryLoading =
          loadingGalleryProductId === detailListing.product.id;
        const activePhotoIndex = Math.min(detailPhotoIdx, Math.max(0, detailImages.length - 1));
        const activePhotoUrl = detailImages[activePhotoIndex] || detailListing.product.imageUrl;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3.5 sm:p-5 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-detail-title"
          >
            <div className="relative flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div
                className="group relative flex h-64 shrink-0 items-center justify-center bg-white p-2 sm:h-80 sm:p-3 select-none"
                onTouchStart={(e) => {
                  detailDidSwipeRef.current = false;
                  detailSwipeStartXRef.current = e.touches[0]?.clientX ?? null;
                }}
                onTouchEnd={(e) => {
                  const startX = detailSwipeStartXRef.current;
                  detailSwipeStartXRef.current = null;
                  if (startX === null || detailImages.length <= 1) return;
                  const endX = e.changedTouches[0]?.clientX ?? startX;
                  const delta = endX - startX;
                  if (Math.abs(delta) < 35) return;
                  detailDidSwipeRef.current = true;
                  setDetailPhotoIdx((prev) =>
                    delta < 0
                      ? (prev + 1) % detailImages.length
                      : (prev - 1 + detailImages.length) % detailImages.length
                  );
                }}
              >
                <img
                  src={activePhotoUrl}
                  alt={`${detailListing.product.name} — foto ${activePhotoIndex + 1}`}
                  onClick={() => {
                    if (detailDidSwipeRef.current) {
                      detailDidSwipeRef.current = false;
                      return;
                    }
                    setProductLightboxOpen(true);
                  }}
                  title="Clique para ampliar e dar zoom"
                  className="h-full w-full cursor-zoom-in object-contain transition duration-200 group-hover:scale-[1.015]"
                />
                {detailShowLotBadge && (
                  <span className="absolute left-3.5 top-3.5 rounded-lg bg-[#0D2B3E]/90 px-2.5 py-1 text-xs font-semibold text-white">
                    {detailListing.lotLabel}
                  </span>
                )}
                {detailPackOriginal && (
                  <span className="absolute left-3.5 bottom-3.5 inline-flex items-center gap-1 rounded-lg bg-[#0E7A34] px-3 py-1 text-xs font-extrabold text-white shadow-sm">
                    <Tag className="h-3.5 w-3.5" />
                    {anchorDiscountPct}% OFF
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setProductLightboxOpen(true);
                  }}
                  aria-label="Ampliar foto com zoom"
                  title="Ampliar foto com zoom"
                  className={`absolute ${
                    detailPackOriginal ? 'left-3.5 top-12' : 'left-3.5 bottom-3'
                  } inline-flex items-center gap-1.5 rounded-lg bg-slate-900/75 px-2.5 py-1.5 text-[11px] font-bold text-white shadow-sm backdrop-blur-xs transition hover:bg-slate-900/90 active:scale-95 cursor-pointer`}
                >
                  <ZoomIn className="h-3.5 w-3.5 shrink-0" />
                  <span>Ampliar</span>
                </button>
                {detailImages.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDetailPhotoIdx(
                          (prev) => (prev - 1 + detailImages.length) % detailImages.length
                        );
                      }}
                      aria-label="Foto anterior"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-slate-900/65 text-white shadow-sm transition hover:bg-slate-900/85"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDetailPhotoIdx((prev) => (prev + 1) % detailImages.length);
                      }}
                      aria-label="Próxima foto"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-slate-900/65 text-white shadow-sm transition hover:bg-slate-900/85"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                    <span className="absolute bottom-3 right-3 rounded-lg bg-slate-900/75 px-2.5 py-1 font-mono text-[11px] font-bold text-white tabular-nums">
                      {activePhotoIndex + 1} / {detailImages.length}
                    </span>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedProductListing(null)}
                  aria-label="Fechar detalhes do produto"
                  className="absolute right-3.5 top-3.5 flex h-9 w-9 items-center justify-center rounded-xl bg-white/95 text-slate-700 shadow-sm hover:bg-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {(detailImages.length > 1 || isDetailGalleryLoading) && (
                <div className="shrink-0 overflow-x-auto border-b border-slate-100 bg-slate-50 px-4 py-2">
                  <div className="mx-auto flex w-max items-center gap-2">
                    {detailImages.map((img, idx) => (
                      <button
                        key={`detail-thumb-${idx}`}
                        type="button"
                        onClick={() => setDetailPhotoIdx(idx)}
                        aria-label={`Ver foto ${idx + 1}`}
                        className={`flex h-12 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 bg-white p-0.5 transition ${
                          idx === activePhotoIndex
                            ? 'border-[#0E7A34] ring-2 ring-[#0E7A34]/25'
                            : 'border-slate-200 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={img}
                          alt={`Miniatura ${idx + 1}`}
                          className="h-full w-full object-contain"
                        />
                      </button>
                    ))}
                    {isDetailGalleryLoading && (
                      <div className="flex h-12 shrink-0 items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
                        <span>Mais fotos...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      {detailMainCat}
                      {detailSubCat ? ` · ${detailSubCat}` : ''}
                    </span>
                    <h2
                      id="product-detail-title"
                      className="text-lg font-bold text-slate-900"
                    >
                      {detailListing.product.name}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      {detailSingleAsset
                        ? detailListing.product.stockBoxes > 1
                          ? `${detailListing.product.stockBoxes} disponíveis`
                          : 'Disponível'
                        : detailQty === 1
                          ? `${detailListing.product.stockBoxes} ${
                              detailListing.product.stockBoxes === 1
                                ? detailUnitType === 'par'
                                  ? 'par disponível'
                                  : 'unidade disponível'
                                : detailUnitType === 'par'
                                  ? 'pares disponíveis'
                                  : 'unidades disponíveis'
                            }`
                          : `${detailListing.product.stockBoxes} ${detailPackLabel.toLowerCase()}${
                              detailListing.product.stockBoxes === 1 ? '' : 's'
                            } em estoque`}
                      {detailShowPolicy && ` · ${detailListing.deliveryPolicy.label}`}
                    </p>
                  </div>

                  <div className="text-right">
                    {detailQty > 1 ? (
                      <>
                        {detailUnitOriginal ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-mono text-xs text-slate-400 line-through tabular-nums">
                                De {formatBRL(detailUnitOriginal)}
                              </span>
                              <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-extrabold text-[#0E7A34]">
                                {anchorDiscountPct}% OFF
                              </span>
                            </div>
                            <span className="block font-mono text-2xl font-extrabold text-[#0E7A34] tabular-nums">
                              Por {formatBRL(detailUnitPublic)}
                              <span className="text-sm font-semibold"> / {detailUnitSuffix}</span>
                            </span>
                          </div>
                        ) : (
                          <span className="block font-mono text-2xl font-extrabold text-[#0E7A34] tabular-nums">
                            {formatBRL(detailUnitPublic)}
                            <span className="text-sm font-semibold"> / {detailUnitSuffix}</span>
                          </span>
                        )}
                        <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                          <span>{detailPackSummary}: </span>
                          {detailPackOriginal ? (
                            <>
                              <span className="line-through text-slate-400 mr-1">
                                {formatBRL(detailPackOriginal)}
                              </span>
                              <strong className="text-slate-800">
                                {formatBRL(detailListing.buyerDisplayPrice)}
                              </strong>
                            </>
                          ) : (
                            <strong className="text-slate-800">
                              {formatBRL(detailListing.buyerDisplayPrice)}
                            </strong>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        {detailPackOriginal ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-mono text-xs text-slate-400 line-through tabular-nums">
                                De {formatBRL(detailPackOriginal)}
                              </span>
                              <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-extrabold text-[#0E7A34]">
                                {anchorDiscountPct}% OFF
                              </span>
                            </div>
                            <span className="block font-mono text-2xl font-extrabold text-[#0E7A34] tabular-nums">
                              Por {formatBRL(detailListing.buyerDisplayPrice)}
                            </span>
                          </div>
                        ) : (
                          <span className="block font-mono text-2xl font-extrabold text-[#0E7A34] tabular-nums">
                            {formatBRL(detailListing.buyerDisplayPrice)}
                          </span>
                        )}
                        {!detailSingleAsset && detailUnitType === 'par' && (
                          <span className="block text-[11px] text-slate-400">
                            / par
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {detailSpecEntries.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
                    {detailSpecEntries.map((entry, idx) => (
                      <div key={`${entry.label}-${idx}`} className="min-w-0">
                        {entry.label && (
                          <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            {entry.label}
                          </span>
                        )}
                        <span className="block truncate text-xs font-semibold text-slate-800">
                          {entry.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {detailHasColors && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                        <Palette className="h-3.5 w-3.5 text-[#0E7A34]" />
                        Escolha a cor: <strong className="text-[#0E7A34]">{detailActiveColor?.name}</strong>
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                        {detailActiveStock > 0
                          ? `${detailActiveStock} em estoque nesta cor`
                          : 'Cor esgotada'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {detailColorVariants.map((variant) => {
                        const isActive =
                          normalizeColorKey(detailActiveColor?.name) ===
                          normalizeColorKey(variant.name);
                        const isSoldOut = variant.stockBoxes <= 0;
                        const cInCart = cart.find(
                          (c) =>
                            c.productId === detailListing.product.id &&
                            normalizeColorKey(c.colorName) === normalizeColorKey(variant.name)
                        );
                        return (
                          <button
                            key={`detail-color-${variant.name}`}
                            type="button"
                            disabled={isSoldOut}
                            onClick={() => {
                              setSelectedColorByProduct((prev) => ({
                                ...prev,
                                [detailListing.product.id]: variant.name,
                              }));
                              const nextPhotoIdx = resolvePhotoIndexForColor(
                                detailColorVariants,
                                variant.name,
                                detailImages.length
                              );
                              setDetailPhotoIdx(nextPhotoIdx);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                              isSoldOut
                                ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through opacity-60'
                                : isActive
                                  ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'
                            }`}
                          >
                            <span
                              className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/15"
                              style={{
                                backgroundColor:
                                  variant.hex || inferPresetColorHex(variant.name),
                              }}
                            />
                            <span>{variant.name}</span>
                            <span className="font-mono text-[11px] opacity-75">
                              ({variant.stockBoxes})
                            </span>
                            {cInCart && (
                              <span className="rounded-md bg-[#0E7A34] px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {cInCart.boxes}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {detailAllColorsInCart.length > 0 && (
                      <p className="text-[11px] text-emerald-700 font-medium">
                        No carrinho:{' '}
                        {detailAllColorsInCart
                          .map((c) => `${c.colorName || 'Padrão'} (${c.boxes})`)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                )}

                {detailShowGradeGrid && (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-bold text-slate-700">
                      {getGradeDisplayTitle(detailListing.product.category)}
                      {detailQty > 1 ? ` (${detailPackSummary})` : ''}
                    </span>
                    <GradeVisualGrid
                      gradeRaw={detailListing.product.gradeRaw}
                      title={getGradeDisplayTitle(detailListing.product.category)}
                      unitLabel={detailUnitType === 'par' ? 'pares' : 'un'}
                    />
                  </div>
                )}

                <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                  {detailInCart ? (
                    <>
                      <div className="flex flex-1 items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateCartBoxes(
                              detailListing.product.id,
                              -1,
                              detailActiveStock,
                              detailActiveColor?.name
                            )
                          }
                          className="flex h-9 w-9 items-center justify-center rounded-lg bg-white text-slate-700 shadow-sm"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="font-mono text-xs font-bold text-[#0E7A34] tabular-nums">
                          {detailInCart.boxes}{' '}
                          {detailActiveColor
                            ? `${detailActiveColor.name} no carrinho`
                            : detailQty === 1
                              ? detailSingleAsset
                                ? 'no carrinho'
                                : detailUnitType === 'par'
                                  ? detailInCart.boxes === 1
                                    ? 'par no carrinho'
                                    : 'pares no carrinho'
                                  : 'unid. no carrinho'
                              : `${detailPackLabel.toLowerCase()}${detailInCart.boxes === 1 ? '' : 's'} no carrinho`}
                        </span>
                        <button
                          type="button"
                          disabled={detailInCart.boxes >= detailActiveStock}
                          onClick={() =>
                            updateCartBoxes(
                              detailListing.product.id,
                              1,
                              detailActiveStock,
                              detailActiveColor?.name
                            )
                          }
                          className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0E7A34] text-white shadow-sm disabled:opacity-40"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProductListing(null);
                          setActiveSubView('cart');
                        }}
                        className="h-12 rounded-xl bg-[#0D2B3E] px-5 text-xs font-semibold text-white hover:bg-[#143d57]"
                      >
                        Ir para o Carrinho
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={detailActiveStock <= 0}
                      onClick={() => addToCart(detailListing, detailActiveColor?.name)}
                      className="h-12 w-full rounded-xl bg-[#0E7A34] text-sm font-semibold text-white transition hover:bg-[#0B5D27] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {detailActiveStock <= 0
                        ? 'Cor esgotada'
                        : detailActiveColor
                          ? `Adicionar ${detailActiveColor.name} · ${formatBRL(detailListing.buyerDisplayPrice)}`
                          : detailQty > 1
                            ? `Adicionar ${detailPackLabel} ao Pedido · ${formatBRL(detailListing.buyerDisplayPrice)}`
                            : `Adicionar ao Pedido · ${formatBRL(detailListing.buyerDisplayPrice)}`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <AsaasChargeModal
        isOpen={Boolean(activeModalCharge)}
        data={activeModalCharge}
        onClose={() => setActiveModalCharge(null)}
        onRetryGenerate={
          onGenerateOrderCharge
            ? async ({ orderId, paymentMethod, installments, cpfCnpj }) => {
                const order =
                  myBuyerOrders.find((o) => o.id === orderId) ||
                  orders.find((o) => o.id === orderId);
                if (!order) {
                  setActiveModalCharge((prev) =>
                    prev && prev.orderId === orderId
                      ? {
                          ...prev,
                          isLoading: false,
                          errorMessage:
                            'Pedido não encontrado na vitrine. Feche e clique novamente em Gerar Cobrança.',
                        }
                      : prev
                  );
                  return;
                }
                const isDirectMfg =
                  order.factoryIds.length === 1 && order.factoryIds[0] === order.resellerId;
                const retryBreakdown = calculateOrderSplit({
                  orderTotal: order.buyerFinalTotal,
                  factoryCostTotal: order.factoryCostTotal,
                  paymentMethod,
                  installments,
                  isDirectManufacturerSale: isDirectMfg,
                });
                if (isAsaasChargePaid(order.asaasChargeStatus)) {
                  setActiveModalCharge({
                    orderId: order.id,
                    orderCode: order.orderCode,
                    mode: 'live',
                    chargeId: order.asaasChargeId || '',
                    asaasStatus: order.asaasChargeStatus || 'CONFIRMED',
                    isLoading: false,
                    splitBreakdown: retryBreakdown,
                    hideResellerShare: isDirectMfg,
                    hideSplitExtract: true,
                  });
                  return;
                }
                setActiveModalCharge({
                  orderId: order.id,
                  orderCode: order.orderCode,
                  mode: 'live',
                  chargeId: order.asaasChargeId || '',
                  asaasStatus: order.asaasChargeStatus || 'PENDING',
                  isLoading: true,
                  errorMessage: undefined,
                  errorCode: undefined,
                  splitDisabled: false,
                  splitBreakdown: retryBreakdown,
                  hideResellerShare: isDirectMfg,
                  hideSplitExtract: true,
                });
                try {
                  const res = await onGenerateOrderCharge(
                    order,
                    paymentMethod,
                    installments,
                    cpfCnpj ? { cpfCnpj } : undefined
                  );
                  setChargeResultsByOrder((p) => ({ ...p, [order.id]: res }));
                  setLastChargeResult(res);
                  setActiveModalCharge(
                    toAsaasChargeModalData(res, order.orderCode, order.id, isDirectMfg, true)
                  );
                } catch (err) {
                  if (err instanceof AsaasChargeError && err.alreadyPaid) {
                    setActiveModalCharge({
                      orderId: order.id,
                      orderCode: order.orderCode,
                      mode: 'live',
                      chargeId: err.chargeId || order.asaasChargeId || '',
                      asaasStatus: err.asaasStatus || 'CONFIRMED',
                      isLoading: false,
                      splitBreakdown: retryBreakdown,
                      hideResellerShare: isDirectMfg,
                      hideSplitExtract: true,
                    });
                    return;
                  }
                  const message =
                    err instanceof Error
                      ? err.message
                      : 'Não foi possível gerar a cobrança.';
                  const errorCode =
                    err instanceof AsaasChargeError ? err.errorCode : undefined;
                  const splitDisabled = Boolean(
                    (err instanceof AsaasChargeError && err.splitDisabled) ||
                      isAsaasSplitDisabledMessage(message, errorCode)
                  );
                  setActiveModalCharge({
                    orderId: order.id,
                    orderCode: order.orderCode,
                    mode: 'live',
                    chargeId: order.asaasChargeId || '',
                    asaasStatus: 'PENDING',
                    isLoading: false,
                    errorMessage: message,
                    errorCode,
                    splitDisabled,
                    splitBreakdown: retryBreakdown,
                    hideResellerShare: isDirectMfg,
                    hideSplitExtract: true,
                  });
                }
              }
            : undefined
        }
        onVerifyStatus={async (orderId) => {
          const order = myBuyerOrders.find((o) => o.id === orderId);
          if (!order || !onSyncOrderStatus) return null;
          return onSyncOrderStatus(order);
        }}
        onCopySuccess={(msg) => setOrderNotice(msg)}
      />

      {reviewTarget && onSubmitReview && (
        <StarReviewModal
          key={`${reviewTarget.orderId}_${reviewTarget.targetUid}_${reviewTarget.targetRole}`}
          target={reviewTarget}
          onClose={() => setReviewTarget(null)}
          onSubmitReview={async (params) => {
            await onSubmitReview(params);
            setOrderNotice(
              params.confirmDeliveryToo
                ? `Avaliação de ${params.stars} estrela(s) registrada e recebimento do pedido ${params.orderCode} confirmado!`
                : `Avaliação de ${params.stars} estrela(s) registrada para ${params.targetName}.`
            );
          }}
        />
      )}

      {reportTarget && onSubmitDeliveryReport && (
        <DeliveryReportModal
          key={`${reportTarget.orderId}_${reportTarget.reportedUid}_${reportTarget.reportedRole}`}
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          onSubmitReport={async (params) => {
            const res = await onSubmitDeliveryReport(params);
            setOrderNotice(
              `Ocorrência ${res.reportCode} registrada e vinculada ao chamado ${res.ticketCode}.`
            );
            return res;
          }}
        />
      )}

      {zoomReceiptUrl && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setZoomReceiptUrl(null)}
        >
          <button
            type="button"
            onClick={() => setZoomReceiptUrl(null)}
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            aria-label="Fechar imagem ampliada"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={zoomReceiptUrl}
            alt="Comprovante de envio ampliado"
            className="max-h-[90vh] max-w-full rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Fullscreen Interactive Product Photo Zoom Lightbox */}
      {productLightboxOpen && selectedProductListing && (() => {
        const lbImages = getResolvedGalleryForProduct(selectedProductListing.product);
        const lbIdx = Math.min(detailPhotoIdx, Math.max(0, lbImages.length - 1));
        const lbUrl = lbImages[lbIdx] || selectedProductListing.product.imageUrl;

        const handleStepZoom = (delta: number) => {
          setLightboxZoom((prev) => {
            const next = clampLightboxZoom(prev + delta);
            setLightboxPan((p) => clampLightboxPan(p.x, p.y, next));
            return next;
          });
        };

        const handleToggleDoubleZoom = () => {
          setLightboxZoom((prev) => {
            const next = prev > 1.25 ? 1 : 2.5;
            if (next <= 1) setLightboxPan({ x: 0, y: 0 });
            return next;
          });
        };

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Foto ampliada de ${selectedProductListing.product.name}`}
            className="fixed inset-0 z-[120] flex h-[var(--app-height,100dvh)] w-full flex-col overflow-hidden bg-slate-950/96 text-white backdrop-blur-sm select-none"
          >
            {/* Top Toolbar */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black/45 px-safe pb-2.5 header-pt-safe sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-white">
                  {selectedProductListing.product.name}
                </p>
                <p className="text-[11px] text-slate-300">
                  {lbImages.length > 1
                    ? `Foto ${lbIdx + 1} de ${lbImages.length} · `
                    : ''}
                  {lightboxZoom > 1
                    ? 'Arraste para mover · Toque 2x para restaurar'
                    : 'Toque 2x, use a pinça ou os botões para zoom'}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleStepZoom(-0.5)}
                  disabled={lightboxZoom <= 1}
                  aria-label="Diminuir zoom"
                  title="Diminuir zoom"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/22 disabled:opacity-35 cursor-pointer"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={resetLightboxTransform}
                  title="Restaurar tamanho original"
                  className="flex h-9 min-w-[54px] items-center justify-center rounded-full bg-white/12 px-2.5 font-mono text-xs font-bold text-white tabular-nums transition hover:bg-white/22 cursor-pointer"
                >
                  {Math.round(lightboxZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => handleStepZoom(0.5)}
                  disabled={lightboxZoom >= 4}
                  aria-label="Aumentar zoom"
                  title="Aumentar zoom"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/22 disabled:opacity-35 cursor-pointer"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                {lightboxZoom > 1 && (
                  <button
                    type="button"
                    onClick={resetLightboxTransform}
                    aria-label="Resetar zoom"
                    title="Resetar zoom"
                    className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/22 cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setProductLightboxOpen(false)}
                  aria-label="Fechar foto ampliada"
                  title="Fechar"
                  className="ml-1 flex h-9 w-9 items-center justify-center rounded-full bg-white/18 text-white transition hover:bg-white/30 cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Interactive Zoom & Pan Stage */}
            <div
              className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-6 touch-none ${
                lightboxZoom > 1
                  ? isLightboxDragging
                    ? 'cursor-grabbing'
                    : 'cursor-grab'
                  : 'cursor-zoom-in'
              }`}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.35 : -0.35;
                handleStepZoom(delta);
              }}
              onMouseDown={(e) => {
                if (lightboxZoom <= 1) return;
                e.preventDefault();
                setIsLightboxDragging(true);
                lightboxDragStartRef.current = {
                  x: e.clientX,
                  y: e.clientY,
                  panX: lightboxPan.x,
                  panY: lightboxPan.y,
                };
              }}
              onMouseMove={(e) => {
                if (!lightboxDragStartRef.current) return;
                const dx = e.clientX - lightboxDragStartRef.current.x;
                const dy = e.clientY - lightboxDragStartRef.current.y;
                setLightboxPan(
                  clampLightboxPan(
                    lightboxDragStartRef.current.panX + dx,
                    lightboxDragStartRef.current.panY + dy,
                    lightboxZoom
                  )
                );
              }}
              onMouseUp={() => {
                lightboxDragStartRef.current = null;
                setIsLightboxDragging(false);
              }}
              onMouseLeave={() => {
                lightboxDragStartRef.current = null;
                setIsLightboxDragging(false);
              }}
              onTouchStart={(e) => {
                if (e.touches.length === 2) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  lightboxPinchRef.current = {
                    dist: Math.hypot(dx, dy) || 1,
                    zoom: lightboxZoom,
                  };
                  lightboxDragStartRef.current = null;
                  lightboxSwipeStartXRef.current = null;
                } else if (e.touches.length === 1) {
                  const t = e.touches[0];
                  const now = Date.now();
                  if (now - lightboxLastTapRef.current < 280) {
                    lightboxLastTapRef.current = 0;
                    handleToggleDoubleZoom();
                    return;
                  }
                  lightboxLastTapRef.current = now;
                  if (lightboxZoom > 1) {
                    setIsLightboxDragging(true);
                    lightboxDragStartRef.current = {
                      x: t.clientX,
                      y: t.clientY,
                      panX: lightboxPan.x,
                      panY: lightboxPan.y,
                    };
                    lightboxSwipeStartXRef.current = null;
                  } else {
                    lightboxSwipeStartXRef.current = t.clientX;
                  }
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && lightboxPinchRef.current) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  const curDist = Math.hypot(dx, dy) || 1;
                  const nextZoom = clampLightboxZoom(
                    lightboxPinchRef.current.zoom * (curDist / lightboxPinchRef.current.dist)
                  );
                  setLightboxZoom(nextZoom);
                  setLightboxPan((p) => clampLightboxPan(p.x, p.y, nextZoom));
                } else if (e.touches.length === 1 && lightboxDragStartRef.current) {
                  const t = e.touches[0];
                  const dx = t.clientX - lightboxDragStartRef.current.x;
                  const dy = t.clientY - lightboxDragStartRef.current.y;
                  setLightboxPan(
                    clampLightboxPan(
                      lightboxDragStartRef.current.panX + dx,
                      lightboxDragStartRef.current.panY + dy,
                      lightboxZoom
                    )
                  );
                }
              }}
              onTouchEnd={(e) => {
                if (e.touches.length < 2) {
                  lightboxPinchRef.current = null;
                }
                if (e.touches.length === 0) {
                  lightboxDragStartRef.current = null;
                  setIsLightboxDragging(false);
                  if (
                    lightboxZoom <= 1 &&
                    lightboxSwipeStartXRef.current !== null &&
                    lbImages.length > 1
                  ) {
                    const endX = e.changedTouches[0]?.clientX ?? lightboxSwipeStartXRef.current;
                    const delta = endX - lightboxSwipeStartXRef.current;
                    lightboxSwipeStartXRef.current = null;
                    if (Math.abs(delta) >= 42) {
                      setDetailPhotoIdx((prev) =>
                        delta < 0
                          ? (prev + 1) % lbImages.length
                          : (prev - 1 + lbImages.length) % lbImages.length
                      );
                    }
                  } else {
                    lightboxSwipeStartXRef.current = null;
                  }
                }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                handleToggleDoubleZoom();
              }}
            >
              <img
                src={lbUrl}
                alt={`${selectedProductListing.product.name} — foto ${lbIdx + 1} ampliada`}
                draggable={false}
                style={{
                  transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
                  transition: isLightboxDragging ? 'none' : 'transform 160ms ease-out',
                }}
                className="max-h-[82dvh] max-w-[94vw] rounded-2xl bg-white object-contain shadow-2xl will-change-transform"
              />

              {lbImages.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailPhotoIdx((prev) => (prev - 1 + lbImages.length) % lbImages.length);
                    }}
                    aria-label="Foto anterior"
                    className="absolute left-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 backdrop-blur-xs transition hover:bg-black/80 active:scale-95 cursor-pointer"
                  >
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailPhotoIdx((prev) => (prev + 1) % lbImages.length);
                    }}
                    aria-label="Próxima foto"
                    className="absolute right-3 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 backdrop-blur-xs transition hover:bg-black/80 active:scale-95 cursor-pointer"
                  >
                    <ChevronRight className="h-6 w-6" />
                  </button>
                </>
              )}
            </div>

            {/* Bottom Thumbnail Strip */}
            {lbImages.length > 1 && (
              <div className="shrink-0 overflow-x-auto border-t border-white/10 bg-black/50 px-safe pt-2.5 pb-safe-dock">
                <div className="mx-auto flex w-max items-center gap-2">
                  {lbImages.map((img, idx) => (
                    <button
                      key={`lb-thumb-${idx}`}
                      type="button"
                      onClick={() => setDetailPhotoIdx(idx)}
                      aria-label={`Ver foto ${idx + 1}`}
                      className={`flex h-12 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 bg-white p-0.5 transition cursor-pointer ${
                        idx === lbIdx
                          ? 'border-[#22C55E] ring-2 ring-[#22C55E]/35'
                          : 'border-white/20 opacity-60 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={img}
                        alt={`Miniatura ${idx + 1}`}
                        className="h-full w-full object-contain"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
