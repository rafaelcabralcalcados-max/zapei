import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CreditCard,
  Factory,
  HelpCircle,
  History,
  Image as ImageIcon,
  Images,
  MapPin,
  Minus,
  Package,
  Palette,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Settings2,
  Star,
  Trash2,
  Truck,
  Unlink,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CommercialReview,
  Contact,
  DualPaymentRecord,
  FactoryConnection,
  FavoriteGrade,
  MinimumDeliveryPolicy,
  MixedOrder,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductCategory,
  ProductColorVariant,
  ProductUnitType,
  SplitPaymentMethod,
  SubOrder,
  UserProfile,
} from '../types/zapei';
import {
  inferPresetColorHex,
  MAX_PRODUCT_COLOR_VARIANTS,
  normalizeColorKey,
  PRESET_PRODUCT_COLORS,
  resolvePhotoIndexForColor,
  sumColorVariantsStock,
} from '../lib/colorVariants';
import {
  fetchProductGalleryPhotos,
  fetchPublicUserStorefront,
  formatUserFacingFirestoreError,
  type PublicDirectoryUser,
} from '../lib/firebase';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';
import { evaluateSubscriptionCycle, formatPlanDatePtBr } from '../lib/subscriptionPlanUtils';
import {
  MAX_PRODUCT_IMAGES,
  PRODUCT_CATEGORIES,
  categoryUsesApparelSizes,
  categoryUsesFootwearSizes,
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
  resolveProductImages,
  resolveProductPackLabel,
  resolveProductPhotoCount,
  resolveProductQuantityPerPack,
  resolveProductUnitType,
} from '../lib/categories';
import { CategoryIcon } from '../lib/categoryIcons';
import {
  computeResellerPrice,
  formatBRL,
  formatCanonicalGradeString,
  getTotalPairsFromGrade,
  parseGradeString,
  runImageModerationFilter,
} from '../lib/gradeParser';
import {
  calculateOrderSplit,
  CHATFI_COMMISSION_PERCENT_LABEL,
  MINIMUM_FEE_THRESHOLD_BRL,
  PIX_MIN_GROSS_BRL,
} from '../lib/splitCalculator';
import {
  compressImageFileToDataUrl,
  compressImageFileToMaxBytes,
} from '../lib/phoneUtils';
import {
  canCancelUnpaidOrder,
  formatAsaasStatusLabel,
  formatReservationRemaining,
  getOrderReservationDeadlineMs,
  type AsaasOrderStatusResult,
  type CancelOrderResult,
} from '../lib/asaasService';
import { GradeVisualGrid } from './GradeVisualGrid';
import { SplitBreakdownCard } from './SplitBreakdownCard';
import { StorefrontProtectionCard } from './StorefrontProtectionCard';
import { WalletIdSplitCard } from './WalletIdSplitCard';
import type { HelpCenterContext } from './HelpCenterModal';
import { formatCarrierDeadlineSummary } from '../lib/orderAgreement';
import { StarRatingBadge } from './StarRatingBadge';

interface ManufacturerPanelProps {
  profile: UserProfile;
  products: Product[];
  subOrders: SubOrder[];
  orders?: MixedOrder[];
  payments: DualPaymentRecord[];
  connections?: FactoryConnection[];
  directoryUsers?: PublicDirectoryUser[];
  contacts?: Contact[];
  receivedReviews?: CommercialReview[];
  onRespondResellerRequest?: (
    connection: FactoryConnection,
    decision: 'approved' | 'rejected'
  ) => Promise<void>;
  onSavePolicy: (factoryName: string, policy: MinimumDeliveryPolicy) => Promise<void>;
  onSaveWalletId: (walletId: string) => Promise<void>;
  onSyncAsaasStatus?: (order: MixedOrder) => Promise<AsaasOrderStatusResult | null>;
  onSaveFavoriteGrade: (grade: FavoriteGrade) => Promise<void>;
  onCreateProduct: (params: {
    name: string;
    sku: string;
    category: ProductCategory;
    subcategory?: string;
    unitType?: ProductUnitType;
    quantityPerPack?: number;
    packLabel?: string;
    specsSummary?: string;
    factoryPrice: number;
    stockBoxes: number;
    colorVariants?: ProductColorVariant[];
    gradeRaw: string;
    imageUrl: string;
    imageUrls?: string[];
  }) => Promise<void>;
  onUpdateProduct?: (
    productId: string,
    params: {
      name: string;
      sku: string;
      category: ProductCategory;
      subcategory?: string;
      unitType?: ProductUnitType;
      quantityPerPack?: number;
      packLabel?: string;
      specsSummary?: string;
      factoryPrice: number;
      stockBoxes: number;
      colorVariants?: ProductColorVariant[];
      gradeRaw: string;
      imageUrl: string;
      imageUrls?: string[];
      isSoldOutToday?: boolean;
    }
  ) => Promise<void>;
  onUpdateStock: (
    productId: string,
    stockBoxes: number,
    isSoldOutToday: boolean,
    colorVariants?: ProductColorVariant[]
  ) => Promise<void>;
  onDeleteProduct?: (productId: string) => Promise<void>;
  onConfirmConference: (
    subOrder: SubOrder,
    decisions: Record<string, 'available' | 'unavailable'>
  ) => Promise<void>;
  onDispatchSubOrder: (
    subOrder: SubOrder,
    receiptNote: string,
    receiptUrl?: string,
    carrierDeadlineDays?: number
  ) => Promise<boolean | void>;
  onExtendCarrierDeadline?: (
    order: MixedOrder | undefined,
    sub: SubOrder
  ) => Promise<void>;
  onUpdatePayment: (
    paymentId: string,
    updates: { method?: PaymentMethod; status?: PaymentStatus }
  ) => Promise<void>;
  onCancelOrder?: (
    orderId: string,
    reason: 'factory_cancelled'
  ) => Promise<CancelOrderResult>;
  onUnlinkConnection?: (connection: FactoryConnection) => Promise<void>;
  onDeleteOwnStorefront?: (confirmText: string) => Promise<void>;
  onOpenBilling: () => void;
  onOpenHelp?: (ctx: HelpCenterContext) => void;
  hasMoreOrders?: boolean;
  loadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => void;
}

type FactoryTab = 'catalog' | 'resellers' | 'conference' | 'dispatch' | 'finance' | 'policy';

export const ManufacturerPanel: React.FC<ManufacturerPanelProps> = ({
  profile,
  products,
  subOrders,
  orders = [],
  payments,
  connections = [],
  directoryUsers = [],
  contacts = [],
  receivedReviews = [],
  onRespondResellerRequest,
  onSavePolicy,
  onSaveWalletId,
  onSyncAsaasStatus,
  onSaveFavoriteGrade,
  onCreateProduct,
  onUpdateProduct,
  onUpdateStock,
  onDeleteProduct,
  onConfirmConference,
  onDispatchSubOrder,
  onExtendCarrierDeadline,
  onUpdatePayment,
  onCancelOrder,
  onUnlinkConnection,
  onDeleteOwnStorefront,
  onOpenBilling,
  onOpenHelp,
  hasMoreOrders = false,
  loadingMoreOrders = false,
  onLoadMoreOrders,
}) => {
  const [activeTab, setActiveTab] = useState<FactoryTab>('catalog');
  const [feedback, setFeedback] = useState('');
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [respondingConnId, setRespondingConnId] = useState<string | null>(null);
  const [confirmUnlinkConnId, setConfirmUnlinkConnId] = useState<string | null>(null);
  const [unlinkingConnId, setUnlinkingConnId] = useState<string | null>(null);
  const [syncingPayId, setSyncingPayId] = useState<string | null>(null);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [cancelLoadingId, setCancelLoadingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useSystemBackHandler(
    activeTab !== 'catalog',
    () => setActiveTab('catalog'),
    BACK_PRIORITY.PANEL_SUBTAB,
    activeTab
  );
  useSystemBackHandler(
    Boolean(confirmCancelOrderId),
    () => setConfirmCancelOrderId(null),
    BACK_PRIORITY.DRAWER
  );

  const [fetchedResellers, setFetchedResellers] = useState<
    Record<
      string,
      {
        displayName: string;
        storefrontName: string;
        avatarUrl?: string;
        virtualLine?: string;
      }
    >
  >({});
  const fetchedResellerIdsRef = useRef<Set<string>>(new Set());

  const factoryConnections = useMemo(
    () => connections.filter((c) => c.factoryId === profile.uid),
    [connections, profile.uid]
  );

  useEffect(() => {
    const missingIds = Array.from(
      new Set(
        factoryConnections
          .map((c) => c.resellerId)
          .filter(
            (uid) =>
              Boolean(uid) &&
              !fetchedResellerIdsRef.current.has(uid) &&
              !directoryUsers.some((u) => u.uid === uid && Boolean(u.displayName?.trim()))
          )
      )
    );
    if (missingIds.length === 0) return;

    let cancelled = false;
    missingIds.forEach((uid) => fetchedResellerIdsRef.current.add(uid));

    void Promise.all(
      missingIds.map(async (uid) => {
        const info = await fetchPublicUserStorefront(uid);
        return info ? { uid, info } : null;
      })
    ).then((results) => {
      if (cancelled) return;
      const updates: Record<
        string,
        {
          displayName: string;
          storefrontName: string;
          avatarUrl?: string;
          virtualLine?: string;
        }
      > = {};
      results.forEach((item) => {
        if (!item) return;
        updates[item.uid] = {
          displayName: item.info.displayName,
          storefrontName: item.info.storefrontName,
          avatarUrl: item.info.avatarUrl,
          virtualLine: item.info.virtualLine,
        };
      });
      if (Object.keys(updates).length > 0) {
        setFetchedResellers((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [factoryConnections, directoryUsers]);

  const resolveResellerIdentity = (conn: FactoryConnection) => {
    const cleanNonGeneric = (value?: string | null): string => {
      const trimmed = (value || '').trim();
      if (!trimmed) return '';
      const lower = trimmed.toLowerCase();
      if (
        lower === 'vendedor chatfi' ||
        lower === 'usuário chatfi' ||
        lower === 'usuario chatfi' ||
        lower === 'vendedor'
      ) {
        return '';
      }
      return trimmed;
    };

    const dirUser = directoryUsers.find((u) => u.uid === conn.resellerId);
    const contactMatch = contacts.find((c) => c.matchedUid === conn.resellerId);
    const fetched = fetchedResellers[conn.resellerId];

    const personName =
      cleanNonGeneric(dirUser?.displayName) ||
      cleanNonGeneric(fetched?.displayName) ||
      cleanNonGeneric(contactMatch?.name) ||
      cleanNonGeneric(conn.resellerName);

    const storefrontName =
      cleanNonGeneric(dirUser?.storefrontName) ||
      cleanNonGeneric(fetched?.storefrontName) ||
      cleanNonGeneric(contactMatch?.storefrontName) ||
      cleanNonGeneric(conn.resellerStorefrontName);

    const contactAlias =
      cleanNonGeneric(contactMatch?.name) &&
      cleanNonGeneric(contactMatch?.name).toLowerCase() !== personName.toLowerCase()
        ? cleanNonGeneric(contactMatch?.name)
        : '';

    const primaryName =
      personName ||
      storefrontName ||
      `Vendedor #${conn.resellerId.slice(0, 6).toUpperCase()}`;

    const secondaryStorefront =
      storefrontName && storefrontName.toLowerCase() !== primaryName.toLowerCase()
        ? storefrontName
        : '';

    const contactIdentifier =
      (contactMatch?.phone || '').trim() ||
      (dirUser?.virtualLine || fetched?.virtualLine || '').trim();

    const avatarUrl = dirUser?.avatarUrl || fetched?.avatarUrl;
    const avatarBg = dirUser?.avatarColor || contactMatch?.avatarBg || '#0E7A34';
    const initials =
      dirUser?.initials ||
      primaryName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') ||
      'VC';

    return {
      primaryName,
      personName,
      secondaryStorefront,
      contactAlias,
      contactIdentifier,
      avatarUrl,
      avatarBg,
      initials,
    };
  };

  const pendingResellers = useMemo(
    () => factoryConnections.filter((c) => c.approvalStatus === 'pending'),
    [factoryConnections]
  );
  const approvedResellers = useMemo(
    () => factoryConnections.filter((c) => c.approvalStatus === 'approved'),
    [factoryConnections]
  );
  const rejectedResellers = useMemo(
    () => factoryConnections.filter((c) => c.approvalStatus === 'rejected'),
    [factoryConnections]
  );

  const handleResellerDecision = async (
    conn: FactoryConnection,
    decision: 'approved' | 'rejected'
  ) => {
    if (!onRespondResellerRequest) return;
    setRespondingConnId(conn.id);
    setFeedback('');
    try {
      await onRespondResellerRequest(conn, decision);
      const label = resolveResellerIdentity(conn).primaryName;
      setFeedback(
        decision === 'approved'
          ? `Vendedor "${label}" aprovado! Os produtos da sua fábrica já estão liberados para a vitrine dele.`
          : `Autorização de "${label}" recusada/revogada. Os produtos foram removidos da vitrine dele.`
      );
    } finally {
      setRespondingConnId(null);
    }
  };
  const hasActiveOrderCountdown = useMemo(
    () =>
      orders.some(
        (o) =>
          o.factoryIds.includes(profile.uid) &&
          o.status !== 'cancelled' &&
          o.status !== 'completed' &&
          o.asaasChargeStatus !== 'RECEIVED' &&
          o.asaasChargeStatus !== 'CONFIRMED'
      ),
    [orders, profile.uid]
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

  // F01 Policy state (optional wholesale minimum)
  const [factoryName, setFactoryName] = useState(profile.factoryName || profile.name);
  const [useWholesaleMinimum, setUseWholesaleMinimum] = useState<boolean>(() =>
    hasExplicitWholesalePolicy(profile.factoryPolicy)
  );
  const [policyType, setPolicyType] = useState<MinimumDeliveryPolicy['type']>(
    profile.factoryPolicy.type || 'pieces'
  );
  const [policyValue, setPolicyValue] = useState(String(Math.max(1, profile.factoryPolicy.value || 1)));
  const [allowPickup, setAllowPickup] = useState(Boolean(profile.factoryPolicy.allowCounterPickup));

  useEffect(() => {
    setFactoryName(profile.factoryName || profile.name);
  }, [profile.factoryName, profile.name]);

  // Progressive Dynamic Ad Form state (no footwear lock-in!)
  const [prodName, setProdName] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodCategory, setProdCategory] = useState<ProductCategory | ''>('');
  const [prodSubcategory, setProdSubcategory] = useState<string>('');
  const [prodAudience, setProdAudience] = useState<string>('');
  const [sellAsPack, setSellAsPack] = useState<boolean>(false);
  const [prodUnitType, setProdUnitType] = useState<ProductUnitType>('unidade');
  const [prodQtyPerPack, setProdQtyPerPack] = useState<string>('1');
  const [priceEntryMode, setPriceEntryMode] = useState<'pack' | 'unit'>('pack');
  const [prodPrice, setProdPrice] = useState('');
  const [prodStock, setProdStock] = useState('1');
  const [prodColors, setProdColors] = useState<ProductColorVariant[]>([]);
  const [newColorName, setNewColorName] = useState('');
  const [newColorHex, setNewColorHex] = useState('#111827');
  const [newColorStock, setNewColorStock] = useState('1');
  const [prodGradeRaw, setProdGradeRaw] = useState('Único:1');
  const [specValues, setSpecValues] = useState<Record<string, string>>({});
  const [prodImageUrls, setProdImageUrls] = useState<string[]>([]);
  const [prodImageNames, setProdImageNames] = useState<string[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [loadingEditPhotos, setLoadingEditPhotos] = useState(false);
  const [previewProduct, setPreviewProduct] = useState<Product | null>(null);
  const [previewImages, setPreviewImages] = useState<string[]>([]);
  const [previewPhotoIdx, setPreviewPhotoIdx] = useState(0);
  const [loadingPreviewPhotos, setLoadingPreviewPhotos] = useState(false);
  const [moderationWarning, setModerationWarning] = useState('');
  const [customGradeText, setCustomGradeText] = useState('');
  const [favLabel, setFavLabel] = useState('');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pricingSimMethod, setPricingSimMethod] = useState<SplitPaymentMethod>('pix');
  const [pricingSimInstallments, setPricingSimInstallments] = useState(1);

  const productPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const productFormRef = useRef<HTMLFormElement | null>(null);
  const editGalleryRequestRef = useRef<string | null>(null);

  const currentCatDef = useMemo(
    () => (prodCategory ? getCategoryDefinition(prodCategory) : null),
    [prodCategory]
  );
  const isSingleAsset = currentCatDef?.behavior === 'single_asset';
  const usesFootwearSizes = useMemo(
    () =>
      Boolean(prodCategory) &&
      categoryUsesFootwearSizes(prodCategory, prodSubcategory),
    [prodCategory, prodSubcategory]
  );
  const usesApparelSizes = useMemo(
    () => Boolean(prodCategory) && categoryUsesApparelSizes(prodCategory),
    [prodCategory]
  );
  const showAudienceSelector = useMemo(
    () =>
      Boolean(currentCatDef?.audienceOptions?.length) &&
      !(
        currentCatDef?.behavior === 'footwear_box' &&
        Boolean(prodSubcategory && currentCatDef.nonSizedSubcategories?.includes(prodSubcategory))
      ),
    [currentCatDef, prodSubcategory]
  );

  const effectiveQtyPerPack = useMemo(() => {
    if (!currentCatDef || isSingleAsset || !sellAsPack) return 1;
    const n = Number.parseInt(prodQtyPerPack, 10);
    return Number.isFinite(n) && n >= 1 ? Math.min(10000, n) : 1;
  }, [currentCatDef, isSingleAsset, sellAsPack, prodQtyPerPack]);

  const isBabySubcategory = prodSubcategory.toLowerCase().includes('baby');
  const isBabySelection = prodAudience === 'Baby' || isBabySubcategory;
  const isInfantilSelection = !isBabySelection && (prodAudience === 'Infantil' || prodSubcategory === 'Infantil');

  const sizePalette = useMemo<string[]>(() => {
    if (usesFootwearSizes) {
      if (isBabySelection) {
        return ['13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26'];
      }
      if (prodAudience === 'Infantil') {
        return ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33'];
      }
      if (prodAudience === 'Juvenil') {
        return ['28', '29', '30', '31', '32', '33', '34', '35', '36'];
      }
      return ['34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44'];
    }
    if (usesApparelSizes) {
      if (isBabySelection) {
        return ['RN', 'P (0-3m)', 'M (3-6m)', 'G (6-9m)', 'GG (9-12m)', '1 ano', '2 anos', '3 anos'];
      }
      if (isInfantilSelection) {
        return ['RN', '1 ano', '2 anos', '4 anos', '6 anos', '8 anos', '10 anos', '12 anos', '14 anos'];
      }
      return ['PP', 'P', 'M', 'G', 'GG', 'XG', 'G1', 'G2'];
    }
    return [];
  }, [usesFootwearSizes, usesApparelSizes, prodAudience, isBabySelection, isInfantilSelection]);

  const gradeCountMap = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const item of parseGradeString(prodGradeRaw)) {
      if (item.size.toLowerCase() === 'único' || item.size.toLowerCase() === 'unico') continue;
      map[item.size] = (map[item.size] || 0) + item.pairs;
    }
    return map;
  }, [prodGradeRaw]);

  const updateSizeChipQty = (size: string, delta: number) => {
    setCustomGradeText('');
    const nextMap: Record<string, number> = { ...gradeCountMap };
    const nextVal = Math.max(0, (nextMap[size] || 0) + delta);
    if (nextVal === 0) {
      delete nextMap[size];
    } else {
      nextMap[size] = nextVal;
    }
    const orderedKeys = [
      ...sizePalette.filter((s) => (nextMap[s] || 0) > 0),
      ...Object.keys(nextMap).filter((k) => !sizePalette.includes(k) && (nextMap[k] || 0) > 0),
    ];
    if (orderedKeys.length === 0) {
      setProdGradeRaw('Único:1');
      if (sellAsPack) setProdQtyPerPack('1');
      return;
    }
    const raw = orderedKeys.map((k) => `${k}:${nextMap[k]}`).join(', ');
    const sum = orderedKeys.reduce((acc, k) => acc + nextMap[k], 0);
    setProdGradeRaw(raw);
    if (sellAsPack) {
      setProdQtyPerPack(String(Math.max(1, sum)));
    }
  };

  const applySizedPreset = (raw: string, asPack: boolean, unit: ProductUnitType) => {
    const sum = getTotalPairsFromGrade(raw);
    setCustomGradeText('');
    setSellAsPack(asPack);
    setProdUnitType(unit);
    setProdGradeRaw(raw);
    setProdQtyPerPack(String(asPack ? Math.max(1, sum) : 1));
    if (!asPack) setPriceEntryMode('pack');
  };

  const handleApplyCustomGrade = () => {
    setModerationWarning('');
    const trimmed = customGradeText.trim();
    if (!trimmed) {
      setModerationWarning('Digite sua grade antes de aplicar (ex: 20/21-2, 22/23-5 24/25-5).');
      return;
    }
    const parsed = parseGradeString(trimmed);
    const canonical = formatCanonicalGradeString(parsed);
    const total = parsed.reduce((sum, item) => sum + item.pairs, 0);
    if (parsed.length === 0 || total <= 0 || !canonical) {
      setModerationWarning(
        'Formato de grade inválido. Use numeração e quantidade, ex: 20/21-2, 22/23-5 24/25-5.'
      );
      return;
    }
    if (canonical.length > 200) {
      setModerationWarning(
        'A grade digitada ultrapassou o limite máximo de 200 caracteres. Reduza a quantidade de itens.'
      );
      return;
    }
    applySizedPreset(canonical, total > 1, usesFootwearSizes ? 'par' : 'unidade');
    const unitLabel = usesFootwearSizes
      ? total === 1
        ? 'par'
        : 'pares'
      : total === 1
        ? 'peça'
        : 'peças';
    setFeedback(`Grade personalizada aplicada (${total} ${unitLabel}).`);
  };

  const handleCategoryChange = (nextCategory: ProductCategory) => {
    const def = getCategoryDefinition(nextCategory);
    const firstSub = def.subcategories[0] ?? '';
    const isFootwear = categoryUsesFootwearSizes(nextCategory, firstSub);
    const isApparel = categoryUsesApparelSizes(nextCategory);

    setProdCategory(nextCategory);
    setProdSubcategory(firstSub);
    setProdAudience(def.audienceOptions?.[0] ?? '');
    setSpecValues({});
    setCustomGradeText('');
    setModerationWarning('');
    setPriceEntryMode('pack');

    if (def.behavior === 'single_asset') {
      setSellAsPack(false);
      setProdUnitType('unidade');
      setProdQtyPerPack('1');
      setProdGradeRaw('Único:1');
      setProdStock('1');
    } else if (isFootwear) {
      setSellAsPack(true);
      setProdUnitType('par');
      setProdQtyPerPack('12');
      setProdGradeRaw('34:1, 35:2, 36:3, 37:3, 38:2, 39:1');
      setProdStock('10');
    } else if (isApparel) {
      setSellAsPack(true);
      setProdUnitType('unidade');
      setProdQtyPerPack('6');
      setProdGradeRaw('P:1, M:2, G:2, GG:1');
      setProdStock('10');
    } else {
      // General categories default cleanly to single unit (no box/lot!)
      setSellAsPack(false);
      setProdUnitType('unidade');
      setProdQtyPerPack('1');
      setProdGradeRaw('Único:1');
      setProdStock('1');
    }
  };

  const handleSubcategoryChange = (nextSub: string) => {
    setProdSubcategory(nextSub);
    setCustomGradeText('');
    if (!prodCategory) return;
    const def = getCategoryDefinition(prodCategory);
    const nextIsBaby = nextSub.toLowerCase().includes('baby');
    if (def.behavior === 'footwear_box' && def.nonSizedSubcategories?.includes(nextSub)) {
      setProdAudience('');
      setSellAsPack(false);
      setProdUnitType('unidade');
      setProdQtyPerPack('1');
      setProdGradeRaw('Único:1');
    } else if (def.behavior === 'footwear_box' && !usesFootwearSizes) {
      setProdAudience(nextIsBaby ? 'Baby' : def.audienceOptions?.[0] ?? 'Adulto');
      setProdUnitType('par');
    }
    if (nextIsBaby && def.audienceOptions?.includes('Baby')) {
      setProdAudience('Baby');
      if (def.behavior === 'footwear_box' && sellAsPack) {
        setProdGradeRaw('14:2, 15:2, 16:2, 17:2, 18:2, 19:2');
        setProdQtyPerPack('12');
      } else if (def.behavior === 'apparel_flexible' && sellAsPack) {
        setProdGradeRaw('RN:1, P (0-3m):2, M (3-6m):2, G (6-9m):2, GG (9-12m):1');
        setProdQtyPerPack('8');
      }
      return;
    }
    if (def.behavior === 'apparel_flexible' && nextSub === 'Infantil') {
      setProdAudience('Infantil');
      if (sellAsPack) {
        setProdGradeRaw('2 anos:1, 4 anos:1, 6 anos:2, 8 anos:1, 10 anos:1');
        setProdQtyPerPack('6');
      }
    }
  };

  const handleAudienceChange = (nextAudience: string) => {
    setProdAudience(nextAudience);
    setCustomGradeText('');
    if (usesFootwearSizes && sellAsPack) {
      if (nextAudience === 'Baby') {
        setProdGradeRaw('14:2, 15:2, 16:2, 17:2, 18:2, 19:2');
        setProdQtyPerPack('12');
      } else if (nextAudience === 'Infantil') {
        setProdGradeRaw('20:1, 22:2, 24:2, 26:2, 27:1');
        setProdQtyPerPack('8');
      } else if (nextAudience === 'Juvenil') {
        setProdGradeRaw('28:1, 30:2, 32:2, 34:2, 35:1');
        setProdQtyPerPack('8');
      } else {
        setProdGradeRaw('34:1, 35:2, 36:3, 37:3, 38:2, 39:1');
        setProdQtyPerPack('12');
      }
    } else if (usesApparelSizes && sellAsPack) {
      if (nextAudience === 'Baby') {
        setProdGradeRaw('RN:1, P (0-3m):2, M (3-6m):2, G (6-9m):2, GG (9-12m):1');
        setProdQtyPerPack('8');
      } else if (nextAudience === 'Infantil') {
        setProdGradeRaw('2 anos:1, 4 anos:1, 6 anos:2, 8 anos:1, 10 anos:1');
        setProdQtyPerPack('6');
      } else {
        setProdGradeRaw('P:1, M:2, G:2, GG:1');
        setProdQtyPerPack('6');
      }
    }
  };

  const applyPackPreset = (qty: number, customGrade?: string, customUnit?: ProductUnitType) => {
    const safeQty = Math.max(1, Math.round(qty));
    setSellAsPack(safeQty > 1);
    setProdQtyPerPack(String(safeQty));
    if (customUnit) setProdUnitType(customUnit);
    if (customGrade) {
      setProdGradeRaw(customGrade);
      return;
    }
    if (safeQty === 1) {
      setProdGradeRaw('Único:1');
      if (prodUnitType === 'kit') setProdUnitType('unidade');
    } else {
      setProdGradeRaw(`Único:${safeQty}`);
    }
  };

  // F04 Conference item availability drafts keyed by subOrderId -> itemId
  const [confDecisions, setConfDecisions] = useState<
    Record<string, Record<string, 'available' | 'unavailable'>>
  >({});

  // F05 Dispatch receipt drafts keyed by subOrderId
  const [receiptNotes, setReceiptNotes] = useState<Record<string, string>>({});
  const [receiptImages, setReceiptImages] = useState<Record<string, string>>({});
  const [receiptErrorsBySub, setReceiptErrorsBySub] = useState<Record<string, string>>({});
  const [compressingReceiptSubId, setCompressingReceiptSubId] = useState<string | null>(null);
  const [dispatchingSubId, setDispatchingSubId] = useState<string | null>(null);
  const [zoomReceiptUrl, setZoomReceiptUrl] = useState<string | null>(null);
  const [brokenReceiptUrls, setBrokenReceiptUrls] = useState<Record<string, boolean>>({});
  const [dispatchDeadlineDays, setDispatchDeadlineDays] = useState<Record<string, string>>({});
  const [extendingSubId, setExtendingSubId] = useState<string | null>(null);

  const myProducts = useMemo(
    () => products.filter((p) => p.factoryId === profile.uid),
    [products, profile.uid]
  );

  const editingProduct = useMemo(
    () => (editingProductId ? myProducts.find((p) => p.id === editingProductId) ?? null : null),
    [editingProductId, myProducts]
  );

  const startEditingProduct = (product: Product) => {
    const normalizedCat = normalizeProductCategory(product.category);
    const catDef = getCategoryDefinition(normalizedCat);
    const subCat =
      inferProductSubcategory(product.category, product.subcategory) ||
      catDef.subcategories[0] ||
      '';
    const unitType = resolveProductUnitType(product);
    const qty = resolveProductQuantityPerPack(product);
    const single = catDef.behavior === 'single_asset';

    const parsedSpecs: Record<string, string> = {};
    let extractedAudience = '';
    if (product.specsSummary) {
      for (const entry of parseSpecsSummaryEntries(product.specsSummary)) {
        const lowerLabel = entry.label.toLowerCase();
        if (lowerLabel === 'público' || lowerLabel === 'publico') {
          extractedAudience = entry.value;
          continue;
        }
        const matchedField = catDef.specFields?.find(
          (f) => f.label.trim().toLowerCase() === lowerLabel
        );
        if (matchedField && entry.value) {
          parsedSpecs[matchedField.key] = entry.value;
        }
      }
    }

    setEditingProductId(product.id);
    setProdName(product.name);
    setProdSku(product.sku || '');
    setProdCategory(normalizedCat);
    setProdSubcategory(subCat);
    setProdAudience(
      extractedAudience ||
        (catDef.audienceOptions &&
        !catDef.nonSizedSubcategories?.includes(subCat)
          ? catDef.audienceOptions[0]
          : '')
    );
    setSellAsPack(!single && qty > 1);
    setProdUnitType(unitType);
    setProdQtyPerPack(String(qty));
    setPriceEntryMode('pack');
    setProdPrice(String(product.factoryPrice));
    setProdStock(String(product.stockBoxes));
    setProdColors(
      Array.isArray(product.colorVariants)
        ? product.colorVariants.map((c) => ({ ...c }))
        : []
    );
    setNewColorName('');
    setNewColorHex('#111827');
    setNewColorStock('1');
    setProdGradeRaw(product.gradeRaw || (qty === 1 ? 'Único:1' : catDef.defaultGradeRaw));
    setSpecValues(parsedSpecs);
    const existingImgs = resolveProductImages(product);
    const expectedTotalPhotos = resolveProductPhotoCount(product);
    editGalleryRequestRef.current = product.id;
    setProdImageUrls(existingImgs);
    setProdImageNames(existingImgs.map((_, idx) => `Foto ${idx + 1} atual`));
    setCustomGradeText('');
    setModerationWarning('');
    setFeedback('');

    if (expectedTotalPhotos > existingImgs.length) {
      setLoadingEditPhotos(true);
      void fetchProductGalleryPhotos(product.id, expectedTotalPhotos - existingImgs.length)
        .then((extraUrls) => {
          if (editGalleryRequestRef.current !== product.id) return;
          if (extraUrls.length > 0) {
            setProdImageUrls((prev) => {
              const merged = [...prev];
              for (const url of extraUrls) {
                if (!merged.includes(url) && merged.length < MAX_PRODUCT_IMAGES) {
                  merged.push(url);
                }
              }
              return merged;
            });
            setProdImageNames((prev) => {
              const next = [...prev];
              while (next.length < Math.min(MAX_PRODUCT_IMAGES, existingImgs.length + extraUrls.length)) {
                next.push(`Foto ${next.length + 1} atual`);
              }
              return next;
            });
          }
        })
        .finally(() => {
          if (editGalleryRequestRef.current === product.id) {
            setLoadingEditPhotos(false);
          }
        });
    } else {
      setLoadingEditPhotos(false);
    }

    window.setTimeout(() => {
      productFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const cancelEditingProduct = () => {
    editGalleryRequestRef.current = null;
    setLoadingEditPhotos(false);
    setEditingProductId(null);
    setProdName('');
    setProdSku('');
    setProdCategory('');
    setProdSubcategory('');
    setProdAudience('');
    setSellAsPack(false);
    setProdUnitType('unidade');
    setProdQtyPerPack('1');
    setPriceEntryMode('pack');
    setProdPrice('');
    setProdStock('1');
    setProdColors([]);
    setNewColorName('');
    setNewColorHex('#111827');
    setNewColorStock('1');
    setProdGradeRaw('Único:1');
    setSpecValues({});
    setProdImageUrls([]);
    setProdImageNames([]);
    setCustomGradeText('');
    setModerationWarning('');
  };

  const togglePresetColor = (preset: { name: string; hex: string }) => {
    const key = normalizeColorKey(preset.name);
    setProdColors((prev) => {
      const exists = prev.some((c) => normalizeColorKey(c.name) === key);
      if (exists) {
        return prev.filter((c) => normalizeColorKey(c.name) !== key);
      }
      if (prev.length >= MAX_PRODUCT_COLOR_VARIANTS) return prev;
      const defaultPhotoIndex = prev.length < prodImageUrls.length ? prev.length : undefined;
      return [
        ...prev,
        {
          name: preset.name,
          hex: preset.hex,
          stockBoxes: 1,
          ...(defaultPhotoIndex !== undefined ? { photoIndex: defaultPhotoIndex } : {}),
        },
      ];
    });
  };

  const handleAddCustomColor = () => {
    const cleanedName = newColorName.trim().slice(0, 40);
    if (!cleanedName) return;
    const key = normalizeColorKey(cleanedName);
    const parsedQty = Number.parseInt(newColorStock, 10);
    const safeQty = Number.isFinite(parsedQty) ? Math.min(100000, Math.max(0, parsedQty)) : 1;
    const resolvedHex = /^#[0-9a-fA-F]{6}$/.test(newColorHex)
      ? newColorHex
      : inferPresetColorHex(cleanedName);

    setProdColors((prev) => {
      const existingIdx = prev.findIndex((c) => normalizeColorKey(c.name) === key);
      if (existingIdx >= 0) {
        return prev.map((c, idx) =>
          idx === existingIdx
            ? { ...c, name: cleanedName, hex: resolvedHex, stockBoxes: safeQty }
            : c
        );
      }
      if (prev.length >= MAX_PRODUCT_COLOR_VARIANTS) return prev;
      const defaultPhotoIndex = prev.length < prodImageUrls.length ? prev.length : undefined;
      return [
        ...prev,
        {
          name: cleanedName,
          hex: resolvedHex,
          stockBoxes: safeQty,
          ...(defaultPhotoIndex !== undefined ? { photoIndex: defaultPhotoIndex } : {}),
        },
      ];
    });
    setNewColorName('');
    setNewColorStock('1');
  };

  const updateDraftColorStock = (colorKey: string, nextVal: number) => {
    const clamped = Math.min(100000, Math.max(0, Math.round(nextVal)));
    setProdColors((prev) =>
      prev.map((c) =>
        normalizeColorKey(c.name) === colorKey ? { ...c, stockBoxes: clamped } : c
      )
    );
  };

  const updateDraftColorPhoto = (colorKey: string, photoIdx: number) => {
    setProdColors((prev) =>
      prev.map((c) =>
        normalizeColorKey(c.name) === colorKey ? { ...c, photoIndex: photoIdx } : c
      )
    );
  };

  const removeDraftColor = (colorKey: string) => {
    setProdColors((prev) => prev.filter((c) => normalizeColorKey(c.name) !== colorKey));
  };

  const totalDraftColorStock = useMemo(
    () => sumColorVariantsStock(prodColors),
    [prodColors]
  );

  const mySubOrders = useMemo(
    () => subOrders.filter((s) => s.factoryId === profile.uid),
    [subOrders, profile.uid]
  );

  const pendingConference = useMemo(
    () =>
      mySubOrders.filter((s) => {
        const parent = orders.find((o) => o.id === s.parentOrderId);
        if (parent?.status === 'cancelled') return false;
        return s.status === 'pending_inquiry' || s.status === 'checking_stock';
      }),
    [mySubOrders, orders]
  );

  const dispatchQueue = useMemo(
    () =>
      mySubOrders.filter((s) => {
        const parent = orders.find((o) => o.id === s.parentOrderId);
        if (parent?.status === 'cancelled') return false;
        return (
          s.status === 'confirmed' ||
          s.status === 'partial_confirmed' ||
          s.status === 'logistics_sent' ||
          s.status === 'dispatched'
        );
      }),
    [mySubOrders, orders]
  );

  const myPayments = useMemo(
    () =>
      payments.filter(
        (p) => p.ownerId === profile.uid && p.layer === 'factory_reseller'
      ),
    [payments, profile.uid]
  );

  const totalToReceive = myPayments
    .filter((p) => p.status !== 'Quitado' && p.status !== 'Cancelado')
    .reduce((acc, p) => acc + p.amount, 0);
  const totalReceived = myPayments
    .filter((p) => p.status === 'Quitado')
    .reduce((acc, p) => acc + p.amount, 0);

  const planCycle = evaluateSubscriptionCycle({
    rawStatus: profile.rawSubscriptionStatus ?? profile.subscriptionStatus,
    subscriptionEndsAt: profile.subscriptionEndsAt,
    trialEndsAt: profile.trialEndsAt,
  });
  const isPaused = planCycle.effectiveStatus === 'expired';

  const parsedInputPrice = useMemo(() => {
    const val = Number.parseFloat(prodPrice.replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? val : 0;
  }, [prodPrice]);

  // Total factory price of the box/pack (or single unit)
  const parsedDraftTotalFactoryPrice = useMemo(() => {
    if (parsedInputPrice <= 0) return 0;
    if (isSingleAsset || effectiveQtyPerPack <= 1 || priceEntryMode === 'pack') {
      return Number(parsedInputPrice.toFixed(2));
    }
    return Number((parsedInputPrice * effectiveQtyPerPack).toFixed(2));
  }, [parsedInputPrice, isSingleAsset, effectiveQtyPerPack, priceEntryMode]);

  const draftFactoryUnitPrice = useMemo(
    () => computeUnitPriceFromTotal(parsedDraftTotalFactoryPrice, effectiveQtyPerPack),
    [parsedDraftTotalFactoryPrice, effectiveQtyPerPack]
  );

  // Estimated storefront price with default reseller margin + unit price preview
  const estimatedPublicPackPrice = useMemo(() => {
    if (parsedDraftTotalFactoryPrice <= 0 || !currentCatDef) return 0;
    return computeResellerPrice(parsedDraftTotalFactoryPrice, currentCatDef.defaultMargin);
  }, [parsedDraftTotalFactoryPrice, currentCatDef]);

  const estimatedPublicUnitPrice = useMemo(
    () => computeUnitPriceFromTotal(estimatedPublicPackPrice, effectiveQtyPerPack),
    [estimatedPublicPackPrice, effectiveQtyPerPack]
  );

  const draftSplitPreview = useMemo(
    () =>
      calculateOrderSplit({
        orderTotal: parsedDraftTotalFactoryPrice,
        factoryCostTotal: parsedDraftTotalFactoryPrice,
        paymentMethod: pricingSimMethod,
        installments: pricingSimInstallments,
        isDirectManufacturerSale: true,
      }),
    [parsedDraftTotalFactoryPrice, pricingSimMethod, pricingSimInstallments]
  );

  const handleProductPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    const remainingSlots = MAX_PRODUCT_IMAGES - prodImageUrls.length;
    if (remainingSlots <= 0) {
      setModerationWarning(`Você já adicionou o limite de ${MAX_PRODUCT_IMAGES} imagens neste anúncio.`);
      return;
    }

    setModerationWarning('');
    setUploadingPhotos(true);
    const filesToProcess = fileList.slice(0, remainingSlots);
    const skippedCount = fileList.length - filesToProcess.length;

    const addedUrls: string[] = [];
    const addedNames: string[] = [];
    let blockedReason = '';

    try {
      for (const file of filesToProcess) {
        const modCheck = runImageModerationFilter(file.name);
        if (!modCheck.approved) {
          blockedReason = modCheck.reason || 'Imagem bloqueada pelo filtro de moderação.';
          continue;
        }
        const compressed = await compressImageFileToMaxBytes(file, 175000);
        if (compressed) {
          addedUrls.push(compressed);
          addedNames.push(file.name);
        }
      }

      if (addedUrls.length > 0) {
        setProdImageUrls((prev) => [...prev, ...addedUrls].slice(0, MAX_PRODUCT_IMAGES));
        setProdImageNames((prev) => [...prev, ...addedNames].slice(0, MAX_PRODUCT_IMAGES));
      }

      if (blockedReason) {
        setModerationWarning(blockedReason);
      } else if (skippedCount > 0) {
        setModerationWarning(
          `Máximo de ${MAX_PRODUCT_IMAGES} imagens por anúncio. Apenas as ${filesToProcess.length} primeiras selecionadas foram adicionadas.`
        );
      }
    } catch {
      setModerationWarning('Falha ao processar uma ou mais imagens escolhidas.');
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleRemoveProductPhoto = (index: number) => {
    setProdImageUrls((prev) => prev.filter((_, idx) => idx !== index));
    setProdImageNames((prev) => prev.filter((_, idx) => idx !== index));
    setProdColors((prev) =>
      prev.map((c) => {
        if (typeof c.photoIndex !== 'number') return c;
        if (c.photoIndex === index) {
          const nextCopy = { ...c };
          delete nextCopy.photoIndex;
          return nextCopy;
        }
        if (c.photoIndex > index) {
          return { ...c, photoIndex: c.photoIndex - 1 };
        }
        return c;
      })
    );
    setModerationWarning('');
  };

  const handleSetCoverPhoto = (index: number) => {
    if (index <= 0 || index >= prodImageUrls.length) return;
    setProdImageUrls((prev) => {
      const next = [...prev];
      const [chosen] = next.splice(index, 1);
      return [chosen, ...next];
    });
    setProdImageNames((prev) => {
      const next = [...prev];
      const [chosen] = next.splice(index, 1);
      return [chosen ?? 'Foto de capa', ...next];
    });
    setProdColors((prev) =>
      prev.map((c) => {
        if (typeof c.photoIndex !== 'number') return c;
        if (c.photoIndex === index) return { ...c, photoIndex: 0 };
        if (c.photoIndex < index) return { ...c, photoIndex: c.photoIndex + 1 };
        return c;
      })
    );
  };

  const handleAddFavoriteGrade = async () => {
    if (!currentCatDef || !prodGradeRaw.trim() || parseGradeString(prodGradeRaw).length === 0) return;
    const totalPairs = getTotalPairsFromGrade(prodGradeRaw);
    const label =
      favLabel.trim() || `${currentCatDef.shortLabel} (${totalPairs} un)`;
    await onSaveFavoriteGrade({
      id: `fav_${Date.now()}`,
      label,
      raw: prodGradeRaw.trim(),
    });
    setFavLabel('');
    setFeedback(`Grade favorita "${label}" salva na sua conta.`);
  };

  const handleSubmitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setModerationWarning('');
    setFeedback('');

    if (isPaused) {
      setModerationWarning(
        'Seu plano comercial expirou. Renove para publicar novos anúncios — seus anúncios e vitrine continuam preservados.'
      );
      onOpenBilling();
      return;
    }

    if (!prodCategory || !currentCatDef) {
      setModerationWarning('Escolha primeiro a categoria do anúncio.');
      return;
    }

    const titleMod = runImageModerationFilter(`${prodName} ${prodImageNames.join(' ')}`);
    if (!titleMod.approved) {
      setModerationWarning(titleMod.reason || 'Conteúdo retido pela moderação.');
      return;
    }
    if (loadingEditPhotos) {
      setModerationWarning('Aguarde o carregamento das fotos atuais do anúncio antes de salvar.');
      return;
    }
    if (prodImageUrls.length === 0) {
      setModerationWarning(
        `Envie pelo menos 1 foto real do item (você pode enviar até ${MAX_PRODUCT_IMAGES}) antes de publicar.`
      );
      return;
    }

    let resolvedCustomGrade: string | null = null;
    let resolvedCustomTotal: number | null = null;
    if (!isSingleAsset && (usesFootwearSizes || usesApparelSizes) && customGradeText.trim()) {
      const parsedCustom = parseGradeString(customGradeText.trim());
      const canonicalCustom = formatCanonicalGradeString(parsedCustom);
      const totalCustom = parsedCustom.reduce((sum, item) => sum + item.pairs, 0);
      if (parsedCustom.length === 0 || totalCustom <= 0 || !canonicalCustom) {
        setModerationWarning(
          'Formato da grade digitada inválido. Use numeração e quantidade, ex: 20/21-2, 22/23-5 24/25-5.'
        );
        return;
      }
      if (canonicalCustom.length > 200) {
        setModerationWarning(
          'A grade digitada ultrapassou o limite máximo de 200 caracteres. Reduza a quantidade de itens.'
        );
        return;
      }
      resolvedCustomGrade = canonicalCustom;
      resolvedCustomTotal = totalCustom;
    }

    const finalUnitType: ProductUnitType = isSingleAsset
      ? 'unidade'
      : usesFootwearSizes
        ? 'par'
        : sellAsPack || (resolvedCustomTotal ?? 0) > 1
          ? prodUnitType
          : 'unidade';
    const finalQtyPerPack =
      isSingleAsset
        ? 1
        : resolvedCustomTotal !== null
          ? resolvedCustomTotal
          : !sellAsPack
            ? 1
            : effectiveQtyPerPack;

    let finalGradeRaw = 'Único:1';
    if (!isSingleAsset) {
      if (usesFootwearSizes || usesApparelSizes) {
        const cleaned = resolvedCustomGrade ?? prodGradeRaw.trim();
        if (cleaned && parseGradeString(cleaned).length > 0) {
          finalGradeRaw = formatCanonicalGradeString(parseGradeString(cleaned)) || cleaned;
        } else {
          finalGradeRaw = `Único:${finalQtyPerPack}`;
        }
      } else {
        finalGradeRaw = `Único:${finalQtyPerPack}`;
      }
    }

    const parsedGrade = parseGradeString(finalGradeRaw);
    if (!isSingleAsset && (sellAsPack || resolvedCustomGrade) && (usesFootwearSizes || usesApparelSizes) && parsedGrade.length === 0) {
      setModerationWarning('Selecione ao menos um tamanho ou numeração com quantidade maior que zero.');
      return;
    }

    const priceNum = parsedDraftTotalFactoryPrice;
    const stockNum = Number.parseInt(prodStock, 10);
    if (Number.isNaN(priceNum) || priceNum <= 0) {
      setModerationWarning('Informe um preço válido maior que zero.');
      return;
    }

    const specParts: string[] = [];
    if (showAudienceSelector && prodAudience.trim()) {
      specParts.push(`Público: ${prodAudience.trim()}`);
    }
    if (currentCatDef.specFields) {
      for (const f of currentCatDef.specFields) {
        const v = (specValues[f.key] || '').trim();
        if (v) specParts.push(`${f.label}: ${v}`);
      }
    }
    const specsSummary = specParts.join(' · ').slice(0, 240);

    const packLabel =
      finalQtyPerPack <= 1
        ? finalUnitType === 'par'
          ? 'Par'
          : 'Unidade'
        : finalUnitType === 'par'
          ? finalQtyPerPack >= 10
            ? 'Caixa'
            : 'Grade'
          : finalUnitType === 'kit'
            ? 'Kit'
            : 'Grade';

    setSubmitting(true);
    try {
      const safeStockBoxes =
        prodColors.length > 0
          ? totalDraftColorStock
          : Math.max(0, Number.isNaN(stockNum) ? 0 : stockNum);
      if (editingProductId && onUpdateProduct) {
        await onUpdateProduct(editingProductId, {
          name: prodName.trim(),
          sku: prodSku.trim() || editingProduct?.sku || `REF-${Date.now().toString().slice(-4)}`,
          category: prodCategory,
          subcategory: prodSubcategory || '',
          unitType: finalUnitType,
          quantityPerPack: finalQtyPerPack,
          packLabel,
          specsSummary: specsSummary || '',
          factoryPrice: priceNum,
          stockBoxes: safeStockBoxes,
          colorVariants: prodColors,
          gradeRaw: finalGradeRaw,
          imageUrl: prodImageUrls[0],
          imageUrls: prodImageUrls,
          isSoldOutToday:
            safeStockBoxes <= 0
              ? true
              : safeStockBoxes > 0 && editingProduct?.stockBoxes === 0
                ? false
                : editingProduct?.isSoldOutToday,
        });
        cancelEditingProduct();
        setFeedback('Anúncio atualizado com sucesso!');
      } else {
        await onCreateProduct({
          name: prodName.trim(),
          sku: prodSku.trim() || `REF-${Date.now().toString().slice(-4)}`,
          category: prodCategory,
          subcategory: prodSubcategory || undefined,
          unitType: finalUnitType,
          quantityPerPack: finalQtyPerPack,
          packLabel,
          specsSummary: specsSummary || undefined,
          factoryPrice: priceNum,
          stockBoxes: safeStockBoxes,
          colorVariants: prodColors.length > 0 ? prodColors : undefined,
          gradeRaw: finalGradeRaw,
          imageUrl: prodImageUrls[0],
          imageUrls: prodImageUrls,
        });
        cancelEditingProduct();
        setFeedback('Anúncio publicado com sucesso!');
      }
    } catch (err) {
      setModerationWarning(
        formatUserFacingFirestoreError(
          err,
          'Não foi possível salvar o anúncio agora. Verifique sua conexão e tente novamente.'
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePolicySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (!useWholesaleMinimum) {
        await onSavePolicy(factoryName.trim() || profile.name, {
          type: 'pieces',
          value: 1,
          allowCounterPickup: false,
          label: '',
        });
        setFeedback('Configurações do anunciante atualizadas (sem mínimo de lote obrigatório).');
        return;
      }

      const numeric = Math.max(1, Number.parseFloat(policyValue.replace(',', '.')) || 1);
      const baseLabel =
        policyType === 'boxes'
          ? `Mínimo ${numeric} ${numeric === 1 ? 'caixa' : 'caixas'}`
          : policyType === 'pieces'
            ? `Mínimo ${numeric} ${numeric === 1 ? 'peça' : 'peças'}`
            : `Mínimo ${formatBRL(numeric)}`;
      const label = allowPickup ? `${baseLabel} · Retirada no local` : baseLabel;

      await onSavePolicy(factoryName.trim() || profile.name, {
        type: policyType,
        value: numeric,
        allowCounterPickup: allowPickup,
        label,
      });
      setFeedback('Regra de lote e nome do anunciante atualizados.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReceiptPhotoUpload = async (
    subOrderId: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      const msg = 'Selecione uma imagem válida (JPG, PNG ou WebP).';
      setReceiptErrorsBySub((prev) => ({ ...prev, [subOrderId]: msg }));
      setFeedback(msg);
      return;
    }
    setReceiptErrorsBySub((prev) => ({ ...prev, [subOrderId]: '' }));
    setCompressingReceiptSubId(subOrderId);
    try {
      const compressed = await compressImageFileToMaxBytes(file, 240_000);
      setReceiptImages((prev) => ({ ...prev, [subOrderId]: compressed }));
    } catch {
      const msg = 'Não foi possível preparar a foto do comprovante. Tente outra imagem.';
      setReceiptErrorsBySub((prev) => ({ ...prev, [subOrderId]: msg }));
      setFeedback(msg);
    } finally {
      setCompressingReceiptSubId((cur) => (cur === subOrderId ? null : cur));
    }
  };

  const namePlaceholder =
    currentCatDef?.namePlaceholder || 'Ex: Título claro do seu anúncio';

  const unitSuffix = formatUnitSuffix(isSingleAsset ? 'unidade' : prodUnitType);

  return (
    <div className="mx-auto w-full max-w-6xl overflow-x-hidden px-3.5 sm:px-4 py-4 sm:py-5 pb-safe-nav md:pb-8 space-y-5">
      {/* Top Commercial Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0D2B3E] text-white">
              <Factory className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900">
                  {profile.factoryName || profile.name}
                </h1>
                <StarRatingBadge
                  average={
                    profile.ratingCount
                      ? profile.ratingAverage
                      : receivedReviews.length > 0
                        ? receivedReviews.reduce((acc, r) => acc + r.stars, 0) /
                          receivedReviews.length
                        : 0
                  }
                  count={profile.ratingCount || receivedReviews.length}
                  variant="card"
                  showEmpty
                />
              </div>
              <p className="text-xs text-slate-500">
                Painel Anuncie
                {hasExplicitWholesalePolicy(profile.factoryPolicy)
                  ? ` · ${profile.factoryPolicy.label}`
                  : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenBilling}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              planCycle.isDueToday
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : planCycle.effectiveStatus === 'active'
                  ? 'border-emerald-200 bg-emerald-50 text-[#0E7A34]'
                  : planCycle.effectiveStatus === 'trial'
                    ? 'border-slate-200 bg-slate-50 text-[#0D2B3E]'
                    : 'border-orange-300 bg-orange-50 text-orange-800'
            }`}
          >
            <CreditCard className="h-4 w-4" />
            <span>
              {planCycle.isDueToday
                ? `Plano vence hoje (${formatPlanDatePtBr(planCycle.endsAt)}) — Renovar`
                : planCycle.effectiveStatus === 'active'
                  ? planCycle.endsAt > 0
                    ? `Plano Ativo · ${planCycle.daysLeft}d (até ${formatPlanDatePtBr(planCycle.endsAt)})`
                    : 'Plano Comercial Ativo — R$ 59,90/mês'
                  : planCycle.effectiveStatus === 'trial'
                    ? `Período de Teste: ${planCycle.daysLeft} dias restantes`
                    : 'Plano Expirado — Renovar +30 dias'}
            </span>
          </button>
        </div>

        {planCycle.isDueToday && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>Atenção: seu plano vence hoje ({formatPlanDatePtBr(planCycle.endsAt)})</strong>{' '}
                e expira amanhã ({formatPlanDatePtBr(planCycle.expiresAt)}). Renove agora para
                somar +30 dias a partir do vencimento atual sem pausar sua vitrine.
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenBilling}
              className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700"
            >
              Renovar +30 dias
            </button>
          </div>
        )}

        {isPaused && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs text-orange-900">
            <span>
              <strong>Seu plano expirou.</strong> Sua vitrine comercial está temporariamente
              pausada (nenhuma vitrine ou anúncio foi apagado). Renove para reativar imediatamente
              por +30 dias; suas conversas e ligações continuam normais.
            </span>
            <button
              type="button"
              onClick={onOpenBilling}
              className="shrink-0 rounded-lg bg-[#F97316] px-3 py-1.5 font-semibold text-white hover:bg-orange-600"
            >
              Reativar +30 dias
            </button>
          </div>
        )}

        {/* Sub-navigation */}
        <div className="mt-4 flex gap-1.5 overflow-x-auto border-t border-slate-100 pt-3">
          {[
            { id: 'catalog', label: `Meus Anúncios (${myProducts.length})`, icon: Package },
            {
              id: 'resellers',
              label: `Vendedores (${approvedResellers.length})`,
              icon: Users,
              badge: pendingResellers.length,
            },
            {
              id: 'conference',
              label: `Conferência (${pendingConference.length})`,
              icon: ClipboardCheck,
            },
            { id: 'dispatch', label: `Despacho (${dispatchQueue.length})`, icon: Truck },
            { id: 'finance', label: `Financeiro (${myPayments.length})`, icon: Receipt },
            { id: 'policy', label: 'Entrega & Lote', icon: Settings2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as FactoryTab)}
                className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0E7A34] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
                {'badge' in tab && typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span className="ml-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-[#0E7A34]">
          {feedback}
        </div>
      )}

      {/* TAB 1: CATALOG + FAST PRODUCT CREATION (F02 & F03) */}
      {activeTab === 'catalog' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Create / Edit Dynamic Progressive Ad Form */}
          <form
            ref={productFormRef}
            onSubmit={handleSubmitProduct}
            className={`lg:col-span-5 rounded-2xl border bg-white p-5 shadow-sm space-y-4 transition ${
              editingProductId
                ? 'border-amber-300 ring-1 ring-amber-200'
                : 'border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                {editingProductId ? 'Editar Anúncio' : 'Criar Novo Anúncio'}
              </h2>
              {editingProductId && (
                <button
                  type="button"
                  onClick={cancelEditingProduct}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Cancelar edição
                </button>
              )}
            </div>

            {editingProduct && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Editando <strong>{editingProduct.name}</strong>. Altere os campos abaixo e clique em{' '}
                <strong>Salvar Alterações</strong>.
              </div>
            )}

            {/* ETAPA 1: Categoria do Anúncio */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  1. Escolha a categoria do anúncio
                </span>
                {currentCatDef && (
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#0E7A34]">
                    {currentCatDef.shortLabel}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {PRODUCT_CATEGORIES.map((cat) => {
                  const selected = prodCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => handleCategoryChange(cat.id)}
                      className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition ${
                        selected
                          ? 'border-[#0E7A34] bg-emerald-50 text-[#0E7A34] ring-1 ring-[#0E7A34]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <CategoryIcon categoryId={cat.id} className="h-4 w-4 shrink-0" />
                      <span className="truncate">{cat.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {!currentCatDef ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  Selecione uma categoria acima para continuar
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  O formulário exibirá apenas os campos ideais para o tipo de item que você deseja anunciar (calçados, roupas, motos/veículos, eletrônicos, casa ou geral).
                </p>
              </div>
            ) : (
              <>
                {/* ETAPA 2: Subcategoria e Público/Recorte (quando aplicável) */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-3">
                  <span className="block text-xs font-bold text-slate-800">
                    2. Tipo e recorte ({currentCatDef.shortLabel})
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className={showAudienceSelector ? '' : 'sm:col-span-2'}>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Subcategoria
                      </label>
                      <select
                        value={prodSubcategory}
                        onChange={(e) => handleSubcategoryChange(e.target.value)}
                        className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                      >
                        {currentCatDef.subcategories.map((sub) => (
                          <option key={sub} value={sub}>
                            {sub}
                          </option>
                        ))}
                      </select>
                    </div>

                    {showAudienceSelector && currentCatDef.audienceOptions && (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Público / Recorte
                        </label>
                        <select
                          value={prodAudience}
                          onChange={(e) => handleAudienceChange(e.target.value)}
                          className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                        >
                          {currentCatDef.audienceOptions.map((aud) => (
                            <option key={aud} value={aud}>
                              {aud}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                {/* ETAPA 3: Fotos (até 10), Título e Campos Específicos da Categoria */}
                <input
                  ref={productPhotoInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleProductPhotoUpload}
                  className="hidden"
                />

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      3. Fotos reais do anúncio (até {MAX_PRODUCT_IMAGES} imagens)
                    </label>
                    <div className="flex items-center gap-1.5">
                      {loadingEditPhotos && (
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                          Carregando galeria...
                        </span>
                      )}
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-600 tabular-nums">
                        {prodImageUrls.length}/{MAX_PRODUCT_IMAGES}
                      </span>
                    </div>
                  </div>

                  {prodImageUrls.length === 0 ? (
                    <button
                      type="button"
                      disabled={uploadingPhotos}
                      onClick={() => productPhotoInputRef.current?.click()}
                      className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center transition hover:border-[#0E7A34] hover:bg-emerald-50/40 disabled:opacity-60"
                    >
                      <Upload className="h-7 w-7 text-slate-400" />
                      <span className="mt-2 text-xs font-semibold text-slate-700">
                        {uploadingPhotos
                          ? 'Otimizando imagens...'
                          : `Selecionar até ${MAX_PRODUCT_IMAGES} fotos da câmera ou galeria`}
                      </span>
                      <span className="mt-0.5 text-[11px] text-slate-500">
                        A 1ª foto será a capa do anúncio · Compressão automática e galeria sob demanda
                      </span>
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {prodImageUrls.map((imgUrl, slotIdx) => (
                          <div
                            key={`slot-${slotIdx}`}
                            className={`group relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border bg-white p-1 ${
                              slotIdx === 0
                                ? 'border-[#0E7A34] ring-2 ring-[#0E7A34]/20'
                                : 'border-slate-200'
                            }`}
                          >
                            <img
                              src={imgUrl}
                              alt={`Foto ${slotIdx + 1} do anúncio`}
                              className="h-full w-full object-contain"
                            />
                            {slotIdx === 0 ? (
                              <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-[#0E7A34] px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                                <Star className="h-2.5 w-2.5 fill-current" />
                                Capa
                              </span>
                            ) : (
                              <>
                                <span className="absolute left-1.5 top-1.5 rounded-md bg-slate-900/65 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white tabular-nums">
                                  #{slotIdx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleSetCoverPhoto(slotIdx)}
                                  title="Definir como foto de capa"
                                  className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-0.5 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white transition hover:bg-[#0E7A34]"
                                >
                                  <Star className="h-2.5 w-2.5" />
                                  Capa
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveProductPhoto(slotIdx)}
                              aria-label={`Remover foto ${slotIdx + 1}`}
                              title="Remover foto"
                              className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white transition hover:bg-red-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}

                        {prodImageUrls.length < MAX_PRODUCT_IMAGES && (
                          <button
                            type="button"
                            disabled={uploadingPhotos || loadingEditPhotos}
                            onClick={() => productPhotoInputRef.current?.click()}
                            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-slate-500 transition hover:border-[#0E7A34] hover:bg-emerald-50/40 hover:text-[#0E7A34] disabled:opacity-60"
                          >
                            <Camera className="h-5 w-5" />
                            <span className="text-[11px] font-semibold">
                              + Foto {prodImageUrls.length + 1}
                            </span>
                          </button>
                        )}
                      </div>

                      {prodImageUrls.length < MAX_PRODUCT_IMAGES && (
                        <button
                          type="button"
                          disabled={uploadingPhotos || loadingEditPhotos}
                          onClick={() => productPhotoInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E7A34] hover:underline disabled:opacity-60"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          {uploadingPhotos
                            ? 'Otimizando imagens...'
                            : `Adicionar mais fotos (pode enviar até +${
                                MAX_PRODUCT_IMAGES - prodImageUrls.length
                              })`}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Título do anúncio
                    </label>
                    <input
                      type="text"
                      required
                      value={prodName}
                      onChange={(e) => setProdName(e.target.value)}
                      placeholder={namePlaceholder}
                      className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-[#0E7A34] focus:outline-none"
                    />
                  </div>

                  {/* Dynamic Category Attributes (Vehicles, Real Estate, Electronics, House, General, Condition & Delivery) */}
                  {currentCatDef.specFields && currentCatDef.specFields.length > 0 && (
                    <div className="sm:col-span-2 grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                      {currentCatDef.specFields.map((field) => (
                        <div key={field.key}>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            {field.label}
                          </label>
                          {field.type === 'select' && field.options ? (
                            <select
                              value={specValues[field.key] ?? ''}
                              onChange={(e) =>
                                setSpecValues((prev) => ({
                                  ...prev,
                                  [field.key]: e.target.value,
                                }))
                              }
                              className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                            >
                              <option value="">Selecionar...</option>
                              {field.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={specValues[field.key] ?? ''}
                              onChange={(e) =>
                                setSpecValues((prev) => ({
                                  ...prev,
                                  [field.key]: e.target.value,
                                }))
                              }
                              placeholder={field.placeholder}
                              className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-[#0E7A34] focus:outline-none"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* FOOTWEAR & APPAREL: Interactive Size / Numbering Grid (ZERO shoe numbers on apparel/vehicles/general!) */}
                  {(usesFootwearSizes || usesApparelSizes) && (
                    <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          {usesFootwearSizes
                            ? `Grade de Numerações (${prodAudience || 'Adulto'})`
                            : `Tamanhos e Quantidade (${prodAudience || 'Adulto'})`}
                        </span>
                        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSellAsPack(false);
                              setProdQtyPerPack('1');
                              setProdUnitType(usesFootwearSizes ? 'par' : 'unidade');
                              setPriceEntryMode('pack');
                            }}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                              !sellAsPack
                                ? 'bg-[#0D2B3E] text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {usesFootwearSizes ? 'Par avulso' : 'Peça avulsa'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSellAsPack(true);
                              setProdUnitType(usesFootwearSizes ? 'par' : 'unidade');
                              const sum = getTotalPairsFromGrade(prodGradeRaw);
                              if (sum > 1 && hasStructuredGrade(prodGradeRaw)) {
                                setProdQtyPerPack(String(sum));
                              } else if (usesFootwearSizes) {
                                const raw = isBabySelection
                                  ? '14:2, 15:2, 16:2, 17:2, 18:2, 19:2'
                                  : prodAudience === 'Infantil'
                                    ? '20:1, 22:2, 24:2, 26:2, 27:1'
                                    : '34:1, 35:2, 36:3, 37:3, 38:2, 39:1';
                                applySizedPreset(raw, true, 'par');
                              } else {
                                const raw = isBabySelection
                                  ? 'RN:1, P (0-3m):2, M (3-6m):2, G (6-9m):2, GG (9-12m):1'
                                  : isInfantilSelection
                                    ? '2 anos:1, 4 anos:1, 6 anos:2, 8 anos:1, 10 anos:1'
                                    : 'P:1, M:2, G:2, GG:1';
                                applySizedPreset(raw, true, 'unidade');
                              }
                            }}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                              sellAsPack
                                ? 'bg-[#0D2B3E] text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {usesFootwearSizes ? 'Grade / Caixa' : 'Grade / Kit'}
                          </button>
                        </div>
                      </div>

                      {/* Quick Category + Audience Presets */}
                      <div className="flex flex-wrap gap-1.5">
                        {usesFootwearSizes ? (
                          isBabySelection ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('14:2, 15:2, 16:2, 17:2, 18:2, 19:2', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Baby 14–19 (12 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('17:1, 18:2, 19:2, 20:2, 21:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Baby 17–21 (8 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('20:1, 21:2, 22:2, 23:2, 24:2, 25:2, 26:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Baby 20–26 (12 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('13/14:3, 15/16:3, 17/18:3, 19/20:3', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Baby Duplo 13/14–19/20 (12 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('20/21:2, 22/23:5, 24/25:5', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Baby Duplo 20/21–24/25 (12 pares)
                              </button>
                            </>
                          ) : prodAudience === 'Infantil' ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('20:1, 22:2, 24:2, 26:2, 27:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Infantil 20–27 (8 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('28:1, 29:2, 30:2, 31:2, 32:2, 33:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Infantil 28–33 (10 pares)
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('34:1, 35:2, 36:3, 37:3, 38:2, 39:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Adulto 34–39 (12 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('38:1, 39:2, 40:3, 41:3, 42:2, 43:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                Adulto 38–43 (12 pares)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  applySizedPreset('34:1, 35:1, 36:1, 37:1, 38:1, 39:1', true, 'par')
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                              >
                                6 pares (34–39)
                              </button>
                            </>
                          )
                        ) : isBabySelection ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                applySizedPreset(
                                  'RN:1, P (0-3m):2, M (3-6m):2, G (6-9m):2, GG (9-12m):1',
                                  true,
                                  'unidade'
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              Baby RN–GG (8 peças)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                applySizedPreset(
                                  '1 ano:2, 2 anos:2, 3 anos:2',
                                  true,
                                  'unidade'
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              Baby 1–3 anos (6 peças)
                            </button>
                          </>
                        ) : isInfantilSelection ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                applySizedPreset(
                                  '2 anos:1, 4 anos:1, 6 anos:2, 8 anos:1, 10 anos:1',
                                  true,
                                  'unidade'
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              Infantil 2–10 anos (6 peças)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                applySizedPreset(
                                  '4 anos:2, 6 anos:2, 8 anos:2, 10 anos:2, 12 anos:2',
                                  true,
                                  'unidade'
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              Infantil 4–12 anos (10 peças)
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                applySizedPreset('P:1, M:2, G:2, GG:1', true, 'unidade')
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              Grade P–GG (6 peças)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                applySizedPreset('P:2, M:4, G:4, GG:2', true, 'unidade')
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              Grade P–GG (12 peças)
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCustomGradeText('');
                            setProdGradeRaw('Único:1');
                            if (sellAsPack) setProdQtyPerPack('1');
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100"
                        >
                          Limpar
                        </button>
                      </div>

                      {/* Interactive Size/Number Quantity Chips */}
                      <div>
                        <p className="mb-1.5 text-[11px] text-slate-500">
                          {usesFootwearSizes
                            ? 'Toque em + ou − para definir a quantidade de cada numeração:'
                            : 'Toque em + ou − para definir a quantidade de cada tamanho:'}
                        </p>
                        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                          {sizePalette.map((sz) => {
                            const count = gradeCountMap[sz] || 0;
                            return (
                              <div
                                key={sz}
                                className={`flex flex-col items-center rounded-lg border p-1.5 transition ${
                                  count > 0
                                    ? 'border-[#0E7A34] bg-emerald-50/70'
                                    : 'border-slate-200 bg-white'
                                }`}
                              >
                                <span className="text-[11px] font-bold text-[#0D2B3E]">{sz}</span>
                                <div className="mt-1 flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => updateSizeChipQty(sz, -1)}
                                    disabled={count === 0}
                                    className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                  >
                                    <Minus className="h-3 w-3" />
                                  </button>
                                  <span className="min-w-[18px] text-center font-mono text-xs font-bold text-[#F97316] tabular-nums">
                                    {count}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateSizeChipQty(sz, 1)}
                                    className="flex h-6 w-6 items-center justify-center rounded bg-[#0E7A34] text-white hover:bg-[#0B5D27]"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Custom Grade Input (supports rules like 20/21-2, 22/23-5 24/25-5) */}
                      <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                        <label
                          htmlFor="custom-grade-input"
                          className="block text-[11px] font-bold text-[#0D2B3E]"
                        >
                          Ou digite sua própria grade
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="custom-grade-input"
                            type="text"
                            value={customGradeText}
                            onChange={(e) => setCustomGradeText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleApplyCustomGrade();
                              }
                            }}
                            placeholder={
                              usesFootwearSizes
                                ? 'Ex: 20/21-2, 22/23-5 24/25-5'
                                : 'Ex: P-2, M-4 G-4, GG-2'
                            }
                            className="h-9 flex-1 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0E7A34] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleApplyCustomGrade}
                            className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-[#0D2B3E] px-3 text-xs font-bold text-white transition hover:bg-[#133B54]"
                          >
                            Aplicar
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {usesFootwearSizes
                            ? 'Regra: número-quantidade separados por vírgula ou espaço (ex: 20/21-2, 22/23-5 24/25-5).'
                            : 'Regra: tamanho-quantidade separados por vírgula ou espaço (ex: RN-2, P-3 M-3).'}
                        </p>
                      </div>

                      {/* Optional Favorite Grades & Direct Grade Preview */}
                      {hasStructuredGrade(prodGradeRaw) && (
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
                          <GradeVisualGrid
                            gradeRaw={prodGradeRaw}
                            compact
                            title={getGradeDisplayTitle(prodCategory)}
                            unitLabel={usesFootwearSizes ? 'pares' : 'un'}
                          />
                          <div className="flex gap-1.5 pt-1">
                            <input
                              type="text"
                              value={favLabel}
                              onChange={(e) => setFavLabel(e.target.value)}
                              placeholder="Salvar grade favorita (opcional)..."
                              className="h-8 flex-1 rounded-lg border border-slate-200 px-2 text-[11px] focus:border-[#0E7A34] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleAddFavoriteGrade()}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              <BookmarkPlus className="h-3 w-3" />
                              Salvar
                            </button>
                          </div>
                        </div>
                      )}

                      {profile.favoriteGrades.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {profile.favoriteGrades.map((fav) => (
                            <button
                              key={fav.id}
                              type="button"
                              onClick={() =>
                                applySizedPreset(
                                  fav.raw,
                                  getTotalPairsFromGrade(fav.raw) > 1,
                                  usesFootwearSizes ? 'par' : 'unidade'
                                )
                              }
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0E7A34] hover:text-[#0E7A34]"
                            >
                              {fav.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* GENERAL CATEGORIES: Optional Kit/Package toggle (off by default — zero forced box/lot!) */}
                  {!isSingleAsset && !usesFootwearSizes && !usesApparelSizes && (
                    <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={sellAsPack}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSellAsPack(checked);
                            if (checked) {
                              setProdUnitType('kit');
                              setProdQtyPerPack('6');
                              setProdGradeRaw('Único:6');
                            } else {
                              setProdUnitType('unidade');
                              setProdQtyPerPack('1');
                              setProdGradeRaw('Único:1');
                              setPriceEntryMode('pack');
                            }
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-[#0E7A34]"
                        />
                        Vender como kit ou pacote com várias unidades (opcional)
                      </label>

                      {sellAsPack && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {[2, 6, 12].map((q) => (
                            <button
                              key={q}
                              type="button"
                              onClick={() => applyPackPreset(q, `Único:${q}`, 'kit')}
                              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                                effectiveQtyPerPack === q
                                  ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              Kit {q} unid.
                            </button>
                          ))}
                          <div className="flex items-center gap-1 ml-auto">
                            <span className="text-[11px] text-slate-500">Qtd. no kit:</span>
                            <input
                              type="number"
                              min="2"
                              max="10000"
                              value={prodQtyPerPack}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setProdQtyPerPack(raw);
                                const parsed = Number.parseInt(raw, 10);
                                if (Number.isFinite(parsed) && parsed >= 1) {
                                  setProdGradeRaw(`Único:${parsed}`);
                                }
                              }}
                              className="h-8 w-16 rounded-lg border border-slate-200 bg-white px-2 text-center font-mono text-xs font-bold tabular-nums focus:border-[#0E7A34] focus:outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Color Variants + Per-Color Stock Editor */}
                  <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Palette className="h-4 w-4 text-[#0E7A34]" />
                        <span className="text-xs font-bold text-slate-800">
                          Opções de cores e estoque por cor (opcional)
                        </span>
                      </div>
                      {prodColors.length > 0 && (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#0E7A34] tabular-nums">
                          {prodColors.length} {prodColors.length === 1 ? 'cor' : 'cores'} · Total: {totalDraftColorStock}
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-500">
                      Toque nas cores disponíveis ou cadastre uma cor personalizada e informe o estoque de cada cor para vender todas no mesmo anúncio.
                    </p>

                    <div className="flex flex-wrap gap-1.5">
                      {PRESET_PRODUCT_COLORS.map((preset) => {
                        const isSelected = prodColors.some(
                          (c) => normalizeColorKey(c.name) === normalizeColorKey(preset.name)
                        );
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => togglePresetColor(preset)}
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                              isSelected
                                ? 'border-[#0E7A34] bg-[#0E7A34] text-white shadow-sm'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40'
                            }`}
                          >
                            <span
                              className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                              style={{ backgroundColor: preset.hex }}
                            />
                            <span>{preset.name}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="color"
                        value={newColorHex}
                        onChange={(e) => setNewColorHex(e.target.value)}
                        title="Escolher tom da cor"
                        className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5"
                      />
                      <input
                        type="text"
                        value={newColorName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewColorName(val);
                          if (val.trim().length >= 3) {
                            setNewColorHex(inferPresetColorHex(val));
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomColor();
                          }
                        }}
                        placeholder="Outra cor (ex: Preto/Branco, Rosa Neon)"
                        maxLength={40}
                        className="h-9 min-w-[140px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-[#0E7A34] focus:outline-none"
                      />
                      <input
                        type="number"
                        min="0"
                        max="100000"
                        value={newColorStock}
                        onChange={(e) => setNewColorStock(e.target.value)}
                        placeholder="Qtd"
                        title="Estoque desta cor"
                        className="h-9 w-20 rounded-xl border border-slate-200 bg-white px-2.5 text-center font-mono text-xs font-bold tabular-nums focus:border-[#0E7A34] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomColor}
                        disabled={!newColorName.trim() || prodColors.length >= MAX_PRODUCT_COLOR_VARIANTS}
                        className="inline-flex h-9 items-center gap-1 rounded-xl bg-[#0D2B3E] px-3 text-xs font-semibold text-white transition hover:bg-[#143d57] disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Adicionar cor
                      </button>
                    </div>

                    {prodColors.length > 0 && (
                      <div className="space-y-2 pt-1">
                        {prodColors.map((variant, variantIdx) => {
                          const cKey = normalizeColorKey(variant.name);
                          const activePhotoIdx =
                            prodImageUrls.length > 0
                              ? resolvePhotoIndexForColor(
                                  prodColors,
                                  variant.name,
                                  prodImageUrls.length
                                )
                              : -1;
                          return (
                            <div
                              key={cKey}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="h-4 w-4 shrink-0 rounded-full border border-slate-300 shadow-inner"
                                    style={{ backgroundColor: variant.hex || inferPresetColorHex(variant.name) }}
                                  />
                                  <span className="truncate text-xs font-bold text-slate-800">
                                    {variant.name}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] text-slate-500">Estoque:</span>
                                  <button
                                    type="button"
                                    onClick={() => updateDraftColorStock(cKey, variant.stockBoxes - 1)}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <input
                                    type="number"
                                    min="0"
                                    max="100000"
                                    value={variant.stockBoxes}
                                    onChange={(e) => {
                                      const parsed = Number.parseInt(e.target.value, 10);
                                      updateDraftColorStock(cKey, Number.isNaN(parsed) ? 0 : parsed);
                                    }}
                                    className="h-8 w-16 rounded-lg border border-slate-200 bg-white px-2 text-center font-mono text-xs font-bold tabular-nums focus:border-[#0E7A34] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => updateDraftColorStock(cKey, variant.stockBoxes + 1)}
                                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeDraftColor(cKey)}
                                    title="Remover cor"
                                    className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              {prodImageUrls.length > 1 && (
                                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
                                  <span className="text-[10px] font-semibold text-slate-500 mr-0.5">
                                    Foto desta cor:
                                  </span>
                                  {prodImageUrls.map((thumbUrl, pIdx) => {
                                    const isLinked = activePhotoIdx === pIdx;
                                    return (
                                      <button
                                        key={`${cKey}-photo-${variantIdx}-${pIdx}`}
                                        type="button"
                                        onClick={() => updateDraftColorPhoto(cKey, pIdx)}
                                        title={`Vincular Foto ${pIdx + 1} à cor ${variant.name}`}
                                        className={`relative h-9 w-9 shrink-0 overflow-hidden rounded-lg border-2 bg-white p-0.5 transition cursor-pointer ${
                                          isLinked
                                            ? 'border-[#0E7A34] ring-2 ring-[#0E7A34]/25'
                                            : 'border-slate-200 opacity-65 hover:opacity-100'
                                        }`}
                                      >
                                        <img
                                          src={thumbUrl}
                                          alt={`Foto ${pIdx + 1}`}
                                          className="h-full w-full object-contain"
                                        />
                                        <span
                                          className={`absolute bottom-0 right-0 rounded-tl px-1 text-[8px] font-bold leading-tight ${
                                            isLinked
                                              ? 'bg-[#0E7A34] text-white'
                                              : 'bg-slate-800/75 text-white'
                                          }`}
                                        >
                                          {pIdx + 1}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Código / Referência (opcional)
                    </label>
                    <input
                      type="text"
                      value={prodSku}
                      onChange={(e) => setProdSku(e.target.value)}
                      placeholder="Ex: REF-402"
                      className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm focus:border-[#0E7A34] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      {prodColors.length > 0
                        ? 'Estoque total (soma automática das cores)'
                        : isSingleAsset
                          ? 'Quantidade disponível'
                          : effectiveQtyPerPack === 1
                            ? usesFootwearSizes
                              ? 'Quantidade disponível (pares)'
                              : 'Quantidade disponível (unidades)'
                            : 'Estoque disponível (grades/kits)'}
                    </label>
                    {prodColors.length > 0 ? (
                      <div className="mt-1 flex h-10 w-full items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 font-mono text-sm font-bold text-[#0E7A34] tabular-nums">
                        <span>{totalDraftColorStock}</span>
                        <span className="font-sans text-[11px] font-medium text-emerald-700">
                          Somado das {prodColors.length} {prodColors.length === 1 ? 'cor' : 'cores'}
                        </span>
                      </div>
                    ) : (
                      <input
                        type="number"
                        min="0"
                        required
                        value={prodStock}
                        onChange={(e) => setProdStock(e.target.value)}
                        className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm focus:border-[#0E7A34] focus:outline-none"
                      />
                    )}
                  </div>

                  <div className="sm:col-span-2 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        {isSingleAsset || effectiveQtyPerPack === 1
                          ? 'Preço do anúncio (R$)'
                          : priceEntryMode === 'pack'
                            ? `Preço total da grade/kit (${effectiveQtyPerPack} ${
                                prodUnitType === 'par' ? 'pares' : 'unid.'
                              })`
                            : `Preço por ${unitSuffix} (R$)`}
                      </label>
                      {!isSingleAsset && effectiveQtyPerPack > 1 && (
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                          <button
                            type="button"
                            onClick={() => setPriceEntryMode('pack')}
                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              priceEntryMode === 'pack'
                                ? 'bg-[#0E7A34] text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            Total grade/kit
                          </button>
                          <button
                            type="button"
                            onClick={() => setPriceEntryMode('unit')}
                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              priceEntryMode === 'unit'
                                ? 'bg-[#0E7A34] text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            Por {unitSuffix}
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      value={prodPrice}
                      onChange={(e) => setProdPrice(e.target.value)}
                      placeholder={
                        isSingleAsset
                          ? '18500.00'
                          : effectiveQtyPerPack === 1
                            ? '149.90'
                            : priceEntryMode === 'pack'
                              ? '480.00'
                              : '40.00'
                      }
                      className="h-10 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm focus:border-[#0E7A34] focus:outline-none"
                    />

                    {/* Live Automatic Price Breakdown */}
                    {parsedDraftTotalFactoryPrice > 0 && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-1">
                        {effectiveQtyPerPack > 1 ? (
                          <>
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-700">
                                Valor por {unitSuffix} ({effectiveQtyPerPack}x):
                              </span>
                              <span className="font-mono font-bold text-[#0D2B3E] tabular-nums">
                                {formatBRL(draftFactoryUnitPrice)} / {unitSuffix}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-600">Total da grade/kit:</span>
                              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                                {formatBRL(parsedDraftTotalFactoryPrice)}
                              </span>
                            </div>
                          </>
                        ) : (
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-700">Valor do anúncio:</span>
                            <span className="font-mono font-bold text-[#0D2B3E] tabular-nums">
                              {formatBRL(parsedDraftTotalFactoryPrice)}
                            </span>
                          </div>
                        )}
                        {!isSingleAsset && (
                          <div className="flex items-center justify-between border-t border-emerald-200/70 pt-1.5 text-xs">
                            <span className="font-semibold text-[#0E7A34]">
                              Referência com margem do vendedor:
                            </span>
                            <span className="font-mono font-bold text-[#0E7A34] tabular-nums">
                              {formatBRL(estimatedPublicUnitPrice)}
                              {effectiveQtyPerPack > 1 ? ` / ${unitSuffix}` : ''}
                              {effectiveQtyPerPack > 1 && (
                                <span className="font-normal text-slate-600">
                                  {' '}
                                  ({formatBRL(estimatedPublicPackPrice)} total)
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {parsedDraftTotalFactoryPrice > 0 && (
                  <SplitBreakdownCard
                    breakdown={draftSplitPreview}
                    title="Simulação de Recebimento (venda direta)"
                    factoryLabel="Você recebe integralmente (100% do seu preço)"
                    hideResellerIfDirect
                    showMethodToggle
                    onChangeMethod={setPricingSimMethod}
                    onChangeInstallments={setPricingSimInstallments}
                  />
                )}

                {moderationWarning && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{moderationWarning}</span>
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-11 flex-1 rounded-xl bg-[#0E7A34] text-sm font-semibold text-white transition hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    {submitting
                      ? editingProductId
                        ? 'Salvando alterações...'
                        : 'Publicando...'
                      : editingProductId
                        ? 'Salvar Alterações do Anúncio'
                        : 'Publicar Anúncio'}
                  </button>
                  {editingProductId && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={cancelEditingProduct}
                      className="h-11 rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </>
            )}
          </form>

          {/* Fast Stock Management List */}
          <div className="lg:col-span-7 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">
              Anúncios Publicados
            </h2>

            {myProducts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <Package className="mx-auto h-9 w-9 text-slate-300" />
                <p className="mt-3 text-sm font-semibold text-slate-800">
                  Nenhum anúncio publicado ainda
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Escolha uma categoria ao lado e publique seu primeiro anúncio com foto real. Ele ficará disponível imediatamente na sua vitrine.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {myProducts.map((product) => {
                  const qty = resolveProductQuantityPerPack(product);
                  const unitType = resolveProductUnitType(product);
                  const unitSuffix = formatUnitSuffix(unitType);
                  const unitFactory = computeUnitPriceFromTotal(product.factoryPrice, qty);
                  const packLabel = resolveProductPackLabel(product);
                  const packSummary = formatPackSummaryLabel({
                    quantityPerPack: qty,
                    unitType,
                    packLabel,
                  });
                  const mainCat = normalizeProductCategory(product.category);
                  const subCat = inferProductSubcategory(product.category, product.subcategory);
                  const singleAsset = isSingleAssetCategory(product.category);
                  const specEntries = parseSpecsSummaryEntries(product.specsSummary);
                  const showGradeGrid =
                    !singleAsset && hasStructuredGrade(product.gradeRaw);

                  const isEditingThis = editingProductId === product.id;

                  return (
                    <div
                      key={product.id}
                      className={`flex flex-col gap-3 rounded-2xl border p-4 shadow-sm transition sm:flex-row ${
                        isEditingThis
                          ? 'border-amber-400 bg-amber-50/30 ring-1 ring-amber-200'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const baseImgs = resolveProductImages(product);
                          const expected = resolveProductPhotoCount(product);
                          setPreviewProduct(product);
                          setPreviewImages(baseImgs);
                          setPreviewPhotoIdx(0);
                          if (expected > baseImgs.length) {
                            setLoadingPreviewPhotos(true);
                            void fetchProductGalleryPhotos(product.id, expected - baseImgs.length)
                              .then((extra) => {
                                if (extra.length > 0) {
                                  setPreviewImages((prev) => {
                                    const merged = [...prev];
                                    for (const u of extra) {
                                      if (!merged.includes(u) && merged.length < MAX_PRODUCT_IMAGES) {
                                        merged.push(u);
                                      }
                                    }
                                    return merged;
                                  });
                                }
                              })
                              .finally(() => setLoadingPreviewPhotos(false));
                          } else {
                            setLoadingPreviewPhotos(false);
                          }
                        }}
                        title="Clique para ver todas as fotos do anúncio"
                        className="group relative flex h-28 w-full shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-100 bg-white p-1 transition hover:border-[#0E7A34] sm:h-28 sm:w-28 cursor-pointer"
                      >
                        <img
                          src={product.imageUrl}
                          alt={product.name}
                          className="h-full w-full object-contain transition group-hover:scale-105"
                        />
                        {resolveProductPhotoCount(product) > 1 && (
                          <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            <Images className="h-3 w-3" />
                            {resolveProductPhotoCount(product)} fotos
                          </span>
                        )}
                      </button>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                              {mainCat}
                              {subCat ? ` · ${subCat}` : ''}
                              {product.sku ? ` · ${product.sku}` : ''}
                            </span>
                            <h3 className="text-sm font-bold text-slate-900">
                              {product.name}
                            </h3>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            {qty > 1 ? (
                              <>
                                <span className="block text-sm font-bold text-[#0E7A34]">
                                  {formatBRL(unitFactory)} / {unitSuffix}
                                </span>
                                <span className="block text-[11px] text-slate-500">
                                  {packSummary}: {formatBRL(product.factoryPrice)}
                                </span>
                              </>
                            ) : (
                              <span className="block text-sm font-bold text-[#0E7A34]">
                                {formatBRL(product.factoryPrice)}
                              </span>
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

                        {showGradeGrid && (
                          <GradeVisualGrid
                            gradeRaw={product.gradeRaw}
                            compact
                            title={getGradeDisplayTitle(product.category)}
                            unitLabel={unitType === 'par' ? 'pares' : 'un'}
                          />
                        )}

                        {(() => {
                          const pixPreview = calculateOrderSplit({
                            orderTotal: product.factoryPrice,
                            factoryCostTotal: product.factoryPrice,
                            paymentMethod: 'pix',
                            isDirectManufacturerSale: true,
                          });
                          return (
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-mono text-slate-600 tabular-nums">
                              Você recebe: <strong>{formatBRL(pixPreview.factoryNetTotal)}</strong>{' '}
                              · Preço na vitrine (Pix):{' '}
                              <strong className="text-[#0E7A34]">
                                {formatBRL(pixPreview.buyerChargedTotal)}
                              </strong>{' '}
                              ({CHATFI_COMMISSION_PERCENT_LABEL} ChatFi + R$ 1,99 Asaas já inclusos)
                            </div>
                          );
                        })()}

                        {product.colorVariants && product.colorVariants.length > 0 && (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                                <Palette className="h-3.5 w-3.5 text-[#0E7A34]" />
                                Estoque por cor
                              </span>
                              <span className="font-mono font-bold text-[#0E7A34] tabular-nums">
                                Total: {product.stockBoxes}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {product.colorVariants.map((variant, cIdx) => {
                                const adjustColor = (delta: number) => {
                                  const nextVariants = (product.colorVariants || []).map((cv, idx) =>
                                    idx === cIdx
                                      ? { ...cv, stockBoxes: Math.max(0, cv.stockBoxes + delta) }
                                      : cv
                                  );
                                  const nextTotal = sumColorVariantsStock(nextVariants);
                                  void onUpdateStock(
                                    product.id,
                                    nextTotal,
                                    nextTotal <= 0 ? true : false,
                                    nextVariants
                                  );
                                };
                                return (
                                  <div
                                    key={`${product.id}-color-${variant.name}`}
                                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${
                                      variant.stockBoxes > 0
                                        ? 'border-slate-200 bg-white text-slate-800'
                                        : 'border-slate-200 bg-slate-100/80 text-slate-400'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const baseImgs = resolveProductImages(product);
                                        const targetIdx = resolvePhotoIndexForColor(
                                          product.colorVariants,
                                          variant.name,
                                          baseImgs.length
                                        );
                                        setPreviewProduct(product);
                                        setPreviewImages(baseImgs);
                                        setPreviewPhotoIdx(targetIdx);
                                        setLoadingPreviewPhotos(false);
                                      }}
                                      title={`Ver foto da cor ${variant.name}`}
                                      className="inline-flex items-center gap-1.5 hover:text-[#0E7A34] cursor-pointer"
                                    >
                                      <span
                                        className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                                        style={{
                                          backgroundColor:
                                            variant.hex || inferPresetColorHex(variant.name),
                                        }}
                                      />
                                      <span className="font-semibold">{variant.name}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => adjustColor(-1)}
                                      className="flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-200"
                                    >
                                      <Minus className="h-3 w-3" />
                                    </button>
                                    <span className="min-w-[18px] text-center font-mono font-bold tabular-nums">
                                      {variant.stockBoxes}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => adjustColor(1)}
                                      className="flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-200"
                                    >
                                      <Plus className="h-3 w-3" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {product.colorVariants && product.colorVariants.length > 0 ? (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-medium text-slate-600">
                                Estoque total:
                              </span>
                              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                                {singleAsset
                                  ? product.stockBoxes
                                  : qty === 1
                                    ? `${product.stockBoxes} ${
                                        unitType === 'par'
                                          ? product.stockBoxes === 1
                                            ? 'par'
                                            : 'pares'
                                          : 'un'
                                      }`
                                    : `${product.stockBoxes} ${
                                        packLabel.toLowerCase() === 'caixa'
                                          ? 'cx'
                                          : packLabel.toLowerCase()
                                      }`}
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-medium text-slate-600">
                                Disponível:
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateStock(
                                    product.id,
                                    Math.max(0, product.stockBoxes - 1),
                                    product.stockBoxes - 1 <= 0 ? true : product.isSoldOutToday
                                  )
                                }
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <span className="min-w-[60px] text-center font-mono text-sm font-bold text-slate-900 tabular-nums">
                                {singleAsset
                                  ? product.stockBoxes
                                  : qty === 1
                                    ? `${product.stockBoxes} ${
                                        unitType === 'par'
                                          ? product.stockBoxes === 1
                                            ? 'par'
                                            : 'pares'
                                          : 'un'
                                      }`
                                    : `${product.stockBoxes} ${
                                        packLabel.toLowerCase() === 'caixa'
                                          ? 'cx'
                                          : packLabel.toLowerCase()
                                      }`}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateStock(
                                    product.id,
                                    product.stockBoxes + 1,
                                    false
                                  )
                                }
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            {onUpdateProduct && (
                              <button
                                type="button"
                                onClick={() => startEditingProduct(product)}
                                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                  isEditingThis
                                    ? 'bg-amber-600 text-white hover:bg-amber-700'
                                    : 'border border-emerald-200 bg-emerald-50 text-[#0E7A34] hover:bg-emerald-100'
                                }`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                {isEditingThis ? 'Editando' : 'Editar'}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateStock(
                                  product.id,
                                  product.stockBoxes,
                                  !product.isSoldOutToday
                                )
                              }
                              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                product.isSoldOutToday
                                  ? 'bg-orange-100 text-orange-800 hover:bg-orange-200'
                                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {product.isSoldOutToday ? 'Reativar Hoje' : 'Esgotado Hoje'}
                            </button>

                            {onDeleteProduct && (
                              confirmDeleteProductId === product.id ? (
                                <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2 py-1">
                                  <button
                                    type="button"
                                    disabled={deletingProductId === product.id}
                                    onClick={async () => {
                                      setDeletingProductId(product.id);
                                      try {
                                        await onDeleteProduct(product.id);
                                        if (editingProductId === product.id) {
                                          setEditingProductId(null);
                                        }
                                        setConfirmDeleteProductId(null);
                                        setFeedback(`Anúncio "${product.name}" excluído da sua vitrine.`);
                                      } catch (err) {
                                        setFeedback(
                                          err instanceof Error
                                            ? err.message
                                            : 'Não foi possível excluir este anúncio agora.'
                                        );
                                      } finally {
                                        setDeletingProductId(null);
                                      }
                                    }}
                                    className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    {deletingProductId === product.id ? 'Excluindo...' : 'Confirmar'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingProductId === product.id}
                                    onClick={() => setConfirmDeleteProductId(null)}
                                    className="min-h-[28px] rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-white"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteProductId(product.id)}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Excluir
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PARTIAL STOCK CUT CONFERENCE (F04) */}
      {activeTab === 'conference' && (
        <div className="space-y-4">
          {pendingConference.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <ClipboardCheck className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-800">
                Nenhum pedido aguardando conferência de estoque
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Quando um comprador ou vendedor enviar um pedido dos seus produtos, ele aparecerá aqui para confirmação ou corte parcial.
              </p>
            </div>
          ) : (
            pendingConference.map((sub) => {
              const decisions = confDecisions[sub.id] ?? {};
              const linkedOrder = orders.find((o) => o.id === sub.parentOrderId);
              const orderPayments = payments.filter(
                (p) => p.orderId === sub.parentOrderId
              );
              const canCancel =
                Boolean(onCancelOrder) &&
                (linkedOrder
                  ? canCancelUnpaidOrder(linkedOrder, orderPayments)
                  : !orderPayments.some((p) => p.status === 'Quitado'));
              const reservationDeadlineMs = linkedOrder
                ? getOrderReservationDeadlineMs(linkedOrder)
                : null;
              const reservationStatus = formatReservationRemaining(
                reservationDeadlineMs,
                nowMs
              );

              return (
                <div
                  key={sub.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Subpedido {sub.subOrderCode}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Recebido em {sub.updatedAt} · Marque cada item como Disponível ou Esgotado
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <span className="block text-sm font-bold text-[#0E7A34]">
                        Custo Fábrica: {formatBRL(sub.factoryCost)}
                      </span>
                      <span className="block text-[11px] text-slate-500">
                        Líquido estimado no Split (Pix):{' '}
                        {formatBRL(
                          calculateOrderSplit({
                            orderTotal: sub.buyerSubtotal > 0 ? sub.buyerSubtotal : sub.factoryCost,
                            factoryCostTotal: sub.factoryCost,
                            paymentMethod: 'pix',
                            isDirectManufacturerSale:
                              Math.abs((sub.buyerSubtotal || sub.factoryCost) - sub.factoryCost) < 0.01,
                          }).factoryNetTotal
                        )}
                      </span>
                    </div>
                  </div>

                  {canCancel && (
                    <div className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-2 text-xs text-amber-900">
                        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        <div>
                          <p className="font-semibold">
                            Reserva de estoque válida por 2h enquanto aguarda pagamento
                          </p>
                          <p className="font-mono text-[11px] text-amber-800">
                            {reservationStatus.label}
                          </p>
                        </div>
                      </div>

                      {confirmCancelOrderId === sub.parentOrderId ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={cancelLoadingId === sub.parentOrderId}
                            onClick={async () => {
                              if (!onCancelOrder) return;
                              setCancelLoadingId(sub.parentOrderId);
                              try {
                                await onCancelOrder(sub.parentOrderId, 'factory_cancelled');
                                setConfirmCancelOrderId(null);
                                setFeedback(
                                  `Pedido ${sub.subOrderCode} cancelado e itens devolvidos ao estoque.`
                                );
                              } catch (err) {
                                setFeedback(
                                  err instanceof Error
                                    ? err.message
                                    : 'Não foi possível cancelar o pedido.'
                                );
                              } finally {
                                setCancelLoadingId(null);
                              }
                            }}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {cancelLoadingId === sub.parentOrderId
                              ? 'Cancelando...'
                              : 'Sim, Cancelar e Liberar Estoque'}
                          </button>
                          <button
                            type="button"
                            disabled={cancelLoadingId === sub.parentOrderId}
                            onClick={() => setConfirmCancelOrderId(null)}
                            className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Voltar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCancelOrderId(sub.parentOrderId)}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-700"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancelar Pedido e Liberar Estoque
                        </button>
                      )}
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {sub.items.map((item) => {
                      const current = decisions[item.id] ?? 'available';
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex items-center gap-3">
                            <img
                              src={item.imageUrl}
                              alt={item.productName}
                              className="h-14 w-14 rounded-lg object-cover"
                            />
                            <div>
                              <p className="text-sm font-bold text-slate-900">
                                {item.productName}
                                {item.selectedColor && (
                                  <span className="ml-1.5 inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-[#0E7A34]">
                                    Cor: {item.selectedColor}
                                  </span>
                                )}
                              </p>
                              <p className="font-mono text-xs text-slate-600 tabular-nums">
                                {item.boxesRequested} × {formatBRL(item.unitFactoryPrice)} ={' '}
                                <strong>
                                  {formatBRL(item.boxesRequested * item.unitFactoryPrice)}
                                </strong>
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setConfDecisions((prev) => ({
                                  ...prev,
                                  [sub.id]: { ...decisions, [item.id]: 'available' },
                                }))
                              }
                              className={`flex min-h-[38px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                current === 'available'
                                  ? 'bg-[#0E7A34] text-white'
                                  : 'border border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              Disponível
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfDecisions((prev) => ({
                                  ...prev,
                                  [sub.id]: { ...decisions, [item.id]: 'unavailable' },
                                }))
                              }
                              className={`flex min-h-[38px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                current === 'unavailable'
                                  ? 'bg-red-600 text-white'
                                  : 'border border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              <XCircle className="h-4 w-4" />
                              Esgotado
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      const finalDecisions: Record<string, 'available' | 'unavailable'> = {};
                      sub.items.forEach((it) => {
                        finalDecisions[it.id] = decisions[it.id] ?? 'available';
                      });
                      await onConfirmConference(sub, finalDecisions);
                      setFeedback(
                        `Conferência do subpedido ${sub.subOrderCode} confirmada com baixa automática de estoque.`
                      );
                    }}
                    className="h-11 w-full rounded-xl bg-[#0E7A34] text-xs font-semibold text-white hover:bg-[#0B5D27]"
                  >
                    {linkedOrder?.stockReserved
                      ? 'Confirmar Conferência e Disponibilidade'
                      : 'Confirmar Conferência e Baixar Estoque'}
                  </button>

                  {onOpenHelp && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenHelp({
                            defaultTab: 'ticket',
                            orderId: sub.parentOrderId,
                            orderCode: sub.subOrderCode,
                            reason: 'Dúvida sobre Pedido',
                          })
                        }
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#0D2B3E]"
                      >
                        <HelpCircle className="h-3.5 w-3.5" />
                        Precisa de ajuda?
                      </button>
                    </div>
                  )}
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
                {loadingMoreOrders ? 'Carregando pedidos antigos...' : 'Carregar pedidos mais antigos'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DISPATCH & RECEIPT UPLOAD (F05) */}
      {activeTab === 'dispatch' && (
        <div className="space-y-4">
          {dispatchQueue.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <Truck className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-800">
                Nenhum pedido pronto para despacho
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Após confirmar a disponibilidade e receber os dados de transportadora/distribuidora, você anexa o canhoto real e marca o despacho aqui.
              </p>
            </div>
          ) : (
            dispatchQueue.map((sub) => {
              const linkedOrder = orders.find((o) => o.id === sub.parentOrderId);
              const orderPayments = payments.filter(
                (p) => p.orderId === sub.parentOrderId
              );
              const canCancel =
                Boolean(onCancelOrder) &&
                sub.status !== 'dispatched' &&
                (linkedOrder
                  ? canCancelUnpaidOrder(linkedOrder, orderPayments)
                  : !orderPayments.some((p) => p.status === 'Quitado'));
              const reservationDeadlineMs = linkedOrder
                ? getOrderReservationDeadlineMs(linkedOrder)
                : null;
              const reservationStatus = formatReservationRemaining(
                reservationDeadlineMs,
                nowMs
              );

              return (
              <div
                key={sub.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Subpedido {sub.subOrderCode}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {sub.status === 'dispatched'
                        ? 'Despachado com comprovante'
                        : sub.status === 'logistics_sent'
                          ? `Logística recebida: ${sub.logisticsType.toUpperCase()} — ${sub.logisticsCompany}`
                          : 'Aguardando vendedor informar transportadora/distribuidora'}
                    </p>
                  </div>
                  <span className="font-mono text-sm font-bold text-[#0E7A34] tabular-nums">
                    {formatBRL(sub.factoryCost)}
                  </span>
                </div>

                {canCancel && (
                  <div className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-2 text-xs text-amber-900">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div>
                        <p className="font-semibold">
                          Reserva de estoque válida por 2h enquanto aguarda pagamento
                        </p>
                        <p className="font-mono text-[11px] text-amber-800">
                          {reservationStatus.label}
                        </p>
                      </div>
                    </div>

                    {confirmCancelOrderId === sub.parentOrderId ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={cancelLoadingId === sub.parentOrderId}
                          onClick={async () => {
                            if (!onCancelOrder) return;
                            setCancelLoadingId(sub.parentOrderId);
                            try {
                              await onCancelOrder(sub.parentOrderId, 'factory_cancelled');
                              setConfirmCancelOrderId(null);
                              setFeedback(
                                `Pedido ${sub.subOrderCode} cancelado e itens devolvidos ao estoque.`
                              );
                            } catch (err) {
                              setFeedback(
                                err instanceof Error
                                  ? err.message
                                  : 'Não foi possível cancelar o pedido.'
                              );
                            } finally {
                              setCancelLoadingId(null);
                            }
                          }}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          {cancelLoadingId === sub.parentOrderId
                            ? 'Cancelando...'
                            : 'Sim, Cancelar e Liberar Estoque'}
                        </button>
                        <button
                          type="button"
                          disabled={cancelLoadingId === sub.parentOrderId}
                          onClick={() => setConfirmCancelOrderId(null)}
                          className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Voltar
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCancelOrderId(sub.parentOrderId)}
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-700"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancelar Pedido e Liberar Estoque
                      </button>
                    )}
                  </div>
                )}

                {(() => {
                  const isPartnerResellerOrder = Boolean(
                    linkedOrder && linkedOrder.resellerId !== profile.uid
                  );
                  if (isPartnerResellerOrder) {
                    if (
                      linkedOrder?.factoryDeliveryAddress ||
                      linkedOrder?.factoryVolumeMarkingNote
                    ) {
                      return (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-slate-800 space-y-1">
                          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0E7A34]">
                            <MapPin className="h-3.5 w-3.5 shrink-0" />
                            {linkedOrder.factoryDeliveryMode === 'customer_address'
                              ? 'Endereço para Envio (Cliente liberado pelo Revendedor)'
                              : 'Endereço do Revendedor para Envio'}
                          </p>
                          {linkedOrder.factoryDeliveryAddress && (
                            <p className="whitespace-pre-wrap break-words">
                              <strong>Endereço:</strong> {linkedOrder.factoryDeliveryAddress}
                            </p>
                          )}
                          {linkedOrder.factoryVolumeMarkingNote && (
                            <p className="whitespace-pre-wrap break-words">
                              <strong>Escrever nos volumes:</strong>{' '}
                              {linkedOrder.factoryVolumeMarkingNote}
                            </p>
                          )}
                        </div>
                      );
                    }
                    return (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-900">
                        Aguardando o revendedor enviar o endereço para despacho (endereço do
                        revendedor ou do cliente).
                      </div>
                    );
                  }
                  if (linkedOrder?.deliveryAddress || linkedOrder?.volumeMarkingNote) {
                    return (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-slate-800 space-y-1">
                        <p className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0E7A34]">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          Dados de Entrega informados pelo Cliente
                        </p>
                        {linkedOrder?.deliveryAddress && (
                          <p className="whitespace-pre-wrap break-words">
                            <strong>Endereço:</strong> {linkedOrder.deliveryAddress}
                          </p>
                        )}
                        {linkedOrder?.volumeMarkingNote && (
                          <p className="whitespace-pre-wrap break-words">
                            <strong>Escrever nos volumes:</strong> {linkedOrder.volumeMarkingNote}
                          </p>
                        )}
                      </div>
                    );
                  }
                  return null;
                })()}

                {sub.logisticsAddress && (
                  <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700 space-y-1.5">
                    <p>
                      <strong>Endereço / Ponto de Entrega:</strong> {sub.logisticsAddress}
                    </p>
                    {(sub.carrierDeadlineDays || sub.carrierDeadlineAtMs) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#0D2B3E]">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CalendarClock className="h-3.5 w-3.5" />
                          {formatCarrierDeadlineSummary({
                            deadlineDays: sub.carrierDeadlineDays,
                            deadlineAtMs: sub.carrierDeadlineAtMs,
                            extensions: sub.carrierDeadlineExtensions,
                            nowMs,
                          })}
                        </span>
                        {onExtendCarrierDeadline && (
                          <button
                            type="button"
                            disabled={extendingSubId === sub.id}
                            onClick={async () => {
                              setExtendingSubId(sub.id);
                              try {
                                await onExtendCarrierDeadline(linkedOrder, sub);
                                setFeedback(
                                  `Prazo da transportadora do subpedido ${sub.subOrderCode} prorrogado em +5 dias.`
                                );
                              } finally {
                                setExtendingSubId(null);
                              }
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <Clock className="h-3 w-3" />
                            {extendingSubId === sub.id ? 'Prorrogando...' : '+5 dias (Prorrogar)'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {(() => {
                  const isPartnerResellerOrder = Boolean(
                    linkedOrder && linkedOrder.resellerId !== profile.uid
                  );
                  const isDirectOrMirroredToCustomer =
                    !isPartnerResellerOrder ||
                    linkedOrder?.factoryDeliveryMode === 'customer_address';
                  const savedReceiptUrl = (
                    sub.receiptUrl ||
                    (isPartnerResellerOrder ? linkedOrder?.factoryShippingReceiptUrl : '') ||
                    (isDirectOrMirroredToCustomer ? linkedOrder?.shippingReceiptUrl : '') ||
                    ''
                  ).trim();
                  const savedReceiptNote = (
                    sub.receiptNote ||
                    (isPartnerResellerOrder ? linkedOrder?.factoryShippingReceiptNote : '') ||
                    (isDirectOrMirroredToCustomer ? linkedOrder?.shippingReceiptNote : '') ||
                    ''
                  ).trim();
                  const isDispatchedOrCompleted =
                    sub.status === 'dispatched' ||
                    sub.status === 'completed' ||
                    Boolean(savedReceiptUrl);

                  if (isDispatchedOrCompleted) {
                    return (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-[#0E7A34] space-y-2">
                        <p className="font-semibold">
                          {linkedOrder && linkedOrder.resellerId !== profile.uid
                            ? linkedOrder.factoryDeliveryMode === 'customer_address'
                              ? 'Despacho concluído (Espelhado p/ revendedor e cliente final)'
                              : 'Despacho concluído para o revendedor'
                            : 'Despacho concluído'}{' '}
                          · {savedReceiptNote || 'Comprovante anexado'}
                        </p>
                        {(sub.carrierDeadlineDays || sub.carrierDeadlineAtMs) && !sub.logisticsAddress && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#0D2B3E]">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <CalendarClock className="h-3.5 w-3.5" />
                              {formatCarrierDeadlineSummary({
                                deadlineDays: sub.carrierDeadlineDays,
                                deadlineAtMs: sub.carrierDeadlineAtMs,
                                extensions: sub.carrierDeadlineExtensions,
                                nowMs,
                              })}
                            </span>
                            {sub.status === 'dispatched' && onExtendCarrierDeadline && (
                              <button
                                type="button"
                                disabled={extendingSubId === sub.id}
                                onClick={async () => {
                                  setExtendingSubId(sub.id);
                                  try {
                                    await onExtendCarrierDeadline(linkedOrder, sub);
                                    setFeedback(
                                      `Prazo da transportadora do subpedido ${sub.subOrderCode} prorrogado em +5 dias.`
                                    );
                                  } finally {
                                    setExtendingSubId(null);
                                  }
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                              >
                                <Clock className="h-3 w-3" />
                                {extendingSubId === sub.id ? 'Prorrogando...' : '+5 dias (Prorrogar)'}
                              </button>
                            )}
                          </div>
                        )}
                        {savedReceiptUrl ? (
                          brokenReceiptUrls[savedReceiptUrl] ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                              Não foi possível exibir a imagem do comprovante neste aparelho.{' '}
                              <button
                                type="button"
                                onClick={() =>
                                  setBrokenReceiptUrls((prev) => ({
                                    ...prev,
                                    [savedReceiptUrl]: false,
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
                              onClick={() => setZoomReceiptUrl(savedReceiptUrl)}
                              className="group relative block w-full max-w-xs overflow-hidden rounded-lg border border-emerald-200 bg-white text-left"
                            >
                              <img
                                src={savedReceiptUrl}
                                alt="Canhoto de entrega"
                                onError={() =>
                                  setBrokenReceiptUrls((prev) => ({
                                    ...prev,
                                    [savedReceiptUrl]: true,
                                  }))
                                }
                                className="max-h-44 w-full object-contain bg-white"
                              />
                              <span className="flex items-center justify-center gap-1.5 border-t border-emerald-100 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#0D2B3E] group-hover:bg-slate-50">
                                <ImageIcon className="h-3.5 w-3.5" />
                                Ampliar foto do comprovante
                              </span>
                            </button>
                          )
                        ) : (
                          <p className="text-[11px] text-slate-600">
                            Despacho registrado sem foto anexada.
                          </p>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-3 border-t border-slate-100 pt-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <input
                          type="text"
                          value={receiptNotes[sub.id] ?? ''}
                          onChange={(e) =>
                            setReceiptNotes((prev) => ({
                              ...prev,
                              [sub.id]: e.target.value,
                            }))
                          }
                          placeholder="Observação / Nº do conhecimento ou canhoto"
                          className="h-10 rounded-xl border border-slate-200 px-3 text-xs focus:border-[#0E7A34] focus:outline-none"
                        />

                        <input
                          type="number"
                          min="1"
                          max="180"
                          value={
                            dispatchDeadlineDays[sub.id] ??
                            (sub.carrierDeadlineDays ? String(sub.carrierDeadlineDays) : '')
                          }
                          onChange={(e) =>
                            setDispatchDeadlineDays((prev) => ({
                              ...prev,
                              [sub.id]: e.target.value,
                            }))
                          }
                          placeholder={
                            sub.carrierDeadlineDays
                              ? `Prazo: ${sub.carrierDeadlineDays} dias`
                              : 'Prazo transportadora (dias)'
                          }
                          className="h-10 rounded-xl border border-slate-200 px-3 font-mono text-xs focus:border-[#0E7A34] focus:outline-none"
                        />

                        <label className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:border-[#0E7A34]">
                          <Camera className="h-4 w-4" />
                          <span>
                            {compressingReceiptSubId === sub.id
                              ? 'Preparando foto...'
                              : receiptImages[sub.id]
                                ? 'Trocar foto do canhoto'
                                : 'Anexar foto do canhoto'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            disabled={compressingReceiptSubId === sub.id}
                            onChange={(e) => void handleReceiptPhotoUpload(sub.id, e)}
                            className="hidden"
                          />
                        </label>
                      </div>

                      {receiptImages[sub.id] && (
                        <div className="relative inline-block overflow-hidden rounded-xl border border-emerald-200 bg-white">
                          <img
                            src={receiptImages[sub.id]}
                            alt="Prévia do comprovante"
                            className="max-h-36 max-w-xs object-contain bg-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setReceiptImages((prev) => {
                                const next = { ...prev };
                                delete next[sub.id];
                                return next;
                              })
                            }
                            className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                            aria-label="Remover foto do comprovante"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}

                      {receiptErrorsBySub[sub.id] && (
                        <p className="text-[11px] font-semibold text-rose-600">
                          {receiptErrorsBySub[sub.id]}
                        </p>
                      )}

                      <button
                        type="button"
                        disabled={
                          dispatchingSubId === sub.id || compressingReceiptSubId === sub.id
                        }
                        onClick={async () => {
                          const rawDays =
                            dispatchDeadlineDays[sub.id] ??
                            (sub.carrierDeadlineDays ? String(sub.carrierDeadlineDays) : '');
                          const parsedDays = rawDays.trim()
                            ? Math.min(180, Math.max(1, Math.round(Number(rawDays) || 7)))
                            : undefined;
                          setDispatchingSubId(sub.id);
                          setReceiptErrorsBySub((prev) => ({ ...prev, [sub.id]: '' }));
                          try {
                            const ok = await onDispatchSubOrder(
                              sub,
                              receiptNotes[sub.id]?.trim() || 'Mercadoria despachada',
                              receiptImages[sub.id],
                              parsedDays
                            );
                            if (ok !== false) {
                              setReceiptImages((prev) => {
                                const next = { ...prev };
                                delete next[sub.id];
                                return next;
                              });
                              setReceiptNotes((prev) => {
                                const next = { ...prev };
                                delete next[sub.id];
                                return next;
                              });
                              setFeedback(
                                `Subpedido ${sub.subOrderCode} marcado como despachado.`
                              );
                            }
                          } catch (err) {
                            const msg =
                              err instanceof Error
                                ? err.message
                                : 'Não foi possível enviar o comprovante. Tente novamente.';
                            setReceiptErrorsBySub((prev) => ({ ...prev, [sub.id]: msg }));
                            setFeedback(msg);
                          } finally {
                            setDispatchingSubId((cur) => (cur === sub.id ? null : cur));
                          }
                        }}
                        className="h-10 w-full rounded-xl bg-[#0D2B3E] text-xs font-semibold text-white hover:bg-[#143d57] disabled:opacity-50"
                      >
                        {dispatchingSubId === sub.id
                          ? 'Enviando comprovante...'
                          : 'Confirmar Despacho e Enviar Comprovante'}
                      </button>
                    </div>
                  );
                })()}

                {(linkedOrder?.orderAgreementHistory?.length ?? 0) > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#0D2B3E]">
                      <History className="h-3.5 w-3.5" />
                      Último registro do pedido:{' '}
                    </span>
                    <span>
                      {
                        linkedOrder!.orderAgreementHistory![
                          linkedOrder!.orderAgreementHistory!.length - 1
                        ]?.summary
                      }
                    </span>
                  </div>
                )}

                {onOpenHelp && (
                  <div className="flex justify-end border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenHelp({
                          defaultTab: 'ticket',
                          orderId: sub.parentOrderId,
                          orderCode: sub.subOrderCode,
                          reason: 'Dúvida sobre Pedido',
                        })
                      }
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#0D2B3E]"
                    >
                      <HelpCircle className="h-3.5 w-3.5" />
                      Precisa de ajuda?
                    </button>
                  </div>
                )}
              </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: LAYER 1 FINANCE (F06) */}
      {activeTab === 'finance' && (
        <div className="space-y-4">
          <WalletIdSplitCard
            currentWalletId={profile.asaasWalletId}
            onSaveWalletId={onSaveWalletId}
            roleHint="Informe a Wallet ID da conta Asaas da fábrica para receber o Split automático."
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <span className="text-xs font-semibold text-slate-500">
                A Receber das Vendas
              </span>
              <p className="mt-1 font-mono text-2xl font-bold text-[#0D2B3E] tabular-nums">
                {formatBRL(totalToReceive)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <span className="text-xs font-semibold text-slate-500">
                Recebido / Quitado
              </span>
              <p className="mt-1 font-mono text-2xl font-bold text-[#0E7A34] tabular-nums">
                {formatBRL(totalReceived)}
              </p>
            </div>
          </div>

          {myPayments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              Nenhum lançamento financeiro de pedidos ainda.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {myPayments.map((pay) => {
                const linkedOrder = orders.find((o) => o.id === pay.orderId);
                const splitPreview = linkedOrder
                  ? calculateOrderSplit({
                      orderTotal: linkedOrder.buyerFinalTotal,
                      factoryCostTotal: linkedOrder.factoryCostTotal,
                      paymentMethod: linkedOrder.paymentMethod || 'pix',
                      installments: linkedOrder.installments || 1,
                      isDirectManufacturerSale:
                        linkedOrder.factoryIds.length === 1 &&
                        linkedOrder.factoryIds[0] === linkedOrder.resellerId &&
                        Math.abs(linkedOrder.buyerFinalTotal - linkedOrder.factoryCostTotal) < 0.01,
                    })
                  : null;
                const factoryNet =
                  typeof pay.netAmount === 'number'
                    ? pay.netAmount
                    : splitPreview?.factoryNetTotal ?? pay.amount;
                const resellerNet =
                  linkedOrder?.splitResellerNet ?? splitPreview?.resellerNetTotal;
                const statusInfo = formatAsaasStatusLabel(
                  linkedOrder?.asaasChargeStatus || pay.asaasChargeStatus || pay.status
                );

                return (
                  <div
                    key={pay.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900">
                          {pay.subOrderCode || pay.orderCode} · {pay.counterpartyName}
                        </p>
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

                      <p className="font-mono text-xs text-slate-500 tabular-nums">
                        Vencimento: {pay.dueDate} · Valor Bruto:{' '}
                        <strong className="text-slate-900">{formatBRL(pay.amount)}</strong>
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] tabular-nums">
                        <span className="text-[#0D2B3E]">
                          Líquido Fabricante: <strong>{formatBRL(factoryNet)}</strong>
                        </span>
                        {typeof resellerNet === 'number' && resellerNet > 0 && (
                          <span className="text-[#0E7A34]">
                            Líquido Vendedor: <strong>{formatBRL(resellerNet)}</strong>
                          </span>
                        )}
                        {typeof (pay.platformFeeGross ?? splitPreview?.platformGrossFee) ===
                          'number' && (
                          <span className="text-slate-600">
                            Taxa ChatFi:{' '}
                            <strong>
                              {formatBRL(
                                (pay.platformFeeGross ?? splitPreview?.platformGrossFee) || 0
                              )}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {pay.status === 'Cancelado' || linkedOrder?.status === 'cancelled' ? (
                        <span className="inline-flex h-9 items-center gap-1 rounded-lg bg-red-100 px-3 text-xs font-bold text-red-700">
                          <XCircle className="h-3.5 w-3.5" />
                          Cancelado
                        </span>
                      ) : (
                        <>
                          {onSyncAsaasStatus && linkedOrder && (
                            <button
                              type="button"
                              disabled={syncingPayId === pay.id}
                              onClick={async () => {
                                setSyncingPayId(pay.id);
                                try {
                                  await onSyncAsaasStatus(linkedOrder);
                                  setFeedback(
                                    `Status Asaas de ${pay.subOrderCode || pay.orderCode} atualizado.`
                                  );
                                } finally {
                                  setSyncingPayId(null);
                                }
                              }}
                              className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${
                                  syncingPayId === pay.id ? 'animate-spin' : ''
                                }`}
                              />
                              Verificar Asaas
                            </button>
                          )}
                          <select
                            value={pay.method}
                            onChange={(e) =>
                              void onUpdatePayment(pay.id, {
                                method: e.target.value as PaymentMethod,
                              })
                            }
                            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                          >
                            {(['À vista', 'Cartão', 'Cheque', 'Notinha'] as PaymentMethod[]).map(
                              (m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              )
                            )}
                          </select>
                          <select
                            value={pay.status}
                            onChange={(e) =>
                              void onUpdatePayment(pay.id, {
                                status: e.target.value as PaymentStatus,
                              })
                            }
                            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                          >
                            {(['Aguardando', 'Parcial', 'Quitado', 'Em Atraso', 'Cancelado'] as PaymentStatus[]).map(
                              (s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              )
                            )}
                          </select>
                        </>
                      )}

                      {onOpenHelp && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenHelp({
                              defaultTab: 'ticket',
                              orderId: pay.orderId,
                              orderCode: pay.subOrderCode || pay.orderCode,
                              reason: 'Problema com Pagamento / Pix',
                            })
                          }
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#0D2B3E]"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          Precisa de ajuda?
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: ADVERTISER PROFILE & OPTIONAL WHOLESALE POLICY */}
      {activeTab === 'policy' && (
        <>
        <form
          onSubmit={handleSavePolicySubmit}
          className="max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Perfil do Anunciante e Regra de Lote (Opcional)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              A regra de pedido mínimo é opcional e só aparece nos anúncios vendidos em grade/lote quando você ativá-la abaixo.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Nome do Anunciante / Loja / Fábrica
            </label>
            <input
              type="text"
              required
              value={factoryName}
              onChange={(e) => setFactoryName(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-[#0E7A34] focus:outline-none"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-800">
            <input
              type="checkbox"
              checked={useWholesaleMinimum}
              onChange={(e) => setUseWholesaleMinimum(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0E7A34]"
            />
            Exigir pedido mínimo para vendas em atacado / lote
          </label>

          {useWholesaleMinimum && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Tipo de mínimo
                  </label>
                  <select
                    value={policyType}
                    onChange={(e) =>
                      setPolicyType(e.target.value as MinimumDeliveryPolicy['type'])
                    }
                    className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                  >
                    <option value="boxes">Quantidade de caixas</option>
                    <option value="pieces">Quantidade de peças/pares</option>
                    <option value="amount">Valor mínimo em R$</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Valor mínimo
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={policyValue}
                    onChange={(e) => setPolicyValue(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={allowPickup}
                  onChange={(e) => setAllowPickup(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0E7A34]"
                />
                Aceitar retirada no local
              </label>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="h-11 w-full rounded-xl bg-[#0E7A34] text-xs font-semibold text-white hover:bg-[#0B5D27] disabled:opacity-50"
          >
            Salvar Configurações
          </button>
        </form>
        <div className="mt-4 max-w-xl">
          <StorefrontProtectionCard
            profile={profile}
            onDeleteOwnStorefront={onDeleteOwnStorefront}
          />
        </div>
        </>
      )}
      {/* TAB: RESELLER APPROVAL & AUTHORIZATION */}
      {activeTab === 'resellers' && (
        <div className="space-y-5">
          {/* Pending Requests */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Solicitações Pendentes ({pendingResellers.length})
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Vendedores só conseguem exibir os produtos da sua fábrica na vitrine depois que você clicar em &ldquo;Aceitar Vendedor&rdquo;.
                </p>
              </div>
            </div>

            {pendingResellers.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                Nenhuma solicitação pendente de aprovação no momento.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {pendingResellers.map((conn) => {
                  const busy = respondingConnId === conn.id;
                  const seller = resolveResellerIdentity(conn);
                  return (
                    <div
                      key={conn.id}
                      className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-start gap-3">
                        {seller.avatarUrl ? (
                          <img
                            src={seller.avatarUrl}
                            alt={seller.primaryName}
                            className="h-10 w-10 shrink-0 rounded-full object-cover border border-amber-200"
                          />
                        ) : (
                          <div
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                            style={{ backgroundColor: seller.avatarBg }}
                          >
                            {seller.initials}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-slate-900 break-words">
                              {seller.primaryName}
                            </h3>
                            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              Pendente
                            </span>
                          </div>
                          {seller.secondaryStorefront && (
                            <p className="text-xs font-medium text-slate-700">
                              Vitrine: {seller.secondaryStorefront}
                            </p>
                          )}
                          {seller.contactAlias && (
                            <p className="text-[11px] text-slate-600">
                              Na sua agenda: {seller.contactAlias}
                            </p>
                          )}
                          {seller.contactIdentifier && (
                            <p className="text-[11px] font-medium text-slate-500">
                              {seller.contactIdentifier}
                            </p>
                          )}
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Solicitou autorização para vender o catálogo da sua fábrica acima do seu preço de fábrica.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResellerDecision(conn, 'approved')}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0E7A34] px-3.5 text-xs font-semibold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          {busy ? 'Salvando...' : 'Aceitar Vendedor'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResellerDecision(conn, 'rejected')}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          <XCircle className="h-4 w-4" />
                          Recusar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Approved Resellers */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900">
              Vendedores Aprovados ({approvedResellers.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Estes vendedores têm permissão ativa para publicar os seus produtos. Você pode desvincular a parceria quando desejar — desvincular encerra apenas o vínculo comercial, sem apagar a vitrine de ninguém.
            </p>

            {approvedResellers.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                Nenhum vendedor aprovado ainda.
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {approvedResellers.map((conn) => {
                  const busy = respondingConnId === conn.id || unlinkingConnId === conn.id;
                  const seller = resolveResellerIdentity(conn);
                  const resellerDisplayName = seller.primaryName;
                  return (
                    <div
                      key={conn.id}
                      className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/30 p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-3">
                          {seller.avatarUrl ? (
                            <img
                              src={seller.avatarUrl}
                              alt={resellerDisplayName}
                              className="h-10 w-10 shrink-0 rounded-full object-cover border border-emerald-200"
                            />
                          ) : (
                            <div
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                              style={{ backgroundColor: seller.avatarBg }}
                            >
                              {seller.initials}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-bold text-slate-900 break-words">
                                {resellerDisplayName}
                              </h3>
                              <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-[#0E7A34]">
                                Aprovado
                              </span>
                              {conn.paused && (
                                <span className="rounded-md bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">
                                  Pausado pelo vendedor
                                </span>
                              )}
                            </div>
                            {seller.secondaryStorefront && (
                              <p className="text-xs font-medium text-slate-700">
                                Vitrine: {seller.secondaryStorefront}
                              </p>
                            )}
                            {seller.contactAlias && (
                              <p className="text-[11px] text-slate-600">
                                Na sua agenda: {seller.contactAlias}
                              </p>
                            )}
                            {seller.contactIdentifier && (
                              <p className="text-[11px] font-medium text-slate-500">
                                {seller.contactIdentifier}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setConfirmUnlinkConnId((prev) => (prev === conn.id ? null : conn.id))
                          }
                          className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          {busy ? 'Desvinculando...' : 'Desvincular Vendedor'}
                        </button>
                      </div>

                      {confirmUnlinkConnId === conn.id && (
                        <div className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                          <div className="text-amber-950">
                            <p className="font-bold">
                              Desvincular parceria com {resellerDisplayName}?
                            </p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900">
                              Desvincular encerra apenas a parceria comercial entre vocês. Nenhuma vitrine (sua ou do vendedor) será apagada.
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmUnlinkConnId(null)}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                if (onUnlinkConnection) {
                                  setUnlinkingConnId(conn.id);
                                  try {
                                    await onUnlinkConnection(conn);
                                    setConfirmUnlinkConnId(null);
                                    setFeedback(
                                      `Parceria com "${resellerDisplayName}" desvinculada. Nenhuma vitrine foi apagada.`
                                    );
                                  } finally {
                                    setUnlinkingConnId(null);
                                  }
                                } else {
                                  setConfirmUnlinkConnId(null);
                                  await handleResellerDecision(conn, 'rejected');
                                }
                              }}
                              className="h-8 rounded-lg bg-[#0D2B3E] px-3 text-xs font-bold text-white hover:bg-[#143d57] disabled:opacity-50"
                            >
                              Confirmar desvinculação
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Rejected / Unlinked Resellers */}
          {rejectedResellers.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">
                Recusados / Desvinculados ({rejectedResellers.length})
              </h2>
              <div className="mt-3 space-y-2.5">
                {rejectedResellers.map((conn) => {
                  const busy = respondingConnId === conn.id || unlinkingConnId === conn.id;
                  const seller = resolveResellerIdentity(conn);
                  const resellerDisplayName = seller.primaryName;
                  return (
                    <div
                      key={conn.id}
                      className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-start gap-3">
                        {seller.avatarUrl ? (
                          <img
                            src={seller.avatarUrl}
                            alt={resellerDisplayName}
                            className="h-9 w-9 shrink-0 rounded-full object-cover border border-slate-200"
                          />
                        ) : (
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                            style={{ backgroundColor: seller.avatarBg }}
                          >
                            {seller.initials}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-slate-800 break-words">
                              {resellerDisplayName}
                            </h3>
                            <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                              Recusado
                            </span>
                          </div>
                          {seller.secondaryStorefront && (
                            <p className="text-xs text-slate-600">
                              Vitrine: {seller.secondaryStorefront}
                            </p>
                          )}
                          {seller.contactIdentifier && (
                            <p className="text-[11px] text-slate-500">
                              {seller.contactIdentifier}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResellerDecision(conn, 'approved')}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#0E7A34] px-3 text-xs font-semibold text-white hover:bg-[#0B5D27] disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {busy ? 'Aprovando...' : 'Aprovar agora'}
                        </button>
                        {onUnlinkConnection && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setUnlinkingConnId(conn.id);
                              try {
                                await onUnlinkConnection(conn);
                                setFeedback(
                                  `Vínculo com "${resellerDisplayName}" removido. Nenhuma vitrine foi apagada.`
                                );
                              } finally {
                                setUnlinkingConnId(null);
                              }
                            }}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            <Unlink className="h-3.5 w-3.5" />
                            Desvincular
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {previewProduct && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={() => setPreviewProduct(null)}
        >
          <div
            className="relative flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  {previewProduct.name}
                </p>
                <p className="text-[11px] text-slate-500">
                  Foto {Math.min(previewPhotoIdx + 1, Math.max(1, previewImages.length))} de{' '}
                  {Math.max(1, previewImages.length)}
                  {loadingPreviewPhotos ? ' · Carregando mais fotos...' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProduct(null)}
                aria-label="Fechar galeria"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative flex h-72 items-center justify-center bg-white p-3 sm:h-96">
              <img
                src={previewImages[previewPhotoIdx] || previewProduct.imageUrl}
                alt={`${previewProduct.name} — foto ${previewPhotoIdx + 1}`}
                className="h-full w-full object-contain"
              />
              {previewImages.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewPhotoIdx(
                        (prev) => (prev - 1 + previewImages.length) % previewImages.length
                      )
                    }
                    aria-label="Foto anterior"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewPhotoIdx((prev) => (prev + 1) % previewImages.length)
                    }
                    aria-label="Próxima foto"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>
            {previewImages.length > 1 && (
              <div className="overflow-x-auto border-t border-slate-100 bg-slate-50 px-3 py-2">
                <div className="mx-auto flex w-max items-center gap-2">
                  {previewImages.map((img, idx) => (
                    <button
                      key={`prev-thumb-${idx}`}
                      type="button"
                      onClick={() => setPreviewPhotoIdx(idx)}
                      className={`flex h-12 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 bg-white p-0.5 transition ${
                        idx === previewPhotoIdx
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
                </div>
              </div>
            )}
          </div>
        </div>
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
    </div>
  );
};
