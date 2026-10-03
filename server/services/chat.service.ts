import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Chat, computeParticipantsKey, type IChat } from "@/models/Chat";
import { User } from "@/models/User";
import {
  canMessage,
  getRelationshipState,
  getRelationshipStates,
  resolveCanMessage,
  resolveCanSeePresence,
} from "@/server/services/relationship.service";
import { toPresenceView } from "@/server/services/presence.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { deliverLatestUnread } from "@/server/services/message-common.service";
import { publishInboxUpdate } from "@/server/services/realtime/user-topic.service";
import type { DenialReason } from "@/types/relationship";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function clampLimit(limit: number | undefined): number {
  if (!limit || limit <= 0) return DEFAULT_LIMIT;
  return Math.min(limit, MAX_LIMIT);
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === 11000;
}

export type FindOrCreateChatResult = { ok: true; chatId: string } | { ok: false; reason: DenialReason };

/**
 * Finds the existing 1:1 chat between two users, or creates one — via a
 * single atomic upsert keyed on the canonical participantsKey (see
 * models/Chat.ts), not a find-then-create. Re-checks canMessage() first
 * every time; a chat existing already does not itself grant permission to
 * (re)create or use it — relationship.service.ts remains the only source
 * of truth for that decision.
 */
export async function findOrCreateChat(
  userAId: string | Types.ObjectId,
  userBId: string | Types.ObjectId
): Promise<FindOrCreateChatResult> {
  await connectToDatabase();
  const a = toId(userAId);
  const b = toId(userBId);

  const permission = await canMessage(a, b);
  if (!permission.allowed) {
    return { ok: false, reason: permission.reason ?? "blocked" };
  }

  const participantsKey = computeParticipantsKey(a, b);

  try {
    const result = await Chat.findOneAndUpdate(
      { participantsKey },
      { $setOnInsert: { participantIds: [a, b], participantsKey } },
      { upsert: true, new: true, includeResultMetadata: true }
    );
    const chat = result.value;
    if (!chat) throw new Error("Chat upsert returned no document.");
    // Phase 11: a brand-new chat appears in both users' lists live.
    if (!result.lastErrorObject?.updatedExisting) {
      await publishInboxUpdate([a, b], { kind: "chat", id: chat._id.toString(), reason: "created" });
    }
    return { ok: true, chatId: chat._id.toString() };
  } catch (err) {
    // A concurrent call can win the upsert race and insert first — MongoDB's
    // unique index on participantsKey then rejects this call with E11000
    // rather than silently creating a duplicate chat. Fetch the winner's
    // chat instead of failing, so two near-simultaneous "message this
    // person" clicks always resolve to the same conversation.
    if (isDuplicateKeyError(err)) {
      const existing = await Chat.findOne({ participantsKey });
      if (existing) return { ok: true, chatId: existing._id.toString() };
    }
    throw err;
  }
}

/** Returns the chat only if userId is actually a participant — never trust a chatId from a URL without this check. */
export async function getChatIfParticipant(
  chatId: string | Types.ObjectId,
  userId: string | Types.ObjectId
): Promise<IChat | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(chatId.toString())) return null;
  const chat = await Chat.findById(chatId);
  if (!chat) return null;
  const uid = toId(userId);
  return chat.participantIds.some((p) => p.equals(uid)) ? chat : null;
}

export interface ChatListItemView {
  chatId: string;
  otherUser: {
    userId: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    isOnline: boolean | null;
    lastSeenAt: string | null;
  };
  lastMessage: {
    text: string | null;
    type: string;
    senderId: string;
    createdAt: string;
    isMine: boolean;
    /** Phase 10 — deleted for everyone; text is null. */
    isDeleted: boolean;
  } | null;
  unreadCount: number;
  canMessage: boolean;
  /** Phase 11 — the viewer muted this chat (unread still counts; no notifications). */
  isMuted: boolean;
  updatedAt: string;
}

export interface ChatListPage {
  items: ChatListItemView[];
  nextCursor: string | null;
}

/**
 * The user's chat list, most-recently-active first. Shows the OTHER
 * participant's PERSONAL identity (name/avatar), never their channel —
 * a private chat is a personal-identity context throughout Beryl (see
 * docs/architecture.md §3), unlike the follow lists, which fall back to
 * channel identity when available.
 *
 * A chat with someone who has since blocked (or been blocked by) the
 * viewer still appears — blocking doesn't erase history — but presence
 * (isOnline) is hidden, consistent with how blocking hides presence
 * everywhere else.
 */
export async function getUserChatList(
  userId: string | Types.ObjectId,
  options?: {
    cursor?: string | null;
    limit?: number;
    /** Phase 11 (unified list "Unread" tab) — only chats with unread messages for this user. */
    onlyUnread?: boolean;
    /** Phase 11 (list search) — only chats with one of these users. */
    withUserIds?: Types.ObjectId[];
  }
): Promise<ChatListPage> {
  await connectToDatabase();
  const uid = toId(userId);
  const take = clampLimit(options?.limit);

  const filter: Record<string, unknown> = options?.withUserIds
    ? { $and: [{ participantIds: uid }, { participantIds: { $in: options.withUserIds } }] }
    : { participantIds: uid };
  if (options?.onlyUnread) filter[`unreadCounts.${uid.toString()}`] = { $gt: 0 };
  if (options?.cursor) {
    const decoded = decodeCursor(options.cursor);
    if (decoded) Object.assign(filter, cursorFilter(decoded, "updatedAt"));
  }

  const chats = await Chat.find(filter as unknown as FilterQuery<IChat>)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(take + 1)
    .lean();

  const hasMore = chats.length > take;
  const pageChats = hasMore ? chats.slice(0, take) : chats;

  const otherUserIds = pageChats
    .map((c) => c.participantIds.find((p) => !p.equals(uid)))
    .filter((id): id is Types.ObjectId => Boolean(id));

  const [users, states] = await Promise.all([
    User.find({ _id: { $in: otherUserIds } })
      .select("name username avatarUrl isOnline lastSeenAt privacy.whoCanMessage privacy.whoCanSeeLastSeen")
      .lean(),
    getRelationshipStates(uid, otherUserIds),
  ]);
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  const items: ChatListItemView[] = [];
  for (const chat of pageChats) {
    const otherId = chat.participantIds.find((p) => !p.equals(uid));
    if (!otherId) continue;
    const key = otherId.toString();
    const user = userById.get(key);
    if (!user) continue;

    const state = states.get(key);
    const messagePermission = state
      ? resolveCanMessage(state, user.privacy?.whoCanMessage ?? "friends")
      : { allowed: false };

    // Chat.unreadCounts is a Mongoose Map in the schema, but .lean() returns
    // its raw BSON form — a plain object, not a Map instance. Reading it as
    // a Map here (e.g. .get()) would throw at runtime despite what the
    // IChat interface's Map<string, number> type claims for hydrated docs.
    const unreadCounts = chat.unreadCounts as unknown as Record<string, number> | undefined;

    items.push({
      chatId: chat._id.toString(),
      otherUser: {
        userId: key,
        name: user.name,
        username: user.username,
        avatarUrl: user.avatarUrl ?? null,
        // Phase 9: presence only for permitted viewers (resolveCanSeePresence), derived from the heartbeat.
        ...toPresenceView(
          user,
          state ? resolveCanSeePresence(state, user.privacy?.whoCanSeeLastSeen ?? "everyone").allowed : false
        ),
      },
      lastMessage: chat.lastMessage
        ? {
            text: chat.lastMessage.text ?? null,
            type: chat.lastMessage.type,
            senderId: chat.lastMessage.senderId.toString(),
            createdAt: chat.lastMessage.createdAt.toISOString(),
            isMine: chat.lastMessage.senderId.equals(uid),
            isDeleted: Boolean(chat.lastMessage.deleted),
          }
        : null,
      unreadCount: unreadCounts?.[uid.toString()] ?? 0,
      canMessage: messagePermission.allowed,
      isMuted: (chat.mutedBy ?? []).some((m) => m.equals(uid)),
      updatedAt: chat.updatedAt.toISOString(),
    });
  }

  // Phase 10: the list reached this user's client, so their unread messages count as delivered.
  await Promise.all(
    items.map((item) =>
      deliverLatestUnread({ kind: "chat", id: new Types.ObjectId(item.chatId) }, uid, item.unreadCount)
    )
  );

  const lastChat = pageChats[pageChats.length - 1];
  const nextCursor = hasMore && lastChat ? encodeCursor(lastChat.updatedAt, lastChat._id) : null;

  return { items, nextCursor };
}

export interface ChatMetadata {
  chatId: string;
  otherUser: {
    userId: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    isOnline: boolean | null;
    lastSeenAt: string | null;
  };
  canMessage: boolean;
}

export type ChatMetadataResult = { ok: true; metadata: ChatMetadata } | { ok: false; reason: "not_participant" };

/**
 * Single-chat metadata for the /chat/[chatId] page — independent of
 * whether the conversation list has already loaded this chat (e.g. a
 * direct link, or arriving via /chat/new's redirect).
 */
export async function getChatMetadata(
  chatId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<ChatMetadataResult> {
  await connectToDatabase();
  const uid = toId(viewerId);
  const chat = await getChatIfParticipant(chatId, uid);
  if (!chat) return { ok: false, reason: "not_participant" };

  const otherId = chat.participantIds.find((p) => !p.equals(uid));
  if (!otherId) return { ok: false, reason: "not_participant" };

  const [user, permission, state] = await Promise.all([
    User.findById(otherId).select("name username avatarUrl isOnline lastSeenAt privacy.whoCanSeeLastSeen"),
    canMessage(uid, otherId),
    getRelationshipState(uid, otherId),
  ]);
  if (!user) return { ok: false, reason: "not_participant" };

  return {
    ok: true,
    metadata: {
      chatId: chat._id.toString(),
      otherUser: {
        userId: otherId.toString(),
        name: user.name,
        username: user.username,
        avatarUrl: user.avatarUrl ?? null,
        ...toPresenceView(user, resolveCanSeePresence(state, user.privacy?.whoCanSeeLastSeen ?? "everyone").allowed),
      },
      canMessage: permission.allowed,
    },
  };
}

/** Resets the given user's unread count for this chat to zero. Explicitly
 *  skips the automatic updatedAt bump — reading a chat isn't "activity"
 *  for the purposes of the recency-sorted chat list; a new message is. */
export async function markChatRead(chatId: string | Types.ObjectId, userId: string | Types.ObjectId): Promise<void> {
  await connectToDatabase();
  const uid = toId(userId);
  await Chat.updateOne(
    { _id: toId(chatId) },
    { $set: { [`unreadCounts.${uid.toString()}`]: 0 } },
    { timestamps: false }
  );
}
