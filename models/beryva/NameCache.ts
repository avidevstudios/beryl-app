import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase W-1: what the server last read from Solana devnet about a Beryl
 * name (or that it's free), and each person's verified name, kept for a
 * short while (NAME_CACHE_SECONDS) so profiles and send reviews don't
 * read the chain on every request. Never trusted for longer: a name that
 * changed owner shows the new owner within a minute, and the send flow
 * reads the chain again right before the review.
 */
export interface INameCache extends Document {
  _id: Types.ObjectId;
  /** "name:<name>" or "badge:<userId>". */
  key: string;
  /** The decoded record (name), or the verified name and wallet (badge). Null: free, or no verified name. */
  value: Record<string, unknown> | null;
  fetchedAt: Date;
  expiresAt: Date;
}

const nameCacheSchema = new Schema<INameCache>({
  key: { type: String, required: true, unique: true, maxlength: 80 },
  value: { type: Schema.Types.Mixed, default: null },
  fetchedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});
nameCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const NameCache: Model<INameCache> = models.NameCache || model<INameCache>("NameCache", nameCacheSchema);
