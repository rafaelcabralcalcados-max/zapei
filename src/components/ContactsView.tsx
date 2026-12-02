import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileUp,
  Loader2,
  MessageSquare,
  MoreVertical,
  Phone,
  RefreshCw,
  Search,
  Send,
  Share2,
  Smartphone,
  Store,
  Trash2,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import type { Contact, FactoryConnection, Product } from '../types/zapei';
import {
  PRODUCT_CATEGORIES,
  type MainCategoryId,
  inferProductSubcategory,
  normalizeProductCategory,
  searchMatchesCategoryOrProduct,
} from '../lib/categories';
import { CategoryIcon } from '../lib/categoryIcons';
import type { PhoneLookupResult, PublicDirectoryUser } from '../lib/firebase';
import { getVisibleCombinedStorefrontProducts } from '../lib/storefrontVisibility';
import {
  deduplicateContactsList,
  getContactDedupKeys,
  normalizeContactIdentifier,
} from '../lib/localContactsStore';
import {
  buildSmsInviteUrl,
  buildWhatsAppInviteUrl,
  formatPhoneDisplay,
  getNativeContactPickerStatus,
  normalizePhoneDigits,
  parseVCardText,
  pickRealDeviceContacts,
  shareRealZapeiInvite,
} from '../lib/phoneUtils';
import { getContactPresenceDisplay } from '../lib/presenceUtils';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';
import type { AvatarPreviewTarget } from './AvatarLightboxModal';
import { StarRatingBadge } from './StarRatingBadge';

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export interface ConversationPeerOption {
  uid: string;
  name: string;
  initials: string;
  avatarBg: string;
  avatarUrl?: string;
  phone?: string;
  virtualLine?: string;
  role: 'normal' | 'reseller' | 'manufacturer';
  hasStorefront: boolean;
  storefrontName?: string;
  deliveryPolicyLabel?: string;
  ratingAverage?: number;
  ratingCount?: number;
}

export interface SaveContactOutcome {
  matched: boolean;
  matchedName?: string;
  status?: 'added' | 'merged' | 'skipped';
  existingName?: string;
}

export interface BatchImportOutcome {
  total: number;
  added?: number;
  merged?: number;
  skipped?: number;
  matched: number;
  inFileDuplicates?: number;
}

interface ContactsViewProps {
  currentUserUid: string;
  contacts: Contact[];
  conversationPeers?: ConversationPeerOption[];
  directoryUsers: PublicDirectoryUser[];
  products?: Product[];
  connections?: FactoryConnection[];
  onLookupPhone: (rawPhone: string) => Promise<PhoneLookupResult | null>;
  onSaveContact: (name: string, phone: string) => Promise<SaveContactOutcome>;
  onImportBatchContacts: (
    entries: Array<{ name: string; phone: string }>
  ) => Promise<BatchImportOutcome>;
  onResyncContacts: () => Promise<number>;
  onMarkInvited: (contactId: string) => Promise<void>;
  onDeleteContact: (contactId: string) => Promise<void>;
  onOpenChat: (contact: Contact, avatarUrl?: string) => void;
  onOpenStorefront: (contact: Contact) => void;
  onStartCall: (contact: Contact, type: 'audio' | 'video', avatarUrl?: string) => void;
  onOpenConversationPeerChat?: (peer: ConversationPeerOption) => void;
  onOpenConversationPeerStorefront?: (peer: ConversationPeerOption) => void;
  onStartConversationPeerCall?: (peer: ConversationPeerOption, type: 'audio' | 'video') => void;
  onOpenDirectoryChat?: (user: PublicDirectoryUser) => void;
  onOpenDirectoryStorefront?: (user: PublicDirectoryUser) => void;
  onStartDirectoryCall?: (user: PublicDirectoryUser, type: 'audio' | 'video') => void;
  onOpenDirectFoundChat: (found: PhoneLookupResult, rawPhone: string) => Promise<void>;
  onStartDirectFoundCall: (
    found: PhoneLookupResult,
    rawPhone: string,
    type: 'audio' | 'video'
  ) => Promise<void>;
  onBrowseStorefronts?: () => void;
  onSearchDirectory?: (params: {
    queryText: string;
    category: MainCategoryId | 'Todas' | null;
    storefrontsOnly: boolean;
  }) => Promise<void> | void;
  onLoadMoreDirectory?: () => Promise<void> | void;
  directoryLoading?: boolean;
  directoryHasMore?: boolean;
  onPreviewAvatar?: (target: AvatarPreviewTarget) => void;
  storefrontItemCountByUid?: Map<string, number>;
}

function formatBatchImportFeedback(res: BatchImportOutcome): {
  tone: 'success' | 'info';
  text: string;
} {
  const added = res.added ?? res.total;
  const merged = res.merged ?? 0;
  const skipped = res.skipped ?? 0;
  const inFileDups = res.inFileDuplicates ?? 0;
  const existingTotal = merged + skipped;

  if (added === 0 && merged === 0 && skipped > 0) {
    return {
      tone: 'info',
      text:
        skipped === 1
          ? 'Este contato já estava na sua lista e foi ignorado para evitar duplicata.'
          : `Todos os ${skipped} contatos já estavam na sua lista e foram ignorados sem criar duplicatas.`,
    };
  }

  if (added === 0 && merged > 0) {
    return {
      tone: 'info',
      text: `Nenhum contato novo — ${merged} contato(s) já existente(s) mesclado(s)${
        skipped > 0 ? ` e ${skipped} ignorado(s)` : ''
      } sem duplicar.`,
    };
  }

  const parts: string[] = [];
  parts.push(`${added} novo(s) contato(s) adicionado(s)`);
  if (existingTotal > 0) {
    const label =
      merged > 0 && skipped > 0
        ? `${merged} mesclado(s) e ${skipped} ignorado(s)`
        : merged > 0
          ? `${merged} já existente(s) mesclado(s)`
          : `${skipped} já existente(s) ignorado(s)`;
    parts.push(`${label} sem duplicar`);
  }
  if (res.matched > 0) {
    parts.push(`${res.matched} no ChatFi`);
  }
  if (inFileDups > 0) {
    parts.push(`${inFileDups} repetido(s) no arquivo ignorado(s)`);
  }
  return {
    tone: 'success',
    text: `${parts.join(' · ')}.`,
  };
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  currentUserUid,
  contacts,
  conversationPeers = [],
  directoryUsers,
  products = [],
  connections = [],
  onLookupPhone,
  onSaveContact,
  onImportBatchContacts,
  onResyncContacts,
  onMarkInvited,
  onDeleteContact,
  onOpenChat,
  onOpenStorefront,
  onStartCall,
  onOpenConversationPeerChat,
  onOpenConversationPeerStorefront,
  onStartConversationPeerCall,
  onOpenDirectoryChat,
  onOpenDirectoryStorefront,
  onOpenDirectFoundChat,
  onStartDirectFoundCall,
  onBrowseStorefronts,
  onSearchDirectory,
  onLoadMoreDirectory,
  directoryLoading = false,
  directoryHasMore = false,
  onPreviewAvatar,
  storefrontItemCountByUid,
}) => {
  const vcfInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [selectedDirectoryCategory, setSelectedDirectoryCategory] = useState<
    'Todas' | MainCategoryId | null
  >(null);
  const [selectedDirectorySubcategory, setSelectedDirectorySubcategory] =
    useState<string>('Todas');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [invitePickerContactId, setInvitePickerContactId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [savingPeerUid, setSavingPeerUid] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState('');
  const [statusFeedbackTone, setStatusFeedbackTone] = useState<'success' | 'info' | 'error'>(
    'success'
  );
  const [liveLookupBusy, setLiveLookupBusy] = useState(false);
  const [liveLookupResult, setLiveLookupResult] = useState<PhoneLookupResult | null>(null);
  const [liveLookupCheckedPhone, setLiveLookupCheckedPhone] = useState('');

  const pickerStatus = getNativeContactPickerStatus();
  const isIOS = pickerStatus === 'unsupported_ios';
  const isIframeBlocked = pickerStatus === 'iframe_blocked';
  const isNativeAndroidSupported = pickerStatus === 'supported';

  useSystemBackHandler(
    showAddForm || showMoreMenu || invitePickerContactId !== null,
    () => {
      setShowAddForm(false);
      setShowMoreMenu(false);
      setInvitePickerContactId(null);
    },
    BACK_PRIORITY.PANEL_SUBTAB
  );
  useSystemBackHandler(
    selectedDirectoryCategory !== null,
    () => {
      setSelectedDirectoryCategory(null);
      setSelectedDirectorySubcategory('Todas');
    },
    BACK_PRIORITY.PANEL_SUBTAB - 1,
    selectedDirectoryCategory || ''
  );

  const directoryByUid = useMemo(() => {
    const map = new Map<string, PublicDirectoryUser>();
    for (const u of directoryUsers) {
      map.set(u.uid, u);
    }
    return map;
  }, [directoryUsers]);

  // Defensive UI-level strict deduplication of saved/imported contacts
  const dedupedContacts = useMemo(() => deduplicateContactsList(contacts), [contacts]);

  // Canonical key set of every saved/imported contact (uid + normalized digits + virtual line + phoneHash)
  const savedContactCanonicalKeys = useMemo(() => {
    const set = new Set<string>();
    for (const c of dedupedContacts) {
      const dir = c.matchedUid ? directoryByUid.get(c.matchedUid) : undefined;
      for (const k of getContactDedupKeys({
        phone: c.phone,
        phoneHash: c.phoneHash,
        matchedUid: c.matchedUid,
        virtualLine: dir?.virtualLine,
      })) {
        set.add(k);
      }
    }
    return set;
  }, [dedupedContacts, directoryByUid]);

  const searchDigits = search.replace(/\D/g, '');
  const trimmedSearchUpper = search.trim().toUpperCase();
  const looksLikeVirtualLineQuery = /^(CFI|ZAP)-?\d{4}-?\d{4}$/.test(trimmedSearchUpper);
  const looksLikePhoneQuery =
    looksLikeVirtualLineQuery ||
    (searchDigits.length >= 10 && !/[a-zA-ZÀ-ÿ]/.test(search.trim()));

  useEffect(() => {
    if (!looksLikePhoneQuery) {
      setLiveLookupResult(null);
      setLiveLookupCheckedPhone('');
      setLiveLookupBusy(false);
      return undefined;
    }

    if (!looksLikeVirtualLineQuery) {
      const normalized = normalizePhoneDigits(search);
      if (normalized.length < 10) return undefined;
    }

    let cancelled = false;
    setLiveLookupBusy(true);
    const timer = window.setTimeout(async () => {
      const canonicalInfo = normalizeContactIdentifier(search);
      const label = canonicalInfo.display || formatPhoneDisplay(search);
      try {
        const found = await onLookupPhone(
          canonicalInfo.kind === 'vline' ? canonicalInfo.canonical : search
        );
        if (cancelled) return;
        setLiveLookupResult(found && found.uid !== currentUserUid ? found : null);
        setLiveLookupCheckedPhone(label);
      } catch {
        if (!cancelled) {
          setLiveLookupResult(null);
          setLiveLookupCheckedPhone(label);
        }
      } finally {
        if (!cancelled) setLiveLookupBusy(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    search,
    looksLikePhoneQuery,
    looksLikeVirtualLineQuery,
    currentUserUid,
    onLookupPhone,
  ]);

  const normalizedQuery = normalizeSearchText(search);

  const filtered = useMemo(
    () =>
      dedupedContacts.filter((c) => {
        if (!normalizedQuery) return true;
        const dir = c.matchedUid ? directoryByUid.get(c.matchedUid) : undefined;
        const qDigits = search.replace(/\D/g, '');
        return (
          normalizeSearchText(c.name).includes(normalizedQuery) ||
          c.phone.toLowerCase().includes(normalizedQuery) ||
          (qDigits.length >= 4 && normalizePhoneDigits(c.phone).includes(qDigits)) ||
          normalizeSearchText(c.storefrontName || '').includes(normalizedQuery) ||
          (dir ? normalizeSearchText(dir.displayName).includes(normalizedQuery) : false) ||
          (dir?.virtualLine
            ? normalizeSearchText(dir.virtualLine).includes(normalizedQuery)
            : false)
        );
      }),
    [dedupedContacts, directoryByUid, normalizedQuery, search]
  );

  const onZapeiContacts = useMemo(
    () =>
      filtered
        .filter((c) => c.onZapei)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [filtered]
  );

  const inviteContacts = useMemo(
    () =>
      filtered
        .filter((c) => !c.onZapei)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [filtered]
  );

  // Safe, separate list of people from already-started conversations who are NOT already in saved/imported contacts
  const unlistedConversationPeers = useMemo(() => {
    const seenPeerKeys = new Set<string>();
    const list: ConversationPeerOption[] = [];
    const qDigits = search.replace(/\D/g, '');

    for (const peer of conversationPeers) {
      if (!peer.uid || peer.uid === currentUserUid) continue;
      const dir = directoryByUid.get(peer.uid);
      const peerVline = peer.virtualLine || dir?.virtualLine;
      const peerKeys = getContactDedupKeys({
        phone: peer.phone || '',
        phoneHash: '',
        matchedUid: peer.uid,
        virtualLine: peerVline,
      });

      // Never duplicate anyone already in the user's saved/imported contacts
      if (peerKeys.some((k) => savedContactCanonicalKeys.has(k))) continue;
      // Never duplicate within conversationPeers itself
      if (peerKeys.some((k) => seenPeerKeys.has(k))) continue;
      for (const k of peerKeys) seenPeerKeys.add(k);

      if (normalizedQuery) {
        const matchesQuery =
          normalizeSearchText(peer.name).includes(normalizedQuery) ||
          normalizeSearchText(peer.storefrontName || '').includes(normalizedQuery) ||
          (peer.phone ? peer.phone.toLowerCase().includes(normalizedQuery) : false) ||
          (peer.phone && qDigits.length >= 4 && normalizePhoneDigits(peer.phone).includes(qDigits)) ||
          (peerVline ? normalizeSearchText(peerVline).includes(normalizedQuery) : false);
        if (!matchesQuery) continue;
      }

      list.push({
        ...peer,
        virtualLine: peerVline,
      });
    }

    return list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [
    conversationPeers,
    currentUserUid,
    directoryByUid,
    savedContactCanonicalKeys,
    normalizedQuery,
    search,
  ]);

  const storefrontCatalogByUid = useMemo(() => {
    const map = new Map<string, Product[]>();
    for (const user of directoryUsers) {
      if (!user.hasStorefront || user.commercialBanned || user.uid === currentUserUid) continue;
      if (user.role === 'manufacturer' || user.role === 'reseller') {
        map.set(
          user.uid,
          getVisibleCombinedStorefrontProducts(user.uid, products, connections)
        );
      }
    }
    return map;
  }, [directoryUsers, products, connections, currentUserUid]);

  const activeDirCatDef = useMemo(
    () =>
      selectedDirectoryCategory && selectedDirectoryCategory !== 'Todas'
        ? PRODUCT_CATEGORIES.find((c) => c.id === selectedDirectoryCategory) ?? null
        : null,
    [selectedDirectoryCategory]
  );

  const showStorefrontDirectoryResults =
    selectedDirectoryCategory !== null ||
    (!looksLikePhoneQuery && normalizedQuery.length >= 2);

  useEffect(() => {
    if (!showStorefrontDirectoryResults) return undefined;
    onBrowseStorefronts?.();
    if (!onSearchDirectory) return undefined;
    const timer = window.setTimeout(() => {
      void onSearchDirectory({
        queryText: search.trim(),
        category: selectedDirectoryCategory,
        storefrontsOnly: true,
      });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [
    showStorefrontDirectoryResults,
    onBrowseStorefronts,
    onSearchDirectory,
    search,
    selectedDirectoryCategory,
  ]);

  const filteredDirectoryStorefronts = useMemo(() => {
    if (!showStorefrontDirectoryResults) return [];
    const results: Array<{
      user: PublicDirectoryUser;
      matchingCount: number;
      totalProducts: number;
      categories: MainCategoryId[];
    }> = [];

    for (const user of directoryUsers) {
      if (!user.hasStorefront || user.commercialBanned || user.uid === currentUserUid) continue;
      const items = storefrontCatalogByUid.get(user.uid) ?? [];
      if (items.length === 0) continue;
      const catSet = new Set<MainCategoryId>();
      for (const p of items) {
        catSet.add(normalizeProductCategory(p.category));
      }

      const matchingProducts = items.filter((p) => {
        const mainCat = normalizeProductCategory(p.category);
        const subCat = inferProductSubcategory(p.category, p.subcategory);
        if (
          selectedDirectoryCategory &&
          selectedDirectoryCategory !== 'Todas' &&
          mainCat !== selectedDirectoryCategory
        ) {
          return false;
        }
        if (selectedDirectorySubcategory !== 'Todas') {
          const matchesBabyAudience =
            selectedDirectorySubcategory.toLowerCase().includes('baby') &&
            (p.specsSummary || '').toLowerCase().includes('público: baby');
          if (subCat !== selectedDirectorySubcategory && !matchesBabyAudience) {
            return false;
          }
        }
        if (normalizedQuery) {
          const storeTextMatch =
            normalizeSearchText(user.storefrontName || user.displayName).includes(
              normalizedQuery
            ) || normalizeSearchText(user.displayName).includes(normalizedQuery);
          if (storeTextMatch) return true;
          const prodMatch =
            normalizeSearchText(p.name).includes(normalizedQuery) ||
            normalizeSearchText(p.specsSummary || '').includes(normalizedQuery) ||
            searchMatchesCategoryOrProduct(normalizedQuery, p.category, subCat);
          return prodMatch;
        }
        return true;
      });

      const storeMatchesQueryDirectly =
        normalizedQuery.length >= 2 &&
        (selectedDirectoryCategory === null || selectedDirectoryCategory === 'Todas') &&
        (normalizeSearchText(user.storefrontName || '').includes(normalizedQuery) ||
          normalizeSearchText(user.displayName).includes(normalizedQuery));

      if (matchingProducts.length > 0 || storeMatchesQueryDirectly) {
        results.push({
          user,
          matchingCount: matchingProducts.length,
          totalProducts: items.length,
          categories: Array.from(catSet),
        });
      } else if (selectedDirectoryCategory === 'Todas' && !normalizedQuery) {
        results.push({
          user,
          matchingCount: items.length,
          totalProducts: items.length,
          categories: Array.from(catSet),
        });
      }
    }

    return results.sort((a, b) => b.matchingCount - a.matchingCount);
  }, [
    showStorefrontDirectoryResults,
    directoryUsers,
    currentUserUid,
    storefrontCatalogByUid,
    selectedDirectoryCategory,
    selectedDirectorySubcategory,
    normalizedQuery,
  ]);

  const handleSyncPhonebook = async () => {
    setShowMoreMenu(false);
    setStatusFeedback('');

    if (!isNativeAndroidSupported) {
      vcfInputRef.current?.click();
      return;
    }

    setBusy(true);
    try {
      const picked = await pickRealDeviceContacts();
      if (picked.length === 0) {
        setStatusFeedbackTone('info');
        setStatusFeedback('Nenhum contato com número válido foi selecionado.');
        return;
      }
      const res = await onImportBatchContacts(picked);
      const formatted = formatBatchImportFeedback(res);
      setStatusFeedbackTone(formatted.tone);
      setStatusFeedback(formatted.text);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_CANCELLED_CONTACT_PICKER') {
        return;
      }
      vcfInputRef.current?.click();
    } finally {
      setBusy(false);
    }
  };

  const handleImportVcfContacts = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setStatusFeedback('');
    try {
      const content = await file.text();
      const parsed = parseVCardText(content);
      if (parsed.length === 0) {
        setStatusFeedbackTone('error');
        setStatusFeedback('Nenhum contato com telefone válido foi encontrado neste arquivo .vcf.');
        return;
      }
      const res = await onImportBatchContacts(parsed);
      const formatted = formatBatchImportFeedback(res);
      setStatusFeedbackTone(formatted.tone);
      setStatusFeedback(formatted.text);
    } catch {
      setStatusFeedbackTone('error');
      setStatusFeedback('Não foi possível ler o arquivo .vcf selecionado.');
    } finally {
      setBusy(false);
    }
  };

  const handleResync = async () => {
    setShowMoreMenu(false);
    setBusy(true);
    setStatusFeedback('');
    try {
      const matched = await onResyncContacts();
      setStatusFeedbackTone('success');
      setStatusFeedback(`Lista atualizada: ${matched} contato(s) no ChatFi.`);
    } finally {
      setBusy(false);
    }
  };

  const handleAddSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    const cleanPhone = newPhone.trim();
    if (!cleanName || !cleanPhone) return;

    const idInfo = normalizeContactIdentifier(cleanPhone);
    if (idInfo.kind === 'empty') {
      setStatusFeedbackTone('error');
      setStatusFeedback('Informe um telefone válido com DDD ou uma Linha Virtual (CFI-XXXX-XXXX).');
      return;
    }

    setBusy(true);
    setStatusFeedback('');
    try {
      const res = await onSaveContact(cleanName, idInfo.display);
      if (res.status === 'skipped') {
        setStatusFeedbackTone('info');
        setStatusFeedback(
          `${res.existingName || cleanName} já consta na sua lista — contato ignorado para evitar duplicata.`
        );
      } else if (res.status === 'merged') {
        setStatusFeedbackTone('info');
        setStatusFeedback(
          `Contato já existente (${res.existingName || cleanName}) foi mesclado e atualizado sem criar duplicata.`
        );
      } else {
        setStatusFeedbackTone('success');
        setStatusFeedback(
          res.matched
            ? `${cleanName} adicionado e encontrado no ChatFi!`
            : `${cleanName} adicionado na lista para convidar.`
        );
      }
      setNewName('');
      setNewPhone('');
      setShowAddForm(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConversationPeer = async (peer: ConversationPeerOption) => {
    const identifier = peer.phone || peer.virtualLine;
    if (!identifier) {
      setStatusFeedbackTone('info');
      setStatusFeedback(
        `${peer.name} não possui número ou Linha Virtual pública disponível para salvar na agenda.`
      );
      return;
    }
    setSavingPeerUid(peer.uid);
    try {
      const res = await onSaveContact(peer.name, identifier);
      if (res.status === 'skipped') {
        setStatusFeedbackTone('info');
        setStatusFeedback(
          `${res.existingName || peer.name} já constava na sua agenda e não foi duplicado.`
        );
      } else if (res.status === 'merged') {
        setStatusFeedbackTone('info');
        setStatusFeedback(
          `${peer.name} já existia na sua agenda e foi mesclado sem duplicar.`
        );
      } else {
        setStatusFeedbackTone('success');
        setStatusFeedback(`${peer.name} salvo na sua lista de contatos no ChatFi!`);
      }
    } finally {
      setSavingPeerUid(null);
    }
  };

  const handleInviteClick = async (contact: Contact) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const outcome = await shareRealZapeiInvite(contact.name, contact.phone);
      await onMarkInvited(contact.id);
      setStatusFeedbackTone('success');
      setStatusFeedback(
        outcome === 'shared'
          ? `Convite enviado para ${contact.name}!`
          : `Link de convite copiado para ${contact.name}.`
      );
      return;
    }
    setInvitePickerContactId((prev) => (prev === contact.id ? null : contact.id));
  };

  const liveLookupAlreadySaved = useMemo(() => {
    if (!liveLookupResult) return false;
    const dir = directoryByUid.get(liveLookupResult.uid);
    const keys = getContactDedupKeys({
      phone: search,
      phoneHash: '',
      matchedUid: liveLookupResult.uid,
      virtualLine: dir?.virtualLine,
    });
    return keys.some((k) => savedContactCanonicalKeys.has(k));
  }, [liveLookupResult, directoryByUid, search, savedContactCanonicalKeys]);

  const hasAnySavedContacts = dedupedContacts.length > 0;
  const hasVisiblePeople =
    onZapeiContacts.length > 0 ||
    inviteContacts.length > 0 ||
    unlistedConversationPeers.length > 0;

  return (
    <div className="mx-auto w-full max-w-4xl overflow-x-hidden px-3.5 py-4 pb-safe-nav sm:px-4 sm:py-5 md:pb-8">
      <input
        ref={vcfInputRef}
        type="file"
        accept=".vcf,text/vcard,text/x-vcard"
        onChange={(e) => void handleImportVcfContacts(e)}
        className="hidden"
      />

      {/* Clean WhatsApp-style Header & Search */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900">Contatos</h1>
            {(hasAnySavedContacts || unlistedConversationPeers.length > 0) && (
              <p className="text-xs text-slate-500">
                {onZapeiContacts.length} no ChatFi
                {inviteContacts.length > 0 ? ` · ${inviteContacts.length} para convidar` : ''}
                {unlistedConversationPeers.length > 0
                  ? ` · ${unlistedConversationPeers.length} de conversas`
                  : ''}
              </p>
            )}
          </div>

          <div className="relative flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v);
                setShowMoreMenu(false);
              }}
              className="flex h-9 items-center gap-1.5 rounded-xl bg-[#0E7A34] px-3 text-xs font-semibold text-white transition hover:bg-[#0B5D27]"
            >
              <UserPlus className="h-4 w-4" />
              <span>+ Novo</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              aria-label="Mais opções de contatos"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#0E7A34]" />
              ) : (
                <MoreVertical className="h-4 w-4" />
              )}
            </button>

            {showMoreMenu && (
              <div className="absolute right-0 top-11 z-30 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => void handleSyncPhonebook()}
                  disabled={busy}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  {isNativeAndroidSupported ? (
                    <Smartphone className="h-4 w-4 text-[#0E7A34]" />
                  ) : (
                    <FileUp className="h-4 w-4 text-[#0E7A34]" />
                  )}
                  <span>
                    {isNativeAndroidSupported
                      ? 'Sincronizar agenda do celular'
                      : 'Importar agenda (.vcf)'}
                  </span>
                </button>
                {hasAnySavedContacts && (
                  <button
                    type="button"
                    onClick={() => void handleResync()}
                    disabled={busy}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-4 w-4 text-slate-500" />
                    <span>Atualizar quem entrou no ChatFi</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    setShowMoreMenu(false);
                    const outcome = await shareRealZapeiInvite('', '');
                    setStatusFeedbackTone('success');
                    setStatusFeedback(
                      outcome === 'shared'
                        ? 'Convite do ChatFi compartilhado!'
                        : 'Link de convite copiado para compartilhar.'
                    );
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Share2 className="h-4 w-4 text-amber-600" />
                  <span>Compartilhar link do ChatFi</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {statusFeedback && (
          <div
            className={`mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
              statusFeedbackTone === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : statusFeedbackTone === 'info'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50 text-[#0E7A34]'
            }`}
          >
            <span>{statusFeedback}</span>
            <button
              type="button"
              onClick={() => setStatusFeedback('')}
              aria-label="Fechar aviso"
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Quick Add Phone Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddSingle}
            autoComplete="off"
            className="mt-3.5 grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
          >
            <input
              type="text"
              required
              autoComplete="off"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nome do contato"
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
            />
            <input
              type="text"
              required
              autoComplete="off"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="(37) 99999-9999 ou CFI-..."
              className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="h-10 flex-1 rounded-lg bg-[#0E7A34] px-4 text-xs font-semibold text-white hover:bg-[#0B5D27] disabled:opacity-50"
              >
                Salvar
              </button>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {/* Search Input */}
        <div className="relative mt-3.5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            inputMode="search"
            name="zapei_contact_search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar contato, telefone ou vitrine..."
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-10 text-sm text-slate-900 focus:border-[#0E7A34] focus:bg-white focus:outline-none"
          />
          {liveLookupBusy ? (
            <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#0E7A34]" />
          ) : search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Limpar busca"
              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Compact Storefront Category Strip */}
        <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Explorar vitrines por categoria
            </span>
            {selectedDirectoryCategory !== null && (
              <button
                type="button"
                onClick={() => {
                  setSelectedDirectoryCategory(null);
                  setSelectedDirectorySubcategory('Todas');
                }}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
              >
                Ocultar
              </button>
            )}
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedDirectoryCategory((prev) => (prev === 'Todas' ? null : 'Todas'));
                setSelectedDirectorySubcategory('Todas');
              }}
              className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold transition ${
                selectedDirectoryCategory === 'Todas'
                  ? 'bg-[#0E7A34] text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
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
                  setSelectedDirectoryCategory((prev) => (prev === cat.id ? null : cat.id));
                  setSelectedDirectorySubcategory('Todas');
                }}
                className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-semibold transition ${
                  selectedDirectoryCategory === cat.id
                    ? 'bg-[#0E7A34] text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <CategoryIcon categoryId={cat.id} className="h-3.5 w-3.5" />
                {cat.shortLabel}
              </button>
            ))}
          </div>

          {activeDirCatDef && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedDirectorySubcategory('Todas')}
                className={`min-h-[28px] shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold transition ${
                  selectedDirectorySubcategory === 'Todas'
                    ? 'bg-[#0D2B3E] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Tudo em {activeDirCatDef.shortLabel}
              </button>
              {activeDirCatDef.subcategories.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setSelectedDirectorySubcategory(sub)}
                  className={`min-h-[28px] shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold transition ${
                    selectedDirectorySubcategory === sub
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

        {/* Instant Live Lookup Result Card */}
        {looksLikePhoneQuery && !liveLookupBusy && liveLookupResult && (
          <div className="mt-3 flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              {liveLookupResult.avatarUrl ? (
                <img
                  src={liveLookupResult.avatarUrl}
                  alt={liveLookupResult.displayName}
                  className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-emerald-200"
                />
              ) : (
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                  style={{ backgroundColor: liveLookupResult.avatarColor || '#0E7A34' }}
                >
                  {liveLookupResult.initials}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-bold text-slate-900">
                    {liveLookupResult.displayName}
                  </span>
                  <span className="rounded-md bg-[#0E7A34] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    No ChatFi
                  </span>
                  <StarRatingBadge
                    average={liveLookupResult.ratingAverage}
                    count={liveLookupResult.ratingCount}
                    variant="inline"
                  />
                </div>
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  {liveLookupCheckedPhone}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void onOpenDirectFoundChat(liveLookupResult, search)}
                className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0E7A34] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B5D27]"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Conversar
              </button>
              <button
                type="button"
                onClick={() => void onStartDirectFoundCall(liveLookupResult, search, 'audio')}
                title="Ligação de voz"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-200 bg-white text-[#0E7A34] hover:bg-emerald-50"
              >
                <Phone className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void onStartDirectFoundCall(liveLookupResult, search, 'video')}
                title="Chamada de vídeo"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-200 bg-white text-[#0D2B3E] hover:bg-emerald-50"
              >
                <Video className="h-4 w-4" />
              </button>
              {liveLookupAlreadySaved ? (
                <span className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-[#0E7A34]">
                  <Check className="h-3.5 w-3.5" />
                  Na lista
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await onSaveContact(liveLookupResult.displayName, search);
                      if (res.status === 'skipped') {
                        setStatusFeedbackTone('info');
                        setStatusFeedback(
                          `${res.existingName || liveLookupResult.displayName} já consta na sua lista (não duplicado).`
                        );
                      } else if (res.status === 'merged') {
                        setStatusFeedbackTone('info');
                        setStatusFeedback(
                          `${liveLookupResult.displayName} mesclado com o contato já existente.`
                        );
                      } else {
                        setStatusFeedbackTone('success');
                        setStatusFeedback(`${liveLookupResult.displayName} salvo na sua lista.`);
                      }
                      setSearch('');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Salvar
                </button>
              )}
            </div>
          </div>
        )}

        {looksLikePhoneQuery && !liveLookupBusy && !liveLookupResult && liveLookupCheckedPhone && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <span>
              <strong className="font-mono text-slate-800">{liveLookupCheckedPhone}</strong> ainda não está no ChatFi.
            </span>
            <button
              type="button"
              onClick={async () => {
                await shareRealZapeiInvite(liveLookupCheckedPhone, search);
                setStatusFeedbackTone('success');
                setStatusFeedback(`Convite preparado para ${liveLookupCheckedPhone}.`);
              }}
              className="inline-flex items-center gap-1 font-semibold text-[#0E7A34] hover:underline"
            >
              <Send className="h-3.5 w-3.5" />
              Convidar
            </button>
          </div>
        )}
      </div>

      {/* Directory Storefronts Matching Selected Category or Product Search */}
      {showStorefrontDirectoryResults && (
        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Vitrines encontradas ({filteredDirectoryStorefronts.length})
            </h2>
          </div>

          {filteredDirectoryStorefronts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              Nenhuma vitrine ativa encontrada com produtos nesta categoria ou busca.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {filteredDirectoryStorefronts.map(({ user, matchingCount, categories }) => (
                <div
                  key={user.uid}
                  className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewAvatar?.({
                          name: user.storefrontName || user.displayName,
                          initials: user.initials,
                          avatarBg: user.avatarColor || '#0E7A34',
                          avatarUrl: user.avatarUrl,
                          phone: user.virtualLine,
                          virtualLine: user.virtualLine,
                          subtitle: user.storefrontName || user.displayName,
                          ratingAverage: user.ratingAverage,
                          ratingCount: user.ratingCount,
                        })
                      }
                      className="shrink-0 cursor-pointer rounded-full transition hover:opacity-90 active:scale-95"
                    >
                      {user.avatarUrl ? (
                        <img
                          src={user.avatarUrl}
                          alt={user.storefrontName || user.displayName}
                          className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                        />
                      ) : (
                        <div
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                          style={{ backgroundColor: user.avatarColor || '#0E7A34' }}
                        >
                          {user.initials}
                        </div>
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {user.storefrontName || user.displayName}
                        </p>
                        <StarRatingBadge
                          average={user.ratingAverage}
                          count={user.ratingCount}
                          variant="inline"
                        />
                      </div>
                      <p className="truncate text-xs text-slate-500">
                        {matchingCount > 0 ? `${matchingCount} produto(s)` : 'Vitrine ativa'}
                        {categories.length > 0 ? ` · ${categories.slice(0, 3).join(', ')}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {onOpenDirectoryStorefront && (
                      <button
                        type="button"
                        onClick={() => onOpenDirectoryStorefront(user)}
                        className="flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0E7A34] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B5D27]"
                      >
                        <Store className="h-3.5 w-3.5" />
                        Ver Vitrine
                      </button>
                    )}
                    {onOpenDirectoryChat && (
                      <button
                        type="button"
                        onClick={() => onOpenDirectoryChat(user)}
                        className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Conversar
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {directoryHasMore && onLoadMoreDirectory && (
                <div className="flex justify-center bg-slate-50/60 p-3">
                  <button
                    type="button"
                    disabled={directoryLoading}
                    onClick={() => void onLoadMoreDirectory()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-[#0D2B3E] transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    {directoryLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
                    ) : (
                      <Store className="h-3.5 w-3.5 text-[#0E7A34]" />
                    )}
                    <span>
                      {directoryLoading ? 'Buscando mais vitrines...' : 'Carregar mais vitrines'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 1. CONTATOS DA AGENDA QUE ESTÃO NO CHATFI */}
      {onZapeiContacts.length > 0 && (
        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Contatos no ChatFi ({onZapeiContacts.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {onZapeiContacts.map((contact) => {
              const dir = contact.matchedUid ? directoryByUid.get(contact.matchedUid) : undefined;
              const photoUrl = dir?.avatarUrl;
              const liveItemCount = contact.matchedUid
                ? (storefrontItemCountByUid?.get(contact.matchedUid) ??
                  (storefrontCatalogByUid.get(contact.matchedUid)?.length ?? 0))
                : 0;
              const activeStorefront = Boolean(
                contact.hasStorefront && !dir?.commercialBanned && liveItemCount > 0
              );
              const presence = getContactPresenceDisplay(dir, {
                fallback:
                  (activeStorefront ? contact.storefrontName : undefined) || contact.phone,
              });
              return (
                <div
                  key={contact.id}
                  className="flex items-center justify-between gap-2.5 px-3.5 py-3 transition hover:bg-slate-50/70"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewAvatar?.({
                          name: contact.name,
                          initials: contact.initials,
                          avatarBg: contact.avatarBg || '#0E7A34',
                          avatarUrl: photoUrl,
                          phone: contact.phone,
                          virtualLine: dir?.virtualLine,
                          subtitle: activeStorefront ? contact.storefrontName : undefined,
                          ratingAverage: dir?.ratingAverage,
                          ratingCount: dir?.ratingCount,
                        })
                      }
                      className="relative shrink-0 cursor-pointer rounded-full transition hover:opacity-90 active:scale-95"
                    >
                      {photoUrl ? (
                        <img
                          src={photoUrl}
                          alt={contact.name}
                          className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                        />
                      ) : (
                        <div
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                          style={{ backgroundColor: contact.avatarBg || '#0E7A34' }}
                        >
                          {contact.initials}
                        </div>
                      )}
                      {presence.isOnline && (
                        <span
                          className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[#0E7A34] ring-2 ring-white"
                          aria-label="Online"
                        />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenChat(contact, photoUrl)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-slate-900">
                          {contact.name}
                        </span>
                        {activeStorefront && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7A34]">
                            <Store className="h-2.5 w-2.5" />
                            Vitrine
                          </span>
                        )}
                        <StarRatingBadge
                          average={dir?.ratingAverage}
                          count={dir?.ratingCount}
                          variant="inline"
                        />
                      </div>
                      <p
                        className={`truncate text-xs ${
                          presence.isOnline ? 'font-semibold text-[#0E7A34]' : 'text-slate-500'
                        }`}
                      >
                        {presence.isOnline ? 'online' : presence.label}
                      </p>
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {activeStorefront && (
                      <button
                        type="button"
                        onClick={() => onOpenStorefront(contact)}
                        title="Ver Vitrine"
                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-[#0E7A34] hover:bg-emerald-100"
                      >
                        <Store className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenChat(contact, photoUrl)}
                      title="Conversar"
                      className="flex h-9 items-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 text-xs font-semibold text-white hover:bg-[#0B5D27]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Conversar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(contact, 'audio', photoUrl)}
                      title="Ligação de voz"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-[#0E7A34]"
                    >
                      <Phone className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(contact, 'video', photoUrl)}
                      title="Chamada de vídeo"
                      className="hidden h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-[#0D2B3E] sm:flex"
                    >
                      <Video className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. PESSOAS DAS CONVERSAS JÁ INICIADAS (SEPARADAS DA AGENDA IMPORTADA, ZERO DUPLICATAS) */}
      {unlistedConversationPeers.length > 0 && (
        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Pessoas das suas conversas ({unlistedConversationPeers.length})
            </h2>
            <span className="text-[10px] font-medium text-slate-400">
              Fora da agenda importada
            </span>
          </div>

          <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {unlistedConversationPeers.map((peer) => {
              const dir = directoryByUid.get(peer.uid);
              const photoUrl = peer.avatarUrl || dir?.avatarUrl;
              const liveItemCount =
                storefrontItemCountByUid?.get(peer.uid) ??
                (storefrontCatalogByUid.get(peer.uid)?.length ?? 0);
              const activeStorefront = Boolean(
                peer.hasStorefront && !dir?.commercialBanned && liveItemCount > 0
              );
              const presence = getContactPresenceDisplay(dir, {
                fallback:
                  (activeStorefront ? peer.storefrontName : undefined) ||
                  peer.virtualLine ||
                  peer.phone ||
                  'Conversa iniciada',
              });
              const canSaveToAgenda = Boolean(peer.phone || peer.virtualLine);
              const isSavingThis = savingPeerUid === peer.uid;

              return (
                <div
                  key={peer.uid}
                  className="flex items-center justify-between gap-2.5 px-3.5 py-3 transition hover:bg-slate-50/70"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewAvatar?.({
                          name: peer.name,
                          initials: peer.initials,
                          avatarBg: peer.avatarBg || '#0E7A34',
                          avatarUrl: photoUrl,
                          phone: peer.phone,
                          virtualLine: peer.virtualLine,
                          subtitle: activeStorefront ? peer.storefrontName : undefined,
                          ratingAverage: peer.ratingAverage ?? dir?.ratingAverage,
                          ratingCount: peer.ratingCount ?? dir?.ratingCount,
                        })
                      }
                      className="relative shrink-0 cursor-pointer rounded-full transition hover:opacity-90 active:scale-95"
                    >
                      {photoUrl ? (
                        <img
                          src={photoUrl}
                          alt={peer.name}
                          className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
                        />
                      ) : (
                        <div
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                          style={{ backgroundColor: peer.avatarBg || '#0E7A34' }}
                        >
                          {peer.initials}
                        </div>
                      )}
                      {presence.isOnline && (
                        <span
                          className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-[#0E7A34] ring-2 ring-white"
                          aria-label="Online"
                        />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenConversationPeerChat?.(peer)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-slate-900">
                          {peer.name}
                        </span>
                        {activeStorefront && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0E7A34]">
                            <Store className="h-2.5 w-2.5" />
                            Vitrine
                          </span>
                        )}
                        <StarRatingBadge
                          average={peer.ratingAverage ?? dir?.ratingAverage}
                          count={peer.ratingCount ?? dir?.ratingCount}
                          variant="inline"
                        />
                      </div>
                      <p
                        className={`truncate text-xs ${
                          presence.isOnline ? 'font-semibold text-[#0E7A34]' : 'text-slate-500'
                        }`}
                      >
                        {presence.isOnline ? 'online' : presence.label}
                      </p>
                    </button>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {canSaveToAgenda && (
                      <button
                        type="button"
                        disabled={isSavingThis}
                        onClick={() => void handleSaveConversationPeer(peer)}
                        title="Salvar na agenda"
                        className="flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {isSavingThis ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserPlus className="h-3.5 w-3.5 text-[#0E7A34]" />
                        )}
                        <span className="hidden sm:inline">Salvar</span>
                      </button>
                    )}
                    {activeStorefront && onOpenConversationPeerStorefront && (
                      <button
                        type="button"
                        onClick={() => onOpenConversationPeerStorefront(peer)}
                        title="Ver Vitrine"
                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-[#0E7A34] hover:bg-emerald-100"
                      >
                        <Store className="h-4 w-4" />
                      </button>
                    )}
                    {onOpenConversationPeerChat && (
                      <button
                        type="button"
                        onClick={() => onOpenConversationPeerChat(peer)}
                        title="Conversar"
                        className="flex h-9 items-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 text-xs font-semibold text-white hover:bg-[#0B5D27]"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Conversar</span>
                      </button>
                    )}
                    {onStartConversationPeerCall && (
                      <button
                        type="button"
                        onClick={() => onStartConversationPeerCall(peer, 'audio')}
                        title="Ligação de voz"
                        className="hidden h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-[#0E7A34] sm:flex"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. CONTATOS DA AGENDA QUE NÃO ESTÃO NO CHATFI — LOGO ABAIXO COM BOTÃO CONVIDAR AO LADO */}
      {inviteContacts.length > 0 && (
        <section className="mt-5">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Convidar para o ChatFi ({inviteContacts.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {inviteContacts.map((contact) => {
              const showInviteOptions = invitePickerContactId === contact.id;
              return (
                <div key={contact.id} className="px-3.5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-600">
                        {contact.initials}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {contact.name}
                        </p>
                        <p className="truncate font-mono text-xs text-slate-500 tabular-nums">
                          {contact.phone}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleInviteClick(contact)}
                        className={`flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                          contact.invited
                            ? 'border border-emerald-200 bg-emerald-50 text-[#0E7A34]'
                            : 'bg-[#0E7A34] text-white hover:bg-[#0B5D27]'
                        }`}
                      >
                        {contact.invited ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Convidado
                          </>
                        ) : (
                          <span>Convidar</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteContact(contact.id)}
                        title="Remover contato"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {showInviteOptions && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-13">
                      <a
                        href={buildWhatsAppInviteUrl(contact.name, contact.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void onMarkInvited(contact.id);
                          setInvitePickerContactId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0E7A34] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#0B5D27]"
                      >
                        <Send className="h-3 w-3" />
                        WhatsApp
                      </a>
                      <a
                        href={buildSmsInviteUrl(contact.name, contact.phone)}
                        onClick={() => {
                          void onMarkInvited(contact.id);
                          setInvitePickerContactId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        <MessageSquare className="h-3 w-3" />
                        SMS
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          await shareRealZapeiInvite(contact.name, contact.phone);
                          await onMarkInvited(contact.id);
                          setInvitePickerContactId(null);
                          setStatusFeedbackTone('success');
                          setStatusFeedback(`Link de convite copiado para ${contact.name}!`);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        <Share2 className="h-3 w-3" />
                        Copiar link
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Clean Single-CTA Phonebook Import Card (when no imported contacts yet, or empty search) */}
      {!hasAnySavedContacts &&
        !normalizedQuery &&
        !showStorefrontDirectoryResults &&
        !(looksLikePhoneQuery && liveLookupResult) && (
          <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-[#0E7A34]">
              <Smartphone className="h-5 w-5" />
            </div>
            <h2 className="mt-2.5 text-sm font-bold text-slate-900">
              Traga sua agenda para o ChatFi
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
              Quem já usa o ChatFi aparece no topo da lista e os demais aparecem logo abaixo com o botão <strong>Convidar</strong> ao lado, sem duplicar contatos.
            </p>

            <div className="mt-3.5 flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleSyncPhonebook()}
                disabled={busy}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] disabled:opacity-60"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isNativeAndroidSupported ? (
                  <Smartphone className="h-4 w-4" />
                ) : (
                  <FileUp className="h-4 w-4" />
                )}
                <span>
                  {isNativeAndroidSupported
                    ? 'Carregar contatos do celular'
                    : isIOS
                      ? 'Importar agenda do iPhone (.vcf)'
                      : 'Importar contatos da agenda (.vcf)'}
                </span>
              </button>

              {isIOS && (
                <p className="max-w-sm rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-[11px] leading-relaxed text-slate-600">
                  <strong className="text-slate-800">Como importar todos de uma vez no iPhone:</strong>{' '}
                  o Safari da Apple não permite que sites leiam a agenda sozinhos. Abra o app{' '}
                  <strong>Contatos</strong> → toque em <strong>Listas</strong> → segure{' '}
                  <strong>Todos os Contatos</strong> → <strong>Exportar</strong> → salve em{' '}
                  <strong>Arquivos</strong> e selecione aqui.
                </p>
              )}

              {isIframeBlocked && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E7A34] hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir app fora da prévia (Android)
                </a>
              )}
            </div>
          </div>
        )}

      {/* Search returned no results */}
      {normalizedQuery &&
        !hasVisiblePeople &&
        !showStorefrontDirectoryResults &&
        !(looksLikePhoneQuery && liveLookupResult) && (
          <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
            <p className="text-sm font-bold text-slate-800">
              Nenhum contato encontrado para &ldquo;{search.trim()}&rdquo;
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Digite o telefone completo com DDD ou a Linha Virtual (CFI-XXXX-XXXX) na busca acima.
            </p>
          </div>
        )}
    </div>
  );
};
