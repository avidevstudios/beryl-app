import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-7: a person's own naira account number at the accounts provider
 * (a Monnify reserved account in the sandbox, or the simulator's). Money
 * sent to it from any Nigerian bank arrives by webhook and is credited to
 * their naira balance. `accountReference` is Beryva's name for it at the
 * provider, and how a deposit is matched to its owner.
 */
export interface INairaAccount extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  provider: string;
  accountReference: string;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  createdAt: Date;
  updatedAt: Date;
}

const nairaAccountSchema = new Schema<INairaAccount>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    provider: { type: String, required: true, maxlength: 40 },
    accountReference: { type: String, required: true, unique: true, maxlength: 80 },
    bankName: { type: String, required: true, maxlength: 120 },
    bankCode: { type: String, required: true, maxlength: 16 },
    accountNumber: { type: String, required: true, maxlength: 10 },
    accountName: { type: String, required: true, maxlength: 120 },
  },
  { timestamps: true }
);

nairaAccountSchema.index({ provider: 1, accountNumber: 1 });

export const NairaAccount: Model<INairaAccount> = models.NairaAccount || model<INairaAccount>("NairaAccount", nairaAccountSchema);
