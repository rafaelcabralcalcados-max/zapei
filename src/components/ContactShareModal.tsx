import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Contact,
  ExternalLink,
  FileUp,
  Loader2,
  Mail,
  Phone,
  Plus,
  Search,
  Send,
  Share2,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';
import {
  buildWhatsAppInviteUrl,
  formatPhoneDisplay,
  getNativeContactPickerHint,
  getNativeContactPickerStatus,
  normalizePhoneDigits,
  parseVCardText,
  pickRealDeviceContacts,
  shareRealZapeiInvite,
} from '../lib/phoneUtils';
import {
  getContactInitials,
  type SharedContactPayload,
} from '../lib/contactMessage';

export interface SavedChatFiContactOption {
  id: string;
  name: string;
  phone: string;
  matchedUid?: string;
}

interface ContactShareModalProps {
  peerName: string;
  savedContacts: SavedChatFiContactOption[];
  onClose: () => void;
  onSendContacts: (contacts: SharedContactPayload[]) => Promise<void>;
}

function contactDedupeKey(phone: string): string {
  const norm = normalizePhoneDigits(phone);
  return norm || phone.trim().toLowerCase();
}

export const ContactShareModal: React.FC<ContactShareModalProps> = ({
  peerName,
  savedContacts,
  onClose,
  onSendContacts,
}) => {
  const vcfInputRef = useRef<HTMLInputElement>(null);
  const [selectedContacts, setSelectedContacts] = useState<SharedContactPayload[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [pickingNative, setPickingNative] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'error' | 'info' | 'success';
    text: string;
    showOpenOutsideLink?: boolean;
  } | null>(null);

  const pickerStatus = getNativeContactPickerStatus();

  useSystemBackHandler(true, onClose, BACK_PRIORITY.MODAL + 2);

  const selectedKeys = useMemo(
    () => new Set(selectedContacts.map((c) => contactDedupeKey(c.phone))),
    [selectedContacts]
  );

  const filteredSavedContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return savedContacts.filter((c) => {
      if (!q) return true;
      if (c.name.toLowerCase().includes(q)) return true;
      if (c.phone.toLowerCase().includes(q)) return true;
      if (qDigits && normalizePhoneDigits(c.phone).includes(qDigits)) return true;
      return false;
    });
  }, [savedContacts, searchQuery]);

  const addContactsToSelection = (incoming: SharedContactPayload[]) => {
    setSelectedContacts((prev) => {
      const map = new Map<string, SharedContactPayload>();
      for (const item of prev) {
        map.set(contactDedupeKey(item.phone), item);
      }
      for (const item of incoming) {
        const key = contactDedupeKey(item.phone);
        if (!key) continue;
        map.set(key, {
          name: item.name.trim() || formatPhoneDisplay(item.phone),
          phone: formatPhoneDisplay(item.phone),
          ...(item.email?.trim() ? { email: item.email.trim() } : {}),
        });
      }
      return Array.from(map.values());
    });
  };

  const toggleContactSelection = (contact: SharedContactPayload) => {
    const key = contactDedupeKey(contact.phone);
    setSelectedContacts((prev) => {
      if (prev.some((c) => contactDedupeKey(c.phone) === key)) {
        return prev.filter((c) => contactDedupeKey(c.phone) !== key);
      }
      return [
        ...prev,
        {
          name: contact.name.trim() || formatPhoneDisplay(contact.phone),
          phone: formatPhoneDisplay(contact.phone),
          ...(contact.email?.trim() ? { email: contact.email.trim() } : {}),
        },
      ];
    });
  };

  const removeSelectedContact = (phone: string) => {
    const key = contactDedupeKey(phone);
    setSelectedContacts((prev) => prev.filter((c) => contactDedupeKey(c.phone) !== key));
  };

  const handleOpenPhoneAgenda = async () => {
    setFeedback(null);
    if (pickerStatus !== 'supported') {
      setFeedback({
        tone: 'info',
        text: getNativeContactPickerHint(pickerStatus),
        showOpenOutsideLink: pickerStatus === 'iframe_blocked',
      });
      return;
    }

    setPickingNative(true);
    try {
      // Called directly on user tap (pickRealDeviceContacts invokes navigator.contacts.select synchronously)
      const picked = await pickRealDeviceContacts();
      if (picked.length === 0) {
        setFeedback({
          tone: 'info',
          text: 'Nenhum contato com número de telefone válido foi selecionado.',
        });
        return;
      }
      addContactsToSelection(picked);
      setFeedback({
        tone: 'success',
        text:
          picked.length === 1
            ? `${picked[0].name} selecionado da agenda do celular.`
            : `${picked.length} contatos selecionados da agenda do celular.`,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'IFRAME_CONTACT_PICKER_BLOCKED') {
        setFeedback({
          tone: 'info',
          text: getNativeContactPickerHint('iframe_blocked'),
          showOpenOutsideLink: true,
        });
      } else if (code === 'UNSUPPORTED_IOS_PICKER') {
        setFeedback({
          tone: 'info',
          text: getNativeContactPickerHint('unsupported_ios'),
        });
      } else if (code === 'UNSUPPORTED_CONTACT_PICKER') {
        setFeedback({
          tone: 'info',
          text: getNativeContactPickerHint('unsupported_browser'),
        });
      } else if (code === 'USER_CANCELLED_CONTACT_PICKER') {
        setFeedback({
          tone: 'info',
          text: 'Seleção da agenda cancelada.',
        });
      } else {
        setFeedback({
          tone: 'info',
          text: 'Não foi possível abrir a agenda nativa neste navegador. Importe um arquivo .vcf ou escolha abaixo.',
        });
      }
    } finally {
      setPickingNative(false);
    }
  };

  const handleImportVcfFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    try {
      const content = await file.text();
      const parsed = parseVCardText(content);
      if (parsed.length === 0) {
        setFeedback({
          tone: 'error',
          text: 'Não encontramos contatos com número de telefone válido neste arquivo .vcf.',
        });
        return;
      }
      addContactsToSelection(parsed);
      setFeedback({
        tone: 'success',
        text:
          parsed.length === 1
            ? `${parsed[0].name} carregado do arquivo .vcf.`
            : `${parsed.length} contatos carregados do arquivo .vcf.`,
      });
    } catch {
      setFeedback({
        tone: 'error',
        text: 'Não foi possível ler o arquivo .vcf selecionado.',
      });
    }
  };

  const handleAddManualContact = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const cleanName = manualName.trim();
    const cleanPhone = manualPhone.trim();
    const cleanEmail = manualEmail.trim();
    if (!cleanName) {
      setFeedback({ tone: 'error', text: 'Informe o nome do contato.' });
      return;
    }
    if (normalizePhoneDigits(cleanPhone).length < 8) {
      setFeedback({
        tone: 'error',
        text: 'Informe um telefone válido com DDD (mínimo 8 dígitos).',
      });
      return;
    }
    addContactsToSelection([
      {
        name: cleanName,
        phone: formatPhoneDisplay(cleanPhone),
        ...(cleanEmail ? { email: cleanEmail } : {}),
      },
    ]);
    setManualName('');
    setManualPhone('');
    setManualEmail('');
    setShowManualForm(false);
    setFeedback({
      tone: 'success',
      text: `${cleanName} adicionado para envio.`,
    });
  };

  const handleInvitePerson = async (name: string, phone: string) => {
    const outcome = await shareRealZapeiInvite(name, phone);
    setFeedback({
      tone: 'success',
      text:
        outcome === 'shared'
          ? `Convite para o ChatFi compartilhado com ${name || 'seu contato'}!`
          : `Link de convite do ChatFi copiado para enviar para ${name || phone}!`,
    });
  };

  const handleConfirmSend = async () => {
    if (selectedContacts.length === 0 || sending) return;
    setSending(true);
    setFeedback(null);
    try {
      await onSendContacts(selectedContacts);
      onClose();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível enviar o contato agora. Tente novamente.',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs">
              <UserPlus className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold text-slate-900">
                Compartilhar contato
              </h3>
              <p className="truncate text-xs text-slate-500">
                Enviar da agenda do celular para {peerName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label="Fechar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Primary Phonebook Actions */}
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <p className="text-xs font-bold text-emerald-900">Agenda do celular</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-800/90">
              {getNativeContactPickerHint(pickerStatus)}
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void handleOpenPhoneAgenda()}
                disabled={pickingNative || sending}
                className="flex items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-3.5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] disabled:opacity-60"
              >
                {pickingNative ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Smartphone className="h-4 w-4 shrink-0" />
                )}
                <span>Abrir agenda do celular</span>
              </button>

              <button
                type="button"
                onClick={() => vcfInputRef.current?.click()}
                disabled={sending}
                className="flex items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white px-3.5 py-2.5 text-xs font-bold text-emerald-900 transition hover:bg-emerald-50 disabled:opacity-60"
              >
                <FileUp className="h-4 w-4 shrink-0" />
                <span>Importar arquivo .vcf</span>
              </button>
              <input
                ref={vcfInputRef}
                type="file"
                accept=".vcf,text/vcard,text/x-vcard"
                onChange={(e) => void handleImportVcfFile(e)}
                className="hidden"
              />
            </div>

            {pickerStatus === 'iframe_blocked' && (
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                <span>Para abrir a agenda nativa no celular, abra fora da prévia:</span>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700"
                >
                  <ExternalLink className="h-3 w-3" />
                  Abrir app
                </a>
              </div>
            )}
          </div>

          {/* Feedback banner */}
          {feedback && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : feedback.tone === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <span>{feedback.text}</span>
              {feedback.showOpenOutsideLink && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-700"
                >
                  <ExternalLink className="h-3 w-3" />
                  Abrir fora da prévia
                </a>
              )}
            </div>
          )}

          {/* Selected Contacts Preview */}
          {selectedContacts.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Prontos para enviar ({selectedContacts.length})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedContacts([])}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-600"
                >
                  Limpar
                </button>
              </div>
              <div className="space-y-1.5">
                {selectedContacts.map((contact) => (
                  <div
                    key={contactDedupeKey(contact.phone)}
                    className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-2.5 py-2 shadow-2xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold text-white">
                        {getContactInitials(contact.name)}
                      </span>
                      <div className="min-w-0 leading-tight">
                        <p className="truncate text-xs font-bold text-slate-900">
                          {contact.name}
                        </p>
                        <p className="text-[11px] font-medium text-slate-500">
                          {contact.phone}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <a
                        href={buildWhatsAppInviteUrl(contact.name, contact.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Convidar ${contact.name} para o ChatFi`}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
                      >
                        <Share2 className="h-3 w-3" />
                        Convidar
                      </a>
                      <button
                        type="button"
                        onClick={() => removeSelectedContact(contact.phone)}
                        aria-label={`Remover ${contact.name}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Saved ChatFi Contacts List */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Contact className="h-4 w-4 text-slate-500" />
                Contatos salvos no ChatFi ({savedContacts.length})
              </span>
              <button
                type="button"
                onClick={() => setShowManualForm((v) => !v)}
                className="flex items-center gap-1 text-xs font-bold text-[#0E7A34] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                {showManualForm ? 'Ocultar manual' : 'Digitar contato'}
              </button>
            </div>

            {showManualForm && (
              <form
                onSubmit={handleAddManualContact}
                className="mb-3 space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5"
              >
                <p className="text-xs font-bold text-slate-800">
                  Adicionar contato manualmente
                </p>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Nome completo"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0E7A34]"
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="tel"
                      value={manualPhone}
                      onChange={(e) => setManualPhone(e.target.value)}
                      placeholder="(11) 99999-9999"
                      className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-[#0E7A34]"
                    />
                  </div>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      value={manualEmail}
                      onChange={(e) => setManualEmail(e.target.value)}
                      placeholder="E-mail (opcional)"
                      className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-[#0E7A34]"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-800"
                >
                  Adicionar à lista de envio
                </button>
              </form>
            )}

            {savedContacts.length > 0 ? (
              <>
                <div className="relative mb-2.5">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar por nome ou telefone..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-[#0E7A34] focus:bg-white"
                  />
                </div>

                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
                  {filteredSavedContacts.length === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-500">
                      Nenhum contato encontrado para "{searchQuery}".
                    </p>
                  ) : (
                    filteredSavedContacts.map((item) => {
                      const isPicked = selectedKeys.has(contactDedupeKey(item.phone));
                      return (
                        <div
                          key={item.id}
                          className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 transition ${
                            isPicked
                              ? 'border-[#0E7A34] bg-emerald-50/70'
                              : 'border-slate-100 bg-white hover:border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              toggleContactSelection({
                                name: item.name,
                                phone: item.phone,
                              })
                            }
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-white">
                              {getContactInitials(item.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {item.name}
                              </p>
                              <p className="truncate text-[11px] text-slate-500">
                                {formatPhoneDisplay(item.phone)}
                              </p>
                            </div>
                          </button>

                          {!item.matchedUid && (
                            <button
                              type="button"
                              onClick={() => void handleInvitePerson(item.name, item.phone)}
                              title={`Convidar ${item.name} para o ChatFi`}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
                            >
                              <Share2 className="h-3 w-3" />
                              Convidar
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              toggleContactSelection({
                                name: item.name,
                                phone: item.phone,
                              })
                            }
                            aria-label={`Selecionar ${item.name}`}
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                              isPicked
                                ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                                : 'border-slate-300 bg-white text-transparent'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-5 text-center">
                <p className="text-xs font-semibold text-slate-600">
                  Sua agenda do ChatFi ainda está vazia.
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Use "Abrir agenda do celular", importe um arquivo .vcf ou clique em "Digitar contato".
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Action */}
        <div className="flex items-center justify-between gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void handleInvitePerson('', '')}
            disabled={sending}
            className="flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-bold text-amber-900 transition hover:bg-amber-100"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>Convidar</span>
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmSend()}
            disabled={selectedContacts.length === 0 || sending}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B5D27] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span>
              {selectedContacts.length <= 1
                ? 'Enviar contato'
                : `Enviar ${selectedContacts.length} contatos`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
