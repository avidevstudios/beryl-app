import { Types } from "mongoose";
import type { Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { WalletAuditLog, type WalletAuditAction } from "@/models/beryva/WalletAuditLog";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { formatAmount } from "@/lib/beryva/units";
import { walletAsset } from "@/lib/beryva/networks";
import { fullName } from "@/lib/beryva/names/rules";
import { oid } from "@/server/beryva/lock/lock.service";
import { sendChains } from "@/server/beryva/send/chains";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/** Phase I-6: what a swap step is, for the audit log ("swap 0.01 ETH for at least 25.1 USDC"). */
export function swapAuditText(send: Pick<IBeryvaSend, "kind" | "swap" | "amount"> & Partial<Pick<IBeryvaSend, "names">>): string | null {
  const fmt = (asset: "ETH" | "USDC", amount: string) => `${formatAmount(BigInt(amount), walletAsset(asset)!.decimals, 9)} ${asset}`;
  if (send.kind === "approve") return `allow BitKorra Swap to use ${fmt("USDC", send.amount)}`;
  if (send.kind === "swap" && send.swap) return `swap ${fmt(send.swap.from, send.swap.amountIn)} for at least ${fmt(send.swap.to, send.swap.minOut)}`;
  return null;
}

/** Phase W-1: what a Beryl Names step is, for the audit log ("names register ada.beryl"). */
export function nameAuditText(send: Partial<Pick<IBeryvaSend, "kind" | "names" | "creator" | "p2p">>): string | null {
  // Phase W-2: a creator step ("creator tip on solana", "creator approve on sepolia").
  if (send.kind === "p2p" && send.p2p) return `p2p ${send.p2p.action} on ${send.p2p.chain} order ${send.p2p.orderId}`;
  if (send.kind === "creator" && send.creator) return `creator ${send.creator.action} on ${send.creator.chain}${send.creator.paymentId ? ` payment ${send.creator.paymentId}` : ""}${send.creator.paidPostId ? ` paid post ${send.creator.paidPostId}` : ""}`;
  if (send.kind !== "name" || !send.names) return null;
  return `names ${send.names.action} ${fullName(send.names.name)}${send.names.newOwner ? ` to ${send.names.newOwner}` : ""}`;
}

/**
 * Phase I-5: the audit log entry of a send step, and handing a signed transaction to its network.
 * Phase I-6: a swap step is logged as the matching swap_* action, with the swap in `detail`.
 */
export async function auditSend(p: {
  userId: Types.ObjectId | string;
  action: WalletAuditAction;
  context: BeryvaRequestContext;
  send: Pick<IBeryvaSend, "_id" | "asset" | "amount" | "toAddress" | "fromAddress"> & Partial<Pick<IBeryvaSend, "kind" | "swap" | "names" | "creator" | "p2p">> & { hash?: string | null };
  detail?: string;
}): Promise<void> {
  await connectToDatabase();
  const swapText = swapAuditText({ kind: p.send.kind, swap: p.send.swap, amount: p.send.amount });
  const action = swapText && p.action.startsWith("send_") ? (p.action.replace("send_", "swap_") as WalletAuditAction) : p.action;
  const kindText = swapText ?? nameAuditText(p.send);
  const detail = kindText ? [kindText, p.detail].filter(Boolean).join("; ") : p.detail;
  await WalletAuditLog.create({
    userId: oid(typeof p.userId === "string" ? p.userId : p.userId.toString()),
    action,
    address: p.send.fromAddress.toLowerCase(),
    sendId: p.send._id,
    asset: p.send.asset,
    amount: p.send.amount,
    toAddress: p.send.toAddress,
    hash: p.send.hash ?? undefined,
    detail: detail?.slice(0, 120),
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

