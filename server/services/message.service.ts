import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message, type IMessage } from "@/models/Message";
import { Chat, type IChat } from "@/models/Chat";
import { getChatIfParticipant, markChatRead } from "@/server/services/chat.service";
import { canMessage } from "@/server/services/relationship.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import {
  toBaseMessageView,
  clampPaginationLimit,
  MAX_MESSAGE_TEXT_LENGTH,
  type BaseMessageView,
  type ReplyTargetDoc,
} from "@/server/lib/message-view";
import {
  deliverAndPublish,
  fetchLiveStatusIds,
  fetchReplyTargets,
  findReplyTarget,
  recordDelivery,
  recordRead,
} from "@/server/services/message-common.service";
import { verifyMessageAttachments } from "@/server/services/media.service";
import { publishInboxUpdate, publishNewMessageToInboxes } from "@/server/services/realtime/user-topic.service";
import type { MediaKind } from "@/lib/media-config";
import type { DenialReason } from "@/types/relationship";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export interface MessageView extends BaseMessageView {
  chatId: string;
}

/** Phase 7: text is optional when attachments are present. A bare string is still accepted (text-only, the Phase 5 call shape). */
export interface SendMessageInput {
  text?: string;
  attachments?: UploadedAssetRef[];
  /** Phase 10 — quote this message (same conversation, not deleted). */
  replyToMessageId?: string;
}

export type SendMessageResult =
  | { ok: true; message: MessageView }
  | { ok: false; reason: DenialReason | "not_participant" | "empty_text" | "invalid_reply" }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

/**
 * Persists a message (text and/or verified media attachments), updates the
 * chat's denormalized lastMessage + the recipient's unread count, then
 * publishes a realtime event. Phase 10: optionally a reply to another
 * message in the same chat; edit/delete/react/forward live in
 * message-actions.service.ts.
 *
 * Attachments are verified against Cloudinary (media.service.ts) only
 * AFTER the participant + canMessage checks pass, and nothing is persisted
 * unless every attachment verifies.
 */
export async function sendMessage(
  chatId: string | Types.ObjectId,
  senderId: string | Types.ObjectId,
  input: string | SendMessageInput
): Promise<SendMessageResult> {
  await connectToDatabase();
  const sender = toId(senderId);

  const { text, attachments: attachmentRefs = [], replyToMessageId }: SendMessageInput = typeof input === "string" ? { text: input } : input;
  const trimmed = (text ?? "").trim();
  if (trimmed.length > MAX_MESSAGE_TEXT_LENGTH || (trimmed.length === 0 && attachmentRefs.length === 0)) {
    return { ok: false, reason: "empty_text" };
  }

  const chat = await getChatIfParticipant(chatId, sender);
  if (!chat) return { ok: false, reason: "not_participant" };

  const otherId = chat.participantIds.find((p) => !p.equals(sender));
  if (!otherId) return { ok: false, reason: "not_participant" };

  // Re-checked at send time, not just relied on from chat creation —
  // privacy settings (or blocks) can change in between, same pattern
  // already used for canCall re-checking canMessage.
  const permission = await canMessage(sender, otherId);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "blocked" };

  let replyTo: ReplyTargetDoc | null = null;
  if (replyToMessageId) {
    replyTo = await findReplyTarget({ kind: "chat", id: chat._id }, replyToMessageId, sender);
    if (!replyTo) return { ok: false, reason: "invalid_reply" };
  }

  let type: "text" | MediaKind = "text";
  let attachments: IMessage["attachments"] = [];
  if (attachmentRefs.length > 0) {
    const verified = await verifyMessageAttachments(attachmentRefs, {
      purpose: "chat_message",
      targetId: chat._id,
      uploaderId: sender,
    });
    if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };
    type = verified.kind;
    attachments = verified.attachments;
  }

  const message = await createChatMessage(chat, sender, otherId, {
    type,
    text: trimmed.length > 0 ? trimmed : undefined,
    attachments,
    replyTo,
  });
  return { ok: true, message };
}

export interface NewMessageFields {
  type: IMessage["type"];
  text?: string;
  /** Already-verified attachment records — never client-supplied URLs. */
  attachments: IMessage["attachments"];
  replyTo?: ReplyTargetDoc | null;
  forwardedFromMessageId?: Types.ObjectId;
  /** Phase 13a — a reply to a status (authorized by status.service.ts). */
  statusReply?: IMessage["statusReply"];
  /** Phase I-5 — a crypto payment (authorized and sent by server/beryva/send). */
  payment?: IMessage["payment"];
}

/**
 * Persists an already-authorized message, updates the chat's lastMessage
 * and the recipient's unread count, and publishes message:new. Shared by
 * sendMessage and forwarding (message-actions.service.ts) — callers do
 * every permission check and attachment verification first.
 */
export async function createChatMessage(
  chat: Pick<IChat, "_id">,
  sender: Types.ObjectId,
  otherId: Types.ObjectId,
  fields: NewMessageFields
): Promise<MessageView> {
  const message = await Message.create({
    chatId: chat._id,
    senderId: sender,
    type: fields.type,
    ...(fields.text ? { text: fields.text } : {}),
    attachments: fields.attachments,
    ...(fields.replyTo ? { replyToMessageId: fields.replyTo._id } : {}),
    ...(fields.forwardedFromMessageId ? { forwardedFromMessageId: fields.forwardedFromMessageId } : {}),
    ...(fields.statusReply ? { statusReply: fields.statusReply } : {}),
    ...(fields.payment ? { payment: fields.payment } : {}),
    deliveredTo: [sender],
    readBy: [sender],
  });

  // lastMessage.text is the caption only (unset for a caption-less media
  // message); the list UI derives a "📷 Photo"-style label from type.
  await Chat.updateOne(
    { _id: chat._id },
    {
      $set: {
        lastMessage: {
          messageId: message._id,
          text: fields.text,
          type: fields.type,
          senderId: sender,
          createdAt: message.createdAt,
        },
      },
      $inc: { [`unreadCounts.${otherId.toString()}`]: 1 },
    }
  );

  const replyTargets = fields.replyTo ? new Map([[fields.replyTo._id.toString(), fields.replyTo]]) : undefined;
  const liveStatusIds = fields.statusReply ? new Set([fields.statusReply.statusId.toString()]) : undefined;
  const view: MessageView = { ...toBaseMessageView(message, replyTargets, liveStatusIds), chatId: chat._id.toString() };

  // Phase 11: both users' unified lists (and browser notifications) update live.
  await publishNewMessageToInboxes({ kind: "chat", id: chat._id }, message);
  await realtimeProvider.publish(`chat:${chat._id.toString()}`, "message:new", view);

  return view;
}

export type GetMessagesResult =
  | { ok: true; page: { items: MessageView[]; nextCursor: string | null } }
  | { ok: false; reason: "not_participant" };

/**
 * Cursor-paginated message history, newest-first. Also implicitly marks
 * the fetched page delivered to the viewer — see docs/architecture.md's
 * realtime section: "fetching messages implicitly delivers them". Phase 10:
 * that delivery is published (message:delivered) so the sender's ticks
 * update live, and messages the viewer deleted for themselves are skipped.
 */
export async function getMessages(
  chatId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId,
  options?: { cursor?: string | null; limit?: number }
): Promise<GetMessagesResult> {
  await connectToDatabase();
  const viewer = toId(viewerId);
  const chat = await getChatIfParticipant(chatId, viewer);
  if (!chat) return { ok: false, reason: "not_participant" };

  const take = clampPaginationLimit(options?.limit, DEFAULT_LIMIT, MAX_LIMIT);
  const filter: Record<string, unknown> = { chatId: chat._id, hiddenFor: { $ne: viewer } };
  if (options?.cursor) {
    const decoded = decodeCursor(options.cursor);
    if (decoded) Object.assign(filter, cursorFilter(decoded));
  }

  const rows = await Message.find(filter as unknown as FilterQuery<IMessage>)
    .sort({ createdAt: -1, _id: -1 })
    .limit(take + 1)
    .lean();

  const hasMore = rows.length > take;
  const pageRows = hasMore ? rows.slice(0, take) : rows;

  const [replyTargets, liveStatusIds] = await Promise.all([fetchReplyTargets(pageRows), fetchLiveStatusIds(pageRows)]);
  const items: MessageView[] = pageRows.map((row) => ({
    ...toBaseMessageView(row, replyTargets, liveStatusIds),
    chatId: chat._id.toString(),
  }));

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow._id) : null;

  await deliverAndPublish({ kind: "chat", id: chat._id }, { _id: { $in: pageRows.map((r) => r._id) } }, viewer);

  return { ok: true, page: { items, nextCursor } };
}

export type MarkReadResult = { ok: true } | { ok: false; reason: "not_participant" };

/** Marks every message in the chat read by the viewer, resets their unread count, and publishes a read-receipt event. */
export async function markMessagesRead(
  chatId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<MarkReadResult> {
  await connectToDatabase();
  const viewer = toId(viewerId);
  const chat = await getChatIfParticipant(chatId, viewer);
  if (!chat) return { ok: false, reason: "not_participant" };

  const at = new Date();
  await recordDelivery({ chatId: chat._id }, viewer, at);
  await recordRead({ chatId: chat._id }, viewer, at);
  await markChatRead(chat._id, viewer);

  // Reading implies delivery, so clients treat message:read as both.
  // Phase 11: the reader's unread badge clears in their other tabs too.
  await publishInboxUpdate([viewer], { kind: "chat", id: chat._id.toString(), reason: "read" });
  await realtimeProvider.publish(`chat:${chat._id.toString()}`, "message:read", {
    userId: viewer.toString(),
    at: at.toISOString(),
  });

  return { ok: true };
}

export type MarkDeliveredResult = { ok: true } | { ok: false; reason: "not_participant" };

/** Phase 10 — the recipient's client received these messages live (e.g. in a background tab) without reading them yet. */
export async function markMessagesDelivered(
  chatId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId,
  messageIds: string[]
): Promise<MarkDeliveredResult> {
  await connectToDatabase();
  const viewer = toId(viewerId);
  const chat = await getChatIfParticipant(chatId, viewer);
  if (!chat) return { ok: false, reason: "not_participant" };
  const ids = messageIds.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
  if (ids.length > 0) await deliverAndPublish({ kind: "chat", id: chat._id }, { _id: { $in: ids } }, viewer);
  return { ok: true };
}

/** Ephemeral typing signal — never persisted. Callers (the API route) must verify participant membership before calling this, same as any other chat action. */
export async function publishTyping(
  chatId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
  isTyping: boolean
): Promise<void> {
  await realtimeProvider.publish(`chat:${toId(chatId).toString()}`, "typing", {
    userId: toId(userId).toString(),
    isTyping,
  });
}
