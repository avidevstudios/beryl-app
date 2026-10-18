import { Types } from "mongoose";
import type { Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { WalletAuditLog, type WalletAuditAction } from "@/models/beryva/WalletAuditLog";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { oid } from "@/server/beryva/lock/lock.service";
import { sendChains } from "@/server/beryva/send/chains";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/** Phase I-5: the audit log entry of a send step, and handing a signed transaction to its network. */
export async function auditSend(p: {
  userId: Types.ObjectId | string;
  action: WalletAuditAction;
  context: BeryvaRequestContext;
  send: Pick<IBeryvaSend, "_id" | "asset" | "amount" | "toAddress" | "fromAddress"> & { hash?: string | null };
  detail?: string;
}): Promise<void> {
  await connectToDatabase();
  await WalletAuditLog.create({
    userId: oid(typeof p.userId === "string" ? p.userId : p.userId.toString()),
    action: p.action,
    address: p.send.fromAddress.toLowerCase(),
    sendId: p.send._id,
    asset: p.send.asset,
    amount: p.send.amount,
    toAddress: p.send.toAddress,
    hash: p.send.hash ?? undefined,
    detail: p.detail?.slice(0, 120),
    sessionId: p.context.sessionId && Types.ObjectId.isValid(p.context.sessionId) ? new Types.ObjectId(p.context.sessionId) : undefined,
    device: p.context.device,
    ip: p.context.ip,
    at: new Date(),
  });
}

/** Hands a signed transaction to its network. Throws BroadcastRejectedError or a ChainUnavailableError. */
export async function broadcastRaw(network: IBeryvaSend["network"], raw: string): Promise<void> {
  const chains = sendChains();
  if (network === "sepolia") await chains.evm.broadcast(raw as Hex);
  else if (network === "solana-devnet") await chains.sol.broadcast(raw);
  else await chains.btc.broadcast(raw);
}

