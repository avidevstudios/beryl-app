import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-7: every webhook a naira provider sends, stored as it arrived
 * (the raw body), before anything is done with it. `eventKey` is unique
 * per provider, so a replayed or repeated delivery is stored once and
 * processed once: the first delivery claims it (`processingAt`), and the
 * ledger's own idempotency keys guard the money a second time.
 *
 * Events whose signature doesn't verify are kept too (with
 * `signatureValid: false`, never processed) so an attack shows up.
 */
export interface INairaWebhookEvent extends Document {
  _id: Types.ObjectId;
  provider: string;
  eventKey: string;
  eventType: string;
  rawBody: string;
  signatureValid: boolean;
  receivedAt: Date;
  processingAt?: Date | null;
  processedAt?: Date | null;
  /** What processing did: "credited", "settled", "ignored", "unknown_account", "rejected", "error". */
  result?: string | null;
  error?: string | null;
  deliveries: number;
}

const nairaWebhookEventSchema = new Schema<INairaWebhookEvent>({
  provider: { type: String, required: true, maxlength: 40 },
  eventKey: { type: String, required: true, maxlength: 200 },
  eventType: { type: String, required: true, maxlength: 60 },
  rawBody: { type: String, required: true, maxlength: 64 * 1024 },
  signatureValid: { type: Boolean, required: true },
  receivedAt: { type: Date, required: true },
  processingAt: { type: Date, default: null },
  processedAt: { type: Date, default: null },
  result: { type: String, default: null, maxlength: 40 },
  error: { type: String, default: null, maxlength: 300 },
  deliveries: { type: Number, default: 1 },
});

nairaWebhookEventSchema.index({ provider: 1, eventKey: 1 }, { unique: true });
nairaWebhookEventSchema.index({ processedAt: 1, receivedAt: 1 });

export const NairaWebhookEvent: Model<INairaWebhookEvent> = models.NairaWebhookEvent || model<INairaWebhookEvent>("NairaWebhookEvent", nairaWebhookEventSchema);
