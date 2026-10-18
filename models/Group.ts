import { Schema, model, models, Types, type Document, type Model } from "mongoose";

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
    /** Phase 10 — lets edit/delete find out whether they touched the last message (absent on older previews). */
    messageId?: Types.ObjectId;
    text?: string;
    type: "text" | "image" | "video" | "audio" | "file" | "system" | "payment";
    senderId: Types.ObjectId;
    createdAt: Date;
    /** Phase 10 — the last message was deleted for everyone. */
    deleted?: boolean;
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
      messageId: { type: Schema.Types.ObjectId, ref: "Message" },
      text: String,
      type: { type: String, enum: ["text", "image", "video", "audio", "file", "system", "payment"] },
      senderId: { type: Schema.Types.ObjectId, ref: "User" },
      createdAt: Date,
      deleted: Boolean,
    },
  },
  { timestamps: true }
);

// Group list pagination (server/services/group.service.ts) sorts by
// (updatedAt DESC, _id DESC) — same pattern as Chat's list index.
groupSchema.index({ updatedAt: -1, _id: -1 });

export const Group: Model<IGroup> = models.Group || model<IGroup>("Group", groupSchema);

/**
 * MAX_GROUP_MEMBERS is enforced in group.service.ts (createGroup /
 * addGroupMembers), not here — GroupMember is a separate collection
 * (see docs/database.md), not an array field on Group, so there's no
 * schema-level array to put a length validator on. Exported from here
 * so the cap has one definition, referenced by both the service and its
 * tests.
 */
export const MAX_GROUP_MEMBERS = 250;

export interface IGroupMember extends Document {
  _id: Types.ObjectId;
  groupId: Types.ObjectId;
  userId: Types.ObjectId;
  role: "admin" | "member";
  mutedUntil?: Date;
  unreadCount: number;
  lastReadAt?: Date;
  joinedAt: Date;
}

const groupMemberSchema = new Schema<IGroupMember>({
  groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  role: { type: String, enum: ["admin", "member"], default: "member" },
  mutedUntil: { type: Date },
  // Plain number field, not a Map (contrast Chat.unreadCounts) — Phase 5
  // hit real bugs twice from Map vs. .lean()'s plain-object form. Each
  // GroupMember row already belongs to exactly one user, so a per-row
  // scalar sidesteps that whole class of bug rather than avoiding it by
  // convention.
  unreadCount: { type: Number, default: 0 },
  lastReadAt: { type: Date },
  joinedAt: { type: Date, default: Date.now },
});

groupMemberSchema.index({ groupId: 1, userId: 1 }, { unique: true });
groupMemberSchema.index({ userId: 1 });

export const GroupMember: Model<IGroupMember> =
  models.GroupMember || model<IGroupMember>("GroupMember", groupMemberSchema);

/**
 * Phase 12 — a group's invite link. One per group (unique groupId): reset
 * replaces the row, revoke deletes it. Only a SHA-256 hash of the random
 * token is stored, so a database leak doesn't hand out working links — and
 * the link itself is shown only when it's created or reset.
 */
export interface IGroupInvite extends Document {
  _id: Types.ObjectId;
  groupId: Types.ObjectId;
  tokenHash: string;
  createdBy: Types.ObjectId;
  /** null = never expires. */
  expiresAt: Date | null;
  /** null = unlimited. */
  maxUses: number | null;
  useCount: number;
  createdAt: Date;
}

const groupInviteSchema = new Schema<IGroupInvite>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true },
    tokenHash: { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, default: null },
    maxUses: { type: Number, default: null },
    useCount: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

groupInviteSchema.index({ groupId: 1 }, { unique: true });
groupInviteSchema.index({ tokenHash: 1 }, { unique: true });

export const GroupInvite: Model<IGroupInvite> =
  models.GroupInvite || model<IGroupInvite>("GroupInvite", groupInviteSchema);

/**
 * Phase 12 — a pending request to join a group that has approveNewMembers
 * on: someone who used the invite link ("link"), or someone a non-admin
 * member tried to add ("member_add", with invitedBy). Only pending requests
 * are stored — approve, decline and cancel delete the row — so the unique
 * (groupId, userId) index means one pending request per user per group.
 */
export interface IGroupJoinRequest extends Document {
  _id: Types.ObjectId;
  groupId: Types.ObjectId;
  userId: Types.ObjectId;
  via: "link" | "member_add";
  invitedBy?: Types.ObjectId;
  createdAt: Date;
}

const groupJoinRequestSchema = new Schema<IGroupJoinRequest>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    via: { type: String, enum: ["link", "member_add"], required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

groupJoinRequestSchema.index({ groupId: 1, userId: 1 }, { unique: true });

export const GroupJoinRequest: Model<IGroupJoinRequest> =
  models.GroupJoinRequest || model<IGroupJoinRequest>("GroupJoinRequest", groupJoinRequestSchema);
