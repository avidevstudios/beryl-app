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
  type ReplyTargetDoc,
} from "@/server/lib/message-view";
import {
  deliverAndPublish,
  fetchReplyTargets,
  findReplyTarget,
  recordDelivery,
  recordRead,
} from "@/server/services/message-common.service";
import { verifyMessageAttachments } from "@/server/services/media.service";
import { publishInboxUpdate, publishNewMessageToInboxes } from "@/server/services/realtime/user-topic.service";
import type { NewMessageFields, SendMessageInput } from "@/server/services/message.service";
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
  | { ok: false; reason: GroupDenialReason | "empty_text" | "invalid_reply" }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason };

/**
 * Persists a text message to a group, updates the group's denormalized
 * lastMessage, increments every OTHER member's unread count (one
 * updateMany, not one query per member), then publishes a realtime
 * event on group:{groupId}. Mirrors message.service.ts's sendMessage —
 * see server/lib/message-view.ts for the shared DTO logic between them.
 * Phase 7: same text-and/or-attachments input and verify-before-persist
 * ordering as sendMessage. Phase 10: same optional reply.
 */
export async function sendGroupMessage(
  groupId: string | Types.ObjectId,
  senderId: string | Types.ObjectId,
  input: string | SendMessageInput
): Promise<SendGroupMessageResult> {
  await connectToDatabase();
  const sender = toId(senderId);
  const gid = toId(groupId);

  const { text, attachments: attachmentRefs = [], replyToMessageId }: SendMessageInput = typeof input === "string" ? { text: input } : input;
  const trimmed = (text ?? "").trim();
  if (trimmed.length > MAX_MESSAGE_TEXT_LENGTH || (trimmed.length === 0 && attachmentRefs.length === 0)) {
    return { ok: false, reason: "empty_text" };
  }

  const permission = await canSendGroupMessage(gid, sender);
  if (!permission.allowed) return { ok: false, reason: permission.reason ?? "not_member" };

  let replyTo: ReplyTargetDoc | null = null;
  if (replyToMessageId) {
    replyTo = await findReplyTarget({ kind: "group", id: gid }, replyToMessageId, sender);
    if (!replyTo) return { ok: false, reason: "invalid_reply" };
  }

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

  const message = await createGroupMessage(gid, sender, {
    type,
    text: trimmed.length > 0 ? trimmed : undefined,
    attachments,
    replyTo,
  });
  return { ok: true, message };
}

/**
 * Persists an already-authorized group message, updates lastMessage and
 * the other members' unread counts, and publishes message:new. Shared by
 * sendGroupMessage and forwarding — callers check permissions first.
 */
export async function createGroupMessage(
  gid: Types.ObjectId,
  sender: Types.ObjectId,
  fields: NewMessageFields
): Promise<GroupMessageView> {
  const message = await Message.create({
    groupId: gid,
    senderId: sender,
    type: fields.type,
    ...(fields.text ? { text: fields.text } : {}),
    attachments: fields.attachments,
    ...(fields.replyTo ? { replyToMessageId: fields.replyTo._id } : {}),
    ...(fields.forwardedFromMessageId ? { forwardedFromMessageId: fields.forwardedFromMessageId } : {}),
    ...(fields.payment ? { payment: fields.payment } : {}),
    deliveredTo: [sender],
    readBy: [sender],
  });

  await Promise.all([
    Group.updateOne(
      { _id: gid },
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
      }
    ),
    GroupMember.updateMany({ groupId: gid, userId: { $ne: sender } }, { $inc: { unreadCount: 1 } }),
  ]);

  const replyTargets = fields.replyTo ? new Map([[fields.replyTo._id.toString(), fields.replyTo]]) : undefined;
  const view: GroupMessageView = { ...toBaseMessageView(message, replyTargets), groupId: gid.toString() };

  // Phase 11: every member's unified list updates live (one batched broadcast).
  await publishNewMessageToInboxes({ kind: "group", id: gid }, message);
  await realtimeProvider.publish(`group:${gid.toString()}`, "message:new", view);

  return view;
}

export type GetGroupMessagesResult =
  | { ok: true; page: { items: GroupMessageView[]; nextCursor: string | null } }
  | { ok: false; reason: "not_member" };

/** Cursor-paginated group message history — same pagination, delivery and hidden-for-me handling as message.service.ts's getMessages. */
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
  const filter: Record<string, unknown> = { groupId: gid, hiddenFor: { $ne: viewer } };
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

  const replyTargets = await fetchReplyTargets(pageRows);
  const items: GroupMessageView[] = pageRows.map((row) => ({
    ...toBaseMessageView(row, replyTargets),
    groupId: gid.toString(),
  }));

  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && lastRow ? encodeCursor(lastRow.createdAt, lastRow._id) : null;

  await deliverAndPublish({ kind: "group", id: gid }, { _id: { $in: pageRows.map((r) => r._id) } }, viewer);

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

  const at = new Date();
  await recordDelivery({ groupId: gid }, viewer, at);
  await Promise.all([
    recordRead({ groupId: gid }, viewer, at),
    GroupMember.updateOne({ groupId: gid, userId: viewer }, { $set: { unreadCount: 0, lastReadAt: at } }),
  ]);

  await publishInboxUpdate([viewer], { kind: "group", id: gid.toString(), reason: "read" });
  await realtimeProvider.publish(`group:${gid.toString()}`, "message:read", {
    userId: viewer.toString(),
    at: at.toISOString(),
  });

  return { ok: true };
}

export type MarkGroupDeliveredResult = { ok: true } | { ok: false; reason: "not_member" };

/** Phase 10 — group counterpart of message.service.ts's markMessagesDelivered. */
export async function markGroupMessagesDelivered(
  groupId: string | Types.ObjectId,
  viewerId: string | Types.ObjectId,
  messageIds: string[]
): Promise<MarkGroupDeliveredResult> {
  await connectToDatabase();
  const gid = toId(groupId);
  const viewer = toId(viewerId);
  const membership = await getGroupMembership(gid, viewer);
  if (!membership.isMember) return { ok: false, reason: "not_member" };
  const ids = messageIds.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
  if (ids.length > 0) await deliverAndPublish({ kind: "group", id: gid }, { _id: { $in: ids } }, viewer);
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
