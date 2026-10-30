import { Schema, model, models, Types, type Document, type Model } from "mongoose";

/**
 * Phase I-3: every wallet link and unlink, kept for security reviews and
 * support: who, when, which address, and from which device (the session,
 * its browser and system, and the IP). Never edited or deleted by the app.
 *
 * Phase I-4: also every security event of the in-app wallet and its lock
 * (setup, unlocks, wrong PINs, lockouts, showing the phrase, restores,
 * devices, passkeys, start over). For those, `chainId` and `address` are
 * empty and `deviceId` / `detail` say more.
 */
export const WALLET_AUDIT_ACTIONS = [
  "link",
  "unlink",
  "wallet_created",
  "unlock",
  "unlock_failed",
  "pin_locked",
  "pin_wiped",
  "show_phrase",
  "pin_changed",
  "device_added",
  "wallet_restored",
  "device_revoked",
  "passkey_added",
  "passkey_removed",
  "start_over_requested",
  "start_over_cancelled",
  "start_over_completed",
  // Phase I-5: every send, from the lock check to the network's answer.
  "send_approved",
  "send_broadcast",
  "send_rejected",
  "send_confirmed",
  "send_failed",
  "send_external",
  "gate_enabled",
  "btc_change_registered",
  "send_by_username_changed",
  // Phase I-6: every Beryva Swap step (the swap and its USDC approval), with the quote in `detail`.
  "swap_created",
  "swap_approved",
  "swap_broadcast",
  "swap_rejected",
  "swap_confirmed",
  "swap_failed",
  "swap_external",
  // Phase I-7: every naira movement and identity check, with the operation in `opId` and kobo in `amount`.
  "naira_account_created",
  "naira_kyc_passed",
  "naira_kyc_failed",
  "naira_deposit",
  "naira_approved",
  "naira_refused",
  "naira_transfer",
  "naira_payout",
  "naira_payout_settled",
  "naira_payout_failed",
  "naira_buy",
  "naira_buy_delivered",
  "naira_buy_failed",
  "naira_sell",
  "naira_sell_credited",
  "naira_sell_failed",
  // Phase A-1: Tier 3 waits for an admin; admins freeze money, raise limits and adjust the ledger.
  "naira_kyc_submitted",
  "naira_kyc_reviewed",
  "money_frozen",
  "money_unfrozen",
  "naira_limits_raised",
  "naira_adjustment",
  // Phase W-1: signing in to Beryl with a wallet, and managing sign-in wallets and the account email.
  "signin_wallet",
  "signin_wallet_linked",
  "signin_wallet_removed",
  "account_created_by_wallet",
  "account_email_added",
  // Phase W-2: every tip, paid-post purchase and paid-post change, with the payment or paid post in `detail`.
  "creator_tip",
  "creator_purchase",
  "creator_payment_failed",
  "creator_payment_rejected",
  "creator_paid_post",
  "creator_paid_post_changed",
  // Phase I-8: every P2P step: ads, orders, escrow steps, naira payments, chat evidence, disputes and arbiter resolutions.
  "p2p_ad",
  "p2p_order_opened",
  "p2p_step",
  "p2p_step_confirmed",
  "p2p_step_failed",
  "p2p_naira_paid",
  "p2p_evidence",
  "p2p_dispute",
  "p2p_resolved",
  "p2p_expired",
] as const;
export type WalletAuditAction = (typeof WALLET_AUDIT_ACTIONS)[number];

export interface IWalletAuditLog extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  action: WalletAuditAction;
  chainId?: number;
  /** Lowercased. */
  address?: string;
  /** Phase I-4: the Beryva device involved, if any. */
  deviceId?: string;
  /** Phase I-4: e.g. "passkey" or "pin", or how many wrong PINs. */
  detail?: string;
  /** Phase I-5: the send, its asset, amount (base units), recipient and transaction hash. */
  sendId?: Types.ObjectId;
  asset?: string;
  amount?: string;
  toAddress?: string;
  hash?: string;
  /** Phase I-7: the naira operation. */
  opId?: Types.ObjectId;
  sessionId?: Types.ObjectId;
  /** e.g. "Chrome on Windows" (from the session). */
  device?: string;
  ip?: string;
  at: Date;
}

const walletAuditLogSchema = new Schema<IWalletAuditLog>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  action: { type: String, enum: WALLET_AUDIT_ACTIONS, required: true },
  chainId: { type: Number },
  address: { type: String, lowercase: true },
  deviceId: { type: String, maxlength: 64 },
  detail: { type: String, maxlength: 120 },
  sendId: { type: Schema.Types.ObjectId, ref: "BeryvaSend" },
  asset: { type: String, maxlength: 8 },
  amount: { type: String, maxlength: 80 },
  toAddress: { type: String, maxlength: 100 },
  hash: { type: String, maxlength: 128 },
  opId: { type: Schema.Types.ObjectId, ref: "NairaOperation" },
  sessionId: { type: Schema.Types.ObjectId, ref: "Session" },
  device: { type: String, maxlength: 120 },
  ip: { type: String, maxlength: 64 },
  at: { type: Date, required: true },
});

walletAuditLogSchema.index({ userId: 1, at: -1 });
walletAuditLogSchema.index({ address: 1, at: -1 });

export const WalletAuditLog: Model<IWalletAuditLog> = models.WalletAuditLog || model<IWalletAuditLog>("WalletAuditLog", walletAuditLogSchema);
