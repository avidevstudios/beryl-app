import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Chat } from "@/models/Chat";
import { GroupMember } from "@/models/Group";
import { User } from "@/models/User";
import { getChatIfParticipant, getUserChatList, type ChatListItemView } from "@/server/services/chat.service";
import { getUserGroupList, type GroupListItemView } from "@/server/services/group.service";
import { getGroupMembership } from "@/server/services/group-permission.service";
import { publishInboxUpdate } from "@/server/services/realtime/user-topic.service";
import { encodeCursor } from "@/server/lib/cursor-pagination";
import { activeGroupCallsFor } from "@/server/services/group-call.service";

/**
 * Phase 11 — the unified chats list: private chats and groups in one list,
 * most recently active first, with All / Unread / Groups tabs and a name
 * search. Built on the two existing list services, which already sort by
 * (updatedAt DESC, _id DESC) — so both are asked for one page from the same
 * cursor and the results merged; the merged page's last row becomes the
 * next cursor for both. ObjectIds are unique across collections, so the
 * tie-break stays strict.
 */

export type InboxFilter = "all" | "unread" | "groups";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_QUERY_LENGTH = 60;

export interface InboxItem {
  kind: "chat" | "group";
  id: string;
  name: string;
  avatarUrl: string | null;
  /** Private chats only — null when hidden, or for groups. */
  isOnline: boolean | null;
  lastMessage: ChatListItemView["lastMessage"];
  unreadCount: number;
  isMuted: boolean;
  /** Private chats: can the viewer still message them? Groups: null (the group view decides). */
  canMessage: boolean | null;
  /** Groups only. */
  memberCount: number | null;
  /** The other person's id (private chats) — for matching inbox:typing events. */
  otherUserId: string | null;
  /** Phase 12c — groups: the call going on there right now, if any. */
  activeCall: { callId: string; type: "voice" | "video"; participantCount: number } | null;
  updatedAt: string;
  href: string;
}

export interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
}

function fromChat(chat: ChatListItemView): InboxItem {
  return {
    kind: "chat",
    id: chat.chatId,
    name: chat.otherUser.name,
    avatarUrl: chat.otherUser.avatarUrl,
    isOnline: chat.otherUser.isOnline,
    lastMessage: chat.lastMessage,
    unreadCount: chat.unreadCount,
    isMuted: chat.isMuted,
    canMessage: chat.canMessage,
    memberCount: null,
    otherUserId: chat.otherUser.userId,
    activeCall: null,
    updatedAt: chat.updatedAt,
    href: `/chat/${chat.chatId}`,
  };
}

function fromGroup(group: GroupListItemView): InboxItem {
  return {
    kind: "group",
    id: group.groupId,
    name: group.name,
    avatarUrl: group.avatarUrl,
    isOnline: null,
    lastMessage: group.lastMessage,
    unreadCount: group.unreadCount,
    isMuted: group.isMuted,
    canMessage: null,
    memberCount: group.memberCount,
    otherUserId: null,
    activeCall: null,
    updatedAt: group.updatedAt,
    href: `/groups/${group.groupId}`,
  };
}

/** Newest activity first; ties broken by id, descending — the same order both sources use. */
export function compareInboxItems(a: Pick<InboxItem, "updatedAt" | "id">, b: Pick<InboxItem, "updatedAt" | "id">): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The viewer's chat partners whose name or username matches. */
async function matchingChatPartners(uid: Types.ObjectId, pattern: RegExp): Promise<Types.ObjectId[]> {
  const chats = await Chat.find({ participantIds: uid }).select("participantIds").lean();
  const partnerIds = chats.flatMap((c) => c.participantIds.filter((p) => !p.equals(uid)));
  if (partnerIds.length === 0) return [];
  const users = await User.find({ _id: { $in: partnerIds }, $or: [{ name: pattern }, { username: pattern }] })
    .select("_id")
    .lean();
  return users.map((u) => u._id);
}

export async function getInbox(
  userId: string | Types.ObjectId,
  options?: { filter?: InboxFilter; q?: string; cursor?: string | null; limit?: number }
): Promise<InboxPage> {
  await connectToDatabase();
  const uid = typeof userId === "string" ? new Types.ObjectId(userId) : userId;
  const take = Math.min(Math.max(options?.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = options?.filter ?? "all";
  const onlyUnread = filter === "unread";
  const q = (options?.q ?? "").trim().slice(0, MAX_QUERY_LENGTH);
  const pattern = q ? new RegExp(escapeRegex(q), "i") : undefined;

  const wantChats = filter !== "groups";
  const chatPartners = wantChats && pattern ? await matchingChatPartners(uid, pattern) : undefined;
  const searchFindsNoChats = chatPartners !== undefined && chatPartners.length === 0;

  const [chatPage, groupPage] = await Promise.all([
    wantChats && !searchFindsNoChats
      ? getUserChatList(uid, { cursor: options?.cursor, limit: take, onlyUnread, withUserIds: chatPartners })
      : Promise.resolve({ items: [], nextCursor: null }),
    getUserGroupList(uid, { cursor: options?.cursor, limit: take, onlyUnread, namePattern: pattern }),
  ]);

  const merged = [...chatPage.items.map(fromChat), ...groupPage.items.map(fromGroup)].sort(compareInboxItems);
  const items = merged.slice(0, take);
  // Phase 12c: a call indicator on groups with an ongoing call.
  const calls = await activeGroupCallsFor(items.filter((i) => i.kind === "group").map((i) => new Types.ObjectId(i.id)));
  for (const item of items) if (item.kind === "group") item.activeCall = calls.get(item.id) ?? null;
  const hasMore = merged.length > take || Boolean(chatPage.nextCursor) || Boolean(groupPage.nextCursor);
  const last = items[items.length - 1];

  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(new Date(last.updatedAt), new Types.ObjectId(last.id)) : null,
  };
}

export type SetMutedResult = { ok: true; isMuted: boolean } | { ok: false; reason: "not_participant" | "not_member" };

/** Far-future "until" for an indefinite group mute (GroupMember.mutedUntil is a date). */
const MUTED_FOREVER = new Date("9999-12-31T00:00:00.000Z");

/**
 * Per-user mute. Unread counts keep working; muted conversations just
 * don't produce browser notifications. Not list activity — the row
 * doesn't move.
 */
export async function setConversationMuted(
  userId: string | Types.ObjectId,
  kind: "chat" | "group",
  conversationId: string,
  muted: boolean
): Promise<SetMutedResult> {
  await connectToDatabase();
  const uid = typeof userId === "string" ? new Types.ObjectId(userId) : userId;

  if (kind === "chat") {
    const chat = await getChatIfParticipant(conversationId, uid);
    if (!chat) return { ok: false, reason: "not_participant" };
    await Chat.updateOne({ _id: chat._id }, muted ? { $addToSet: { mutedBy: uid } } : { $pull: { mutedBy: uid } }, { timestamps: false });
  } else {
    if (!Types.ObjectId.isValid(conversationId)) return { ok: false, reason: "not_member" };
    const membership = await getGroupMembership(conversationId, uid);
    if (!membership.isMember) return { ok: false, reason: "not_member" };
    await GroupMember.updateOne(
      { groupId: new Types.ObjectId(conversationId), userId: uid },
      muted ? { $set: { mutedUntil: MUTED_FOREVER } } : { $unset: { mutedUntil: "" } }
    );
  }

  await publishInboxUpdate([uid], { kind, id: conversationId, reason: "muted" });
  return { ok: true, isMuted: muted };
}
