import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message, type IAttachment, type IMessage, type IReceipt, type IReaction } from "@/models/Message";
import { User } from "@/models/User";
import { getChatIfParticipant } from "@/server/services/chat.service";
import { canMessage } from "@/server/services/relationship.service";
import {
  getGroupMembership,
  canSendGroupMessage,
  type GroupMembership,
} from "@/server/services/group-permission.service";
import { createChatMessage, type MessageView } from "@/server/services/message.service";
import { createGroupMessage, type GroupMessageView } from "@/server/services/group-message.service";
import {
  fetchReplyTargets,
  fetchLiveStatusIds,
  topicFor,
  updateLastMessageIfShowing,
  type ConversationRef,
} from "@/server/services/message-common.service";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import { conversationUserIds, publishInboxUpdate } from "@/server/services/realtime/user-topic.service";
import {
  createNotification,
  removeNotificationsForMessage,
  removeReactionNotification,
} from "@/server/services/notification.service";
import { rateLimiter } from "@/server/lib/rate-limit";
import { toBaseMessageView, MAX_MESSAGE_TEXT_LENGTH, type MessageLikeDoc, type ReactionView } from "@/server/lib/message-view";
import { isMediaKind } from "@/lib/media-config";
import {
  DELETE_FOR_EVERYONE_WINDOW_MS,
  EDIT_WINDOW_MS,
  MESSAGE_ACTION_RATE_LIMITS,
  type QuickReaction,
} from "@/lib/message-actions-config";
import type { DenialReason } from "@/types/relationship";
import type { GroupDenialReason } from "@/types/group";

/**
 * Phase 10 — message actions for private chats AND groups. Every action
 * starts from loadForViewer, which proves the viewer can see the message
 * (chat participant / current group member, not deleted by them for
 * themselves) — a messageId from the client is never trusted on its own.
 * Ownership, time windows, admin rights and blocks are checked per action.
 */

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

type LeanMessage = MessageLikeDoc & {
  chatId?: Types.ObjectId;
  groupId?: Types.ObjectId;
  hiddenFor?: Types.ObjectId[];
  reactions?: IReaction[];
  deliveryReceipts?: IReceipt[];
  readReceipts?: IReceipt[];
};

type Scope =
  | { kind: "chat"; conversation: ConversationRef; message: LeanMessage; otherId: Types.ObjectId }
  | { kind: "group"; conversation: ConversationRef; message: LeanMessage; membership: GroupMembership };

export type MessageActionDenial =
  | "not_found"
  | "not_participant"
  | "not_member"
  | "not_owner"
  | "message_deleted"
  | "edit_window_expired"
  | "delete_window_expired"
  | "not_editable"
  | "not_forwardable"
  | "empty_text"
  | DenialReason
  | GroupDenialReason;

export type Denied = { ok: false; reason: MessageActionDenial } | { ok: false; reason: "rate_limited"; resetAt: Date };

export type ConversationMessageView = MessageView | GroupMessageView;

async function loadForViewer(
  messageId: string | Types.ObjectId,
  viewer: Types.ObjectId,
  options: { includeHidden?: boolean } = {}
): Promise<{ ok: true; scope: Scope } | { ok: false; reason: "not_found" | "not_participant" | "not_member" }> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(messageId.toString())) return { ok: false, reason: "not_found" };
  const message = await Message.findById(toId(messageId)).lean<LeanMessage>();
  if (!message) return { ok: false, reason: "not_found" };

  if (message.chatId) {
    const chat = await getChatIfParticipant(message.chatId, viewer);
    if (!chat) return { ok: false, reason: "not_participant" };
    const otherId = chat.participantIds.find((p) => !p.equals(viewer));
    if (!otherId) return { ok: false, reason: "not_participant" };
    if (!options.includeHidden && message.hiddenFor?.some((id) => id.equals(viewer))) return { ok: false, reason: "not_found" };
    return { ok: true, scope: { kind: "chat", conversation: { kind: "chat", id: chat._id }, message, otherId } };
  }

  if (message.groupId) {
    const membership = await getGroupMembership(message.groupId, viewer);
    if (!membership.isMember) return { ok: false, reason: "not_member" };
    if (!options.includeHidden && message.hiddenFor?.some((id) => id.equals(viewer))) return { ok: false, reason: "not_found" };
    return {
      ok: true,
      scope: { kind: "group", conversation: { kind: "group", id: message.groupId }, message, membership },
    };
  }

  return { ok: false, reason: "not_found" };
}

/** Can the viewer still write into this conversation (blocks / privacy for chats, send policy for groups)? */
async function checkCanWrite(scope: Scope, viewer: Types.ObjectId): Promise<{ ok: true } | { ok: false; reason: MessageActionDenial }> {
  if (scope.kind === "chat") {
    const permission = await canMessage(viewer, scope.otherId);
    return permission.allowed ? { ok: true } : { ok: false, reason: permission.reason ?? "blocked" };
  }
  const permission = await canSendGroupMessage(scope.conversation.id, viewer);
  return permission.allowed ? { ok: true } : { ok: false, reason: permission.reason ?? "not_member" };
}

async function consumeRateLimit(
  action: keyof typeof MESSAGE_ACTION_RATE_LIMITS,
  userId: Types.ObjectId
): Promise<{ ok: true } | { ok: false; reason: "rate_limited"; resetAt: Date }> {
  const { limit, windowSeconds } = MESSAGE_ACTION_RATE_LIMITS[action];
  const result = await rateLimiter.consume(`message-${action}:${userId.toString()}`, limit, windowSeconds);
  return result.allowed ? { ok: true } : { ok: false, reason: "rate_limited", resetAt: result.resetAt };
}

async function toConversationView(scope: Scope, message: LeanMessage): Promise<ConversationMessageView> {
  const [replyTargets, liveStatusIds] = await Promise.all([fetchReplyTargets([message]), fetchLiveStatusIds([message])]);
  const base = toBaseMessageView(message, replyTargets, liveStatusIds);
  return scope.kind === "chat"
    ? { ...base, chatId: scope.conversation.id.toString() }
    : { ...base, groupId: scope.conversation.id.toString() };
}

/** Phase 11 — the list preview changed (edited/deleted last message): refresh everyone's list row. */
async function publishPreviewChange(conversation: ConversationRef): Promise<void> {
  const userIds = await conversationUserIds(conversation);
  await publishInboxUpdate(userIds, { kind: conversation.kind, id: conversation.id.toString(), reason: "updated" });
}

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

export type EditMessageResult = { ok: true; message: ConversationMessageView } | Denied;

/** Own text messages and captions, within EDIT_WINDOW_MS. Attachments never change. */
export async function editMessage(
  messageId: string | Types.ObjectId,
  editorId: string | Types.ObjectId,
  text: string
): Promise<EditMessageResult> {
  const editor = toId(editorId);
  const limited = await consumeRateLimit("edit", editor);
  if (!limited.ok) return limited;

  const loaded = await loadForViewer(messageId, editor);
  if (!loaded.ok) return loaded;
  const { scope } = loaded;
  const { message } = scope;

  if (message.deletedAt) return { ok: false, reason: "message_deleted" };
  if (!message.senderId.equals(editor)) return { ok: false, reason: "not_owner" };
  if (message.forwardedFromMessageId || !(message.type === "text" || isMediaKind(message.type))) {
    return { ok: false, reason: "not_editable" };
  }
  if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) return { ok: false, reason: "edit_window_expired" };

  const trimmed = text.trim();
  // A text message needs text; a caption may be cleared.
  if (trimmed.length > MAX_MESSAGE_TEXT_LENGTH || (message.type === "text" && trimmed.length === 0)) {
    return { ok: false, reason: "empty_text" };
  }

  const canWrite = await checkCanWrite(scope, editor);
  if (!canWrite.ok) return canWrite;

  const editedAt = new Date();
  const updated = await Message.findOneAndUpdate(
    { _id: message._id, deletedAt: { $exists: false } },
    trimmed.length > 0 ? { $set: { text: trimmed, editedAt } } : { $set: { editedAt }, $unset: { text: "" } },
    { new: true }
  ).lean<LeanMessage>();
  if (!updated) return { ok: false, reason: "message_deleted" };

  const previewChanged = await updateLastMessageIfShowing(
    scope.conversation,
    updated,
    trimmed.length > 0 ? { "lastMessage.text": trimmed } : {},
    trimmed.length > 0 ? {} : { "lastMessage.text": "" }
  );
  if (previewChanged) await publishPreviewChange(scope.conversation);

  await realtimeProvider.publish(topicFor(scope.conversation), "message:edited", {
    messageId: updated._id.toString(),
    text: trimmed.length > 0 ? trimmed : null,
    editedAt: editedAt.toISOString(),
  });

  return { ok: true, message: await toConversationView(scope, updated) };
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export type DeleteForMeResult = { ok: true } | Denied;

/** Hides the message for the viewer only. Allowed on any message they can see, including tombstones. */
export async function deleteMessageForMe(
  messageId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<DeleteForMeResult> {
  const viewer = toId(viewerId);
  const loaded = await loadForViewer(messageId, viewer, { includeHidden: true });
  if (!loaded.ok) return loaded;
  await Message.updateOne({ _id: loaded.scope.message._id }, { $addToSet: { hiddenFor: viewer } });
  return { ok: true };
}

export type DeleteForEveryoneResult = { ok: true; message: ConversationMessageView } | Denied;

/**
 * Own messages within DELETE_FOR_EVERYONE_WINDOW_MS; group admins may
 * delete any member's message at any time. Clears text, attachments and
 * reactions from the stored record (not just the view), marks the list
 * preview deleted if this was the last message, and publishes
 * message:deleted. Allowed even after a block — retracting your own
 * message shouldn't depend on the other person.
 */
export async function deleteMessageForEveryone(
  messageId: string | Types.ObjectId,
  actorId: string | Types.ObjectId
): Promise<DeleteForEveryoneResult> {
  const actor = toId(actorId);
  const loaded = await loadForViewer(messageId, actor);
  if (!loaded.ok) return loaded;
  const { scope } = loaded;
  const { message } = scope;

  if (message.deletedAt) return { ok: true, message: await toConversationView(scope, message) };

  const isOwner = message.senderId.equals(actor);
  const isGroupAdmin = scope.kind === "group" && scope.membership.role === "admin";
  if (!isOwner && !isGroupAdmin) return { ok: false, reason: "not_owner" };
  if (!isGroupAdmin && Date.now() - message.createdAt.getTime() > DELETE_FOR_EVERYONE_WINDOW_MS) {
    return { ok: false, reason: "delete_window_expired" };
  }

  const deletedAt = new Date();
  const updated =
    (await Message.findOneAndUpdate(
      { _id: message._id, deletedAt: { $exists: false } },
      { $set: { deletedAt, deletedBy: actor, attachments: [], reactions: [] }, $unset: { text: "" } },
      { new: true }
    ).lean<LeanMessage>()) ?? (await Message.findById(message._id).lean<LeanMessage>());
  if (!updated) return { ok: false, reason: "not_found" };

  const previewChanged = await updateLastMessageIfShowing(
    scope.conversation,
    message,
    { "lastMessage.deleted": true },
    { "lastMessage.text": "" }
  );
  if (previewChanged) await publishPreviewChange(scope.conversation);
  await removeNotificationsForMessage(message._id);

  await realtimeProvider.publish(topicFor(scope.conversation), "message:deleted", {
    messageId: message._id.toString(),
    deletedAt: (updated.deletedAt ?? deletedAt).toISOString(),
  });

  return { ok: true, message: await toConversationView(scope, updated) };
}

// ---------------------------------------------------------------------------
// React
// ---------------------------------------------------------------------------

export type ToggleReactionResult = { ok: true; messageId: string; reactions: ReactionView[] } | Denied;

/**
 * One reaction per user per message: the same emoji again removes it, a
 * different one replaces it. Decided and written in one atomic pipeline
 * update, so double taps can't leave two reactions from one user.
 */
export async function toggleReaction(
  messageId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
  emoji: QuickReaction
): Promise<ToggleReactionResult> {
  const viewer = toId(userId);
  const limited = await consumeRateLimit("reaction", viewer);
  if (!limited.ok) return limited;

  const loaded = await loadForViewer(messageId, viewer);
  if (!loaded.ok) return loaded;
  const { scope } = loaded;
  if (scope.message.deletedAt) return { ok: false, reason: "message_deleted" };

  // Private chats: blocks / privacy apply. Groups: any current member may react, even under an admins-only send policy.
  if (scope.kind === "chat") {
    const canWrite = await checkCanWrite(scope, viewer);
    if (!canWrite.ok) return canWrite;
  }

  const current = { $ifNull: ["$reactions", []] };
  const mine = {
    $filter: { input: current, cond: { $and: [{ $eq: ["$$this.userId", viewer] }, { $eq: ["$$this.emoji", emoji] }] } },
  };
  const others = { $filter: { input: current, cond: { $ne: ["$$this.userId", viewer] } } };
  const result = await Message.updateOne({ _id: scope.message._id, deletedAt: { $exists: false } }, [
    {
      $set: {
        reactions: {
          $cond: [{ $gt: [{ $size: mine }, 0] }, others, { $concatArrays: [others, [{ userId: viewer, emoji }]] }],
        },
      },
    },
  ]);
  if (result.matchedCount === 0) return { ok: false, reason: "message_deleted" };

  const fresh = await Message.findById(scope.message._id).select("reactions").lean<{ reactions?: IReaction[] }>();
  const reactions = (fresh?.reactions ?? []).map((r) => ({ userId: r.userId.toString(), emoji: r.emoji }));

  await realtimeProvider.publish(topicFor(scope.conversation), "message:reaction", {
    messageId: scope.message._id.toString(),
    reactions,
  });

  // Phase 11: tell the author about a reaction on their message (and take it back when it's removed).
  const author = scope.message.senderId;
  if (!author.equals(viewer)) {
    const mine = reactions.find((r) => r.userId === viewer.toString());
    if (mine) {
      await createNotification({
        recipientId: author,
        actorId: viewer,
        type: "message_reaction",
        messageId: scope.message._id,
        emoji: mine.emoji,
        ...(scope.kind === "chat" ? { chatId: scope.conversation.id } : { groupId: scope.conversation.id }),
      });
    } else {
      await removeReactionNotification(author, viewer, scope.message._id);
    }
  }

  return { ok: true, messageId: scope.message._id.toString(), reactions };
}

// ---------------------------------------------------------------------------
// Forward
// ---------------------------------------------------------------------------

export interface ForwardTarget {
  kind: "chat" | "group";
  id: string;
}

export type ForwardTargetResult =
  | { kind: "chat" | "group"; id: string; ok: true; messageId: string }
  | { kind: "chat" | "group"; id: string; ok: false; reason: MessageActionDenial };

export type ForwardMessageResult = { ok: true; results: ForwardTargetResult[] } | Denied;

function copyAttachment(a: IAttachment): IAttachment {
  return {
    url: a.url,
    type: a.type,
    ...(a.width !== undefined ? { width: a.width } : {}),
    ...(a.height !== undefined ? { height: a.height } : {}),
    ...(a.durationSeconds !== undefined ? { durationSeconds: a.durationSeconds } : {}),
    ...(a.sizeBytes !== undefined ? { sizeBytes: a.sizeBytes } : {}),
    ...(a.fileName !== undefined ? { fileName: a.fileName } : {}),
  };
}

/**
 * Copies a message the viewer can see into each target they may message
 * (canMessage for chats, canSendGroupMessage for groups — re-checked per
 * target). Attachments come from the stored, already-verified record —
 * never from anything the client sends. Each target succeeds or fails on
 * its own; the copy is marked forwarded.
 */
export async function forwardMessage(
  messageId: string | Types.ObjectId,
  senderId: string | Types.ObjectId,
  targets: ForwardTarget[]
): Promise<ForwardMessageResult> {
  const sender = toId(senderId);
  const limited = await consumeRateLimit("forward", sender);
  if (!limited.ok) return limited;

  const loaded = await loadForViewer(messageId, sender);
  if (!loaded.ok) return loaded;
  const source = loaded.scope.message;
  if (source.deletedAt) return { ok: false, reason: "message_deleted" };
  if (!(source.type === "text" || isMediaKind(source.type))) return { ok: false, reason: "not_forwardable" };

  const fields = {
    type: source.type as IMessage["type"],
    text: source.text,
    attachments: (source.attachments ?? []).map(copyAttachment),
    forwardedFromMessageId: source._id,
  };

  const seen = new Set<string>();
  const results: ForwardTargetResult[] = [];
  for (const target of targets) {
    const key = `${target.kind}:${target.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (!Types.ObjectId.isValid(target.id)) {
      results.push({ ...target, ok: false, reason: "not_found" });
      continue;
    }

    if (target.kind === "chat") {
      const chat = await getChatIfParticipant(target.id, sender);
      const otherId = chat?.participantIds.find((p) => !p.equals(sender));
      if (!chat || !otherId) {
        results.push({ ...target, ok: false, reason: "not_participant" });
        continue;
      }
      const permission = await canMessage(sender, otherId);
      if (!permission.allowed) {
        results.push({ ...target, ok: false, reason: permission.reason ?? "blocked" });
        continue;
      }
      const view = await createChatMessage(chat, sender, otherId, fields);
      results.push({ ...target, ok: true, messageId: view.messageId });
    } else {
      const gid = toId(target.id);
      const permission = await canSendGroupMessage(gid, sender);
      if (!permission.allowed) {
        results.push({ ...target, ok: false, reason: permission.reason ?? "not_member" });
        continue;
      }
      const view = await createGroupMessage(gid, sender, fields);
      results.push({ ...target, ok: true, messageId: view.messageId });
    }
  }

  return { ok: true, results };
}

// ---------------------------------------------------------------------------
// Message info
// ---------------------------------------------------------------------------

export interface ReceiptPerson {
  userId: string;
  name: string;
  avatarUrl: string | null;
  /** null for receipts recorded before Phase 10 (known, but untimed). */
  at: string | null;
}

export type MessageInfo =
  | {
      kind: "chat";
      messageId: string;
      sentAt: string;
      deliveredAt: string | null;
      readAt: string | null;
      delivered: boolean;
      read: boolean;
    }
  | {
      kind: "group";
      messageId: string;
      sentAt: string;
      readBy: ReceiptPerson[];
      /** Delivered but not (yet) read. */
      deliveredTo: ReceiptPerson[];
    };

export type MessageInfoResult = { ok: true; info: MessageInfo } | Denied;

/** Delivered/read details — only for the sender's own messages. */
export async function getMessageInfo(
  messageId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<MessageInfoResult> {
  const viewer = toId(viewerId);
  const loaded = await loadForViewer(messageId, viewer);
  if (!loaded.ok) return loaded;
  const { scope } = loaded;
  const { message } = scope;
  if (!message.senderId.equals(viewer)) return { ok: false, reason: "not_owner" };
  if (message.deletedAt) return { ok: false, reason: "message_deleted" };

  const receiptTime = (receipts: IReceipt[] | undefined, userId: Types.ObjectId) =>
    receipts?.find((r) => r.userId.equals(userId))?.at.toISOString() ?? null;

  if (scope.kind === "chat") {
    const other = scope.otherId;
    const delivered = message.deliveredTo.some((id) => id.equals(other));
    const read = message.readBy.some((id) => id.equals(other));
    return {
      ok: true,
      info: {
        kind: "chat",
        messageId: message._id.toString(),
        sentAt: message.createdAt.toISOString(),
        delivered: delivered || read,
        read,
        deliveredAt: receiptTime(message.deliveryReceipts, other) ?? (read ? receiptTime(message.readReceipts, other) : null),
        readAt: read ? receiptTime(message.readReceipts, other) : null,
      },
    };
  }

  const readerIds = message.readBy.filter((id) => !id.equals(viewer));
  const deliveredOnlyIds = message.deliveredTo.filter((id) => !id.equals(viewer) && !readerIds.some((r) => r.equals(id)));
  const users = await User.find({ _id: { $in: [...readerIds, ...deliveredOnlyIds] } })
    .select("name avatarUrl")
    .lean();
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const person = (id: Types.ObjectId, receipts: IReceipt[] | undefined): ReceiptPerson => {
    const user = userById.get(id.toString());
    return {
      userId: id.toString(),
      name: user?.name ?? "Former member",
      avatarUrl: user?.avatarUrl ?? null,
      at: receiptTime(receipts, id),
    };
  };
  const byTimeDesc = (a: ReceiptPerson, b: ReceiptPerson) => (b.at ?? "").localeCompare(a.at ?? "");

  return {
    ok: true,
    info: {
      kind: "group",
      messageId: message._id.toString(),
      sentAt: message.createdAt.toISOString(),
      readBy: readerIds.map((id) => person(id, message.readReceipts)).sort(byTimeDesc),
      deliveredTo: deliveredOnlyIds.map((id) => person(id, message.deliveryReceipts)).sort(byTimeDesc),
    },
  };
}
