import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export type MessageType = "text" | "image" | "video" | "audio" | "file" | "contact" | "location" | "system" | "payment";

/**
 * Phase I-5: a crypto payment sent in the chat (Beryva). Only a pointer to
 * the send and what the bubble shows; its live status is read from Beryva.
 */
export interface IPaymentRef {
  sendId: Types.ObjectId;
  recipientId: Types.ObjectId;
  asset: "ETH" | "USDC" | "SOL" | "BTC";
  /** Base units, decimal string. */
  amount: string;
}

export interface IAttachment {
  url: string;
  type: "image" | "video" | "audio" | "file";
  width?: number;
  height?: number;
  durationSeconds?: number;
  sizeBytes?: number;
  fileName?: string;
  /** Phase C-3: a voice note recorded in the composer, with its levels for the bubble's waveform. */
  voiceNote?: boolean;
  waveform?: number[];
}

export interface IReaction {
  userId: Types.ObjectId;
  emoji: string;
}

/**
 * Phase 13a — a private message sent as a reply to a status: which status,
 * and a short quote of it. Whether the status still exists is decided at
 * read time, so an expired/deleted one shows "Status no longer available".
 */
export interface IStatusReplyRef {
  statusId: Types.ObjectId;
  kind: "text" | "image" | "video";
  /** A text status's text, or a photo/video caption — truncated. */
  snippet?: string;
}

/** Phase 10 — when a user received / read a message (for Message info). */
export interface IReceipt {
  userId: Types.ObjectId;
  at: Date;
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
  /** Phase 13a */
  statusReply?: IStatusReplyRef;
  /** Phase I-5 */
  payment?: IPaymentRef;
  editedAt?: Date;
  /** "Delete for everyone": set together with clearing text/attachments/reactions. */
  deletedAt?: Date;
  deletedBy?: Types.ObjectId;
  /** "Delete for me": users who no longer see this message. */
  hiddenFor: Types.ObjectId[];
  deliveredTo: Types.ObjectId[];
  readBy: Types.ObjectId[];
  /** Timestamped twins of deliveredTo/readBy, appended once per user (messages before Phase 10 have none). */
  deliveryReceipts: IReceipt[];
  readReceipts: IReceipt[];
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
    voiceNote: Boolean,
    waveform: { type: [Number], default: undefined },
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

const receiptSchema = new Schema<IReceipt>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    at: { type: Date, required: true },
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
      enum: ["text", "image", "video", "audio", "file", "contact", "location", "system", "payment"],
      required: true,
    },
    text: { type: String, maxlength: 4000 },
    attachments: { type: [attachmentSchema], default: [] },
    reactions: { type: [reactionSchema], default: [] },
    replyToMessageId: { type: Schema.Types.ObjectId, ref: "Message" },
    statusReply: {
      type: new Schema<IStatusReplyRef>(
        {
          statusId: { type: Schema.Types.ObjectId, ref: "Status", required: true },
          kind: { type: String, enum: ["text", "image", "video"], required: true },
          snippet: { type: String, maxlength: 200 },
        },
        { _id: false }
      ),
    },
    forwardedFromMessageId: { type: Schema.Types.ObjectId, ref: "Message" },
    payment: {
      type: new Schema<IPaymentRef>(
        {
          sendId: { type: Schema.Types.ObjectId, ref: "BeryvaSend", required: true },
          recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true },
          asset: { type: String, enum: ["ETH", "USDC", "SOL", "BTC"], required: true },
          amount: { type: String, required: true, maxlength: 80 },
        },
        { _id: false }
      ),
    },
    editedAt: { type: Date },
    deletedAt: { type: Date },
    deletedBy: { type: Schema.Types.ObjectId, ref: "User" },
    hiddenFor: { type: [{ type: Schema.Types.ObjectId, ref: "User" }], default: [] },
    deliveredTo: [{ type: Schema.Types.ObjectId, ref: "User" }],
    readBy: [{ type: Schema.Types.ObjectId, ref: "User" }],
    deliveryReceipts: { type: [receiptSchema], default: [] },
    readReceipts: { type: [receiptSchema], default: [] },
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
