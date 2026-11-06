import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface IUser extends Document {
  _id: Types.ObjectId;
  /** Phase W-1: missing for accounts made with a wallet, until they add one (Settings). */
  email?: string;
  passwordHash?: string;
  phoneNumber?: string;
  phoneVerified: boolean;
  username: string;
  name: string;
  avatarUrl?: string;
  bio?: string;
  hasChannel: boolean;
  privacy: {
    findByPhone: "everyone" | "contacts" | "nobody";
    findByUsername: "everyone" | "nobody";
    whoCanMessage: "everyone" | "contacts" | "friends";
    whoCanSeeLastSeen: "everyone" | "contacts" | "nobody";
    whoCanSeeStatus: "everyone" | "contacts" | "friends" | "custom";
  };
  /** Phase 14 — per-type notification switches (lib/notification-prefs.ts). Missing = on. */
  notificationPrefs?: Partial<Record<"follows" | "groups" | "reactions" | "calls" | "channel" | "communities", boolean>>;
  lastSeenAt?: Date;
  isOnline: boolean;
  /** Phase A-1: suspended (until a date) or banned from the admin console. Sign-in refuses it; its sessions were ended. */
  restriction?: { kind: "suspended" | "banned"; until?: Date | null; at: Date } | null;
  /**
   * Phase DEMO: set only on demo accounts (server/demo). "visitor": made by
   * "Try the demo", deleted after `expiresAt` by the daily job, holding one
   * pool wallet (`slot`). "cast": the demo people visitors chat with (`key`),
   * kept. Demo accounts and real accounts never see each other (server/demo/realm.ts).
   */
  demo?: { role: "visitor" | "cast"; slot?: number | null; expiresAt?: Date | null; key?: string | null } | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    // Phase W-1: optional (wallet-only accounts). Sparse, so accounts without one don't collide. An existing
    // non-sparse email_1 index must be rebuilt once: npm run db:migrate-w1.
    email: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    // Never returned by default queries — see docs/database.md "Protecting phone numbers".
    passwordHash: { type: String, select: false },
    phoneNumber: { type: String, unique: true, sparse: true, select: false },
    phoneVerified: { type: Boolean, default: false },
    username: {
      type: String,
      required: true,
      unique: true,
      minlength: 3,
      maxlength: 24,
      match: /^[a-z0-9._]+$/,
    },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    avatarUrl: { type: String },
    bio: { type: String, maxlength: 160 },
    hasChannel: { type: Boolean, default: false },
    privacy: {
      findByPhone: { type: String, enum: ["everyone", "contacts", "nobody"], default: "everyone" },
      findByUsername: { type: String, enum: ["everyone", "nobody"], default: "everyone" },
      whoCanMessage: { type: String, enum: ["everyone", "contacts", "friends"], default: "friends" },
      whoCanSeeLastSeen: { type: String, enum: ["everyone", "contacts", "nobody"], default: "everyone" },
      whoCanSeeStatus: { type: String, enum: ["everyone", "contacts", "friends", "custom"], default: "friends" },
    },
    // No defaults on purpose: a missing switch means "on", so existing users keep every notification.
    notificationPrefs: {
      follows: { type: Boolean },
      groups: { type: Boolean },
      reactions: { type: Boolean },
      calls: { type: Boolean },
      channel: { type: Boolean },
      // Phase C-2
      communities: { type: Boolean },
    },
    lastSeenAt: { type: Date },
    isOnline: { type: Boolean, default: false },
    restriction: {
      type: new Schema({ kind: { type: String, enum: ["suspended", "banned"], required: true }, until: { type: Date, default: null }, at: { type: Date, required: true } }, { _id: false }),
      default: null,
    },
    demo: {
      type: new Schema(
        {
          role: { type: String, enum: ["visitor", "cast"], required: true },
          slot: { type: Number, default: null },
          expiresAt: { type: Date, default: null },
          key: { type: String, default: null },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  { timestamps: true }
);

// Phase DEMO: demo accounts are few; real accounts don't have the field, so the index stays small.
userSchema.index({ "demo.role": 1, "demo.expiresAt": 1 }, { sparse: true });

// username and phoneNumber are indexed by `unique: true` on their fields; a second schema.index() made Mongoose 8.9+ warn about duplicates.

export const User: Model<IUser> = models.User || model<IUser>("User", userSchema);
