import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-7: one reconciliation run (server/beryva/naira/reconcile.service.ts):
 * the ledger checked against itself, and against the providers. Kept as a
 * record of every run, never edited afterwards.
 */
export interface INairaReconciliation extends Document {
  _id: Types.ObjectId;
  trigger: "route" | "script" | "test" | "admin" | "cron";
  startedAt: Date;
  finishedAt: Date;
  ok: boolean;
  ledger: {
    journals: number;
    debits: number;
    credits: number;
    negativeBalances: { account: string; balance: number }[];
    payoutsInFlight: { ledger: number; operations: number };
    tradesInFlight: { ledger: number; operations: number };
  };
  provider: {
    name: string;
    accountsChecked: number;
    depositsSeen: number;
    depositsCredited: number;
    payoutsChecked: number;
    payoutsSettled: number;
    ordersChecked: number;
    walletBalance: number | null;
    errors: string[];
  };
  problems: string[];
}

const nairaReconciliationSchema = new Schema<INairaReconciliation>({
  trigger: { type: String, enum: ["route", "script", "test", "admin", "cron"], required: true },
  startedAt: { type: Date, required: true },
  finishedAt: { type: Date, required: true },
  ok: { type: Boolean, required: true },
  ledger: { type: Schema.Types.Mixed, required: true },
  provider: { type: Schema.Types.Mixed, required: true },
  problems: [{ type: String, maxlength: 300 }],
});

nairaReconciliationSchema.index({ startedAt: -1 });

export const NairaReconciliation: Model<INairaReconciliation> =
  models.NairaReconciliation || model<INairaReconciliation>("NairaReconciliation", nairaReconciliationSchema);
