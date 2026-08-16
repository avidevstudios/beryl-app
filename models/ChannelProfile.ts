import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface IChannelProfile extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  username: string; // denormalized copy of User.username for fast lookups/joins
  displayName: string;
  bio?: string;
  avatarUrl?: string;
  coverUrl?: string;
  followerCount: number;
  followingCount: number;
  videoCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const channelProfileSchema = new Schema<IChannelProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    username: { type: String, required: true, unique: true, lowercase: true },
    displayName: { type: String, required: true, maxlength: 60 },
    bio: { type: String, maxlength: 160 },
    avatarUrl: { type: String },
    coverUrl: { type: String },
    followerCount: { type: Number, default: 0 },
    followingCount: { type: Number, default: 0 },
    videoCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

channelProfileSchema.index({ username: 1 }, { unique: true });

export const ChannelProfile: Model<IChannelProfile> =
  models.ChannelProfile || model<IChannelProfile>("ChannelProfile", channelProfileSchema);
