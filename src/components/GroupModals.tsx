import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Crown,
  Edit3,
  Info,
  LogOut,
  Pin,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ChatGroup, Contact, GroupInvite, GroupMember } from '../types/zapei';
import type { PublicDirectoryUser } from '../lib/firebase';
import {
  acceptGroupInvite,
  cancelGroupInvite,
  createChatGroup,
  declineGroupInvite,
  deleteChatGroup,
  GROUP_AVATAR_COLORS,
  inviteUsersToGroup,
  leaveGroup,
  removeGroupMember,
  setGroupPinnedNotice,
  toggleGroupMemberAdmin,
  updateGroupInfo,
} from '../lib/groupService';
import { formatUserFacingFirestoreError } from '../lib/firebase';
import { getInitials } from '../lib/gradeParser';

function formatGroupActionError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    (lower.includes('permission') || lower.includes('insufficient')) &&
    (lower.includes('groups') || lower.includes('group_invites'))
  ) {
    return 'As regras de Grupos e Convites ainda não foram publicadas no Firestore deste projeto. Publique o arquivo de regras no Console do Firebase (Firestore Database → Regras) e tente novamente.';
  }
  return formatUserFacingFirestoreError(err, fallback);
}

export interface InvitableUserOption {
  uid: string;
  name: string;
  subtitle?: string;
  avatarColor?: string;
  avatarUrl?: string;
}

function buildInvitableOptions(
  myUid: string,
  contacts: Contact[],
  directoryUsers: PublicDirectoryUser[],
  excludeUids: Set<string> = new Set()
): InvitableUserOption[] {
  const dirByUid = new Map<string, PublicDirectoryUser>();
  directoryUsers.forEach((u) => {
    if (u.uid) dirByUid.set(u.uid, u);
  });

  // Privacidade: exibir APENAS contatos da agenda do próprio usuário que usam o ChatFi
  // Nunca listar usuários desconhecidos do diretório global do ChatFi ao criar ou convidar para grupos.
  const map = new Map<string, InvitableUserOption>();
  contacts.forEach((c) => {
    if (c.onZapei && c.matchedUid && c.matchedUid !== myUid && !excludeUids.has(c.matchedUid)) {
      const dir = dirByUid.get(c.matchedUid);
      map.set(c.matchedUid, {
        uid: c.matchedUid,
        name: c.name,
        subtitle: c.phone || c.storefrontName || dir?.virtualLine || 'Contato da sua agenda',
        avatarColor: c.avatarBg || dir?.avatarColor,
        avatarUrl: dir?.avatarUrl,
      });
    }
  });
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

interface CreateGroupModalProps {
  open: boolean;
  onClose: () => void;
  myUid: string;
  myName: string;
  myAvatarColor?: string;
  contacts: Contact[];
  directoryUsers: PublicDirectoryUser[];
  blockedUids?: string[];
  onGroupCreated: (groupId: string, inviteCount: number) => void;
  onNotify?: (msg: string) => void;
}

export const CreateGroupModal: React.FC<CreateGroupModalProps> = ({
  open,
  onClose,
  myUid,
  myName,
  myAvatarColor,
  contacts,
  directoryUsers,
  blockedUids = [],
  onGroupCreated,
  onNotify,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [avatarColor, setAvatarColor] = useState(GROUP_AVATAR_COLORS[0]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const blockedUidSet = useMemo(() => new Set(blockedUids), [blockedUids]);

  const options = useMemo(
    () => buildInvitableOptions(myUid, contacts, directoryUsers, blockedUidSet),
    [myUid, contacts, directoryUsers, blockedUidSet]
  );

  const filteredOptions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) || (opt.subtitle || '').toLowerCase().includes(q)
    );
  }, [options, searchTerm]);

  if (!open) return null;

  const toggleUid = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const invitees = selectedUids
        .map((uid) => options.find((o) => o.uid === uid))
        .filter((o): o is InvitableUserOption => Boolean(o))
        .map((o) => ({ uid: o.uid, name: o.name }));

      const { groupId, inviteCount } = await createChatGroup({
        creatorUid: myUid,
        creatorName: myName,
        creatorAvatarColor: myAvatarColor,
        name: name.trim(),
        description: description.trim(),
        avatarColor,
        invitees,
      });

      setName('');
      setDescription('');
      setSelectedUids([]);
      setSearchTerm('');
      onGroupCreated(groupId, inviteCount);
      onClose();
    } catch (err) {
      const message = formatGroupActionError(err, 'Não foi possível criar o grupo.');
      setErrorMsg(message);
      onNotify?.(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-full text-white"
              style={{ backgroundColor: avatarColor }}
            >
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Novo grupo</h3>
              <p className="text-xs text-slate-500">Convide contatos com aceite obrigatório</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4 space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
            <span>
              Ninguém entra sem permissão: os convidados recebem um convite pendente e só passam a participar após clicar em <strong>Aceitar</strong>.
            </span>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">Nome do grupo *</label>
            <input
              type="text"
              maxLength={80}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Vendedores Centro, Família, Compras"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-[#0E7A34]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">Descrição (opcional)</label>
            <textarea
              maxLength={300}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descreva o assunto ou regras do grupo..."
              className="mt-1 w-full resize-none rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-[#0E7A34]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700">Cor do grupo</label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {GROUP_AVATAR_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setAvatarColor(color)}
                  aria-label={`Selecionar cor ${color}`}
                  className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition ${
                    avatarColor === color ? 'border-slate-900 scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: color }}
                >
                  {avatarColor === color && <Check className="h-4 w-4 text-white stroke-[3]" />}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700">
                Convidar da sua agenda ({selectedUids.length}{' '}
                {selectedUids.length === 1 ? 'selecionado' : 'selecionados'})
              </label>
            </div>
            <div className="relative mt-1.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar na sua agenda de contatos..."
                className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-[#0E7A34]"
              />
            </div>

            <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-100 p-1.5">
              {filteredOptions.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-slate-500">
                  {searchTerm.trim()
                    ? 'Nenhum contato da sua agenda corresponde à busca.'
                    : 'Nenhum contato da sua agenda no ChatFi encontrado. Sincronize a agenda do telefone na aba Contatos para convidar pessoas.'}
                </p>
              ) : (
                filteredOptions.map((opt) => {
                  const selected = selectedUids.includes(opt.uid);
                  return (
                    <button
                      key={opt.uid}
                      type="button"
                      onClick={() => toggleUid(opt.uid)}
                      className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                        selected ? 'bg-emerald-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {opt.avatarUrl ? (
                          <img
                            src={opt.avatarUrl}
                            alt={opt.name}
                            className="h-9 w-9 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                            style={{ backgroundColor: opt.avatarColor || '#0E7A34' }}
                          >
                            {getInitials(opt.name)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">{opt.name}</p>
                          {opt.subtitle && (
                            <p className="truncate text-[11px] text-slate-500">{opt.subtitle}</p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                          selected
                            ? 'border-[#0E7A34] bg-[#0E7A34] text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {errorMsg && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!name.trim() || submitting}
              className="min-h-[44px] rounded-xl bg-[#0E7A34] px-5 text-sm font-bold text-white transition hover:bg-[#0B6129] disabled:opacity-50"
            >
              {submitting ? 'Criando...' : 'Criar grupo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface GroupInvitesModalProps {
  open: boolean;
  onClose: () => void;
  myUid: string;
  myName: string;
  myAvatarColor?: string;
  pendingInvites: GroupInvite[];
  sentInvites: GroupInvite[];
  onAcceptedGroup: (groupId: string) => void;
  onNotify?: (msg: string) => void;
}

export const GroupInvitesModal: React.FC<GroupInvitesModalProps> = ({
  open,
  onClose,
  myUid,
  myName,
  myAvatarColor,
  pendingInvites,
  sentInvites,
  onAcceptedGroup,
  onNotify,
}) => {
  const [tab, setTab] = useState<'received' | 'sent'>('received');
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!open) return null;

  const handleAccept = async (inv: GroupInvite) => {
    if (busyId) return;
    setBusyId(inv.inviteId);
    try {
      await acceptGroupInvite({
        invite: inv,
        myUid,
        myName,
        myAvatarColor,
      });
      onNotify?.(`Você entrou no grupo "${inv.groupName}".`);
      onAcceptedGroup(inv.groupId);
      onClose();
    } catch (err) {
      onNotify?.(formatGroupActionError(err, 'Não foi possível aceitar o convite agora.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (inv: GroupInvite) => {
    if (busyId) return;
    setBusyId(inv.inviteId);
    try {
      await declineGroupInvite(inv.inviteId);
      onNotify?.(`Convite para "${inv.groupName}" recusado.`);
    } catch (err) {
      onNotify?.(formatGroupActionError(err, 'Não foi possível recusar o convite agora.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelSent = async (inv: GroupInvite) => {
    if (busyId) return;
    setBusyId(inv.inviteId);
    try {
      await cancelGroupInvite(inv.inviteId);
      onNotify?.(`Convite para ${inv.inviteeName} cancelado.`);
    } catch (err) {
      onNotify?.(formatGroupActionError(err, 'Não foi possível cancelar este convite agora.'));
    } finally {
      setBusyId(null);
    }
  };

  const statusLabels: Record<GroupInvite['status'], string> = {
    pending: 'Aguardando aceite',
    accepted: 'Aceito',
    declined: 'Recusado',
    cancelled: 'Cancelado',
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h3 className="text-base font-bold text-slate-900">Convites de grupo</h3>
            <p className="text-xs text-slate-500">Confira os detalhes antes de aceitar</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex gap-2 border-b border-slate-100 px-5 py-2.5">
          <button
            type="button"
            onClick={() => setTab('received')}
            className={`min-h-[38px] rounded-xl px-3.5 text-xs font-bold transition ${
              tab === 'received'
                ? 'bg-[#0E7A34] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Recebidos ({pendingInvites.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('sent')}
            className={`min-h-[38px] rounded-xl px-3.5 text-xs font-bold transition ${
              tab === 'sent'
                ? 'bg-[#0E7A34] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Enviados ({sentInvites.length})
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {tab === 'received' ? (
            pendingInvites.length === 0 ? (
              <div className="py-10 text-center">
                <Users className="mx-auto h-10 w-10 text-slate-300" />
                <p className="mt-2 text-sm font-semibold text-slate-600">
                  Nenhum convite pendente no momento.
                </p>
              </div>
            ) : (
              pendingInvites.map((inv) => {
                const isBusy = busyId === inv.inviteId;
                return (
                  <div
                    key={inv.inviteId}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white font-bold"
                        style={{ backgroundColor: inv.avatarColor || '#0E7A34' }}
                      >
                        <Users className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="truncate text-base font-bold text-slate-900">
                          {inv.groupName}
                        </h4>
                        <p className="text-xs text-slate-600">
                          Convidado por <strong>{inv.inviterName}</strong> • Criado por{' '}
                          <strong>{inv.creatorName}</strong>
                        </p>
                        <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                          {inv.memberCountSnapshot}{' '}
                          {inv.memberCountSnapshot === 1 ? 'participante' : 'participantes'} no momento
                        </p>
                      </div>
                    </div>

                    {inv.groupDescription && (
                      <div className="rounded-xl bg-white px-3 py-2 text-xs text-slate-700 border border-slate-100">
                        <span className="font-bold text-slate-800">Descrição: </span>
                        {inv.groupDescription}
                      </div>
                    )}

                    {inv.pinnedNoticeText && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <span className="font-bold">Aviso fixado: </span>
                        {inv.pinnedNoticeText}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecline(inv)}
                        className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                      >
                        Recusar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAccept(inv)}
                        className="min-h-[44px] rounded-xl bg-[#0E7A34] px-4 text-sm font-bold text-white transition hover:bg-[#0B6129] disabled:opacity-50"
                      >
                        {isBusy ? 'Entrando...' : 'Aceitar'}
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : sentInvites.length === 0 ? (
            <div className="py-10 text-center">
              <UserCheck className="mx-auto h-10 w-10 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-600">
                Você ainda não enviou convites de grupo.
              </p>
            </div>
          ) : (
            sentInvites.map((inv) => (
              <div
                key={inv.inviteId}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">{inv.inviteeName}</p>
                  <p className="truncate text-xs text-slate-500">
                    Grupo: {inv.groupName} • {statusLabels[inv.status]}
                  </p>
                </div>
                {inv.status === 'pending' && (
                  <button
                    type="button"
                    disabled={busyId === inv.inviteId}
                    onClick={() => void handleCancelSent(inv)}
                    className="min-h-[38px] shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

interface GroupInfoModalProps {
  open: boolean;
  onClose: () => void;
  group: ChatGroup | null;
  members: GroupMember[];
  myUid: string;
  myName: string;
  isMuted: boolean;
  onToggleMute: () => void;
  contacts: Contact[];
  directoryUsers: PublicDirectoryUser[];
  blockedUids?: string[];
  onLeftGroup: (groupId: string) => void;
  onDeletedGroup?: (groupId: string) => void;
  onNotify?: (msg: string) => void;
}

export const GroupInfoModal: React.FC<GroupInfoModalProps> = ({
  open,
  onClose,
  group,
  members,
  myUid,
  myName,
  isMuted,
  onToggleMute,
  contacts,
  directoryUsers,
  blockedUids = [],
  onLeftGroup,
  onDeletedGroup,
  onNotify,
}) => {
  const [editingInfo, setEditingInfo] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState(GROUP_AVATAR_COLORS[0]);
  const [editingNotice, setEditingNotice] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState('');
  const [showInvitePicker, setShowInvitePicker] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [selectedInviteUids, setSelectedInviteUids] = useState<string[]>([]);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setConfirmLeave(false);
    setConfirmDeleteGroup(false);
    setConfirmRemoveUid(null);
    setEditingInfo(false);
    setEditingNotice(false);
    setShowInvitePicker(false);
  }, [open, group?.groupId]);

  const excludedInviteUidSet = useMemo(
    () => new Set([...(group?.memberIds || []), ...blockedUids]),
    [group?.memberIds, blockedUids]
  );

  const invitableOptions = useMemo(
    () => buildInvitableOptions(myUid, contacts, directoryUsers, excludedInviteUidSet),
    [myUid, contacts, directoryUsers, excludedInviteUidSet]
  );

  const filteredInvitable = useMemo(() => {
    const q = inviteSearch.trim().toLowerCase();
    if (!q) return invitableOptions;
    return invitableOptions.filter(
      (opt) =>
        opt.name.toLowerCase().includes(q) || (opt.subtitle || '').toLowerCase().includes(q)
    );
  }, [invitableOptions, inviteSearch]);

  if (!open || !group) return null;

  const isAdmin = group.adminIds.includes(myUid);
  const canDeleteGroup = isAdmin || group.creatorId === myUid;
  const isSoleAdmin = isAdmin && group.adminIds.length === 1 && group.memberIds.length > 1;

  const handleSaveInfo = async () => {
    if (!editName.trim() || busy) return;
    setBusy(true);
    try {
      await updateGroupInfo({
        groupId: group.groupId,
        name: editName.trim(),
        description: editDesc.trim(),
        avatarColor: editColor,
      });
      setEditingInfo(false);
      onNotify?.('Dados do grupo atualizados.');
    } catch {
      onNotify?.('Não foi possível atualizar os dados do grupo.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveNotice = async (clear = false) => {
    if (busy) return;
    setBusy(true);
    try {
      await setGroupPinnedNotice({
        groupId: group.groupId,
        noticeText: clear ? '' : noticeDraft,
        authorUid: myUid,
        authorName: myName,
      });
      setEditingNotice(false);
      onNotify?.(clear ? 'Aviso fixado removido.' : 'Aviso fixado atualizado no grupo.');
    } catch {
      onNotify?.('Não foi possível atualizar o aviso fixado.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendMoreInvites = async () => {
    if (selectedInviteUids.length === 0 || busy) return;
    setBusy(true);
    try {
      const invitees = selectedInviteUids
        .map((uid) => invitableOptions.find((o) => o.uid === uid))
        .filter((o): o is InvitableUserOption => Boolean(o))
        .map((o) => ({ uid: o.uid, name: o.name }));
      const res = await inviteUsersToGroup({
        group,
        inviterUid: myUid,
        inviterName: myName,
        invitees,
      });
      setSelectedInviteUids([]);
      setShowInvitePicker(false);
      if (res.sentCount > 0) {
        onNotify?.(
          `${res.sentCount} ${res.sentCount === 1 ? 'convite enviado' : 'convites enviados'} (aguardando aceite).`
        );
      } else if (res.alreadyPendingCount > 0) {
        onNotify?.('Essas pessoas já possuem um convite pendente para este grupo.');
      }
    } catch (err) {
      onNotify?.(formatGroupActionError(err, 'Não foi possível enviar os convites agora.'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAdmin = async (member: GroupMember) => {
    if (busy) return;
    setBusy(true);
    try {
      await toggleGroupMemberAdmin({
        group,
        targetUid: member.uid,
        makeAdmin: member.role !== 'admin',
      });
      onNotify?.(
        member.role === 'admin'
          ? `${member.displayName} deixou de ser administrador.`
          : `${member.displayName} agora é administrador.`
      );
    } catch (err) {
      onNotify?.(
        formatGroupActionError(err, 'Não foi possível alterar permissão.')
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (member: GroupMember) => {
    if (busy) return;
    setBusy(true);
    try {
      await removeGroupMember({ group, targetUid: member.uid });
      setConfirmRemoveUid(null);
      onNotify?.(`${member.displayName} foi removido do grupo.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Não foi possível remover participante.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await leaveGroup({ group, myUid });
      setConfirmLeave(false);
      onLeftGroup(group.groupId);
      onClose();
      onNotify?.(`Você saiu do grupo "${group.name}".`);
    } catch {
      onNotify?.('Não foi possível sair do grupo agora.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (busy || !canDeleteGroup) return;
    setBusy(true);
    try {
      await deleteChatGroup({ group, myUid });
      setConfirmDeleteGroup(false);
      onDeletedGroup?.(group.groupId);
      onClose();
      onNotify?.(`Grupo "${group.name}" excluído para todos.`);
    } catch (err) {
      onNotify?.(formatGroupActionError(err, 'Não foi possível excluir o grupo agora.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Info className="h-5 w-5 text-[#0E7A34]" />
            <h3 className="text-base font-bold text-slate-900">Dados do grupo</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Group Header & Edit Info */}
          <div className="flex flex-col items-center rounded-2xl border border-slate-100 bg-slate-50/70 p-4 text-center">
            <div
              className="flex h-16 w-16 items-center justify-center rounded-full text-white shadow-sm"
              style={{ backgroundColor: group.avatarColor || '#0E7A34' }}
            >
              <Users className="h-8 w-8" />
            </div>

            {editingInfo ? (
              <div className="mt-3 w-full space-y-2.5 text-left">
                <input
                  type="text"
                  maxLength={80}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-[#0E7A34]"
                  placeholder="Nome do grupo"
                />
                <textarea
                  maxLength={300}
                  rows={2}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0E7A34]"
                  placeholder="Descrição do grupo"
                />
                <div className="flex flex-wrap gap-2">
                  {GROUP_AVATAR_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setEditColor(color)}
                      className={`flex h-7 w-7 items-center justify-center rounded-full border-2 ${
                        editColor === color ? 'border-slate-900' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: color }}
                    >
                      {editColor === color && <Check className="h-3.5 w-3.5 text-white stroke-[3]" />}
                    </button>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingInfo(false)}
                    className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busy || !editName.trim()}
                    onClick={() => void handleSaveInfo()}
                    className="min-h-[38px] rounded-xl bg-[#0E7A34] px-4 text-xs font-bold text-white"
                  >
                    Salvar
                  </button>
                </div>
              </div>
            ) : (
              <>
                <h4 className="mt-2.5 text-lg font-bold text-slate-900">{group.name}</h4>
                <p className="text-xs font-medium text-slate-500">
                  Grupo • {group.memberCount}{' '}
                  {group.memberCount === 1 ? 'participante' : 'participantes'} • Criado por{' '}
                  {group.creatorName}
                </p>
                {group.description && (
                  <p className="mt-2 text-xs text-slate-700">{group.description}</p>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditName(group.name);
                      setEditDesc(group.description || '');
                      setEditColor(group.avatarColor || GROUP_AVATAR_COLORS[0]);
                      setEditingInfo(true);
                    }}
                    className="mt-2.5 inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Editar nome e descrição</span>
                  </button>
                )}
              </>
            )}
          </div>

          {/* Pinned Notice / Aviso fixado */}
          <div className="rounded-2xl border border-amber-200/80 bg-amber-50/70 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <Pin className="h-3.5 w-3.5" />
                <span>Aviso fixado no topo</span>
              </div>
              {isAdmin && !editingNotice && (
                <button
                  type="button"
                  onClick={() => {
                    setNoticeDraft(group.pinnedNoticeText || '');
                    setEditingNotice(true);
                  }}
                  className="text-xs font-bold text-[#0E7A34] hover:underline"
                >
                  {group.pinnedNoticeText ? 'Editar' : 'Adicionar aviso'}
                </button>
              )}
            </div>

            {editingNotice ? (
              <div className="mt-2 space-y-2">
                <textarea
                  rows={2}
                  maxLength={500}
                  value={noticeDraft}
                  onChange={(e) => setNoticeDraft(e.target.value)}
                  placeholder="Digite um aviso importante para ficar fixado no topo do grupo..."
                  className="w-full resize-none rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0E7A34]"
                />
                <div className="flex flex-wrap justify-end gap-2">
                  {group.pinnedNoticeText && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveNotice(true)}
                      className="min-h-[36px] rounded-xl border border-rose-200 bg-white px-3 text-xs font-bold text-rose-700"
                    >
                      Remover aviso
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingNotice(false)}
                    className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveNotice(false)}
                    className="min-h-[36px] rounded-xl bg-[#0E7A34] px-3.5 text-xs font-bold text-white"
                  >
                    Fixar aviso
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-amber-950/90">
                {group.pinnedNoticeText
                  ? group.pinnedNoticeText
                  : 'Nenhum aviso fixado neste grupo.'}
              </p>
            )}
          </div>

          {/* Mute Toggle */}
          <button
            type="button"
            onClick={onToggleMute}
            className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-slate-200 px-4 py-2.5 text-left transition hover:bg-slate-50"
          >
            <div className="flex items-center gap-3">
              {isMuted ? (
                <BellOff className="h-5 w-5 text-amber-600" />
              ) : (
                <Bell className="h-5 w-5 text-[#0E7A34]" />
              )}
              <div>
                <p className="text-sm font-bold text-slate-900">Silenciar notificações</p>
                <p className="text-xs text-slate-500">
                  {isMuted
                    ? 'Notificações deste grupo estão silenciadas'
                    : 'Recebendo notificações limpas normalmente'}
                </p>
              </div>
            </div>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                isMuted ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-[#0E7A34]'
              }`}
            >
              {isMuted ? 'Silenciado' : 'Ativo'}
            </span>
          </button>

          {/* Participants & Invite More */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h5 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Participantes ({members.length || group.memberCount})
              </h5>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowInvitePicker((prev) => !prev)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-1 text-xs font-bold text-[#0E7A34] hover:bg-emerald-100"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Convidar pessoas</span>
                </button>
              )}
            </div>

            {isAdmin && showInvitePicker && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
                <p className="text-[11px] font-medium text-emerald-900">
                  Apenas contatos da sua agenda que usam o ChatFi aparecem aqui. Quem você escolher receberá um convite pendente e só entra após aceitar.
                </p>
                <input
                  type="text"
                  value={inviteSearch}
                  onChange={(e) => setInviteSearch(e.target.value)}
                  placeholder="Buscar na sua agenda de contatos..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#0E7A34]"
                />
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {filteredInvitable.length === 0 ? (
                    <p className="px-2 py-3 text-center text-xs text-slate-500">
                      {inviteSearch.trim()
                        ? 'Nenhum contato da sua agenda corresponde à busca.'
                        : 'Nenhum outro contato da sua agenda no ChatFi disponível para convidar.'}
                    </p>
                  ) : (
                    filteredInvitable.map((opt) => {
                      const selected = selectedInviteUids.includes(opt.uid);
                      return (
                        <button
                          key={opt.uid}
                          type="button"
                          onClick={() =>
                            setSelectedInviteUids((prev) =>
                              prev.includes(opt.uid)
                                ? prev.filter((id) => id !== opt.uid)
                                : [...prev, opt.uid]
                            )
                          }
                          className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left ${
                            selected ? 'bg-emerald-100/70' : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {opt.avatarUrl ? (
                              <img
                                src={opt.avatarUrl}
                                alt={opt.name}
                                className="h-7 w-7 shrink-0 rounded-full object-cover"
                              />
                            ) : (
                              <div
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                                style={{ backgroundColor: opt.avatarColor || '#0E7A34' }}
                              >
                                {getInitials(opt.name)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold text-slate-900">{opt.name}</p>
                              {opt.subtitle && (
                                <p className="truncate text-[10px] text-slate-500">{opt.subtitle}</p>
                              )}
                            </div>
                          </div>
                          {selected && <Check className="h-4 w-4 shrink-0 text-[#0E7A34]" />}
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowInvitePicker(false);
                      setSelectedInviteUids([]);
                    }}
                    className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    disabled={selectedInviteUids.length === 0 || busy}
                    onClick={() => void handleSendMoreInvites()}
                    className="min-h-[36px] rounded-xl bg-[#0E7A34] px-3.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    Enviar convite ({selectedInviteUids.length})
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
              {members.map((member) => {
                const isSelf = member.uid === myUid;
                const isMemberAdmin = member.role === 'admin';
                const confirmingRemove = confirmRemoveUid === member.uid;

                return (
                  <div
                    key={member.uid}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                        style={{ backgroundColor: member.avatarColor || '#0E7A34' }}
                      >
                        {member.initials}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {isSelf ? `${member.displayName} (Você)` : member.displayName}
                          </p>
                          {isMemberAdmin && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-[#0E7A34]">
                              <Crown className="h-2.5 w-2.5" />
                              Admin
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {isAdmin && !isSelf && (
                      <div className="flex items-center gap-1.5">
                        {confirmingRemove ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveUid(null)}
                              className="min-h-[34px] rounded-lg border border-slate-200 px-2.5 text-[11px] font-semibold text-slate-600"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveMember(member)}
                              className="min-h-[34px] rounded-lg bg-rose-600 px-2.5 text-[11px] font-bold text-white"
                            >
                              Remover
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleAdmin(member)}
                              title={isMemberAdmin ? 'Remover admin' : 'Tornar admin'}
                              className="min-h-[34px] rounded-lg border border-slate-200 px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              {isMemberAdmin ? 'Tirar admin' : 'Tornar admin'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmRemoveUid(member.uid)}
                              aria-label={`Remover ${member.displayName}`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50"
                            >
                              <UserMinus className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Leave & Delete Group */}
          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            {confirmLeave ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-rose-900">
                  Tem certeza que deseja sair do grupo "{group.name}"?
                  {isSoleAdmin &&
                    ' Como você é o único administrador, outro participante será promovido automaticamente.'}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmLeave(false)}
                    className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLeave()}
                    className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-bold text-white"
                  >
                    {busy ? 'Saindo...' : 'Confirmar saída'}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmDeleteGroup(false);
                  setConfirmLeave(true);
                }}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50/70 text-sm font-bold text-rose-700 transition hover:bg-rose-100"
              >
                <LogOut className="h-4 w-4" />
                <span>Sair do grupo</span>
              </button>
            )}

            {canDeleteGroup && (
              confirmDeleteGroup ? (
                <div className="rounded-2xl border border-red-300 bg-red-50 p-3.5 space-y-2.5">
                  <p className="text-xs font-semibold text-red-950">
                    Excluir o grupo "{group.name}" permanentemente para todos? Todas as mensagens,
                    enquetes e participantes serão removidos e essa ação não pode ser desfeita.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteGroup(false)}
                      className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteGroup()}
                      className="min-h-[40px] rounded-xl bg-red-700 px-4 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      {busy ? 'Excluindo...' : 'Excluir para todos'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmLeave(false);
                    setConfirmDeleteGroup(true);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-red-300 bg-red-50 text-sm font-bold text-red-800 transition hover:bg-red-100"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Excluir grupo para todos</span>
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
