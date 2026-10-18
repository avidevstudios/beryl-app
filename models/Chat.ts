import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Canonical, order-independent key for a private chat's participant pair
 * — same pattern as Friendship's orderedPair in relationship.service.ts.
 * Used with a unique index so chat creation can be a single atomic
 * upsert (findOneAndUpdate) instead of a race-prone find-then-create;
 * see chat.service.ts's findOrCreateChat.
 */
export function computeParticipantsKey(a: Types.ObjectId, b: Types.ObjectId): string {
  const [x, y] = a.toString() < b.toString() ? [a, b] : [b, a];
  return `${x.toString()}_${y.toString()}`;
}

export interface IChat extends Document {
  _id: Types.ObjectId;
  participantIds: Types.ObjectId[]; // exactly 2 for a private chat
  participantsKey: string;
  lastMessage?: {
    /** Phase 10 — lets edit/delete find out whether they touched the last message (absent on older previews). */
    messageId?: Types.ObjectId;
    text?: string;
    type: "text" | "image" | "video" | "audio" | "file" | "system" | "payment";
    senderId: Types.ObjectId;
    createdAt: Date;
    /** Phase 10 — the last message was deleted for everyone. */
    deleted?: boolean;
  };
  mutedBy: Types.ObjectId[];
  unreadCounts: Map<string, number>; // userId -> unread count
  createdAt: Date;
  updatedAt: Date;
}

const chatSchema = new Schema<IChat>(
  {
    participantIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "User" }],
      required: true,
      validate: {
        validator: (v: Types.ObjectId[]) => v.length === 2,
        message: "A private chat must have exactly 2 participants.",
      },
    },
    // Auto-derived below if not supplied — callers normally never set this
    // directly, but it's a real schema path (not computed-on-read) so the
    // unique index can enforce dedup at the database level.
    participantsKey: { type: String, required: true, unique: true },
    lastMessage: {
      messageId: { type: Schema.Types.ObjectId, ref: "Message" },
      text: String,
      type: { type: String, enum: ["text", "image", "video", "audio", "file", "system", "payment"] },
      senderId: { type: Schema.Types.ObjectId, ref: "User" },
      createdAt: Date,
      deleted: Boolean,
    },
    mutedBy: [{ type: Schema.Types.ObjectId, ref: "User" }],
    unreadCounts: { type: Map, of: Number, default: {} },
  },
  { timestamps: true }
);

chatSchema.index({ participantIds: 1 });
// participantsKey is indexed by `unique: true` on the field.
// Chat list pagination (server/services/chat.service.ts) sorts by
// (updatedAt DESC, _id DESC) — updatedAt bumps whenever lastMessage/
// unreadCounts change, i.e. exactly on real conversation activity.
chatSchema.index({ participantIds: 1, updatedAt: -1, _id: -1 });

chatSchema.pre("validate", function (next) {
  if (!this.participantsKey && this.participantIds?.length === 2) {
    const [a, b] = this.participantIds as [Types.ObjectId, Types.ObjectId];
    this.participantsKey = computeParticipantsKey(a, b);
  }
  next();
});

export const Chat: Model<IChat> = models.Chat || model<IChat>("Chat", chatSchema);
