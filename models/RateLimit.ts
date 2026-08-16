import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Fixed-window rate limiting backed by MongoDB instead of Redis, to stay
 * at $0/month. One document per (key, windowStart). The TTL index reaps
 * old windows automatically. See server/lib/rate-limit.ts for the
 * swappable interface this sits behind — an Upstash Redis implementation
 * can replace this later with no call-site changes.
 */
export interface IRateLimit extends Document {
  _id: Types.ObjectId;
  key: string; // e.g. "phone-search:<userId>:10m"
  windowStart: Date;
  count: number;
  expiresAt: Date;
}

const rateLimitSchema = new Schema<IRateLimit>({
  key: { type: String, required: true },
  windowStart: { type: Date, required: true },
  count: { type: Number, required: true, default: 0 },
  expiresAt: { type: Date, required: true },
});

rateLimitSchema.index({ key: 1, windowStart: 1 }, { unique: true });
rateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimit: Model<IRateLimit> =
  models.RateLimit || model<IRateLimit>("RateLimit", rateLimitSchema);
