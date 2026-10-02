import { Types } from "mongoose";
import type { IAttachment, IReaction } from "@/models/Message";
import type { AttachmentView } from "@/types/media";
import { REPLY_SNIPPET_LENGTH } from "@/lib/message-actions-config";

export const MAX_MESSAGE_TEXT_LENGTH = 4000;

/** Structural shape shared by a freshly-created (hydrated) Message doc and
 *  a .lean() query result — deliberately not typed as IMessage directly,
 *  since lean() results and hydrated docs aren't interchangeable for
 *  Mongoose method access, but both satisfy this plain field shape. */
export interface MessageLikeDoc {
  _id: Types.ObjectId;
  senderId: Types.ObjectId;
  type: string;
  text?: string;
  attachments?: IAttachment[];
  createdAt: Date;
  editedAt?: Date;
  deletedAt?: Date;
  replyToMessageId?: Types.ObjectId;
  forwardedFromMessageId?: Types.ObjectId;
  reactions?: IReaction[];
  deliveredTo: Types.ObjectId[];
  readBy: Types.ObjectId[];
}

/** Phase 10 — the fields of a replied-to message needed for its quote. */
export interface ReplyTargetDoc {
  _id: Types.ObjectId;
  senderId: Types.ObjectId;
  type: string;
  text?: string;
  deletedAt?: Date;
}

/** The quote shown above a reply. A deleted (or missing) original keeps only its id. */
export interface ReplyPreviewView {
  messageId: string;
  senderId: string | null;
  type: string | null;
  /** Truncated text/caption; null for a caption-less attachment (the client labels it by type) or a deleted original. */
  text: string | null;
  isDeleted: boolean;
}

export interface ReactionView {
  userId: string;
  emoji: string;
}

/** Fields common to both a private-chat message view and a group message view. */
export interface BaseMessageView {
  messageId: string;
  senderId: string;
  type: string;
  text: string | null;
  /** Always present — empty for text-only messages (Phase 7). */
  attachments: AttachmentView[];
  createdAt: string;
  editedAt: string | null;
  deliveredTo: string[];
  readBy: string[];
  /** Phase 10 */
  isDeleted: boolean;
  isForwarded: boolean;
  replyTo: ReplyPreviewView | null;
  reactions: ReactionView[];
}

export function toAttachmentView(attachment: IAttachment): AttachmentView {
  return {
    url: attachment.url,
    type: attachment.type,
    width: attachment.width ?? null,
    height: attachment.height ?? null,
    durationSeconds: attachment.durationSeconds ?? null,
    sizeBytes: attachment.sizeBytes ?? null,
    fileName: attachment.fileName ?? null,
  };
}

export function toReplyPreview(replyToId: Types.ObjectId, target: ReplyTargetDoc | null | undefined): ReplyPreviewView {
  if (!target || target.deletedAt) {
    return { messageId: replyToId.toString(), senderId: null, type: null, text: null, isDeleted: true };
  }
  const text = target.text ? target.text.slice(0, REPLY_SNIPPET_LENGTH) : null;
  return { messageId: target._id.toString(), senderId: target.senderId.toString(), type: target.type, text, isDeleted: false };
}

/**
 * `replyTargets` holds the replied-to messages (keyed by id) for any
 * message with a replyToMessageId — a missing entry renders as "deleted".
 * A message deleted for everyone never carries its text, attachments,
 * reactions or quote, whatever is still stored.
 */
export function toBaseMessageView(
  message: MessageLikeDoc,
  replyTargets?: Map<string, ReplyTargetDoc>
): BaseMessageView {
  const isDeleted = Boolean(message.deletedAt);
  return {
    messageId: message._id.toString(),
    senderId: message.senderId.toString(),
    type: message.type,
    text: isDeleted ? null : message.text ?? null,
    attachments: isDeleted ? [] : (message.attachments ?? []).map(toAttachmentView),
    createdAt: message.createdAt.toISOString(),
    editedAt: !isDeleted && message.editedAt ? message.editedAt.toISOString() : null,
    deliveredTo: message.deliveredTo.map((id) => id.toString()),
    readBy: message.readBy.map((id) => id.toString()),
    isDeleted,
    isForwarded: !isDeleted && Boolean(message.forwardedFromMessageId),
    replyTo:
      !isDeleted && message.replyToMessageId
        ? toReplyPreview(message.replyToMessageId, replyTargets?.get(message.replyToMessageId.toString()))
        : null,
    reactions: isDeleted
      ? []
      : (message.reactions ?? []).map((r) => ({ userId: r.userId.toString(), emoji: r.emoji })),
  };
}

export function clampPaginationLimit(limit: number | undefined, defaultLimit: number, maxLimit: number): number {
  if (!limit || limit <= 0) return defaultLimit;
  return Math.min(limit, maxLimit);
}
