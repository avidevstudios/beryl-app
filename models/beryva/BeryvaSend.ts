import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-5: one send, from review to the network's answer.
 *
 * - `draft`: reviewed, with an unsigned transaction the server built
 *   (`unsigned`). Expires after DRAFT_TTL_MINUTES.
 * - `broadcasting`: claimed by one submit (an atomic status change, so a
 *   double tap can't send twice), then handed to the network.
 * - `pending`: the network has it (`hash`); `confirmed` once it's in a
 *   block that succeeded, `failed` with a reason otherwise.
 * - `cancelled`: left before confirming.
 *
 * `idempotencyKey` is made by the send screen once per send; the same key
 * returns the same send instead of a new one (unique per user).
 *
 * Linked outside wallets (`source: "linked"`) sign and broadcast in the
 * person's own wallet; Beryl only records the hash and checks it on chain.
 *
 * Phase I-6: `kind` "swap" (a Beryva Swap, `toAddress` is the router) and
 * "approve" (letting the router take exactly a swap's USDC, `toAddress` is
 * the router) go through the same review, lock check, relay and status
 * steps as a send. `swap` holds the reviewed quote; `call` the exact call a
 * linked wallet must send.
 */
export type SendKind = "transfer" | "swap" | "approve" | "name" | "creator" | "p2p";

/**
 * Phase I-8: kind "p2p" is a step of a P2P order's escrow (fund, the USDC
 * approval before funding on Sepolia, mark paid, open a dispute, release,
 * refund, cancel) on Solana devnet (Beryl Escrow) or Sepolia (BerylEscrow).
 * `p2p.intent` is the reviewed action the key worker and the server check the
 * transaction against byte for byte (lib/beryva/p2p).
 */
export interface SendP2pDetails {
  chain: "solana" | "sepolia";
  action: "approve" | "fund" | "mark_paid" | "dispute" | "release" | "refund" | "cancel";
  intent: Record<string, unknown>;
  orderId: Types.ObjectId;
}

/**
 * Phase W-2: kind "creator" is a tip, a paid-post purchase, or a paid-post
 * registration or change (price, open or closed), on Solana devnet (Beryl
 * Tips) or Sepolia (BerylTips, BerylPaidPosts, and the exact USDC approval
 * before a token payment). `creator.intent` is the reviewed action the key
 * worker and the server check the transaction against byte for byte
 * (lib/beryva/creator). `amount` is what leaves the wallet ("0" for
 * registrations, changes and approvals).
 */
export interface SendCreatorDetails {
  chain: "solana" | "sepolia";
  action: "tip" | "buy" | "approve" | "register" | "set_price" | "set_open";
  /** TipsIntent or EvmCreatorIntent, as reviewed. */
  intent: Record<string, unknown>;
  paymentId?: Types.ObjectId | null;
  paidPostId?: Types.ObjectId | null;
}

/**
 * Phase W-1: kind "name" is a Beryl Names action (claim, records, primary,
 * transfer, release) from the in-app Solana wallet, through the same
 * review, Beryva lock, key worker checks and relay as a send. It moves no
 * coins (amount "0"; a claim locks a little SOL as rent, which comes back
 * on release). `toAddress` is the new owner for a transfer, otherwise the
 * Beryl Names program.
 */
export interface SendNameDetails {
  action: "register" | "transfer_name" | "update_records" | "set_primary" | "clear_primary" | "release";
  name: string;
  owner: string;
  newOwner?: string | null;
  records?: { evm: string | null; sol: string | null; btc: string | null; avatar: string | null } | null;
  withPrimary?: boolean;
}

export interface SendSwapDetails {
  from: "ETH" | "USDC";
  to: "ETH" | "USDC";
  /** Base units of `from` / `to`, decimal strings. */
  amountIn: string;
  quotedOut: string;
  minOut: string;
  slippageBps: number;
  priceImpactBps: number;
  /** The pool's reserves the quote used (in, out). */
  reserveIn: string;
  reserveOut: string;
  /** What the pool actually paid out (from the receipt), once confirmed. */
  actualOut?: string | null;
}
export type SendStatus = "draft" | "broadcasting" | "pending" | "confirmed" | "failed" | "cancelled";
export type SendAsset = "ETH" | "USDC" | "SOL" | "BTC";

export interface IBeryvaSend extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  idempotencyKey: string;
  /** Phase I-6. Missing on I-5 rows, which are transfers. */
  kind?: SendKind;
  swap?: SendSwapDetails | null;
  call?: { to: string; data: string; value: string } | null;
  names?: SendNameDetails | null;
  creator?: SendCreatorDetails | null;
  p2p?: SendP2pDetails | null;
  source: "beryva" | "linked";
  linkedWalletId?: Types.ObjectId | null;
  asset: SendAsset;
  network: "sepolia" | "solana-devnet" | "bitcoin-signet";
  fromAddress: string;
  toAddress: string;
  /** How the recipient was chosen, and who they are when they're on Beryl. */
  recipient: { via: "address" | "username" | "chat" | "name"; userId?: Types.ObjectId | null; /** Phase W-1: the name.beryl it was sent to (canonical, without ".beryl"). */ name?: string | null };
  /** Base units, decimal string. */
  amount: string;
  max: boolean;
  fee: {
    /** What it will most likely cost (base units of the network's coin). */
    estimated: string;
    /** The most it can cost (EVM: gas limit × max fee per gas). */
    max: string;
    speed?: "slow" | "normal" | "fast" | null;
    /** BTC: sat/vB. SOL: micro-lamports per compute unit. */
    rate?: number | null;
  };
  /** The unsigned transaction and its approval hash. */
  unsigned?: {
    payload: string;
    intentHash: string;
    preparedAt: Date;
    nonce?: number | null;
    lastValidBlockHeight?: string | null;
    btcInputs?: { txid: string; vout: number }[];
  } | null;
  firstToAddress: boolean;
  status: SendStatus;
  hash?: string | null;
  /** The signed transaction, kept so it can be handed to the network again if it didn't answer. Public once broadcast. */
  signed?: string | null;
  confirmations: number;
  blockNumber?: number | null;
  failureReason?: string | null;
  chat?: { chatId?: Types.ObjectId | null; groupId?: Types.ObjectId | null; messageId?: Types.ObjectId | null } | null;
  /**
   * Phase I-7: the on-chain leg of a naira trade. "buy": the test treasury
   * delivering bought crypto; "sell": the person sending crypto to the
   * treasury. Its outcome settles the naira operation (naira/trade.service.ts).
   */
  naira?: { opId: Types.ObjectId; role: "buy" | "sell" } | null;
  expiresAt: Date;
  broadcastAt?: Date | null;
  confirmedAt?: Date | null;
  lastCheckedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const beryvaSendSchema = new Schema<IBeryvaSend>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    idempotencyKey: { type: String, required: true, maxlength: 64 },
    kind: { type: String, enum: ["transfer", "swap", "approve", "name", "creator", "p2p"], default: "transfer" },
    p2p: {
      type: new Schema(
        {
          chain: { type: String, enum: ["solana", "sepolia"], required: true },
          action: { type: String, enum: ["approve", "fund", "mark_paid", "dispute", "release", "refund", "cancel"], required: true },
          intent: { type: Schema.Types.Mixed, required: true },
          orderId: { type: Schema.Types.ObjectId, ref: "P2pOrder", required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    creator: {
      type: new Schema(
        {
          chain: { type: String, enum: ["solana", "sepolia"], required: true },
          action: { type: String, enum: ["tip", "buy", "approve", "register", "set_price", "set_open"], required: true },
          intent: { type: Schema.Types.Mixed, required: true },
          paymentId: { type: Schema.Types.ObjectId, ref: "CreatorPayment", default: null },
          paidPostId: { type: Schema.Types.ObjectId, ref: "PaidPost", default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    swap: {
      type: new Schema(
        {
          from: { type: String, enum: ["ETH", "USDC"], required: true },
          to: { type: String, enum: ["ETH", "USDC"], required: true },
          amountIn: { type: String, required: true },
          quotedOut: { type: String, required: true },
          minOut: { type: String, required: true },
          slippageBps: { type: Number, required: true },
          priceImpactBps: { type: Number, required: true },
          reserveIn: { type: String, required: true },
          reserveOut: { type: String, required: true },
          actualOut: { type: String, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    call: { type: new Schema({ to: String, data: String, value: String }, { _id: false }), default: null },
    names: {
      type: new Schema(
        {
          action: { type: String, enum: ["register", "transfer_name", "update_records", "set_primary", "clear_primary", "release"], required: true },
          name: { type: String, required: true, maxlength: 32 },
          owner: { type: String, required: true, maxlength: 64 },
          newOwner: { type: String, default: null, maxlength: 64 },
          records: { type: new Schema({ evm: String, sol: String, btc: String, avatar: String }, { _id: false }), default: null },
          withPrimary: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      default: null,
    },
    source: { type: String, enum: ["beryva", "linked"], required: true },
    linkedWalletId: { type: Schema.Types.ObjectId, ref: "LinkedWallet", default: null },
    asset: { type: String, enum: ["ETH", "USDC", "SOL", "BTC"], required: true },
    network: { type: String, enum: ["sepolia", "solana-devnet", "bitcoin-signet"], required: true },
    fromAddress: { type: String, required: true },
    toAddress: { type: String, required: true },
    recipient: {
      type: new Schema(
        {
          via: { type: String, enum: ["address", "username", "chat", "name"], required: true },
          userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
          name: { type: String, default: null, maxlength: 32 },
        },
        { _id: false }
      ),
      required: true,
    },
    amount: { type: String, required: true },
    max: { type: Boolean, default: false },
    fee: {
      type: new Schema(
        { estimated: String, max: String, speed: { type: String, enum: ["slow", "normal", "fast", null], default: null }, rate: { type: Number, default: null } },
        { _id: false }
      ),
      required: true,
    },
    unsigned: {
      type: new Schema(
        {
          payload: { type: String, required: true },
          intentHash: { type: String, required: true },
          preparedAt: { type: Date, required: true },
          nonce: { type: Number, default: null },
          lastValidBlockHeight: { type: String, default: null },
          btcInputs: { type: [new Schema({ txid: String, vout: Number }, { _id: false })], default: undefined },
        },
        { _id: false }
      ),
      default: null,
    },
    firstToAddress: { type: Boolean, default: false },
    status: { type: String, enum: ["draft", "broadcasting", "pending", "confirmed", "failed", "cancelled"], required: true },
    hash: { type: String, default: null },
    signed: { type: String, default: null, select: false },
    confirmations: { type: Number, default: 0 },
    blockNumber: { type: Number, default: null },
    failureReason: { type: String, default: null, maxlength: 300 },
    chat: {
      type: new Schema(
        {
          chatId: { type: Schema.Types.ObjectId, ref: "Chat", default: null },
          groupId: { type: Schema.Types.ObjectId, ref: "Group", default: null },
          messageId: { type: Schema.Types.ObjectId, ref: "Message", default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    naira: {
      type: new Schema({ opId: { type: Schema.Types.ObjectId, ref: "NairaOperation", required: true }, role: { type: String, enum: ["buy", "sell"], required: true } }, { _id: false }),
      default: null,
    },
    expiresAt: { type: Date, required: true },
    broadcastAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

beryvaSendSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
beryvaSendSchema.index({ userId: 1, asset: 1, status: 1, broadcastAt: -1 });
beryvaSendSchema.index({ status: 1, lastCheckedAt: 1 });
beryvaSendSchema.index({ network: 1, hash: 1 });

export const BeryvaSend: Model<IBeryvaSend> = models.BeryvaSend || model<IBeryvaSend>("BeryvaSend", beryvaSendSchema);
