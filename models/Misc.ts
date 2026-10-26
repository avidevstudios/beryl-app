import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase 12b — a 1:1 voice/video call. ringing → accepted → ended, or one
 * of the terminal outcomes declined / cancelled (the caller hung up while
 * ringing) / missed (no answer within the ring timeout) / busy (the callee
 * was already in a call). Every transition is a conditional update on the
 * current status (server/services/call.service.ts), so two tabs or two
 * requests can't both accept or end the same call. Only the record is
 * stored — SDP and ICE candidates are relayed and never persisted.
 */
export type CallStatus = "ringing" | "accepted" | "ended" | "declined" | "cancelled" | "missed" | "busy";
export const ACTIVE_CALL_STATUSES: CallStatus[] = ["ringing", "accepted"];

/** Phase 12c — someone currently in a group call (and the tab they're in it from). */
export interface IGroupCallParticipant {
  userId: Types.ObjectId;
  deviceId: string;
  joinedAt: Date;
  /** Last heartbeat; silent for CALL_STALE_SECONDS → dropped (lazily). */
  seenAt: Date;
  muted: boolean;
  cameraOff: boolean;
}

export interface ICall extends Document {
  _id: Types.ObjectId;
  callerId: Types.ObjectId;
  /** 1:1: the callee. Group (Phase 12c): the members who were rung. */
  calleeIds: Types.ObjectId[];
  /** 1:1: caller + callee. Group: everyone who joined at some point — for "calls I'm in" queries. */
  participantIds: Types.ObjectId[];
  chatId?: Types.ObjectId;
  groupId?: Types.ObjectId;
  type: "voice" | "video";
  status: CallStatus;
  /** The browser tab that placed / answered the call — signaling is addressed to it. */
  callerDeviceId?: string;
  calleeDeviceId?: string;
  startedAt: Date;
  /** Ringing past this is a missed call (evaluated lazily — no background worker). */
  ringingExpiresAt?: Date;
  connectedAt?: Date;
  endedAt?: Date;
  /** Heartbeats while accepted; a side silent for too long ends the call (lazily). */
  callerSeenAt?: Date;
  calleeSeenAt?: Date;
  durationSeconds?: number;
  endedBy?: Types.ObjectId;
  /** Phase 12c, group calls only: who's in the call right now (status "accepted" while anyone is). */
  activeParticipants?: IGroupCallParticipant[];
  /** Phase 12c: rung members who declined — not counted as missed. */
  declinedIds?: Types.ObjectId[];
}

const groupCallParticipantSchema = new Schema<IGroupCallParticipant>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    deviceId: { type: String, required: true },
    joinedAt: { type: Date, required: true },
    seenAt: { type: Date, required: true },
    muted: { type: Boolean, default: false },
    cameraOff: { type: Boolean, default: false },
  },
  { _id: false }
);

const callSchema = new Schema<ICall>({
  callerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  calleeIds: [{ type: Schema.Types.ObjectId, ref: "User", required: true }],
  participantIds: [{ type: Schema.Types.ObjectId, ref: "User", required: true }],
  chatId: { type: Schema.Types.ObjectId, ref: "Chat" },
  groupId: { type: Schema.Types.ObjectId, ref: "Group" },
  type: { type: String, enum: ["voice", "video"], required: true },
  status: {
    type: String,
    enum: ["ringing", "accepted", "ended", "declined", "cancelled", "missed", "busy"],
    required: true,
  },
  callerDeviceId: { type: String },
  calleeDeviceId: { type: String },
  startedAt: { type: Date, required: true, default: Date.now },
  ringingExpiresAt: { type: Date },
  connectedAt: { type: Date },
  endedAt: { type: Date },
  callerSeenAt: { type: Date },
  calleeSeenAt: { type: Date },
  durationSeconds: { type: Number },
  endedBy: { type: Schema.Types.ObjectId, ref: "User" },
  activeParticipants: { type: [groupCallParticipantSchema], default: undefined },
  declinedIds: { type: [{ type: Schema.Types.ObjectId, ref: "User" }], default: undefined },
});

callSchema.index({ participantIds: 1, startedAt: -1, _id: -1 });
callSchema.index({ callerId: 1, startedAt: -1 });
callSchema.index({ calleeIds: 1, startedAt: -1 });
callSchema.index({ status: 1, participantIds: 1 });
callSchema.index({ groupId: 1, status: 1 });
callSchema.index({ "activeParticipants.userId": 1, status: 1 });

export const Call: Model<ICall> = models.Call || model<ICall>("Call", callSchema);

/**
 * Phase 12b — "this user is on this call". One row per user (unique
 * userId) is the lock behind "one active call per user": starting or
 * receiving a call inserts a line, and a second concurrent call can't.
 * Lines are deleted when the call reaches a terminal status; a line left
 * pointing at a finished call (a crash between steps) is reclaimed.
 */
export interface ICallLine extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  callId: Types.ObjectId;
}

const callLineSchema = new Schema<ICallLine>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  callId: { type: Schema.Types.ObjectId, ref: "Call", required: true },
});

callLineSchema.index({ userId: 1 }, { unique: true });
callLineSchema.index({ callId: 1 });

export const CallLine: Model<ICallLine> = models.CallLine || model<ICallLine>("CallLine", callLineSchema);

/**
 * Phase 12c — "this group has an active call". One row per group (unique
 * groupId) while a group call is going: the lock behind "one active call
 * per group". Deleted when the call ends; a row left on a finished call is
 * reclaimed.
 */
export interface IGroupCallLock extends Document {
  _id: Types.ObjectId;
  groupId: Types.ObjectId;
  callId: Types.ObjectId;
}

const groupCallLockSchema = new Schema<IGroupCallLock>({
  groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true },
  callId: { type: Schema.Types.ObjectId, ref: "Call", required: true },
});

groupCallLockSchema.index({ groupId: 1 }, { unique: true });

export const GroupCallLock: Model<IGroupCallLock> =
  models.GroupCallLock || model<IGroupCallLock>("GroupCallLock", groupCallLockSchema);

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
  | "group_join_approved"
  // Phase 12c
  | "missed_group_call"
  // Phase C-2
  | "community_reply"
  | "community_like"
  | "community_repost"
  | "community_mention"
  | "community_join_request"
  | "community_join_approved"
  | "community_report"
  // Phase I-3: security alerts about your own Beryva wallets.
  | "beryva_wallet_linked"
  | "beryva_wallet_unlinked"
  // Phase I-4: security events of the Beryva in-app wallet and its lock (`detail` says which).
  | "beryva_security"
  // Phase I-5: a send or an arrival (`detail` = "event|amount|symbol", `entityId` = the history row).
  | "beryva_payment"
  // Phase A-1: a notice from Beryl about your account (`detail` = the event, lib/notices.ts).
  | "beryl_notice";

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
  /** Phase C-2. */
  communityId?: Types.ObjectId;
  /** Phase I-3: beryva_wallet_*: the wallet's short address (0x1234…abcd). Phase I-4: beryva_security: the event (lib/beryva/security-events.ts). */
  detail?: string;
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
        "missed_group_call",
        // Phase C-2: communities.
        "community_reply",
        "community_like",
        "community_repost",
        "community_mention",
        "community_join_request",
        "community_join_approved",
        "community_report",
        // Phase I-3: Beryva security alerts.
        "beryva_wallet_linked",
        "beryva_wallet_unlinked",
        "beryva_security",
        // Phase I-5: sends and arrivals.
        "beryva_payment",
        // Phase A-1: notices from Beryl.
        "beryl_notice",
      ],
      required: true,
    },
    entityId: { type: Schema.Types.ObjectId },
    entityType: { type: String },
    groupId: { type: Schema.Types.ObjectId, ref: "Group" },
    chatId: { type: Schema.Types.ObjectId, ref: "Chat" },
    communityId: { type: Schema.Types.ObjectId, ref: "Community" },
    emoji: { type: String },
    detail: { type: String, maxlength: 64 },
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
// Phase C-2: a deleted community takes its notifications with it.
notificationSchema.index({ communityId: 1 }, { partialFilterExpression: { communityId: { $exists: true } } });

export const Notification: Model<INotification> =
  models.Notification || model<INotification>("Notification", notificationSchema);

export interface ISession extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  refreshTokenHash: string;
  deviceName: string;
  /** Phase 14 — read from the user agent at sign-in. Sessions from before Phase 14 don't have them (see session.service.ts). */
  browser?: string;
  os?: string;
  deviceType?: "mobile" | "tablet" | "desktop";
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
    browser: { type: String },
    os: { type: String },
    deviceType: { type: String, enum: ["mobile", "tablet", "desktop"] },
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
  targetType: "user" | "message" | "status" | "video" | "comment" | "community_post";
  targetId: Types.ObjectId;
  /** Phase C-2: community_post reports, for that community's moderators. */
  communityId?: Types.ObjectId;
  reason: string;
  details?: string;
  status: "open" | "reviewed" | "dismissed";
  /** Phase A-1: the community's moderators sent it to Beryl (the admin console's moderation queue). */
  escalatedAt?: Date | null;
  /** Phase A-1: what Beryl decided, and when. */
  resolution?: "removed" | "kept" | null;
  resolvedAt?: Date | null;
  createdAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    reporterId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    targetType: { type: String, enum: ["user", "message", "status", "video", "comment", "community_post"], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    communityId: { type: Schema.Types.ObjectId, ref: "Community" },
    reason: { type: String, required: true },
    details: { type: String, maxlength: 1000 },
    status: { type: String, enum: ["open", "reviewed", "dismissed"], default: "open" },
    escalatedAt: { type: Date, default: null },
    resolution: { type: String, enum: ["removed", "kept", null], default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

reportSchema.index({ status: 1, targetType: 1, createdAt: -1 });

export const Report: Model<IReport> = models.Report || model<IReport>("Report", reportSchema);
