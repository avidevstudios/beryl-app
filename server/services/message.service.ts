import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message, type IMessage } from "@/models/Message";
import { Chat } from "@/models/Chat";
import { getChatIfParticipant, markChatRead } from "@/server/services/chat.service";
import { canMessage } from "@/server/services/relationship.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import {
  toBaseMessageView,
  clampPaginationLimit,
  MAX_MESSAGE_TEXT_LENGTH,
  type BaseMessageView,
} from "@/server/lib/message-view";
import { verifyMessageAttachments } from "@/server/services/media.service";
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
}

export type SendMessageResult =
  | { ok: true; message: MessageView }
  | { ok: false; reason: DenialReason | "not_participant" | "empty_text" }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

/**
 * Persists a message (text and/or verified media attachments), updates the
 * chat's denormalized lastMessage + the recipient's unread count, then
 * publishes a realtime event. Message actions (edit/delete/react/reply/
 * forward) are deferred to Phase 5.5 — the schema already supports them
 * (see models/Message.ts), this function just doesn't expose them yet.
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

  const { text, attachments: attachmentRefs = [] } = typeof input === "string" ? { text: input } : input;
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

  const message = await Message.create({
    chatId: chat._id,
    senderId: sender,
    type,
    ...(trimmed.length > 0 ? { text: trimmed } : {}),
    attachments,
    deliveredTo: [sender],
    readBy: [sender],
  });

  // lastMessage.text is the caption only (unset for a caption-less media
  // message); the list UI derives a "📷 Photo"-style label from type.
  await Chat.updateOne(
    { _id: chat._id },
    {
      $set: {
        lastMessage: { text: trimmed.length > 0 ? trimmed : undefined, type, senderId: sender, createdAt: message.createdAt },
      },
      $inc: { [`unreadCounts.${otherId.toString()}`]: 1 },
    }
  );

  const view: MessageView = { ...toBaseMessageView(message), chatId: chat._id.toString() };

  await realtimeProvider.publish(`chat:${chat._id.toString()}`, "message:new", view);

  return { ok: true, message: view };
}

export type GetMessagesResult =
  | { ok: true; page: { items: MessageView[]; nextCursor: string | null } }
  | { ok: false; reason: "not_participant" };

/**
 * Cursor-paginated message history, newest-first. Also implicitly marks
 * the fetched page delivered to the viewer — see docs/architecture.md's
 * realtime section: "fetching messages implicitly delivers them", no
 * separate delivery-confirmation endpoint.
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
  const filter: Record<string, unknown> = { chatId: chat._id };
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

  const items: MessageView[] = pageRows.map((row) => ({
    ...toBaseMessageView(row),
    chatId: chat._id.toString(),
  }));

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow._id) : null;

  const undeliveredIds = pageRows
    .filter((row) => !row.deliveredTo.some((id) => id.equals(viewer)))
    .map((row) => row._id);
  if (undeliveredIds.length > 0) {
    await Message.updateMany({ _id: { $in: undeliveredIds } }, { $addToSet: { deliveredTo: viewer } });
  }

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

  await Message.updateMany(
    { chatId: chat._id, readBy: { $ne: viewer } },
    { $addToSet: { readBy: viewer, deliveredTo: viewer } }
  );
  await markChatRead(chat._id, viewer);

  await realtimeProvider.publish(`chat:${chat._id.toString()}`, "message:read", { userId: viewer.toString() });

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
