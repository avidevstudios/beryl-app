import { Schema, model, models, type Document, type Model } from "mongoose";

/**
 * Phase I-6: the last answer from the price API, one row per request
 * ("spot", "chart:ETH:7d"), shared by every server instance so the API's
 * free-plan limits hold however many instances run. Public market data
 * only; nothing about any person.
 */
export interface IBeryvaPriceCache extends Document {
  key: string;
  data: unknown;
  fetchedAt: Date;
}

const beryvaPriceCacheSchema = new Schema<IBeryvaPriceCache>({
  key: { type: String, required: true, unique: true, maxlength: 64 },
  data: { type: Schema.Types.Mixed, required: true },
  fetchedAt: { type: Date, required: true },
});

export const BeryvaPriceCache: Model<IBeryvaPriceCache> = models.BeryvaPriceCache || model<IBeryvaPriceCache>("BeryvaPriceCache", beryvaPriceCacheSchema);
