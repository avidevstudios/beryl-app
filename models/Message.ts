import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export type MessageType = "text" | "image" | "video" | "audio" | "file" | "contact" | "location" | "system";

export interface IAttachment {
  url: string;
  type: "image" | "video" | "audio" | "file";
  width?: number;
  height?: number;
  durationSeconds?: number;
  sizeBytes?: number;
  fileName?: string;
}

export interface IReaction {
  userId: Types.ObjectId;
  emoji: string;
}

export interface IMessage extends Document {
  _id: Types.ObjectId;
  chatId?: Types.ObjectId; // set for private chats
  groupId?: Types.ObjectId; // set for group chats
  senderId: Types.ObjectId;
  type: MessageType;
  text?: string;
  attachments: IAttachment[];
  reactions: IReaction[];
  replyToMessageId?: Types.ObjectId;
  forwardedFromMessageId?: Types.ObjectId;
  editedAt?: Date;
  deletedAt?: Date;
  deliveredTo: Types.ObjectId[];
  readBy: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const attachmentSchema = new Schema<IAttachment>(
  {
    url: { type: String, required: true },
    type: { type: String, enum: ["image", "video", "audio", "file"], required: true },
    width: Number,
    height: Number,
    durationSeconds: Number,
    sizeBytes: Number,
    fileName: String,
  },
  { _id: false }
);

const reactionSchema = new Schema<IReaction>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    emoji: { type: String, required: true },
  },
  { _id: false }
);

const messageSchema = new Schema<IMessage>(
  {
    chatId: { type: Schema.Types.ObjectId, ref: "Chat" },
    groupId: { type: Schema.Types.ObjectId, ref: "Group" },
    senderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: {
      type: String,
      enum: ["text", "image", "video", "audio", "file", "contact", "location", "system"],
      required: true,
    },
    text: { type: String, maxlength: 4000 },
    attachments: { type: [attachmentSchema], default: [] },
    reactions: { type: [reactionSchema], default: [] },
    replyToMessageId: { type: Schema.Types.ObjectId, ref: "Message" },
    forwardedFromMessageId: { type: Schema.Types.ObjectId, ref: "Message" },
    editedAt: { type: Date },
    deletedAt: { type: Date },
    deliveredTo: [{ type: Schema.Types.ObjectId, ref: "User" }],
    readBy: [{ type: Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);

messageSchema.index({ chatId: 1, createdAt: -1 });
messageSchema.index({ groupId: 1, createdAt: -1 });
// Cursor-paginated message history (server/services/message.service.ts) sorts
// by (createdAt DESC, _id DESC) — same pattern as Follow in Phase 4, needed
// for gap/duplicate-free pagination when createdAt values collide.
messageSchema.index({ chatId: 1, createdAt: -1, _id: -1 });
messageSchema.index({ groupId: 1, createdAt: -1, _id: -1 });

// A message belongs to exactly one of chatId / groupId.
messageSchema.pre("validate", function (next) {
  if (!this.chatId && !this.groupId) {
    next(new Error("Message must belong to either a chat or a group."));
  } else if (this.chatId && this.groupId) {
    next(new Error("Message cannot belong to both a chat and a group."));
  } else {
    next();
  }
});

export const Message: Model<IMessage> = models.Message || model<IMessage>("Message", messageSchema);
