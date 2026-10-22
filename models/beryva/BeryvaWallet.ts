import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-4: a person's Beryva in-app wallet, as the server knows it:
 * public addresses and the public half of the lock-proof key. Nothing here
 * can open the wallet (docs/beryva-key-design.md section 5). The key slots
 * are on the devices (PIN) and in BeryvaPasskey (passkey).
 *
 * `startOver`: a request to replace this wallet with a new one, allowed
 * only after a 72-hour wait (section 6.7). `previous`: wallets replaced by
 * a start over, kept for support and the audit trail.
 */
export interface WalletAddressSet {
  evm: string;
  sol: string;
  btc: string;
}

export interface IBeryvaWallet extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  addresses: WalletAddressSet;
  /** Compressed P-256 public key, hex. Derived from the phrase. */
  lockProofPublicKey: string;
  phraseConfirmedAt: Date;
  startOver?: { requestedAt: Date; readyAt: Date } | null;
  previous: { addresses: WalletAddressSet; lockProofPublicKey: string; createdAt: Date; replacedAt: Date }[];
  /**
   * Phase I-5: the Bitcoin change address (BIP-84 m/84'/1'/0'/1/0),
   * registered by the browser with a lock proof the first time it has the
   * wallet open. Until then change goes back to receive address 0.
   */
  btcChange?: string | null;
  /** Phase I-5: how far the server has read each chain for this wallet's history. */
  scan?: {
    /** Sepolia block the USDC log scan has reached. */
    usdcBlock?: number | null;
    /** Phase I-6: Sepolia block the indexer (Alchemy) has read ETH and USDC transfers up to. */
    evmIndexBlock?: number | null;
    /** Newest Solana signature already read. */
    solSignature?: string | null;
    /** Newest Bitcoin txid already read. */
    btcTxid?: string | null;
    /** Transfers seen before this time are listed but never notified. */
    startedAt?: Date | null;
    lastScanAt?: Date | null;
  } | null;
  createdAt: Date;
  updatedAt: Date;
}

const addressSet = {
  evm: { type: String, required: true },
  sol: { type: String, required: true },
  btc: { type: String, required: true },
};

const beryvaWalletSchema = new Schema<IBeryvaWallet>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    addresses: addressSet,
    lockProofPublicKey: { type: String, required: true },
    phraseConfirmedAt: { type: Date, required: true },
    startOver: { type: new Schema({ requestedAt: Date, readyAt: Date }, { _id: false }), default: null },
    previous: {
      type: [new Schema({ addresses: addressSet, lockProofPublicKey: String, createdAt: Date, replacedAt: Date }, { _id: false })],
      default: [],
    },
    btcChange: { type: String, default: null },
    scan: {
      type: new Schema(
        { usdcBlock: Number, evmIndexBlock: Number, solSignature: String, btcTxid: String, startedAt: Date, lastScanAt: Date },
        { _id: false }
      ),
      default: null,
    },
  },
  { timestamps: true }
);

export const BeryvaWallet: Model<IBeryvaWallet> = models.BeryvaWallet || model<IBeryvaWallet>("BeryvaWallet", beryvaWalletSchema);
