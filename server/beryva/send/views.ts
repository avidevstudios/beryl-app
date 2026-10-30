import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { BeryvaTransfer, type IBeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import type { IBeryvaSend, SendNameDetails } from "@/models/beryva/BeryvaSend";
import { formatAmount } from "@/lib/beryva/units";
import { WALLET_NETWORKS, walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";
import { BTC_SPEEDS, ESTIMATED_TIME } from "@/lib/beryva/send-config";

/**
 * Phase I-5: what the send screens, receipts and history show. Amounts go
 * out both as base units (exact) and formatted (rounded down, never more
 * than there is).
 */
export interface PersonView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

/** Phase I-6: a swap's reviewed quote, and its real payout once confirmed. */
export interface SwapDetailsView {
  from: "ETH" | "USDC";
  to: "ETH" | "USDC";
  amountIn: string;
  amountInFormatted: string;
  quotedOut: string;
  quotedOutFormatted: string;
  minOut: string;
  minOutFormatted: string;
  actualOutFormatted: string | null;
  slippageBps: number;
  priceImpactBps: number;
}

export interface SendView {
  sendId: string;
  /** Phase I-6: "transfer", or a Beryva Swap step ("swap", "approve"). */
  kind: "transfer" | "swap" | "approve" | "name" | "creator" | "p2p";
  /** Phase I-8: a P2P escrow step with its exact reviewed intent. */
  p2p: { chain: "solana" | "sepolia"; action: string; intent: Record<string, unknown>; orderId: string } | null;
  /** Phase W-2: a tip, purchase or paid-post step: its chain, action and the exact reviewed intent. */
  creator: { chain: "solana" | "sepolia"; action: string; intent: Record<string, unknown>; paymentId: string | null; paidPostId: string | null } | null;
  swap: SwapDetailsView | null;
  /** Phase W-1: the Beryl Names action a "name" step does. */
  names: SendNameDetails | null;
  /** Phase I-6: the exact call a linked wallet must send for a swap step. */
  call: { to: string; data: string; value: string } | null;
  status: IBeryvaSend["status"];
  source: "beryva" | "linked";
  linkedWalletId: string | null;
  asset: WalletAssetKey;
  symbol: string;
  assetName: string;
  network: string;
  networkKey: IBeryvaSend["network"];
  from: string;
  to: string;
  recipient: PersonView | null;
  /** Phase W-1: the name.beryl it was sent to, with ".beryl". */
  recipientName: string | null;
  amount: string;
  amountFormatted: string;
  fee: { estimated: string; max: string; estimatedFormatted: string; maxFormatted: string; symbol: string; speed: "slow" | "normal" | "fast" | null; rate: number | null };
  /** Amount plus the most the fee can be, when both are in the same coin. */
  totalFormatted: string | null;
  estimatedTime: string;
  firstToAddress: boolean;
  hash: string | null;
  explorerUrl: string | null;
  explorerName: string;
  confirmations: number;
  failure: string | null;
  chat: { chatId: string | null; groupId: string | null } | null;
  /** The sender's history row (opens the receipt). */
  transferId: string | null;
  /** Phase I-7: the naira trade this send is part of (a sell sends crypto to Beryva's test treasury). */
  naira: { opId: string; role: "buy" | "sell" } | null;
  expiresAt: string;
  createdAt: string;
  broadcastAt: string | null;
}

/** Failure codes stored on sends and history rows, and what they mean to a person. */
export const FAILURE_TEXT: Record<string, string> = {
  insufficient_funds: "Your wallet didn't have enough for the amount and the network fee when it was sent. Nothing left your wallet.",
  nonce: "Another send from this wallet went first. Nothing left your wallet. Try again.",
  expired: "It took too long to reach the network, so it expired. Nothing left your wallet. Try again.",
  fee_too_low: "The network fee was too low for the network to take it. Nothing left your wallet. Try again.",
  spent: "Those coins were already used by another send. Nothing left your wallet. Try again.",
  rent: "Solana's minimum balance for accounts wasn't met. Nothing left your wallet.",
  rejected: "The network refused it. Nothing left your wallet.",
  reverted: "It reached the network but didn't go through, so only the network fee was paid.",
  dropped: "The network dropped it without sending it. Nothing left your wallet. Try again.",
  limit_daily: "It would have gone over your daily limit, so it wasn't sent.",
  mismatch: "The transaction from your wallet didn't match what you reviewed in BitKorra, so BitKorra doesn't count it as this send.",
  not_found: "Your wallet's transaction never showed up on the network. If your wallet says it was sent, check it on the explorer.",
  swap_reverted: "The pool's price moved past your slippage setting (or the deadline passed) before it ran, so the swap didn't happen. Only the network fee was paid. Get a new quote and try again.",
};

export function failureText(code: string | null | undefined): string | null {
  if (!code) return null;
  return FAILURE_TEXT[code] ?? "It didn't go through. Nothing left your wallet.";
}

export function decimalsOf(asset: WalletAssetKey): number {
  return walletAsset(asset)!.decimals;
}

export function fmtAsset(asset: WalletAssetKey, amount: bigint | string, maxFraction = 8): string {
  return formatAmount(BigInt(amount), decimalsOf(asset), maxFraction);
}

export function estimatedTime(asset: WalletAssetKey, speed: "slow" | "normal" | "fast" | null): string {
  if (asset === "BTC") return BTC_SPEEDS[speed ?? "normal"].time;
  return asset === "SOL" ? ESTIMATED_TIME.sol : ESTIMATED_TIME.evm;
}

export async function personViews(ids: Types.ObjectId[]): Promise<Map<string, PersonView>> {
  if (ids.length === 0) return new Map();
  await connectToDatabase();
  const users = await User.find({ _id: { $in: ids } }).select("name username avatarUrl").lean();
  return new Map(users.map((u) => [u._id.toString(), { userId: u._id.toString(), name: u.name, username: u.username, avatarUrl: u.avatarUrl ?? null }]));
}

export async function toSendView(send: IBeryvaSend, opts: { recipient?: PersonView | null; transfer?: Pick<IBeryvaTransfer, "_id"> | null } = {}): Promise<SendView> {
  const meta = walletAsset(send.asset)!;
  const net = WALLET_NETWORKS[send.network];
  let recipient = opts.recipient;
  if (recipient === undefined) {
    recipient = send.recipient.userId ? ((await personViews([send.recipient.userId])).get(send.recipient.userId.toString()) ?? null) : null;
  }
  let transfer = opts.transfer;
  if (transfer === undefined && send.hash) {
    transfer = await BeryvaTransfer.findOne({ userId: send.userId, sendId: send._id, direction: "out" }).select("_id").lean();
  }
  const sameCoin = net.feeSymbol === meta.symbol;
  const feeAsset = net.feeSymbol as WalletAssetKey;
  const s = send.swap;
  return {
    sendId: send._id.toString(),
    kind: send.kind ?? "transfer",
    swap: s
      ? {
          from: s.from,
          to: s.to,
          amountIn: s.amountIn,
          amountInFormatted: fmtAsset(s.from, s.amountIn, 18),
          quotedOut: s.quotedOut,
          quotedOutFormatted: fmtAsset(s.to, s.quotedOut, 6),
          minOut: s.minOut,
          minOutFormatted: fmtAsset(s.to, s.minOut, 6),
          actualOutFormatted: s.actualOut ? fmtAsset(s.to, s.actualOut, 6) : null,
          slippageBps: s.slippageBps,
          priceImpactBps: s.priceImpactBps,
        }
      : null,
    call: send.call ? { to: send.call.to, data: send.call.data, value: send.call.value } : null,
    recipientName: send.recipient.name ? `${send.recipient.name}.beryl` : null,
    p2p: send.p2p ? { chain: send.p2p.chain, action: send.p2p.action, intent: send.p2p.intent, orderId: send.p2p.orderId.toString() } : null,
    creator: send.creator
      ? {
          chain: send.creator.chain,
          action: send.creator.action,
          intent: send.creator.intent,
          paymentId: send.creator.paymentId?.toString() ?? null,
          paidPostId: send.creator.paidPostId?.toString() ?? null,
        }
      : null,
    names: send.names
      ? {
          action: send.names.action,
          name: send.names.name,
          owner: send.names.owner,
          newOwner: send.names.newOwner ?? null,
          records: send.names.records ? { evm: send.names.records.evm ?? null, sol: send.names.records.sol ?? null, btc: send.names.records.btc ?? null, avatar: send.names.records.avatar ?? null } : null,
          withPrimary: Boolean(send.names.withPrimary),
        }
      : null,
    status: send.status,
    source: send.source,
    linkedWalletId: send.linkedWalletId ? send.linkedWalletId.toString() : null,
    asset: send.asset,
    symbol: meta.symbol,
    assetName: meta.name,
    network: net.name,
    networkKey: send.network,
    from: send.fromAddress,
    to: send.toAddress,
    recipient,
    amount: send.amount,
    amountFormatted: fmtAsset(send.asset, send.amount),
    fee: {
      estimated: send.fee.estimated,
      max: send.fee.max,
      estimatedFormatted: fmtAsset(feeAsset, send.fee.estimated, 9),
      maxFormatted: fmtAsset(feeAsset, send.fee.max, 9),
      symbol: net.feeSymbol,
      speed: send.fee.speed ?? null,
      rate: send.fee.rate ?? null,
    },
    totalFormatted: sameCoin ? fmtAsset(send.asset, BigInt(send.amount) + BigInt(send.fee.max), 9) : null,
    estimatedTime: estimatedTime(send.asset, send.fee.speed ?? null),
    firstToAddress: send.firstToAddress,
    hash: send.hash ?? null,
    explorerUrl: send.hash ? net.explorerTxUrl(send.hash) : null,
    explorerName: net.explorerName,
    confirmations: send.confirmations,
    failure: failureText(send.failureReason),
    chat: send.chat ? { chatId: send.chat.chatId?.toString() ?? null, groupId: send.chat.groupId?.toString() ?? null } : null,
    transferId: transfer ? transfer._id.toString() : null,
    naira: send.naira ? { opId: send.naira.opId.toString(), role: send.naira.role } : null,
    expiresAt: send.expiresAt.toISOString(),
    createdAt: send.createdAt.toISOString(),
    broadcastAt: send.broadcastAt ? send.broadcastAt.toISOString() : null,
  };
}
