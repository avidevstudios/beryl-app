import { Types } from "mongoose";
import { sha256 } from "@noble/hashes/sha2";
import { connectToDatabase } from "@/lib/mongodb";
import { NairaOperation, type INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { toHex, utf8 } from "@/lib/beryva/keys/bytes";
import { auditNaira, oid } from "@/server/beryva/naira/common";
import type { KeyActor } from "@/server/beryva/lock/lock.service";

/**
 * Phase I-7: the Beryva lock confirms every naira movement, the same way
 * it confirms a crypto send (docs/beryva-key-design.md 4.4). A reviewed
 * operation gets an `intentHash`: a hash of exactly what moves (kind,
 * amount, fee, who or which bank account, the quote). The PIN's lock
 * proof or the passkey's challenge covers that hash, and leaves a one-time
 * approval for this session (BeryvaApproval). Confirming uses it up in an
 * atomic update, so a stolen Beryl session (no lock) can't move naira, and
 * an approval for one operation can't confirm another.
 *
 * The lock routes find the operation through `approvableIntent` in
 * send.service.ts, which asks here when the id isn't a crypto send.
 */
export const NAIRA_LOCK_KINDS: INairaOperation["kind"][] = ["transfer", "payout", "buy"];

export function nairaIntentHash(op: Pick<INairaOperation, "_id" | "userId" | "kind" | "amount" | "fee" | "counterpartyUserId" | "bank" | "trade">): string {
  const parts = [
    "beryva-naira-v1",
    op._id.toString(),
    op.userId.toString(),
    op.kind,
    String(op.amount),
    String(op.fee),
    op.counterpartyUserId?.toString() ?? "",
    op.bank ? `${op.bank.bankCode}:${op.bank.accountNumber}:${op.bank.accountName}` : "",
    op.trade ? `${op.trade.side}:${op.trade.asset}:${op.trade.rate}:${op.trade.cryptoAmount}:${op.trade.quoteId}:${op.trade.quoteExpiresAt.toISOString()}:${op.trade.toAddress}` : "",
  ];
  return `0x${toHex(sha256(utf8(parts.join("|"))))}`;
}

/** A reviewed naira operation this user may approve now, with what the lock must cover. */
export async function nairaApprovableIntent(userId: string, opId: string): Promise<{ sendId: Types.ObjectId; intentHash: string } | null> {
  if (!Types.ObjectId.isValid(opId)) return null;
  await connectToDatabase();
  const op = await NairaOperation.findOne({ _id: oid(opId), userId: oid(userId), status: "draft", kind: { $in: NAIRA_LOCK_KINDS } }).lean();
  if (!op || !op.intentHash || !op.expiresAt || op.expiresAt.getTime() <= Date.now()) return null;
  return { sendId: op._id, intentHash: op.intentHash };
}

/** The lock check passed for a naira operation: the audit log entry (the approval row is made by the caller). */
export async function auditNairaApproval(actor: KeyActor, opId: Types.ObjectId, method: string): Promise<boolean> {
  await connectToDatabase();
  const op = await NairaOperation.findOne({ _id: opId, userId: oid(actor.userId) }).select("kind amount").lean();
  if (!op) return false;
  await auditNaira({ userId: actor.userId, action: "naira_approved", context: actor.context, opId, amount: op.amount, detail: `${op.kind} confirmed with ${method}` });
  return true;
}

/** Uses up the one approval for this operation's exact intent, from this session. */
export async function consumeNairaApproval(actor: KeyActor, op: Pick<INairaOperation, "_id" | "intentHash">): Promise<boolean> {
  if (!op.intentHash) return false;
  const now = new Date();
  const approval = await BeryvaApproval.findOneAndUpdate(
    { userId: oid(actor.userId), sessionId: oid(actor.sessionId), sendId: op._id, intentHash: op.intentHash, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { new: true }
  );
  return Boolean(approval);
}
