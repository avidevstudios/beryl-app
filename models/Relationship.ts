import { Schema, model, models, Types, type Document, type Model } from "mongoose";

export interface IFollow extends Document {
  _id: Types.ObjectId;
  followerId: Types.ObjectId;
  followingId: Types.ObjectId;
  createdAt: Date;
}

const followSchema = new Schema<IFollow>(
  {
    followerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    followingId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
followSchema.index({ followerId: 1, followingId: 1 }, { unique: true });
followSchema.index({ followingId: 1 });
// Cursor-paginated followers/following lists (server/services/follow-list.service.ts)
// sort by recency per follower/following — the two indexes above don't
// cover that sort, so without these every list page would be a collection
// scan once a user has more than a handful of follows.
followSchema.index({ followerId: 1, createdAt: -1, _id: -1 });
followSchema.index({ followingId: 1, createdAt: -1, _id: -1 });

export const Follow: Model<IFollow> = models.Follow || model<IFollow>("Follow", followSchema);

/**
 * A Friendship row is created the moment a mutual follow is detected
 * (service-layer logic in server/services/relationship.service.ts) and
 * deleted if either side unfollows. userAId/userBId are always stored with
 * the lexicographically smaller ObjectId first, so a single unique index
 * prevents duplicate/reversed pairs.
 */
export interface IFriendship extends Document {
  _id: Types.ObjectId;
  userAId: Types.ObjectId;
  userBId: Types.ObjectId;
  createdAt: Date;
}

const friendshipSchema = new Schema<IFriendship>(
  {
    userAId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    userBId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
friendshipSchema.index({ userAId: 1, userBId: 1 }, { unique: true });

export const Friendship: Model<IFriendship> =
  models.Friendship || model<IFriendship>("Friendship", friendshipSchema);

export interface IBlock extends Document {
  _id: Types.ObjectId;
  blockerId: Types.ObjectId;
  blockedId: Types.ObjectId;
  createdAt: Date;
}

const blockSchema = new Schema<IBlock>(
  {
    blockerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    blockedId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
blockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });

export const Block: Model<IBlock> = models.Block || model<IBlock>("Block", blockSchema);
