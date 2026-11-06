import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase DEMO: one wallet of the demo pool. Every slot is a standard 12-word
 * wallet derived on the server from `DEMO_WALLET_SEED` (server/demo/keys.ts),
 * so only the BitKorra server can sign for it, and only for demo accounts.
 * Test coins only. This collection holds public addresses and who holds the
 * slot right now; never a key.
 *
 * - "bank" (index 0): tops the others up (npm run demo:pool -- fund).
 * - "cast" (index 1000 + n): the wallet of a demo person (a tip goes there).
 * - "visitor" (1 to 999): lent to one "Try the demo" account at a time.
 *
 * `name`: the .korra name the slot's Solana wallet holds on devnet.
 * `paidPost`: the cast creator's paid post shown to whoever holds this
 * slot (registered on chain once, server/demo/pool.service.ts).
 */
export type DemoSlotKind = "bank" | "cast" | "visitor";

export interface IDemoSlot extends Document {
  _id: Types.ObjectId;
  index: number;
  kind: DemoSlotKind;
  addresses: { evm: string; sol: string; btc: string };
  lockProofPublicKey: string;
  name?: string | null;
  /** Set up on chain (funded, name claimed): ready to lend. */
  ready: boolean;
  leasedTo?: Types.ObjectId | null;
  leasedAt?: Date | null;
  paidPost?: { postId: Types.ObjectId; paidPostId: Types.ObjectId } | null;
  createdAt: Date;
  updatedAt: Date;
}

const demoSlotSchema = new Schema<IDemoSlot>(
  {
    index: { type: Number, required: true, unique: true, min: 0 },
    kind: { type: String, enum: ["bank", "cast", "visitor"], required: true },
    addresses: {
      evm: { type: String, required: true },
      sol: { type: String, required: true },
      btc: { type: String, required: true },
    },
    lockProofPublicKey: { type: String, required: true },
    name: { type: String, default: null },
    ready: { type: Boolean, default: false },
    leasedTo: { type: Schema.Types.ObjectId, ref: "User", default: null },
    leasedAt: { type: Date, default: null },
    paidPost: {
      type: new Schema({ postId: { type: Schema.Types.ObjectId, required: true }, paidPostId: { type: Schema.Types.ObjectId, required: true } }, { _id: false }),
      default: null,
    },
  },
  { timestamps: true }
);

demoSlotSchema.index({ kind: 1, ready: 1, leasedTo: 1, leasedAt: 1 });

export const DemoSlot: Model<IDemoSlot> = models.DemoSlot || model<IDemoSlot>("DemoSlot", demoSlotSchema);
