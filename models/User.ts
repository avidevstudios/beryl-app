import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface IUser extends Document {
  _id: Types.ObjectId;
  email: string;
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
  lastSeenAt?: Date;
  isOnline: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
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
    lastSeenAt: { type: Date },
    isOnline: { type: Boolean, default: false },
  },
  { timestamps: true }
);

userSchema.index({ username: 1 }, { unique: true });
userSchema.index({ phoneNumber: 1 }, { unique: true, sparse: true });

export const User: Model<IUser> = models.User || model<IUser>("User", userSchema);
