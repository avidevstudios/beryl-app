import { Types } from "mongoose";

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
  createdAt: Date;
  editedAt?: Date;
  deliveredTo: Types.ObjectId[];
  readBy: Types.ObjectId[];
}

/** Fields common to both a private-chat message view and a group message view. */
export interface BaseMessageView {
  messageId: string;
  senderId: string;
  type: string;
  text: string | null;
  createdAt: string;
  editedAt: string | null;
  deliveredTo: string[];
  readBy: string[];
}

export function toBaseMessageView(message: MessageLikeDoc): BaseMessageView {
  return {
    messageId: message._id.toString(),
    senderId: message.senderId.toString(),
    type: message.type,
    text: message.text ?? null,
    createdAt: message.createdAt.toISOString(),
    editedAt: message.editedAt ? message.editedAt.toISOString() : null,
    deliveredTo: message.deliveredTo.map((id) => id.toString()),
    readBy: message.readBy.map((id) => id.toString()),
  };
}

export function clampPaginationLimit(limit: number | undefined, defaultLimit: number, maxLimit: number): number {
  if (!limit || limit <= 0) return defaultLimit;
  return Math.min(limit, maxLimit);
}
