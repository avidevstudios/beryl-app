import { Types } from "mongoose";
import { Chat } from "@/models/Chat";
import { Group, GroupMember } from "@/models/Group";
import { User } from "@/models/User";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import { isMediaKind, MEDIA_KIND_LABELS } from "@/lib/media-config";

/**
 * Phase 11 — the private per-user topic user:{userId}. Only that user can
 * join it (realtime-token.service.ts), so it carries things meant for one
 * person: their unified list changing, and their notifications. Events:
 *   inbox:update  — a chat/group row changed (client refetches the list)
 *   inbox:typing  — the other person is typing in a private chat
 *   notification:new — a new in-app notification
 * Fan-out to many users goes out as one batched broadcast.
 */

export type InboxUpdateReason = "message" | "read" | "created" | "added" | "removed" | "updated" | "muted";

export interface InboxMessagePreview {
  messageId: string;
  senderId: string;
  senderName: string;
  /** The other person's name for a chat, the group's name for a group. */
  conversationName: string;
  preview: string;
}

export interface InboxUpdate {
  kind: "chat" | "group";
  id: string;
  reason: InboxUpdateReason;
  /** Only for reason "message": enough for a browser notification, plus this recipient's mute state. */
  message?: InboxMessagePreview & { muted: boolean };
}

export function userTopic(userId: string | Types.ObjectId): string {
  return `user:${userId.toString()}`;
}

const PREVIEW_LENGTH = 100;

export function previewText(type: string, text: string | undefined | null): string {
  if (text) return text.slice(0, PREVIEW_LENGTH);
  return isMediaKind(type) ? MEDIA_KIND_LABELS[type] : "New message";
}

/** One inbox:update to each user (e.g. read, created, removed). */
export async function publishInboxUpdate(
  userIds: (string | Types.ObjectId)[],
  update: Omit<InboxUpdate, "message">
): Promise<void> {
  const unique = Array.from(new Set(userIds.map((id) => id.toString())));
  await realtimeProvider.publishMany(unique.map((uid) => ({ channel: userTopic(uid), event: "inbox:update", payload: update })));
}

/**
 * New message fan-out: every participant/member gets inbox:update with a
 * preview and THEIR OWN mute state (the sender too, for their other tabs).
 */
export async function publishNewMessageToInboxes(
  conversation: { kind: "chat" | "group"; id: Types.ObjectId },
  message: { _id: Types.ObjectId; senderId: Types.ObjectId; type: string; text?: string }
): Promise<void> {
  const sender = await User.findById(message.senderId).select("name").lean();
  const senderName = sender?.name ?? "Someone";
  const base = {
    messageId: message._id.toString(),
    senderId: message.senderId.toString(),
    senderName,
    preview: previewText(message.type, message.text),
  };

  let recipients: { userId: string; muted: boolean; conversationName: string }[] = [];
  if (conversation.kind === "chat") {
    const chat = await Chat.findById(conversation.id).select("participantIds mutedBy").lean();
    if (!chat) return;
    const otherNames = await User.find({ _id: { $in: chat.participantIds } }).select("name").lean();
    const nameById = new Map(otherNames.map((u) => [u._id.toString(), u.name]));
    recipients = chat.participantIds.map((p) => {
      const other = chat.participantIds.find((q) => !q.equals(p));
      return {
        userId: p.toString(),
        muted: (chat.mutedBy ?? []).some((m) => m.equals(p)),
        conversationName: other ? nameById.get(other.toString()) ?? "Chat" : "Chat",
      };
    });
  } else {
    const [group, members] = await Promise.all([
      Group.findById(conversation.id).select("name").lean(),
      GroupMember.find({ groupId: conversation.id }).select("userId mutedUntil").lean(),
    ]);
    if (!group) return;
    const now = Date.now();
    recipients = members.map((m) => ({
      userId: m.userId.toString(),
      muted: Boolean(m.mutedUntil && m.mutedUntil.getTime() > now),
      conversationName: group.name,
    }));
  }

  await realtimeProvider.publishMany(
    recipients.map((r) => ({
      channel: userTopic(r.userId),
      event: "inbox:update",
      payload: {
        kind: conversation.kind,
        id: conversation.id.toString(),
        reason: "message",
        message: { ...base, conversationName: r.conversationName, muted: r.muted },
      } satisfies InboxUpdate,
    }))
  );
}

/** Everyone currently in a conversation (both chat participants, or all group members). */
export async function conversationUserIds(conversation: { kind: "chat" | "group"; id: Types.ObjectId }): Promise<Types.ObjectId[]> {
  if (conversation.kind === "chat") {
    const chat = await Chat.findById(conversation.id).select("participantIds").lean();
    return chat?.participantIds ?? [];
  }
  const members = await GroupMember.find({ groupId: conversation.id }).select("userId").lean();
  return members.map((m) => m.userId);
}

/** Private chats only: lets the other person's list show "typing…" (groups would mean a publish per member per keystroke burst). */
export async function publishInboxTyping(
  recipientId: Types.ObjectId,
  chatId: Types.ObjectId,
  isTyping: boolean
): Promise<void> {
  await realtimeProvider.publish(userTopic(recipientId), "inbox:typing", { kind: "chat", id: chatId.toString(), isTyping });
}
