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
    text?: string;
    type: "text" | "image" | "video" | "audio" | "file" | "system";
    senderId: Types.ObjectId;
    createdAt: Date;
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
      text: String,
      type: { type: String, enum: ["text", "image", "video", "audio", "file", "system"] },
      senderId: { type: Schema.Types.ObjectId, ref: "User" },
      createdAt: Date,
    },
    mutedBy: [{ type: Schema.Types.ObjectId, ref: "User" }],
    unreadCounts: { type: Map, of: Number, default: {} },
  },
  { timestamps: true }
);

chatSchema.index({ participantIds: 1 });
chatSchema.index({ participantsKey: 1 }, { unique: true });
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

export interface IGroup extends Document {
  _id: Types.ObjectId;
  name: string;
  description?: string;
  avatarUrl?: string;
  createdBy: Types.ObjectId;
  permissions: {
    whoCanSendMessages: "all" | "admins";
    whoCanChangeInfo: "all" | "admins";
    whoCanAddMembers: "all" | "admins";
    approveNewMembers: boolean;
  };
  memberCount: number;
  lastMessage?: {
    text?: string;
    type: "text" | "image" | "video" | "audio" | "file" | "system";
    senderId: Types.ObjectId;
    createdAt: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

const groupSchema = new Schema<IGroup>(
  {
    name: { type: String, required: true, maxlength: 100 },
    description: { type: String, maxlength: 500 },
    avatarUrl: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    permissions: {
      whoCanSendMessages: { type: String, enum: ["all", "admins"], default: "all" },
      whoCanChangeInfo: { type: String, enum: ["all", "admins"], default: "admins" },
      whoCanAddMembers: { type: String, enum: ["all", "admins"], default: "all" },
      approveNewMembers: { type: Boolean, default: false },
    },
    memberCount: { type: Number, default: 1 },
    lastMessage: {
      text: String,
      type: { type: String, enum: ["text", "image", "video", "audio", "file", "system"] },
      senderId: { type: Schema.Types.ObjectId, ref: "User" },
      createdAt: Date,
    },
  },
  { timestamps: true }
);

export const Group: Model<IGroup> = models.Group || model<IGroup>("Group", groupSchema);

export interface IGroupMember extends Document {
  _id: Types.ObjectId;
  groupId: Types.ObjectId;
  userId: Types.ObjectId;
  role: "admin" | "member";
  mutedUntil?: Date;
  joinedAt: Date;
}

const groupMemberSchema = new Schema<IGroupMember>({
  groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  role: { type: String, enum: ["admin", "member"], default: "member" },
  mutedUntil: { type: Date },
  joinedAt: { type: Date, default: Date.now },
});

groupMemberSchema.index({ groupId: 1, userId: 1 }, { unique: true });
groupMemberSchema.index({ userId: 1 });

export const GroupMember: Model<IGroupMember> =
  models.GroupMember || model<IGroupMember>("GroupMember", groupMemberSchema);
