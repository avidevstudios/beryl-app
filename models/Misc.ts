import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface ICall extends Document {
  _id: Types.ObjectId;
  callerId: Types.ObjectId;
  calleeIds: Types.ObjectId[]; // supports group calls
  chatId?: Types.ObjectId;
  groupId?: Types.ObjectId;
  type: "voice" | "video";
  status: "missed" | "declined" | "completed" | "failed";
  startedAt: Date;
  connectedAt?: Date;
  endedAt?: Date;
  durationSeconds?: number;
}

const callSchema = new Schema<ICall>({
  callerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  calleeIds: [{ type: Schema.Types.ObjectId, ref: "User", required: true }],
  chatId: { type: Schema.Types.ObjectId, ref: "Chat" },
  groupId: { type: Schema.Types.ObjectId, ref: "Group" },
  type: { type: String, enum: ["voice", "video"], required: true },
  status: { type: String, enum: ["missed", "declined", "completed", "failed"], required: true },
  startedAt: { type: Date, required: true, default: Date.now },
  connectedAt: { type: Date },
  endedAt: { type: Date },
  durationSeconds: { type: Number },
});

callSchema.index({ callerId: 1, startedAt: -1 });
callSchema.index({ calleeIds: 1, startedAt: -1 });

export const Call: Model<ICall> = models.Call || model<ICall>("Call", callSchema);

export type NotificationType =
  | "message"
  | "group_activity"
  | "follow"
  | "friendship"
  | "status_reaction"
  | "status_reply"
  | "video_comment"
  | "video_like"
  | "call"
  | "missed_call"
  // Phase 11
  | "group_added"
  | "group_admin"
  | "message_reaction"
  // Phase 12
  | "group_join_request"
  | "group_join_approved";

export interface INotification extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId; // recipient
  actorId?: Types.ObjectId; // who triggered it
  type: NotificationType;
  entityId?: Types.ObjectId; // message/status/video/call id, etc.
  entityType?: string;
  /** Phase 11 — the group (group_added / group_admin / a group reaction) or private chat (a chat reaction) it links to. */
  groupId?: Types.ObjectId;
  chatId?: Types.ObjectId;
  /** Phase 11 — the reaction emoji for message_reaction. */
  emoji?: string;
  /** Phase 11 — one row per (recipient, source): see notification.service.ts dedupeKey(). Unique, so concurrent creates upsert into one row. */
  dedupeKey?: string;
  read: boolean;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    type: {
      type: String,
      enum: [
        "message",
        "group_activity",
        "follow",
        "friendship",
        "status_reaction",
        "status_reply",
        "video_comment",
        "video_like",
        "call",
        "missed_call",
        "group_added",
        "group_admin",
        "message_reaction",
        "group_join_request",
        "group_join_approved",
      ],
      required: true,
    },
    entityId: { type: Schema.Types.ObjectId },
    entityType: { type: String },
    groupId: { type: Schema.Types.ObjectId, ref: "Group" },
    chatId: { type: Schema.Types.ObjectId, ref: "Chat" },
    emoji: { type: String },
    dedupeKey: { type: String },
    read: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, read: 1 });
notificationSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $exists: true } } });
// removeNotificationsForMessage: a message deleted for everyone takes its reaction notifications with it.
notificationSchema.index({ type: 1, entityId: 1 });

export const Notification: Model<INotification> =
  models.Notification || model<INotification>("Notification", notificationSchema);

export interface ISession extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  refreshTokenHash: string;
  deviceName: string;
  userAgent?: string;
  ip?: string;
  lastActiveAt: Date;
  createdAt: Date;
  revokedAt?: Date;
}

const sessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    refreshTokenHash: { type: String, required: true },
    deviceName: { type: String, required: true },
    userAgent: { type: String },
    ip: { type: String },
    lastActiveAt: { type: Date, default: Date.now },
    revokedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sessionSchema.index({ userId: 1 });

export const Session: Model<ISession> = models.Session || model<ISession>("Session", sessionSchema);

export interface IReport extends Document {
  _id: Types.ObjectId;
  reporterId: Types.ObjectId;
  targetType: "user" | "message" | "status" | "video" | "comment";
  targetId: Types.ObjectId;
  reason: string;
  details?: string;
  status: "open" | "reviewed" | "dismissed";
  createdAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    reporterId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    targetType: { type: String, enum: ["user", "message", "status", "video", "comment"], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true },
    details: { type: String, maxlength: 1000 },
    status: { type: String, enum: ["open", "reviewed", "dismissed"], default: "open" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const Report: Model<IReport> = models.Report || model<IReport>("Report", reportSchema);
