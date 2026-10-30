import { decodeFunctionData, erc20Abi, type Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { BroadcastRejectedError, sendChains } from "@/server/beryva/send/chains";
import { auditSend, broadcastRaw } from "@/server/beryva/send/broadcast";
import { notifyPayment } from "@/server/beryva/send/notify";
import { publishPaymentUpdate } from "@/server/beryva/send/chat-payments";
import { walletAsset } from "@/lib/beryva/networks";
import { DROPPED_AFTER_MINUTES, STATUS_CHECK_SECONDS } from "@/lib/beryva/send-config";
import { swapOutFromLogs } from "@/lib/beryva/tx/swap";
import type { Types } from "mongoose";

/**
 * Phase I-5: where a send stands on its network. There's no background
 * job (like calls, the checks are lazy): a send is checked when someone
 * involved looks at it (the status screen, the receipt, history, the
 * wallet, a payment bubble), at most once every STATUS_CHECK_SECONDS,
 * claimed with an atomic update so two viewers don't check at once.
 *
 * - pending: the network has it, or it was handed over and isn't in a
 *   block yet. If the network doesn't know it, the kept signed transaction
 *   is handed over again, until it's dropped (or, on Solana, its
 *   blockhash expired).
 * - confirmed: in a block and it succeeded, with the confirmation count,
 *   which keeps updating up to CONFIRMATION_CAP.
 * - failed: refused, reverted, expired or dropped, with the reason.
 *
 * Status changes update both sides' history rows, notify (once), tell the
 * chat's bubbles and go to the audit log.
 */
export const CONFIRMATION_CAP: Record<IBeryvaSend["network"], number> = { sepolia: 12, "solana-devnet": 32, "bitcoin-signet": 6 };

interface Outcome {
  status: "pending" | "confirmed" | "failed";
  confirmations: number;
  blockNumber?: number | null;
  failureReason?: string | null;
  /** The fee actually paid, when the network says. */
  fee?: bigint | null;
  /** Phase I-6: what the pool paid out to a confirmed swap (its Swap event). */
  swapOut?: bigint | null;
}

const SYSTEM_CONTEXT = { device: "BitKorra server (status check)" };

function ageMinutes(send: IBeryvaSend): number {
  return (Date.now() - (send.broadcastAt ?? send.createdAt).getTime()) / 60_000;
}

async function handOverAgain(send: IBeryvaSend): Promise<Outcome | null> {
  if (!send.signed) return null;
  try {
    await broadcastRaw(send.network, send.signed);
    return null;
  } catch (err) {
    if (err instanceof BroadcastRejectedError) return { status: "failed", confirmations: 0, failureReason: err.reason };
    return null;
  }
}

/** A linked wallet's transaction must be the one reviewed: same sender, recipient and amount. */
function matchesReview(send: IBeryvaSend, tx: { from: string; to: string | null; value: bigint; input: Hex }): boolean {
  if (tx.from.toLowerCase() !== send.fromAddress.toLowerCase() || !tx.to) return false;
  // Phase I-6: a swap step must be exactly the call Beryl gave the wallet.
  if (send.kind === "swap" || send.kind === "approve") {
    const call = send.call;
    return Boolean(call) && tx.to.toLowerCase() === call!.to.toLowerCase() && tx.value.toString() === call!.value && tx.input.toLowerCase() === call!.data.toLowerCase();
  }
  if (send.asset === "ETH") return tx.to.toLowerCase() === send.toAddress.toLowerCase() && tx.value.toString() === send.amount;
  if (tx.to.toLowerCase() !== walletAsset("USDC")!.tokenAddress!.toLowerCase() || tx.value !== 0n) return false;
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.input });
    const [to, amount] = call.args as [string, bigint];
    return call.functionName === "transfer" && to.toLowerCase() === send.toAddress.toLowerCase() && amount.toString() === send.amount;
  } catch {
    return false;
  }
}

async function checkEvm(send: IBeryvaSend): Promise<Outcome> {
  const evm = sendChains().evm;
  const hash = send.hash!;
  const receipt = await evm.receipt(hash);
  if (send.source === "linked") {
    const tx = await evm.transaction(hash);
    if (tx && !matchesReview(send, tx)) return { status: "failed", confirmations: 0, failureReason: "mismatch" };
    if (!tx && !receipt) {
      return ageMinutes(send) > DROPPED_AFTER_MINUTES.evm ? { status: "failed", confirmations: 0, failureReason: "not_found" } : { status: "pending", confirmations: 0 };
    }
  }
  if (receipt) {
    const tip = await evm.blockNumber();
    const confirmations = Math.max(1, Number(tip - receipt.blockNumber + 1n));
    return {
      status: receipt.success ? "confirmed" : "failed",
      confirmations: receipt.success ? confirmations : 0,
      blockNumber: Number(receipt.blockNumber),
      failureReason: receipt.success ? null : send.kind === "swap" ? "swap_reverted" : "reverted",
      fee: receipt.gasUsed * receipt.effectiveGasPrice,
      swapOut: receipt.success && send.kind === "swap" ? swapOutFromLogs(receipt.logs ?? []) : null,
    };
  }
  if (send.source === "beryva" && !(await evm.transaction(hash))) {
    if (ageMinutes(send) > DROPPED_AFTER_MINUTES.evm) return { status: "failed", confirmations: 0, failureReason: "dropped" };
    const again = await handOverAgain(send);
    if (again) return again;
  }
  return { status: "pending", confirmations: 0 };
}

async function checkSol(send: IBeryvaSend): Promise<Outcome> {
  const sol = sendChains().sol;
  const status = await sol.status(send.hash!);
  if (status) {
    if (status.failed) return { status: "failed", confirmations: 0, failureReason: "reverted" };
    if (status.level === "processed") return { status: "pending", confirmations: 0 };
    // Only "finalized" means final; some RPC versions report no count before that.
    return { status: "confirmed", confirmations: status.level === "finalized" ? CONFIRMATION_CAP["solana-devnet"] : Math.max(1, status.confirmations ?? 1) };
  }
  const lastValid = send.unsigned?.lastValidBlockHeight ? BigInt(send.unsigned.lastValidBlockHeight) : null;
  if (lastValid !== null && (await sol.blockHeight()) > lastValid) return { status: "failed", confirmations: 0, failureReason: "expired" };
  if (lastValid === null && ageMinutes(send) > DROPPED_AFTER_MINUTES.sol) return { status: "failed", confirmations: 0, failureReason: "expired" };
  return (await handOverAgain(send)) ?? { status: "pending", confirmations: 0 };
}

async function checkBtc(send: IBeryvaSend): Promise<Outcome> {
  const btc = sendChains().btc;
  const tx = await btc.tx(send.hash!);
  if (tx) {
    if (!tx.status.confirmed || tx.status.block_height === undefined) return { status: "pending", confirmations: 0 };
    const tip = await btc.tipHeight();
    return { status: "confirmed", confirmations: Math.max(1, tip - tx.status.block_height + 1), blockNumber: tx.status.block_height, fee: tx.fee !== undefined ? BigInt(tx.fee) : null };
  }
  if (ageMinutes(send) > DROPPED_AFTER_MINUTES.btc) return { status: "failed", confirmations: 0, failureReason: "dropped" };
  return (await handOverAgain(send)) ?? { status: "pending", confirmations: 0 };
}

function needsCheck(send: IBeryvaSend): boolean {
  if (!send.hash) return false;
  if (send.status === "pending" || send.status === "broadcasting") return true;
  return send.status === "confirmed" && send.confirmations < CONFIRMATION_CAP[send.network];
}

export async function refreshSend(send: IBeryvaSend, opts: { force?: boolean } = {}): Promise<IBeryvaSend> {
  if (!needsCheck(send)) return send;
  await connectToDatabase();
  const now = Date.now();
  const due = new Date(now - (opts.force ? 0 : STATUS_CHECK_SECONDS * 1000));
  const claimed = await BeryvaSend.findOneAndUpdate(
    { _id: send._id, status: send.status, $or: [{ lastCheckedAt: null }, { lastCheckedAt: { $lte: due } }] },
    { $set: { lastCheckedAt: new Date(now) } },
    { new: true }
  ).select("+signed");
  if (!claimed) return (await BeryvaSend.findById(send._id)) ?? send;

  let outcome: Outcome;
  try {
    outcome = claimed.network === "sepolia" ? await checkEvm(claimed) : claimed.network === "solana-devnet" ? await checkSol(claimed) : await checkBtc(claimed);
  } catch (err) {
    if (err instanceof ChainUnavailableError) return claimed;
    throw err;
  }
  return applyOutcome(claimed, outcome);
}

async function applyOutcome(send: IBeryvaSend, outcome: Outcome): Promise<IBeryvaSend> {
  const confirmations = Math.min(outcome.confirmations, CONFIRMATION_CAP[send.network]);
  const statusChanged = outcome.status !== send.status && !(send.status === "broadcasting" && outcome.status === "pending");
  if (!statusChanged && confirmations === send.confirmations && send.status !== "broadcasting") return send;

  const set: Record<string, unknown> = { status: outcome.status === "pending" ? "pending" : outcome.status, confirmations };
  if (outcome.blockNumber !== undefined) set.blockNumber = outcome.blockNumber;
  if (outcome.status === "failed") set.failureReason = outcome.failureReason ?? "rejected";
  if (outcome.status === "confirmed" && send.status !== "confirmed") set.confirmedAt = new Date();
  // A status moves on once: whoever applies the change does its side effects.
  const updated = await BeryvaSend.findOneAndUpdate({ _id: send._id, status: send.status }, { $set: set }, { new: true });
  if (!updated) return (await BeryvaSend.findById(send._id)) ?? send;

  const rowSet: Record<string, unknown> = { status: outcome.status, confirmations };
  if (outcome.status === "failed") rowSet.failureReason = updated.failureReason;
  await BeryvaTransfer.updateMany({ sendId: updated._id }, { $set: rowSet });
  // Phase I-6: the swap's real payout replaces the quote, on the swap and both history rows.
  if (updated.kind === "swap" && outcome.swapOut != null && !updated.swap?.actualOut) {
    const out = outcome.swapOut.toString();
    await BeryvaSend.updateOne({ _id: updated._id }, { $set: { "swap.actualOut": out } });
    if (updated.swap) updated.swap.actualOut = out;
    await BeryvaTransfer.updateMany({ sendId: updated._id, kind: "swap" }, { $set: { "swap.amountOut": out, "swap.final": true } });
    await BeryvaTransfer.updateOne({ sendId: updated._id, kind: "swap", direction: "in" }, { $set: { amount: out } });
  }
  if (outcome.fee !== undefined && outcome.fee !== null) {
    await BeryvaTransfer.updateMany({ sendId: updated._id, direction: "out" }, { $set: { fee: outcome.fee.toString() } });
  }

  if (statusChanged && outcome.status === "confirmed") {
    await auditSend({ userId: updated.userId, action: "send_confirmed", context: SYSTEM_CONTEXT, send: updated, detail: `${confirmations} confirmations` });
    await notifyPayment(updated, "confirmed");
  } else if (statusChanged && outcome.status === "failed") {
    await auditSend({ userId: updated.userId, action: "send_failed", context: SYSTEM_CONTEXT, send: updated, detail: updated.failureReason ?? undefined });
    await notifyPayment(updated, "failed");
  }
  // Phase I-7: the on-chain leg of a naira buy or sell settles its operation.
  if (statusChanged && updated.naira && (outcome.status === "confirmed" || outcome.status === "failed")) {
    const { onTradeSendOutcome } = await import("@/server/beryva/naira/trade.service");
    await onTradeSendOutcome(updated);
  }
  // Phase I-8: a P2P escrow step moves its order on from the escrow's own events.
  if (statusChanged && updated.p2p && (outcome.status === "confirmed" || outcome.status === "failed")) {
    const { onP2pSendOutcome } = await import("@/server/beryva/p2p/orders.service");
    await onP2pSendOutcome(updated).catch((err) => console.error("[p2p] settling a step failed", err));
  }
  // Phase W-2: a tip, purchase or paid-post step settles from the program's own event.
  if (statusChanged && updated.creator && (outcome.status === "confirmed" || outcome.status === "failed")) {
    const { onPaymentSendOutcome } = await import("@/server/beryva/creator/payments.service");
    const { onPaidPostSendOutcome } = await import("@/server/beryva/creator/paid-posts.service");
    await (updated.creator.paymentId ? onPaymentSendOutcome(updated) : onPaidPostSendOutcome(updated)).catch((err) => console.error("[creator] settling a step failed", err));
  }
  await publishPaymentUpdate(updated);
  return updated;
}

/** Checks this person's sends that are still moving (a few at a time). Never throws. */
export async function refreshUserSends(userId: Types.ObjectId, limit = 10): Promise<void> {
  try {
    await connectToDatabase();
    const sends = await BeryvaSend.find({
      userId,
      hash: { $ne: null },
      $or: [{ status: { $in: ["pending", "broadcasting"] } }, { status: "confirmed", confirmations: { $lt: 6 } }],
    })
      .sort({ broadcastAt: -1 })
      .limit(limit);
    await Promise.all(sends.map((s) => refreshSend(s).catch(() => s)));
    // Sends that pay this person, made by someone else in Beryl.
    const incoming = await BeryvaTransfer.find({ userId, direction: "in", status: "pending", sendId: { $ne: null } }).select("sendId").limit(limit).lean();
    if (incoming.length > 0) {
      const theirs = await BeryvaSend.find({ _id: { $in: incoming.map((r) => r.sendId!) } });
      await Promise.all(theirs.map((s) => refreshSend(s).catch(() => s)));
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[beryva] couldn't check pending sends.", err instanceof Error ? err.message : err);
  }
}
