import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message, type IMessage } from "@/models/Message";
import { Chat } from "@/models/Chat";
import { getChatIfParticipant, markChatRead } from "@/server/services/chat.service";
import { canMessage } from "@/server/services/relationship.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import type { DenialReason } from "@/types/relationship";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const MAX_TEXT_LENGTH = 4000;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

function clampLimit(limit: number | undefined): number {
  if (!limit || limit <= 0) return DEFAULT_LIMIT;
  return Math.min(limit, MAX_LIMIT);
}

export interface MessageView {
  messageId: string;
  chatId: string;
  senderId: string;
  type: string;
  text: string | null;
  createdAt: string;
  editedAt: string | null;
  deliveredTo: string[];
  readBy: string[];
}

/** Structural shape shared by a freshly-created (hydrated) Message doc and
 *  a .lean() query result — deliberately not typed as IMessage directly,
 *  since lean() results and hydrated docs aren't interchangeable for
 *  Mongoose method access, but both satisfy this plain field shape. */
interface MessageLikeDoc {
  _id: Types.ObjectId;
  senderId: Types.ObjectId;
  type: string;
  text?: string;
  createdAt: Date;
  editedAt?: Date;
  deliveredTo: Types.ObjectId[];
  readBy: Types.ObjectId[];
}

function toMessageView(message: MessageLikeDoc, chatIdStr: string): MessageView {
  return {
    messageId: message._id.toString(),
    chatId: chatIdStr,
    senderId: message.senderId.toString(),
    type: message.type,
    text: message.text ?? null,
    createdAt: message.createdAt.toISOString(),
    editedAt: message.editedAt ? message.editedAt.toISOString() : null,
    deliveredTo: message.deliveredTo.map((id) => id.toString()),
    readBy: message.readBy.map((id) => id.toString()),
  };
}

export type SendMessageResult =
  | { ok: true; message: MessageView }
  | { ok: false; reason: DenialReason | "not_participant" | "empty_text" };

/**
 * Persists a text message, updates the chat's denormalized lastMessage +
 * the recipient's unread count, then publishes a realtime event. Message
 * actions (edit/delete/react/reply/forward) are deferred to Phase 5.5 —
 * the schema already supports them (see models/Message.ts), this
 * function just doesn't expose them yet.
 */
export async function sendMessage(
  chatId: string | Types.ObjectId,
  senderId: string | Types.ObjectId,
  text: string
): Promise<SendMessageResult> {
  await connectToDatabase();
  const sender = toId(senderId);

  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TEXT_LENGTH) {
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

  const message = await Message.create({
    chatId: chat._id,
    senderId: sender,
    type: "text",
    text: trimmed,
    deliveredTo: [sender],
    readBy: [sender],
  });

  await Chat.updateOne(
    { _id: chat._id },
    {
      $set: {
        lastMessage: { text: trimmed, type: "text", senderId: sender, createdAt: message.createdAt },
      },
      $inc: { [`unreadCounts.${otherId.toString()}`]: 1 },
    }
  );

  const view = toMessageView(message, chat._id.toString());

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

  const take = clampLimit(options?.limit);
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

  const items = pageRows.map((row) => toMessageView(row, chat._id.toString()));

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
