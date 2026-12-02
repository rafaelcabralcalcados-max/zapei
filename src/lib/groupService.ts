import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type {
  ChatGroup,
  ChatMessage,
  GroupInvite,
  GroupMember,
  GroupPoll,
  GroupPollVote,
} from '../types/zapei';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { getInitials } from './gradeParser';
import { triggerRemoteGroupMessagePush } from './pushService';

export const GROUP_AVATAR_COLORS = [
  '#0E7A34',
  '#0F766E',
  '#1D4ED8',
  '#7C3AED',
  '#BE185D',
  '#B45309',
  '#334155',
];

export function isGroupChatId(chatId?: string | null): boolean {
  return typeof chatId === 'string' && chatId.startsWith('grp_');
}

function timestampToMs(ts?: Timestamp | number | null): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return 0;
}

function isFirestorePermissionDenied(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg =
    error instanceof Error ? error.message.toLowerCase() : String(error || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('permission') || msg.includes('insufficient');
}

function formatShortTime(ts?: Timestamp | null): string {
  const ms = timestampToMs(ts);
  if (!ms) return 'Agora';
  try {
    return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Agora';
  }
}

function mapGroupDoc(id: string, d: Record<string, unknown>): ChatGroup {
  const memberIds = Array.isArray(d.memberIds)
    ? d.memberIds.filter((x): x is string => typeof x === 'string')
    : [];
  const adminIds = Array.isArray(d.adminIds)
    ? d.adminIds.filter((x): x is string => typeof x === 'string')
    : [];
  return {
    groupId: String(d.groupId || id),
    name: String(d.name || 'Grupo'),
    description: String(d.description || ''),
    avatarColor: String(d.avatarColor || '#0E7A34'),
    creatorId: String(d.creatorId || ''),
    creatorName: String(d.creatorName || 'Administrador'),
    memberIds,
    adminIds,
    memberCount: Number(d.memberCount ?? memberIds.length),
    pinnedNoticeText: d.pinnedNoticeText ? String(d.pinnedNoticeText) : undefined,
    pinnedNoticeAuthorUid: d.pinnedNoticeAuthorUid ? String(d.pinnedNoticeAuthorUid) : undefined,
    pinnedNoticeAuthorName: d.pinnedNoticeAuthorName ? String(d.pinnedNoticeAuthorName) : undefined,
    pinnedNoticeUpdatedAtMs:
      typeof d.pinnedNoticeUpdatedAtMs === 'number' ? d.pinnedNoticeUpdatedAtMs : undefined,
    lastMessage: d.lastMessage ? String(d.lastMessage) : undefined,
    lastSenderId: d.lastSenderId ? String(d.lastSenderId) : undefined,
    lastSenderName: d.lastSenderName ? String(d.lastSenderName) : undefined,
    createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined) || Date.now(),
    updatedAtLabel: formatShortTime(d.updatedAt as Timestamp | undefined),
    updatedAtMs: timestampToMs(d.updatedAt as Timestamp | undefined) || Date.now(),
  };
}

function mapGroupInviteDoc(id: string, d: Record<string, unknown>): GroupInvite {
  return {
    inviteId: String(d.inviteId || id),
    groupId: String(d.groupId || ''),
    groupName: String(d.groupName || 'Grupo'),
    groupDescription: String(d.groupDescription || ''),
    avatarColor: String(d.avatarColor || '#0E7A34'),
    creatorName: String(d.creatorName || 'Administrador'),
    memberCountSnapshot: Number(d.memberCountSnapshot ?? 1),
    pinnedNoticeText: d.pinnedNoticeText ? String(d.pinnedNoticeText) : undefined,
    inviterUid: String(d.inviterUid || ''),
    inviterName: String(d.inviterName || 'Contato'),
    inviteeUid: String(d.inviteeUid || ''),
    inviteeName: String(d.inviteeName || 'Você'),
    status: (d.status as GroupInvite['status']) || 'pending',
    createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined) || Date.now(),
    updatedAtMs: timestampToMs(d.updatedAt as Timestamp | undefined) || Date.now(),
  };
}

export async function createChatGroup(params: {
  creatorUid: string;
  creatorName: string;
  creatorAvatarColor?: string;
  name: string;
  description?: string;
  avatarColor?: string;
  invitees: Array<{ uid: string; name: string }>;
}): Promise<{ groupId: string; inviteCount: number }> {
  const cleanName = params.name.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('Informe um nome para o grupo.');
  }
  const cleanDesc = (params.description || '').trim().slice(0, 300);
  const avatarColor =
    (params.avatarColor || params.creatorAvatarColor || '').trim().slice(0, 20) || '#0E7A34';
  const creatorName = (params.creatorName || '').trim().slice(0, 80) || 'Você';
  const groupId = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const uniqueInvitees = new Map<string, string>();
  for (const inv of params.invitees) {
    const uid = inv.uid.trim();
    if (uid && uid !== params.creatorUid && /^[a-zA-Z0-9_-]+$/.test(uid)) {
      uniqueInvitees.set(uid, (inv.name || '').trim().slice(0, 80) || 'Contato');
    }
  }

  try {
    const batch = writeBatch(db);
    const groupRef = doc(db, 'groups', groupId);
    const memberRef = doc(db, 'groups', groupId, 'members', params.creatorUid);

    batch.set(groupRef, {
      groupId,
      name: cleanName,
      description: cleanDesc,
      avatarColor,
      creatorId: params.creatorUid,
      creatorName,
      memberIds: [params.creatorUid],
      adminIds: [params.creatorUid],
      memberCount: 1,
      lastMessage: 'Grupo criado',
      lastSenderId: params.creatorUid,
      lastSenderName: creatorName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(memberRef, {
      groupId,
      uid: params.creatorUid,
      displayName: creatorName,
      initials: getInitials(creatorName),
      avatarColor,
      role: 'admin',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    uniqueInvitees.forEach((inviteeName, inviteeUid) => {
      const inviteId = `${groupId}__${inviteeUid}`;
      const inviteRef = doc(db, 'group_invites', inviteId);
      batch.set(inviteRef, {
        inviteId,
        groupId,
        groupName: cleanName,
        groupDescription: cleanDesc,
        avatarColor,
        creatorName,
        memberCountSnapshot: 1,
        inviterUid: params.creatorUid,
        inviterName: creatorName,
        inviteeUid,
        inviteeName,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();
    return { groupId, inviteCount: uniqueInvitees.size };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `groups/${groupId}`);
  }
}

export function subscribeMyGroups(
  myUid: string,
  callback: (groups: ChatGroup[]) => void
): () => void {
  const q = query(
    collection(db, 'groups'),
    where('memberIds', 'array-contains', myUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapGroupDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      callback(list);
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn('Grupos indisponíveis até que as regras do Firestore (groups) sejam publicadas.');
        callback([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'groups');
    }
  );
}

export function subscribeGroupDetails(
  groupId: string,
  callback: (group: ChatGroup | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'groups', groupId),
    (snap) => {
      if (!snap.exists()) {
        callback(null);
        return;
      }
      callback(mapGroupDoc(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn(`Detalhes do grupo (${groupId}) indisponíveis por permissão do Firestore.`);
        callback(null);
        return;
      }
      handleFirestoreError(error, OperationType.GET, `groups/${groupId}`);
    }
  );
}

export function subscribeGroupMembers(
  groupId: string,
  callback: (members: GroupMember[]) => void
): () => void {
  return onSnapshot(
    collection(db, 'groups', groupId, 'members'),
    (snap) => {
      const list: GroupMember[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const displayName = String(d.displayName || 'Participante');
        return {
          groupId: String(d.groupId || groupId),
          uid: String(d.uid || docSnap.id),
          displayName,
          initials: String(d.initials || getInitials(displayName)),
          avatarColor: String(d.avatarColor || '#0E7A34'),
          role: d.role === 'admin' ? 'admin' : 'member',
          invitedByUid: d.invitedByUid ? String(d.invitedByUid) : undefined,
          joinedAtMs: timestampToMs(d.joinedAt as Timestamp | undefined) || Date.now(),
          updatedAtMs: timestampToMs(d.updatedAt as Timestamp | undefined) || Date.now(),
        };
      });
      list.sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      });
      callback(list);
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn(`Membros do grupo (${groupId}) indisponíveis por permissão do Firestore.`);
        callback([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/members`);
    }
  );
}

export function subscribeMyPendingGroupInvites(
  myUid: string,
  callback: (invites: GroupInvite[]) => void
): () => void {
  const q = query(
    collection(db, 'group_invites'),
    where('inviteeUid', '==', myUid),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapGroupInviteDoc(d.id, d.data() as Record<string, unknown>))
        .filter((inv) => inv.status === 'pending')
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      callback(list);
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn('Convites de grupo recebidos indisponíveis até publicar as regras de group_invites.');
        callback([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'group_invites');
    }
  );
}

export function subscribeGroupInvitesByInviter(
  inviterUid: string,
  callback: (invites: GroupInvite[]) => void
): () => void {
  const q = query(
    collection(db, 'group_invites'),
    where('inviterUid', '==', inviterUid),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapGroupInviteDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      callback(list);
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn('Convites de grupo enviados indisponíveis até publicar as regras de group_invites.');
        callback([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'group_invites');
    }
  );
}

export async function acceptGroupInvite(params: {
  invite: GroupInvite;
  myUid: string;
  myName: string;
  myAvatarColor?: string;
}): Promise<void> {
  const { invite, myUid } = params;
  const cleanName = (params.myName || invite.inviteeName || '').trim().slice(0, 80) || 'Você';
  const avatarColor = (params.myAvatarColor || '').trim().slice(0, 20) || '#0E7A34';
  const inviteId = `${invite.groupId}__${myUid}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'group_invites', inviteId), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'groups', invite.groupId, 'members', myUid), {
      groupId: invite.groupId,
      uid: myUid,
      displayName: cleanName,
      initials: getInitials(cleanName),
      avatarColor,
      role: 'member',
      invitedByUid: invite.inviterUid,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'groups', invite.groupId), {
      memberIds: arrayUnion(myUid),
      memberCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error || '').toLowerCase();
    if (code === 'not-found' || msg.includes('no document to update') || msg.includes('not-found')) {
      try {
        await updateDoc(doc(db, 'group_invites', inviteId), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore cleanup failure for stale invite
      }
      throw new Error('Este grupo não existe mais ou foi excluído pelo administrador.');
    }
    handleFirestoreError(error, OperationType.WRITE, `group_invites/${inviteId}`);
  }
}

export async function declineGroupInvite(inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'group_invites', inviteId), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `group_invites/${inviteId}`);
  }
}

export async function cancelGroupInvite(inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'group_invites', inviteId), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `group_invites/${inviteId}`);
  }
}

export async function inviteUsersToGroup(params: {
  group: ChatGroup;
  inviterUid: string;
  inviterName: string;
  invitees: Array<{ uid: string; name: string }>;
}): Promise<{ sentCount: number; alreadyPendingCount: number }> {
  const { group, inviterUid } = params;
  const inviterName = (params.inviterName || '').trim().slice(0, 80) || 'Admin';
  let sentCount = 0;
  let alreadyPendingCount = 0;

  for (const inv of params.invitees) {
    const inviteeUid = inv.uid.trim();
    if (
      !inviteeUid ||
      inviteeUid === inviterUid ||
      !/^[a-zA-Z0-9_-]+$/.test(inviteeUid) ||
      group.memberIds.includes(inviteeUid)
    ) {
      continue;
    }
    const inviteeName = (inv.name || '').trim().slice(0, 80) || 'Contato';
    const inviteId = `${group.groupId}__${inviteeUid}`;
    const inviteRef = doc(db, 'group_invites', inviteId);
    try {
      const existingSnap = await getDoc(inviteRef);
      if (existingSnap.exists()) {
        const existingStatus = String(existingSnap.data().status || '');
        if (existingStatus === 'pending') {
          alreadyPendingCount += 1;
          continue;
        }
        await updateDoc(inviteRef, {
          groupName: group.name.slice(0, 80),
          groupDescription: (group.description || '').slice(0, 300),
          avatarColor: group.avatarColor.slice(0, 20),
          memberCountSnapshot: group.memberCount,
          pinnedNoticeText: (group.pinnedNoticeText || '').slice(0, 500),
          inviterUid,
          inviterName,
          status: 'pending',
          updatedAt: serverTimestamp(),
        });
        sentCount += 1;
      } else {
        await setDoc(inviteRef, {
          inviteId,
          groupId: group.groupId,
          groupName: group.name.slice(0, 80),
          groupDescription: (group.description || '').slice(0, 300),
          avatarColor: group.avatarColor.slice(0, 20),
          creatorName: group.creatorName.slice(0, 80),
          memberCountSnapshot: group.memberCount,
          ...(group.pinnedNoticeText
            ? { pinnedNoticeText: group.pinnedNoticeText.slice(0, 500) }
            : {}),
          inviterUid,
          inviterName,
          inviteeUid,
          inviteeName,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        sentCount += 1;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `group_invites/${inviteId}`);
    }
  }

  return { sentCount, alreadyPendingCount };
}

export async function updateGroupInfo(params: {
  groupId: string;
  name: string;
  description: string;
  avatarColor?: string;
}): Promise<void> {
  const cleanName = params.name.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('O nome do grupo não pode ficar vazio.');
  }
  try {
    await updateDoc(doc(db, 'groups', params.groupId), {
      name: cleanName,
      description: params.description.trim().slice(0, 300),
      ...(params.avatarColor ? { avatarColor: params.avatarColor.slice(0, 20) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${params.groupId}`);
  }
}

export async function setGroupPinnedNotice(params: {
  groupId: string;
  noticeText: string;
  authorUid: string;
  authorName: string;
}): Promise<void> {
  const cleanNotice = params.noticeText.trim().slice(0, 500);
  try {
    await updateDoc(doc(db, 'groups', params.groupId), {
      pinnedNoticeText: cleanNotice,
      pinnedNoticeAuthorUid: params.authorUid,
      pinnedNoticeAuthorName: (params.authorName || 'Admin').trim().slice(0, 80),
      pinnedNoticeUpdatedAtMs: cleanNotice ? Date.now() : 0,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${params.groupId}`);
  }
}

export async function toggleGroupMemberAdmin(params: {
  group: ChatGroup;
  targetUid: string;
  makeAdmin: boolean;
}): Promise<void> {
  const { group, targetUid, makeAdmin } = params;
  if (!group.memberIds.includes(targetUid)) return;
  const nextAdmins = makeAdmin
    ? Array.from(new Set([...group.adminIds, targetUid]))
    : group.adminIds.filter((id) => id !== targetUid);

  if (nextAdmins.length === 0) {
    throw new Error('O grupo precisa ter pelo menos 1 administrador.');
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'groups', group.groupId), {
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'groups', group.groupId, 'members', targetUid), {
      role: makeAdmin ? 'admin' : 'member',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groups/${group.groupId}/members/${targetUid}`);
  }
}

export async function removeGroupMember(params: {
  group: ChatGroup;
  targetUid: string;
}): Promise<void> {
  const { group, targetUid } = params;
  const nextMembers = group.memberIds.filter((id) => id !== targetUid);
  const nextAdmins = group.adminIds.filter((id) => id !== targetUid);
  if (nextMembers.length > 0 && nextAdmins.length === 0) {
    throw new Error('Promova outro participante a administrador antes de remover o único admin.');
  }

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'groups', group.groupId, 'members', targetUid));
    batch.update(doc(db, 'groups', group.groupId), {
      memberIds: nextMembers,
      adminIds: nextAdmins,
      memberCount: nextMembers.length,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groups/${group.groupId}/members/${targetUid}`);
  }
}

export async function leaveGroup(params: {
  group: ChatGroup;
  myUid: string;
}): Promise<void> {
  const { group, myUid } = params;
  const nextMembers = group.memberIds.filter((id) => id !== myUid);
  let nextAdmins = group.adminIds.filter((id) => id !== myUid);
  let promotedUid: string | null = null;

  if (nextMembers.length > 0 && nextAdmins.length === 0) {
    promotedUid = nextMembers[0];
    nextAdmins = [promotedUid];
  }

  try {
    const batch = writeBatch(db);
    if (promotedUid) {
      batch.update(doc(db, 'groups', group.groupId, 'members', promotedUid), {
        role: 'admin',
        updatedAt: serverTimestamp(),
      });
    }
    batch.delete(doc(db, 'groups', group.groupId, 'members', myUid));
    batch.update(doc(db, 'groups', group.groupId), {
      memberIds: nextMembers,
      adminIds: nextAdmins,
      memberCount: nextMembers.length,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groups/${group.groupId}/members/${myUid}`);
  }
}

export async function deleteChatGroup(params: {
  group: ChatGroup;
  myUid: string;
}): Promise<void> {
  const { group, myUid } = params;
  const canDelete = group.creatorId === myUid || group.adminIds.includes(myUid);
  if (!canDelete) {
    throw new Error('Apenas o criador ou um administrador do grupo pode excluí-lo.');
  }

  try {
    const preFinalRefs: DocumentReference[] = [];

    // 1. Collect polls & their votes subcollections
    const pollsSnap = await getDocs(collection(db, 'groups', group.groupId, 'polls'));
    for (const pollDoc of pollsSnap.docs) {
      const votesSnap = await getDocs(
        collection(db, 'groups', group.groupId, 'polls', pollDoc.id, 'votes')
      );
      votesSnap.docs.forEach((voteDoc) => preFinalRefs.push(voteDoc.ref));
      preFinalRefs.push(pollDoc.ref);
    }

    // 2. Collect all group messages
    const messagesSnap = await getDocs(collection(db, 'groups', group.groupId, 'messages'));
    messagesSnap.docs.forEach((msgDoc) => preFinalRefs.push(msgDoc.ref));

    // 3. Collect pending/sent invites created by this admin/creator for this group
    const myInvitesSnap = await getDocs(
      query(collection(db, 'group_invites'), where('inviterUid', '==', myUid))
    );
    myInvitesSnap.docs.forEach((invDoc) => {
      if (String(invDoc.data().groupId || '') === group.groupId) {
        preFinalRefs.push(invDoc.ref);
      }
    });

    // 4. Collect all other members first (keep myUid + group doc for the final atomic batch)
    const membersSnap = await getDocs(collection(db, 'groups', group.groupId, 'members'));
    membersSnap.docs.forEach((memberDoc) => {
      if (memberDoc.id !== myUid) {
        preFinalRefs.push(memberDoc.ref);
      }
    });

    const BATCH_LIMIT = 450;
    for (let i = 0; i < preFinalRefs.length; i += BATCH_LIMIT) {
      const chunk = preFinalRefs.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    // 5. Final atomic batch: delete own member record and the group document together
    const finalBatch = writeBatch(db);
    finalBatch.delete(doc(db, 'groups', group.groupId, 'members', myUid));
    finalBatch.delete(doc(db, 'groups', group.groupId));
    await finalBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `groups/${group.groupId}`);
  }
}

function mapGroupMessageDoc(
  groupId: string,
  docSnap: { id: string; data: () => Record<string, unknown> }
): { msg: ChatMessage; ms: number; rawCreatedAtMs: number } {
  const d = docSnap.data();
  const rawCreatedAtMs = timestampToMs(d.createdAt as Timestamp | undefined);
  const ms = rawCreatedAtMs || Date.now();
  return {
    ms,
    rawCreatedAtMs,
    msg: {
      id: docSnap.id,
      chatId: groupId,
      senderId: String(d.senderId || ''),
      senderName: String(d.senderName || 'Participante'),
      type: (d.type as ChatMessage['type']) ?? 'text',
      text: String(d.text || ''),
      timestamp: formatShortTime(d.createdAt as Timestamp | undefined),
      createdAtMs: ms,
      mediaUrl: d.mediaUrl ? String(d.mediaUrl) : undefined,
      audioDuration: d.audioDuration ? String(d.audioDuration) : undefined,
      videoDuration: d.videoDuration ? String(d.videoDuration) : undefined,
      mediaTransitPath: d.mediaTransitPath ? String(d.mediaTransitPath) : undefined,
      mediaDelivered: typeof d.mediaDelivered === 'boolean' ? d.mediaDelivered : undefined,
      mediaSizeBytes: typeof d.mediaSizeBytes === 'number' ? d.mediaSizeBytes : undefined,
      mediaMimeType: d.mediaMimeType ? String(d.mediaMimeType) : undefined,
      mediaExpiresAtMs:
        typeof d.mediaExpiresAtMs === 'number' ? d.mediaExpiresAtMs : undefined,
      orderId: d.orderId ? String(d.orderId) : undefined,
      orderCode: d.orderCode ? String(d.orderCode) : undefined,
      orderSummary: d.orderSummary ? String(d.orderSummary) : undefined,
      orderTotal: typeof d.orderTotal === 'number' ? d.orderTotal : undefined,
      orderStatusLabel: d.orderStatusLabel ? String(d.orderStatusLabel) : undefined,
      pollId: d.pollId ? String(d.pollId) : undefined,
      deletedForAll: Boolean(d.deletedForAll),
      deletedAtMs: typeof d.deletedAtMs === 'number' ? d.deletedAtMs : undefined,
    } satisfies ChatMessage,
  };
}

export interface GroupMessagesPageMeta {
  hasMore: boolean;
  oldestMs: number | null;
}

export function subscribeGroupMessages(
  groupId: string,
  callback: (messages: ChatMessage[], meta?: GroupMessagesPageMeta) => void,
  onPermissionError?: () => void,
  pageSize = 35
): () => void {
  const qLatest = query(
    collection(db, 'groups', groupId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(pageSize)
  );
  return onSnapshot(
    qLatest,
    (snap) => {
      const entries = snap.docs
        .map((docSnap) => mapGroupMessageDoc(groupId, { id: docSnap.id, data: () => docSnap.data() as Record<string, unknown> }))
        .sort((a, b) => a.ms - b.ms);
      const oldestRaw = entries.reduce<number | null>((min, e) => {
        if (!e.rawCreatedAtMs) return min;
        return min === null ? e.rawCreatedAtMs : Math.min(min, e.rawCreatedAtMs);
      }, null);
      callback(
        entries.map((e) => e.msg),
        {
          hasMore: snap.docs.length >= pageSize,
          oldestMs: oldestRaw,
        }
      );
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn(`Mensagens do grupo (${groupId}) indisponíveis por permissão do Firestore.`);
        callback([], { hasMore: false, oldestMs: null });
        onPermissionError?.();
        return;
      }
      handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/messages`);
    }
  );
}

export async function fetchOlderGroupMessages(params: {
  groupId: string;
  beforeMs: number;
  pageSize?: number;
}): Promise<{ messages: ChatMessage[]; hasMore: boolean; oldestMs: number | null }> {
  const pageSize = params.pageSize ?? 35;
  if (!params.groupId || !params.beforeMs) {
    return { messages: [], hasMore: false, oldestMs: null };
  }
  try {
    const qOlder = query(
      collection(db, 'groups', params.groupId, 'messages'),
      orderBy('createdAt', 'desc'),
      startAfter(Timestamp.fromMillis(params.beforeMs)),
      limit(pageSize)
    );
    const snap = await getDocs(qOlder);
    const entries = snap.docs
      .map((docSnap) =>
        mapGroupMessageDoc(params.groupId, {
          id: docSnap.id,
          data: () => docSnap.data() as Record<string, unknown>,
        })
      )
      .sort((a, b) => a.ms - b.ms);
    const oldestRaw = entries.reduce<number | null>((min, e) => {
      if (!e.rawCreatedAtMs) return min;
      return min === null ? e.rawCreatedAtMs : Math.min(min, e.rawCreatedAtMs);
    }, null);
    return {
      messages: entries.map((e) => e.msg),
      hasMore: snap.docs.length >= pageSize,
      oldestMs: oldestRaw,
    };
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '').toLowerCase()
        : '';
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error || '').toLowerCase();
    if (
      isFirestorePermissionDenied(error) ||
      code.includes('failed-precondition') ||
      msg.includes('requires an index')
    ) {
      return { messages: [], hasMore: false, oldestMs: null };
    }
    handleFirestoreError(error, OperationType.LIST, `groups/${params.groupId}/messages`);
  }
}

export async function sendGroupMessage(params: {
  groupId: string;
  senderUid: string;
  senderName: string;
  senderAvatarUrl?: string;
  type: ChatMessage['type'];
  text: string;
  mediaUrl?: string;
  audioDuration?: string;
  videoDuration?: string;
  mediaTransitPath?: string;
  mediaDelivered?: boolean;
  mediaSizeBytes?: number;
  mediaMimeType?: string;
  mediaExpiresAtMs?: number;
  orderId?: string;
  orderCode?: string;
  orderSummary?: string;
  orderTotal?: number;
  orderStatusLabel?: string;
  pollId?: string;
  customMessageId?: string;
  pushPreviewText?: string;
  authUser?: User | null;
}): Promise<string> {
  const { groupId, senderUid } = params;
  const senderName = (params.senderName || '').trim().slice(0, 80) || 'Você';
  const cleanText = params.text.trim().slice(0, 1000) || 'Mensagem';
  const messageId =
    params.customMessageId ||
    `gmsg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const previewSummary =
    params.type === 'audio'
      ? `🎤 Áudio (${params.audioDuration || '0:00'})`
      : params.type === 'image'
        ? cleanText.startsWith('PDF:') || cleanText.startsWith('Arquivo:')
          ? `📄 ${cleanText}`
          : cleanText === 'Figurinha'
            ? '💟 Figurinha'
            : `📷 ${cleanText}`
        : params.type === 'video'
          ? `🎥 ${cleanText}`
          : params.type === 'poll'
            ? `📊 Enquete: ${cleanText}`
            : cleanText;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', groupId, 'messages', messageId), {
      groupId,
      senderId: senderUid,
      senderName,
      type: params.type,
      text: cleanText,
      ...(params.mediaUrl ? { mediaUrl: params.mediaUrl } : {}),
      ...(params.audioDuration ? { audioDuration: params.audioDuration } : {}),
      ...(params.videoDuration ? { videoDuration: params.videoDuration } : {}),
      ...(params.mediaTransitPath ? { mediaTransitPath: params.mediaTransitPath } : {}),
      ...(typeof params.mediaDelivered === 'boolean'
        ? { mediaDelivered: params.mediaDelivered }
        : {}),
      ...(typeof params.mediaSizeBytes === 'number'
        ? { mediaSizeBytes: params.mediaSizeBytes }
        : {}),
      ...(params.mediaMimeType ? { mediaMimeType: params.mediaMimeType } : {}),
      ...(typeof params.mediaExpiresAtMs === 'number'
        ? { mediaExpiresAtMs: params.mediaExpiresAtMs }
        : {}),
      ...(params.orderId ? { orderId: params.orderId } : {}),
      ...(params.orderCode ? { orderCode: params.orderCode } : {}),
      ...(params.orderSummary ? { orderSummary: params.orderSummary } : {}),
      ...(typeof params.orderTotal === 'number' ? { orderTotal: params.orderTotal } : {}),
      ...(params.orderStatusLabel ? { orderStatusLabel: params.orderStatusLabel } : {}),
      ...(params.pollId ? { pollId: params.pollId } : {}),
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'groups', groupId), {
      lastMessage: `${senderName}: ${previewSummary}`.slice(0, 400),
      lastSenderId: senderUid,
      lastSenderName: senderName,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groups/${groupId}/messages/${messageId}`);
  }

  const activeUser = params.authUser || auth.currentUser;
  if (activeUser) {
    const pushType =
      params.type === 'audio' || params.type === 'image' || params.type === 'video'
        ? params.type
        : 'text';
    void triggerRemoteGroupMessagePush(activeUser, {
      groupId,
      senderName,
      senderAvatarUrl: params.senderAvatarUrl,
      previewText: params.pushPreviewText || previewSummary,
      messageType: pushType,
      messageId,
    });
  }

  return messageId;
}

export async function deleteGroupMessagesForAll(params: {
  groupId: string;
  messageIds: string[];
}): Promise<void> {
  const { groupId, messageIds } = params;
  const nowMs = Date.now();
  try {
    const batch = writeBatch(db);
    for (const msgId of messageIds) {
      batch.update(doc(db, 'groups', groupId, 'messages', msgId), {
        text: 'Mensagem apagada',
        mediaUrl: '',
        mediaTransitPath: '',
        mediaDelivered: false,
        deletedForAll: true,
        deletedAtMs: nowMs,
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${groupId}/messages`);
  }
}

export async function createGroupPoll(params: {
  groupId: string;
  creatorUid: string;
  creatorName: string;
  creatorAvatarUrl?: string;
  question: string;
  options: string[];
  allowMultiple: boolean;
  authUser?: User | null;
}): Promise<string> {
  const cleanQuestion = params.question.trim().slice(0, 200);
  const cleanOptions = params.options
    .map((o) => o.trim().slice(0, 80))
    .filter((o) => o.length > 0)
    .slice(0, 6);
  if (!cleanQuestion || cleanOptions.length < 2) {
    throw new Error('Informe uma pergunta e pelo menos 2 opções para a enquete.');
  }

  const creatorName = (params.creatorName || '').trim().slice(0, 80) || 'Participante';
  const pollId = `poll_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const messageId = `gmsg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', params.groupId, 'polls', pollId), {
      pollId,
      groupId: params.groupId,
      question: cleanQuestion,
      options: cleanOptions,
      allowMultiple: params.allowMultiple,
      closed: false,
      creatorId: params.creatorUid,
      creatorName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'groups', params.groupId, 'messages', messageId), {
      groupId: params.groupId,
      senderId: params.creatorUid,
      senderName: creatorName,
      type: 'poll',
      text: cleanQuestion,
      pollId,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'groups', params.groupId), {
      lastMessage: `${creatorName}: 📊 Enquete: ${cleanQuestion}`.slice(0, 400),
      lastSenderId: params.creatorUid,
      lastSenderName: creatorName,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `groups/${params.groupId}/polls/${pollId}`);
  }

  const activeUser = params.authUser || auth.currentUser;
  if (activeUser) {
    void triggerRemoteGroupMessagePush(activeUser, {
      groupId: params.groupId,
      senderName: creatorName,
      senderAvatarUrl: params.creatorAvatarUrl,
      previewText: `📊 Enquete: ${cleanQuestion}`,
      messageType: 'text',
      messageId,
    });
  }

  return pollId;
}

export function subscribeGroupPolls(
  groupId: string,
  callback: (pollsById: Record<string, GroupPoll>) => void
): () => void {
  const qPolls = query(
    collection(db, 'groups', groupId, 'polls'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    qPolls,
    (snap) => {
      const map: Record<string, GroupPoll> = {};
      snap.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const options = Array.isArray(d.options)
          ? d.options.filter((x): x is string => typeof x === 'string')
          : [];
        map[docSnap.id] = {
          pollId: String(d.pollId || docSnap.id),
          groupId: String(d.groupId || groupId),
          question: String(d.question || ''),
          options,
          allowMultiple: Boolean(d.allowMultiple),
          closed: Boolean(d.closed),
          creatorId: String(d.creatorId || ''),
          creatorName: String(d.creatorName || ''),
          createdAtMs: timestampToMs(d.createdAt as Timestamp | undefined) || Date.now(),
          updatedAtMs: timestampToMs(d.updatedAt as Timestamp | undefined) || Date.now(),
        };
      });
      callback(map);
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn(`Enquetes do grupo (${groupId}) indisponíveis por permissão do Firestore.`);
        callback({});
        return;
      }
      handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/polls`);
    }
  );
}

export function subscribePollVotes(
  groupId: string,
  pollId: string,
  callback: (votes: GroupPollVote[]) => void
): () => void {
  return onSnapshot(
    collection(db, 'groups', groupId, 'polls', pollId, 'votes'),
    (snap) => {
      const list: GroupPollVote[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const selectedIndices = Array.isArray(d.selectedIndices)
          ? d.selectedIndices.filter((n): n is number => typeof n === 'number')
          : [];
        return {
          pollId: String(d.pollId || pollId),
          groupId: String(d.groupId || groupId),
          voterUid: String(d.voterUid || docSnap.id),
          voterName: String(d.voterName || 'Participante'),
          selectedIndices,
          updatedAtMs: timestampToMs(d.updatedAt as Timestamp | undefined) || Date.now(),
        };
      });
      callback(list);
    },
    (error) => {
      if (isFirestorePermissionDenied(error)) {
        console.warn(`Votos da enquete (${pollId}) indisponíveis por permissão do Firestore.`);
        callback([]);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, `groups/${groupId}/polls/${pollId}/votes`);
    }
  );
}

export async function togglePollVote(params: {
  poll: GroupPoll;
  voterUid: string;
  voterName: string;
  optionIndex: number;
  currentSelectedIndices: number[];
}): Promise<void> {
  const { poll, voterUid, optionIndex, currentSelectedIndices } = params;
  if (poll.closed) return;

  let nextIndices: number[];
  if (poll.allowMultiple) {
    nextIndices = currentSelectedIndices.includes(optionIndex)
      ? currentSelectedIndices.filter((idx) => idx !== optionIndex)
      : [...currentSelectedIndices, optionIndex].sort((a, b) => a - b);
  } else {
    nextIndices = currentSelectedIndices.includes(optionIndex) ? [] : [optionIndex];
  }

  try {
    await setDoc(doc(db, 'groups', poll.groupId, 'polls', poll.pollId, 'votes', voterUid), {
      pollId: poll.pollId,
      groupId: poll.groupId,
      voterUid,
      voterName: (params.voterName || '').trim().slice(0, 80) || 'Participante',
      selectedIndices: nextIndices,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `groups/${poll.groupId}/polls/${poll.pollId}/votes/${voterUid}`
    );
  }
}

export async function closeGroupPoll(groupId: string, pollId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'groups', groupId, 'polls', pollId), {
      closed: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `groups/${groupId}/polls/${pollId}`);
  }
}
