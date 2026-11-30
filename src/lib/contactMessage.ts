import { formatPhoneDisplay, normalizePhoneDigits } from './phoneUtils';

export interface SharedContactPayload {
  name: string;
  phone: string;
  email?: string;
}

const CONTACT_HEADER = '👤 Contato compartilhado';

/**
 * Formats a shared contact cleanly inside a standard text message so it works
 * across Firestore, WebSocket relay, offline queue, push previews, replies,
 * forwarding, and portable Backup & Export without requiring schema changes.
 */
export function formatContactMessageText(contact: SharedContactPayload): string {
  const cleanName = contact.name.replace(/\r?\n/g, ' ').trim() || 'Contato';
  const cleanPhone = formatPhoneDisplay(contact.phone.replace(/\r?\n/g, ' ').trim());
  const cleanEmail = (contact.email || '').replace(/\r?\n/g, ' ').trim();

  const lines: string[] = [CONTACT_HEADER, `Nome: ${cleanName}`, `Tel: ${cleanPhone}`];
  if (cleanEmail) {
    lines.push(`E-mail: ${cleanEmail}`);
  }
  return lines.join('\n');
}

export function parseContactMessage(rawText?: string | null): SharedContactPayload | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  if (!trimmed.startsWith(CONTACT_HEADER)) return null;

  const lines = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let name = '';
  let phone = '';
  let email = '';

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^Nome:\s*/i.test(line)) {
      name = line.replace(/^Nome:\s*/i, '').trim();
    } else if (/^(?:Tel|Telefone):\s*/i.test(line)) {
      phone = line.replace(/^(?:Tel|Telefone):\s*/i, '').trim();
    } else if (/^E-?mail:\s*/i.test(line)) {
      email = line.replace(/^E-?mail:\s*/i, '').trim();
    } else if (!name) {
      name = line;
    } else if (!phone && normalizePhoneDigits(line).length >= 8) {
      phone = line;
    }
  }

  if (!phone || normalizePhoneDigits(phone).length < 6) {
    return null;
  }

  const formattedPhone = formatPhoneDisplay(phone);
  return {
    name: name || formattedPhone,
    phone: formattedPhone,
    ...(email ? { email } : {}),
  };
}

export function getContactReplySnippet(contact: SharedContactPayload): string {
  return `👤 Contato — ${contact.name}`.slice(0, 72);
}

export function getContactInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function buildContactTelHref(phone: string): string {
  const normalized = normalizePhoneDigits(phone);
  if (!normalized) return `tel:${phone.replace(/[^\d+]/g, '')}`;
  return `tel:+${normalized}`;
}

function escapeVcardField(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, ' ');
}

export function buildContactVcard(contact: SharedContactPayload): string {
  const cleanName = contact.name.trim() || 'Contato ChatFi';
  const normalized = normalizePhoneDigits(contact.phone);
  const telValue = normalized ? `+${normalized}` : contact.phone.trim();
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${escapeVcardField(cleanName)}`,
    `N:;${escapeVcardField(cleanName)};;;`,
    `TEL;TYPE=CELL:${telValue}`,
  ];
  if (contact.email && contact.email.trim()) {
    lines.push(`EMAIL;TYPE=INTERNET:${escapeVcardField(contact.email.trim())}`);
  }
  lines.push('NOTE:Compartilhado pelo ChatFi');
  lines.push('END:VCARD');
  return `${lines.join('\r\n')}\r\n`;
}

export function downloadContactVcard(contact: SharedContactPayload): void {
  const vcf = buildContactVcard(contact);
  const blob = new Blob([vcf], { type: 'text/vcard;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeBase =
    contact.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'contato';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}.vcf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
