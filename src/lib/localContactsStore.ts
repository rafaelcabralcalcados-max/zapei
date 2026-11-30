import type { Contact } from '../types/zapei';
import { formatPhoneDisplay, hashPhoneNumber, normalizePhoneDigits } from './phoneUtils';

const STORAGE_PREFIX = 'chatfi_local_phonebook_v1_';

function storageKey(uid: string): string {
  return `${STORAGE_PREFIX}${uid}`;
}

export interface CanonicalContactIdentifier {
  kind: 'vline' | 'phone' | 'empty';
  canonical: string;
  key: string;
  display: string;
}

/**
 * Normalizes any phone number (digits only, with BR country/carrier prefix normalization)
 * or ChatFi virtual line (CFI-XXXX-XXXX / ZAP-XXXX-XXXX) into a single canonical key.
 */
export function normalizeContactIdentifier(raw: string): CanonicalContactIdentifier {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { kind: 'empty', canonical: '', key: '', display: '' };
  }

  const compactUpper = trimmed.toUpperCase().replace(/\s+/g, '');
  const vlineMatch = compactUpper.match(/^(CFI|ZAP)-?(\d{4})-?(\d{4})$/);
  if (vlineMatch) {
    const canonical = `${vlineMatch[1]}-${vlineMatch[2]}-${vlineMatch[3]}`;
    return {
      kind: 'vline',
      canonical,
      key: `vline:${canonical}`,
      display: canonical,
    };
  }

  const digits = normalizePhoneDigits(trimmed);
  if (digits.length >= 8) {
    return {
      kind: 'phone',
      canonical: digits,
      key: `tel:${digits}`,
      display: formatPhoneDisplay(trimmed),
    };
  }

  return { kind: 'empty', canonical: '', key: '', display: trimmed };
}

export function getContactDedupKeys(
  contact: Pick<Contact, 'phone' | 'phoneHash' | 'matchedUid'> & { virtualLine?: string }
): string[] {
  const keys: string[] = [];
  const uid = (contact.matchedUid || '').trim();
  if (uid) keys.push(`uid:${uid}`);

  const primary = normalizeContactIdentifier(contact.phone || '');
  if (primary.key) keys.push(primary.key);

  if (contact.virtualLine) {
    const vline = normalizeContactIdentifier(contact.virtualLine);
    if (vline.key && !keys.includes(vline.key)) {
      keys.push(vline.key);
    }
  }

  const hash = (contact.phoneHash || '').trim();
  if (hash) keys.push(`hash:${hash}`);

  return keys;
}

function isPhoneLikeName(name: string, phone: string): boolean {
  const cleanName = name.trim();
  if (!cleanName) return true;
  if (cleanName.toUpperCase() === phone.trim().toUpperCase()) return true;
  const nameDigits = normalizePhoneDigits(cleanName);
  const phoneDigits = normalizePhoneDigits(phone);
  return Boolean(nameDigits && phoneDigits && nameDigits === phoneDigits);
}

function getInitialsLocal(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CF';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function mergeTwoContacts(base: Contact, incoming: Contact): Contact {
  const baseIsVline = normalizeContactIdentifier(base.phone).kind === 'vline';
  const incomingIsVline = normalizeContactIdentifier(incoming.phone).kind === 'vline';

  // Prefer a real human name over a raw phone/virtual-line fallback
  const baseNameFallback = isPhoneLikeName(base.name, base.phone);
  const incomingNameFallback = isPhoneLikeName(incoming.name, incoming.phone);
  const resolvedName =
    incoming.name.trim() && (!incomingNameFallback || baseNameFallback)
      ? incoming.name.trim()
      : base.name.trim() || incoming.name.trim();

  // Prefer an actual phone number display over a virtual line if both exist
  const resolvedPhone =
    !baseIsVline && base.phone.trim()
      ? base.phone
      : !incomingIsVline && incoming.phone.trim()
        ? incoming.phone
        : base.phone || incoming.phone;

  const onZapei = Boolean(base.onZapei || incoming.onZapei || base.matchedUid || incoming.matchedUid);
  const matchedUid = incoming.matchedUid || base.matchedUid || undefined;

  return {
    id: base.id || incoming.id,
    name: resolvedName.slice(0, 80),
    phone: resolvedPhone.slice(0, 32),
    phoneHash: base.phoneHash || incoming.phoneHash || '',
    initials: getInitialsLocal(resolvedName),
    avatarBg:
      (onZapei
        ? incoming.onZapei
          ? incoming.avatarBg
          : base.avatarBg
        : base.avatarBg || incoming.avatarBg) || (onZapei ? '#0E7A34' : '#64748B'),
    onZapei,
    matchedUid,
    role: incoming.onZapei ? incoming.role : base.role || incoming.role,
    hasStorefront: Boolean(incoming.hasStorefront || base.hasStorefront),
    storefrontName: incoming.storefrontName || base.storefrontName,
    deliveryPolicyLabel: incoming.deliveryPolicyLabel || base.deliveryPolicyLabel,
    invited: Boolean(base.invited || incoming.invited),
  };
}

/**
 * Strictly deduplicates a list of contacts by normalized phone digits,
 * virtual line (CFI-XXXX-XXXX), phoneHash, and matchedUid.
 */
export function deduplicateContactsList(list: Contact[]): Contact[] {
  const mergedList: Contact[] = [];
  const keyToIndex = new Map<string, number>();

  for (const item of list) {
    const keys = getContactDedupKeys(item);
    let existingIdx = -1;
    for (const k of keys) {
      const idx = keyToIndex.get(k);
      if (idx !== undefined) {
        existingIdx = idx;
        break;
      }
    }

    if (existingIdx >= 0) {
      const combined = mergeTwoContacts(mergedList[existingIdx], item);
      mergedList[existingIdx] = combined;
      for (const k of getContactDedupKeys(combined)) {
        keyToIndex.set(k, existingIdx);
      }
      for (const k of keys) {
        keyToIndex.set(k, existingIdx);
      }
    } else {
      const nextIdx = mergedList.length;
      mergedList.push(item);
      for (const k of keys) {
        keyToIndex.set(k, nextIdx);
      }
    }
  }

  return mergedList.sort(
    (a, b) => Number(b.onZapei) - Number(a.onZapei) || a.name.localeCompare(b.name, 'pt-BR')
  );
}

export function readLocalPhonebookContacts(uid: string): Contact[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is Contact =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Contact).id === 'string' &&
        typeof (item as Contact).name === 'string' &&
        typeof (item as Contact).phone === 'string'
    );
    return deduplicateContactsList(valid);
  } catch {
    return [];
  }
}

export function writeLocalPhonebookContacts(uid: string, contacts: Contact[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(uid), JSON.stringify(deduplicateContactsList(contacts)));
  } catch {
    // Ignore localStorage quota limits gracefully
  }
}

export interface BatchMatchCandidate {
  uid: string;
  displayName: string;
  role: 'normal' | 'reseller' | 'manufacturer';
  hasStorefront: boolean;
  storefrontName: string;
  deliveryPolicy: { label: string };
  avatarColor: string;
  virtualLine?: string;
}

export interface BatchUpsertResult {
  contacts: Contact[];
  total: number;
  added: number;
  merged: number;
  skipped: number;
  matched: number;
  inFileDuplicates: number;
  matchedName?: string;
  existingName?: string;
}

function contactContentChanged(before: Contact, after: Contact): boolean {
  return (
    before.name !== after.name ||
    before.onZapei !== after.onZapei ||
    (before.matchedUid || '') !== (after.matchedUid || '') ||
    before.hasStorefront !== after.hasStorefront ||
    (before.storefrontName || '') !== (after.storefrontName || '')
  );
}

/**
 * Saves an array of phonebook contacts locally (zero Firestore writes burned!),
 * strictly deduplicates against BOTH local & existing remote contacts by normalized
 * phone digits, virtual line, phoneHash, and matchedUid, and reports exact
 * added / merged / skipped counts.
 */
export async function upsertLocalPhonebookBatch(params: {
  ownerId: string;
  entries: Array<{ name: string; phone: string }>;
  existingContacts?: Contact[];
  lookupPhone: (rawPhone: string) => Promise<BatchMatchCandidate | null>;
  onProgress?: (done: number, total: number) => void;
}): Promise<BatchUpsertResult> {
  const { ownerId, entries, existingContacts, lookupPhone, onProgress } = params;

  const baseLocal = readLocalPhonebookContacts(ownerId);
  // Seed dedup index from BOTH local and remote contacts so nothing already in the user's list can ever be duplicated
  const seedList = deduplicateContactsList([...baseLocal, ...(existingContacts || [])]);
  const keyToContact = new Map<string, Contact>();
  const registerInIndex = (c: Contact) => {
    for (const k of getContactDedupKeys(c)) {
      keyToContact.set(k, c);
    }
  };
  for (const c of seedList) {
    registerInIndex(c);
  }

  // Deduplicate incoming entries within the batch itself by canonical phone/vline
  const uniqueEntries: Array<{
    name: string;
    phone: string;
    key: string;
    canonical: string;
  }> = [];
  const seenKeys = new Map<string, number>();
  let inFileDuplicates = 0;

  for (const entry of entries) {
    const idInfo = normalizeContactIdentifier(entry.phone);
    if (idInfo.kind === 'empty' || !idInfo.key) continue;

    const cleanName = entry.name.trim() || idInfo.display;
    const prevIdx = seenKeys.get(idInfo.key);
    if (prevIdx !== undefined) {
      inFileDuplicates += 1;
      // Keep the better human-readable name if the duplicate inside the same .vcf has a better label
      const existingEntry = uniqueEntries[prevIdx];
      if (
        isPhoneLikeName(existingEntry.name, existingEntry.phone) &&
        !isPhoneLikeName(cleanName, idInfo.display)
      ) {
        uniqueEntries[prevIdx] = {
          ...existingEntry,
          name: cleanName,
        };
      }
      continue;
    }

    seenKeys.set(idInfo.key, uniqueEntries.length);
    uniqueEntries.push({
      name: cleanName,
      phone: idInfo.display,
      key: idInfo.key,
      canonical: idInfo.canonical,
    });
  }

  let matchedCount = 0;
  let addedCount = 0;
  let mergedCount = 0;
  let skippedCount = 0;
  let completed = 0;
  let lastMatchedName: string | undefined;
  let lastExistingName: string | undefined;

  const localMap = new Map<string, Contact>();
  for (const c of baseLocal) {
    localMap.set(c.id, c);
  }

  const CONCURRENCY = 6;
  const queue = [...uniqueEntries];

  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) break;

      const phoneHash = await hashPhoneNumber(item.phone);
      let match: BatchMatchCandidate | null = null;
      try {
        match = await lookupPhone(item.phone);
      } catch {
        match = null;
      }

      const isOnChatFi = Boolean(match && match.uid !== ownerId);
      if (isOnChatFi) {
        matchedCount += 1;
        lastMatchedName = match!.displayName;
      }

      const candidateKeys: string[] = [item.key];
      if (phoneHash) candidateKeys.push(`hash:${phoneHash}`);
      if (isOnChatFi && match?.uid) candidateKeys.push(`uid:${match.uid}`);
      if (match?.virtualLine) {
        const vInfo = normalizeContactIdentifier(match.virtualLine);
        if (vInfo.key) candidateKeys.push(vInfo.key);
      }

      let existingMatch: Contact | undefined;
      for (const k of candidateKeys) {
        const hit = keyToContact.get(k);
        if (hit) {
          existingMatch = hit;
          break;
        }
      }

      const incomingContact: Contact = {
        id:
          existingMatch?.id ||
          (phoneHash ? `c_${phoneHash.slice(0, 24)}` : `c_loc_${item.canonical}`),
        name: item.name.slice(0, 80),
        phone: item.phone.slice(0, 32),
        phoneHash: phoneHash || existingMatch?.phoneHash || '',
        initials: getInitialsLocal(item.name),
        avatarBg: isOnChatFi
          ? match!.avatarColor || '#0E7A34'
          : existingMatch?.avatarBg || '#64748B',
        onZapei: isOnChatFi,
        matchedUid: isOnChatFi ? match!.uid : undefined,
        role: isOnChatFi ? match!.role : 'normal',
        hasStorefront: isOnChatFi ? Boolean(match!.hasStorefront) : false,
        storefrontName: isOnChatFi ? match!.storefrontName || undefined : undefined,
        deliveryPolicyLabel: isOnChatFi ? match!.deliveryPolicy?.label || undefined : undefined,
        invited: existingMatch?.invited ?? false,
      };

      if (existingMatch) {
        lastExistingName = existingMatch.name;
        const merged = mergeTwoContacts(existingMatch, incomingContact);
        if (contactContentChanged(existingMatch, merged)) {
          mergedCount += 1;
          localMap.set(merged.id, merged);
          registerInIndex(merged);
        } else {
          skippedCount += 1;
          // Ensure local store doesn't drift if it was only in remote before; do not duplicate
          if (localMap.has(existingMatch.id)) {
            localMap.set(existingMatch.id, existingMatch);
          }
        }
      } else {
        addedCount += 1;
        localMap.set(incomingContact.id, incomingContact);
        registerInIndex(incomingContact);
      }

      completed += 1;
      onProgress?.(completed, uniqueEntries.length);
    }
  };

  const workers = Array.from(
    { length: Math.min(CONCURRENCY, Math.max(1, uniqueEntries.length)) },
    () => worker()
  );
  await Promise.all(workers);

  const dedupedLocal = deduplicateContactsList(Array.from(localMap.values()));
  writeLocalPhonebookContacts(ownerId, dedupedLocal);

  return {
    contacts: dedupedLocal,
    total: uniqueEntries.length,
    added: addedCount,
    merged: mergedCount,
    skipped: skippedCount,
    matched: matchedCount,
    inFileDuplicates,
    matchedName: lastMatchedName,
    existingName: lastExistingName,
  };
}

export function markLocalPhonebookContactInvited(uid: string, contactId: string): Contact[] {
  const existing = readLocalPhonebookContacts(uid);
  const updated = existing.map((c) => (c.id === contactId ? { ...c, invited: true } : c));
  writeLocalPhonebookContacts(uid, updated);
  return updated;
}

export function deleteLocalPhonebookContact(uid: string, contactId: string): Contact[] {
  const existing = readLocalPhonebookContacts(uid);
  const updated = existing.filter((c) => c.id !== contactId);
  writeLocalPhonebookContacts(uid, updated);
  return updated;
}

export function mergePhonebookContacts(remote: Contact[], local: Contact[]): Contact[] {
  // Remote + local strictly deduplicated by uid, normalized phone digits, virtual line, and phoneHash
  return deduplicateContactsList([...local, ...remote]);
}
