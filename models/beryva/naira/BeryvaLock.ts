import { Schema, model, models, type Model } from "mongoose";

/**
 * Phase I-7: a short-lived lock shared by every server instance (for
 * example "treasury:sepolia", so two deliveries from the test treasury
 * never pick the same nonce or the same Bitcoin coins). Taken with one
 * atomic update; it expires on its own if its holder dies.
 */
export interface IBeryvaLock {
  _id: string;
  holder: string;
  lockedUntil: Date;
}

const beryvaLockSchema = new Schema<IBeryvaLock>({
  _id: { type: String, required: true },
  holder: { type: String, required: true },
  lockedUntil: { type: Date, required: true },
});

export const BeryvaLock: Model<IBeryvaLock> = models.BeryvaLock || model<IBeryvaLock>("BeryvaLock", beryvaLockSchema);
