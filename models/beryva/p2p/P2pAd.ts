import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-8: a P2P ad. "sell": the advertiser sells crypto for naira (they
 * fund the escrow; buyers pay them). "buy": the advertiser buys crypto (the
 * taker funds the escrow and is paid). Naira amounts are in kobo.
 *
 * A seller's bank account (for "bank transfer") is looked up at the bank
 * when the ad is made and must be in their verified name. `wallet` is the
 * advertiser's own address on that chain: where a sell ad's escrow is
 * funded from, or where a buy ad's crypto is released to.
 */
export interface IP2pAd extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  side: "sell" | "buy";
  chain: "solana" | "sepolia";
  asset: "SOL" | "ETH" | "USDC";
  priceType: "fixed" | "floating";
  /** Fixed: kobo per whole coin. */
  price?: number | null;
  /** Floating: basis points over (or under, negative) CoinGecko's NGN price. */
  marginBps?: number | null;
  minNgn: number;
  maxNgn: number;
  methods: ("bank" | "naira_balance")[];
  bank?: { bankCode: string; bankName: string; accountNumber: string; accountName: string } | null;
  windowMinutes: 15 | 30 | 60;
  terms: string;
  wallet: { source: "beryva" | "external"; address: string };
  status: "active" | "paused" | "auto_paused" | "deleted";
  pausedReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const p2pAdSchema = new Schema<IP2pAd>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    side: { type: String, enum: ["sell", "buy"], required: true },
    chain: { type: String, enum: ["solana", "sepolia"], required: true },
    asset: { type: String, enum: ["SOL", "ETH", "USDC"], required: true },
    priceType: { type: String, enum: ["fixed", "floating"], required: true },
    price: { type: Number, default: null },
    marginBps: { type: Number, default: null },
    minNgn: { type: Number, required: true },
    maxNgn: { type: Number, required: true },
    methods: { type: [String], enum: ["bank", "naira_balance"], required: true },
    bank: { type: new Schema({ bankCode: String, bankName: String, accountNumber: String, accountName: String }, { _id: false }), default: null },
    windowMinutes: { type: Number, enum: [15, 30, 60], required: true },
    terms: { type: String, default: "", maxlength: 600 },
    wallet: { type: new Schema({ source: { type: String, enum: ["beryva", "external"] }, address: String }, { _id: false }), required: true },
    status: { type: String, enum: ["active", "paused", "auto_paused", "deleted"], required: true },
    pausedReason: { type: String, default: null, maxlength: 200 },
  },
  { timestamps: true }
);
p2pAdSchema.index({ status: 1, side: 1, chain: 1, asset: 1 });
p2pAdSchema.index({ userId: 1, status: 1 });

export const P2pAd: Model<IP2pAd> = models.P2pAd || model<IP2pAd>("P2pAd", p2pAdSchema);
