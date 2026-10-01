import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message, type IMessage } from "@/models/Message";
import { Group, GroupMember } from "@/models/Group";
import { getGroupMembership, canSendGroupMessage } from "@/server/services/group-permission.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import {
  toBaseMessageView,
  clampPaginationLimit,
  MAX_MESSAGE_TEXT_LENGTH,
  type BaseMessageView,
} from "@/server/lib/message-view";
import { verifyMessageAttachments } from "@/server/services/media.service";
import type { SendMessageInput } from "@/server/services/message.service";
import type { MediaKind } from "@/lib/media-config";
import type { GroupDenialReason } from "@/types/group";
import type { MediaRejectionReason } from "@/types/media";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export interface GroupMessageView extends BaseMessageView {
  groupId: string;
}

export type SendGroupMessageResult =
  | { ok: true; message: GroupMessageView }
  | { ok: false; reason: GroupDenialReason | "empty_text" }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

/**
 * Persists a text message to a group, updates the group's denormalized
 * lastMessage, increments every OTHER member's unread count (one
 * updateMany, not one query per member), then publishes a realtime
 * event on group:{groupId}. Mirrors message.service.ts's sendMessage —
 * see server/lib/message-view.ts for the shared DTO logic between them.
 * Phase 7: same text-and/or-attachments input and verify-before-persist
 * ordering as sendMessage.
 */
export async function sendGroupMessage(
  groupId: string | Types.ObjectId,
  senderId: string | Types.ObjectId,
  input: string | SendMessageInput
): Promise<SendGroupMessageResult> {
  await connectToDatabase();
  const sender = toId(senderId);
  const gid = toId(groupId);

  const { text, attachments: attachmentRefs = [] } = typeof input === "string" ? { text: input } : input;
  const trimmed = (text ?? "").trim();
  if (trimmed.length > MAX_MESSAGE_TEXT_LENGTH || (trimmed.length === 0 && attachmentRefs.length === 0)) {
    return { ok: false, reason: "empty_text" };
  }

  const permission = await canSendGroupMessage(gid, sender);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  let type: "text" | MediaKind = "text";
  let attachments: IMessage["attachments"] = [];
  if (attachmentRefs.length > 0) {
    const verified = await verifyMessageAttachments(attachmentRefs, {
      purpose: "group_message",
      targetId: gid,
      uploaderId: sender,
    });
    if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };
    type = verified.kind;
    attachments = verified.attachments;
  }

  const message = await Message.create({
    groupId: gid,
    senderId: sender,
    type,
    ...(trimmed.length > 0 ? { text: trimmed } : {}),
    attachments,
    deliveredTo: [sender],
    readBy: [sender],
  });

  const lastText = trimmed.length > 0 ? trimmed : undefined;
  await Promise.all([
    Group.updateOne(
      { _id: gid },
      { $set: { lastMessage: { text: lastText, type, senderId: sender, createdAt: message.createdAt } } }
    ),
    GroupMember.updateMany({ groupId: gid, userId: { $ne: sender } }, { $inc: { unreadCount: 1 } }),
  ]);

  const view: GroupMessageView = { ...toBaseMessageView(message), groupId: gid.toString() };

  await realtimeProvider.publish(`group:${gid.toString()}`, "message:new", view);

  return { ok: true, message: view };
}

export type GetGroupMessagesResult =
  | { ok: true; page: { items: GroupMessageView[]; nextCursor: string | null } }
  | { ok: false; reason: "not_member" };

/** Cursor-paginated group message history — same pagination mechanics as message.service.ts's getMessages. */
export async function getGroupMessages(
  groupId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId,
  options?: { cursor?: string | null; limit?: number }
): Promise<GetGroupMessagesResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const viewer = toId(viewerId);

  const membership = await getGroupMembership(gid, viewer);
  if (!membership.isMember) return { ok: false, reason: "not_member" };

  const take = clampPaginationLimit(options?.limit, DEFAULT_LIMIT, MAX_LIMIT);
  const filter: Record<string, unknown> = { groupId: gid };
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

  const items: GroupMessageView[] = pageRows.map((row) => ({
    ...toBaseMessageView(row),
    groupId: gid.toString(),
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

export type MarkGroupReadResult = { ok: true } | { ok: false; reason: "not_member" };

/** Marks every group message read by the viewer, resets their per-row unreadCount, and publishes a read-receipt event. */
export async function markGroupMessagesRead(
  groupId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId
): Promise<MarkGroupReadResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const viewer = toId(viewerId);

  const membership = await getGroupMembership(gid, viewer);
  if (!membership.isMember) return { ok: false, reason: "not_member" };

  await Promise.all([
    Message.updateMany({ groupId: gid, readBy: { $ne: viewer } }, { $addToSet: { readBy: viewer, deliveredTo: viewer } }),
    GroupMember.updateOne({ groupId: gid, userId: viewer }, { $set: { unreadCount: 0, lastReadAt: new Date() } }),
  ]);

  await realtimeProvider.publish(`group:${gid.toString()}`, "message:read", { userId: viewer.toString() });

  return { ok: true };
}

/** Ephemeral typing signal for a group — never persisted. Callers must verify membership before calling this, same bar as sending an actual message. */
export async function publishGroupTyping(
  groupId: string | Types.ObjectId,
  userId: string | Types.ObjectId,
  isTyping: boolean
): Promise<void> {
  await realtimeProvider.publish(`group:${toId(groupId).toString()}`, "typing", {
    userId: toId(userId).toString(),
    isTyping,
  });
}
