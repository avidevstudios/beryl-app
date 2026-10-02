// Phase 10 — client-side message action logic, kept pure so it's easy to
// test. Deciding which actions to SHOW is a UI convenience only; the
// server (message-actions.service.ts) enforces every rule again.

import { isMediaKind, MEDIA_KIND_LABELS } from "@/lib/media-config";
import { DELETE_FOR_EVERYONE_WINDOW_MS, EDIT_WINDOW_MS, QUICK_REACTIONS } from "@/lib/message-actions-config";
import type { MessageView, Reaction, ReplyPreview } from "@/types/api";

/** The fields a chat or group message has in common. */
export type ThreadMessage = Omit<MessageView, "chatId">;

export interface ActionContext {
  viewerId: string;
  kind: "chat" | "group";
  /** Can the viewer send in this conversation right now (canMessage / canSendMessages)? */
  canWrite: boolean;
  isGroupAdmin: boolean;
  now?: number;
}

export interface AvailableActions {
  react: boolean;
  reply: boolean;
  edit: boolean;
  forward: boolean;
  copy: boolean;
  deleteForMe: boolean;
  deleteForEveryone: boolean;
  info: boolean;
}

const NONE: AvailableActions = {
  react: false,
  reply: false,
  edit: false,
  forward: false,
  copy: false,
  deleteForMe: false,
  deleteForEveryone: false,
  info: false,
};

function isContentType(type: string): boolean {
  return type === "text" || isMediaKind(type);
}

export function getAvailableActions(message: ThreadMessage, ctx: ActionContext): AvailableActions {
  if (message.isDeleted) return { ...NONE, deleteForMe: true };
  const isMine = message.senderId === ctx.viewerId;
  const age = (ctx.now ?? Date.now()) - Date.parse(message.createdAt);
  return {
    // Group members may react even when only admins can send.
    react: ctx.kind === "group" || ctx.canWrite,
    reply: ctx.canWrite,
    edit: isMine && ctx.canWrite && !message.isForwarded && isContentType(message.type) && age <= EDIT_WINDOW_MS,
    forward: isContentType(message.type),
    copy: Boolean(message.text),
    deleteForMe: true,
    deleteForEveryone: (isMine && age <= DELETE_FOR_EVERYONE_WINDOW_MS) || (ctx.kind === "group" && ctx.isGroupAdmin),
    info: isMine,
  };
}

export type DeliveryState = "sent" | "delivered" | "read";

/**
 * Ticks for your own message. `recipients` are everyone else who should
 * get it (the other person, or the group's other current members): read
 * once all of them read it, delivered once all of them received it.
 */
export function getDeliveryState(message: Pick<ThreadMessage, "senderId" | "deliveredTo" | "readBy">, recipients: string[]): DeliveryState {
  const others = recipients.filter((id) => id !== message.senderId);
  if (others.length === 0) return "sent";
  if (others.every((id) => message.readBy.includes(id))) return "read";
  if (others.every((id) => message.deliveredTo.includes(id) || message.readBy.includes(id))) return "delivered";
  return "sent";
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
}

/** Groups reactions by emoji, in the quick-reaction order. */
export function summarizeReactions(reactions: Reaction[]): ReactionSummary[] {
  const byEmoji = new Map<string, string[]>();
  for (const r of reactions) byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.userId]);
  const order = (emoji: string) => {
    const index = (QUICK_REACTIONS as readonly string[]).indexOf(emoji);
    return index === -1 ? QUICK_REACTIONS.length : index;
  };
  return Array.from(byEmoji.entries())
    .map(([emoji, userIds]) => ({ emoji, count: userIds.length, userIds }))
    .sort((a, b) => order(a.emoji) - order(b.emoji));
}

/** One-line description of a message for reply quotes: its text, or a media label. */
export function describeMessage(message: { type: string | null; text: string | null }): string {
  if (message.text) return message.text;
  if (message.type && isMediaKind(message.type)) return MEDIA_KIND_LABELS[message.type];
  return "Message";
}

export function describeReply(replyTo: ReplyPreview): string {
  return replyTo.isDeleted ? "Original message was deleted" : describeMessage(replyTo);
}

// ---------------------------------------------------------------------------
// Realtime / mutation updates
// ---------------------------------------------------------------------------

export type ThreadEvent =
  | { type: "edited"; messageId: string; text: string | null; editedAt: string }
  | { type: "deleted"; messageId: string }
  | { type: "reaction"; messageId: string; reactions: Reaction[] }
  | { type: "delivered"; userId: string; messageIds: string[] }
  | { type: "read"; userId: string };

function addId(list: string[], id: string): string[] {
  return list.includes(id) ? list : [...list, id];
}

/** Applies one event to one message. Returns the same object when nothing changed. */
export function applyThreadEvent<T extends ThreadMessage>(message: T, event: ThreadEvent): T {
  switch (event.type) {
    case "edited":
      if (message.messageId === event.messageId) return { ...message, text: event.text, editedAt: event.editedAt };
      if (message.replyTo?.messageId === event.messageId && !message.replyTo.isDeleted) {
        return { ...message, replyTo: { ...message.replyTo, text: event.text } };
      }
      return message;
    case "deleted":
      if (message.messageId === event.messageId) {
        return { ...message, isDeleted: true, text: null, attachments: [], reactions: [], replyTo: null, isForwarded: false, editedAt: null };
      }
      if (message.replyTo?.messageId === event.messageId && !message.replyTo.isDeleted) {
        return { ...message, replyTo: { messageId: event.messageId, senderId: null, type: null, text: null, isDeleted: true } };
      }
      return message;
    case "reaction":
      return message.messageId === event.messageId ? { ...message, reactions: event.reactions } : message;
    case "delivered":
      if (!event.messageIds.includes(message.messageId) || message.deliveredTo.includes(event.userId)) return message;
      return { ...message, deliveredTo: [...message.deliveredTo, event.userId] };
    case "read":
      // Reading a conversation reads every message in it (and implies delivery).
      if (message.senderId === event.userId || message.readBy.includes(event.userId)) return message;
      return { ...message, readBy: addId(message.readBy, event.userId), deliveredTo: addId(message.deliveredTo, event.userId) };
  }
}
