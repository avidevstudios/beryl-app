import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Message, type IMessage } from "@/models/Message";
import { Chat } from "@/models/Chat";
import { Group } from "@/models/Group";
import { Status } from "@/models/Status";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import type { MessageLikeDoc, ReplyTargetDoc } from "@/server/lib/message-view";

/**
 * Phase 10 — pieces shared by private-chat and group messages
 * (message.service.ts, group-message.service.ts, message-actions.service.ts).
 */

export type ConversationRef = { kind: "chat"; id: Types.ObjectId } | { kind: "group"; id: Types.ObjectId };

export function topicFor(conversation: ConversationRef): string {
  return `${conversation.kind}:${conversation.id.toString()}`;
}

export function conversationFilter(conversation: ConversationRef): FilterQuery<IMessage> {
  return conversation.kind === "chat" ? { chatId: conversation.id } : { groupId: conversation.id };
}

/** Loads the replied-to messages for a page in one query (for reply quotes). */
export async function fetchReplyTargets(rows: Pick<MessageLikeDoc, "replyToMessageId">[]): Promise<Map<string, ReplyTargetDoc>> {
  const ids = rows.map((r) => r.replyToMessageId).filter((id): id is Types.ObjectId => Boolean(id));
  const result = new Map<string, ReplyTargetDoc>();
  if (ids.length === 0) return result;
  const targets = await Message.find({ _id: { $in: ids } })
    .select("senderId type text deletedAt")
    .lean<ReplyTargetDoc[]>();
  for (const target of targets) result.set(target._id.toString(), target);
  return result;
}

/** Phase 13a — which of the statuses these messages reply to still exist and haven't expired (one query). */
export async function fetchLiveStatusIds(rows: { statusReply?: { statusId: Types.ObjectId } }[]): Promise<Set<string>> {
  const ids = rows.map((r) => r.statusReply?.statusId).filter((id): id is Types.ObjectId => Boolean(id));
  if (ids.length === 0) return new Set();
  const live = await Status.find({ _id: { $in: ids }, expiresAt: { $gt: new Date() } }).select("_id").lean();
  return new Set(live.map((s) => s._id.toString()));
}

/**
 * Marks the matching messages delivered to `viewer` (deliveredTo + one
 * timestamped receipt each) and returns the ids that were newly delivered,
 * so the caller can publish message:delivered for exactly those. Never
 * touches the viewer's own messages.
 */
export async function recordDelivery(
  filter: FilterQuery<IMessage>,
  viewer: Types.ObjectId,
  at = new Date()
): Promise<Types.ObjectId[]> {
  await connectToDatabase();
  const rows = await Message.find({ ...filter, senderId: { $ne: viewer }, deliveredTo: { $ne: viewer } })
    .select("_id")
    .lean();
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r._id);
  await Message.updateMany(
    { _id: { $in: ids }, deliveredTo: { $ne: viewer } },
    { $addToSet: { deliveredTo: viewer }, $push: { deliveryReceipts: { userId: viewer, at } } }
  );
  return ids;
}

/** Same as recordDelivery, for reads. Reading implies delivery, so call recordDelivery first. */
export async function recordRead(filter: FilterQuery<IMessage>, viewer: Types.ObjectId, at = new Date()): Promise<void> {
  await connectToDatabase();
  await Message.updateMany(
    { ...filter, senderId: { $ne: viewer }, readBy: { $ne: viewer } },
    { $addToSet: { readBy: viewer }, $push: { readReceipts: { userId: viewer, at } } }
  );
}

/**
 * Updates the chat/group list preview only if it still shows `message`.
 * Previews written before Phase 10 have no messageId, so those are matched
 * on sender + timestamp instead. Not list activity: updatedAt isn't bumped.
 * Phase 11: returns whether the preview changed, so callers can tell the
 * members' lists (user:{id} topics).
 */
export async function updateLastMessageIfShowing(
  conversation: ConversationRef,
  message: Pick<IMessage, "_id" | "senderId" | "createdAt">,
  set: Record<string, unknown>,
  unset: Record<string, ""> = {}
): Promise<boolean> {
  const filter = {
    _id: conversation.id,
    $or: [
      { "lastMessage.messageId": message._id },
      {
        "lastMessage.messageId": { $exists: false },
        "lastMessage.senderId": message.senderId,
        "lastMessage.createdAt": message.createdAt,
      },
    ],
  };
  const update = {
    ...(Object.keys(set).length > 0 ? { $set: set } : {}),
    ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
  };
  const result =
    conversation.kind === "chat"
      ? await Chat.updateOne(filter, update, { timestamps: false })
      : await Group.updateOne(filter, update, { timestamps: false });
  return result.matchedCount > 0;
}

/**
 * A message the viewer may reply to: in the same conversation, not deleted
 * for everyone and not deleted by the viewer for themselves.
 */
export async function findReplyTarget(
  conversation: ConversationRef,
  replyToMessageId: string,
  viewer: Types.ObjectId
): Promise<ReplyTargetDoc | null> {
  if (!Types.ObjectId.isValid(replyToMessageId)) return null;
  return Message.findOne({
    _id: new Types.ObjectId(replyToMessageId),
    ...conversationFilter(conversation),
    deletedAt: { $exists: false },
    hiddenFor: { $ne: viewer },
  })
    .select("senderId type text deletedAt")
    .lean<ReplyTargetDoc>();
}

/**
 * The chat/group list reached the viewer's client: their unread messages
 * there count as delivered. Bounded by the unread count (those are exactly
 * the newest messages from others), so this is one indexed query per
 * conversation with unread messages, and a write only when something is new.
 */
export async function deliverLatestUnread(
  conversation: ConversationRef,
  viewer: Types.ObjectId,
  unreadCount: number
): Promise<void> {
  if (unreadCount <= 0) return;
  const rows = await Message.find({ ...conversationFilter(conversation), senderId: { $ne: viewer } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(Math.min(unreadCount, 100))
    .select("_id deliveredTo")
    .lean();
  const ids = rows.filter((r) => !r.deliveredTo.some((id) => id.equals(viewer))).map((r) => r._id);
  if (ids.length > 0) await deliverAndPublish(conversation, { _id: { $in: ids } }, viewer);
}

/**
 * Records delivery for `filter` within one conversation and publishes
 * message:delivered with the newly delivered ids, so the sender's ticks
 * update live.
 */
export async function deliverAndPublish(
  conversation: ConversationRef,
  filter: FilterQuery<IMessage>,
  viewer: Types.ObjectId
): Promise<void> {
  const at = new Date();
  const ids = await recordDelivery({ ...filter, ...conversationFilter(conversation) }, viewer, at);
  if (ids.length === 0) return;
  await realtimeProvider.publish(topicFor(conversation), "message:delivered", {
    userId: viewer.toString(),
    messageIds: ids.map((id) => id.toString()),
    at: at.toISOString(),
  });
}
