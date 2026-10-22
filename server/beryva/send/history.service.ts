import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaTransfer, type IBeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { checkGrant, fail, getWallet, oid, type KeyActor, type LockFailure } from "@/server/beryva/lock/lock.service";
import { sendLimited } from "@/server/beryva/send/rate";
import { refreshSend, refreshUserSends } from "@/server/beryva/send/tracker";
import { scanWallet, type ScanNetwork } from "@/server/beryva/send/scan";
import { evmIndexer } from "@/server/beryva/indexer/alchemy";
import { isBlockedEitherWay } from "@/server/beryva/send/recipients";
import { failureText, fmtAsset, personViews, type PersonView } from "@/server/beryva/send/views";
import { decodeCursor, encodeCursor } from "@/server/lib/cursor-pagination";
import { WALLET_NETWORKS, walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";

/**
 * Phase I-5: one history for all four assets, in and out, newest first,
 * with filters by asset and direction; and the receipt of one transfer.
 * Unlocked sessions only (it's the Wallet area). Opening it checks the
 * person's moving sends and reads the networks for new transfers
 * (server/beryva/send/scan.ts); a network that doesn't answer is named,
 * and everything already known is still listed.
 */
export interface TransferView {
  transferId: string;
  asset: WalletAssetKey;
  symbol: string;
  assetName: string;
  network: string;
  direction: "in" | "out";
  amount: string;
  amountFormatted: string;
  fee: string | null;
  feeFormatted: string | null;
  feeSymbol: string;
  from: string;
  to: string;
  /** The Beryl person on the other side, when known (never across a block). */
  counterparty: PersonView | null;
  status: "pending" | "confirmed" | "failed";
  confirmations: number;
  failure: string | null;
  hash: string;
  explorerUrl: string;
  explorerName: string;
  at: string;
  sendId: string | null;
  source: "beryva" | "linked" | "chain";
  /** Phase I-6: a Beryva Swap side or its approval, with both amounts of the swap. */
  kind: "transfer" | "swap" | "approve";
  swap: { from: string; to: string; amountInFormatted: string; amountOutFormatted: string; final: boolean } | null;
}

export type HistoryFilter = { asset?: WalletAssetKey; direction?: "in" | "out"; cursor?: string; limit?: number };

const MAX_LIMIT = 50;

async function toViews(viewer: Types.ObjectId, rows: IBeryvaTransfer[]): Promise<TransferView[]> {
  const ids = Array.from(new Set(rows.map((r) => r.counterpartyUserId?.toString()).filter((x): x is string => Boolean(x)))).map((id) => new Types.ObjectId(id));
  const people = await personViews(ids);
  const blocked = new Set<string>();
  for (const id of ids) if (await isBlockedEitherWay(viewer, id)) blocked.add(id.toString());
  return rows.map((r) => {
    const meta = walletAsset(r.asset)!;
    const net = WALLET_NETWORKS[r.network];
    const cp = r.counterpartyUserId ? r.counterpartyUserId.toString() : null;
    return {
      transferId: r._id.toString(),
      asset: r.asset,
      symbol: meta.symbol,
      assetName: meta.name,
      network: net.name,
      direction: r.direction,
      amount: r.amount,
      amountFormatted: fmtAsset(r.asset, r.amount),
      fee: r.fee ?? null,
      feeFormatted: r.fee ? fmtAsset(net.feeSymbol as WalletAssetKey, r.fee, 9) : null,
      feeSymbol: net.feeSymbol,
      from: r.fromAddress,
      to: r.toAddress,
      counterparty: cp && !blocked.has(cp) ? (people.get(cp) ?? null) : null,
      status: r.status,
      confirmations: r.confirmations,
      failure: failureText(r.failureReason),
      hash: r.hash,
      explorerUrl: net.explorerTxUrl(r.hash),
      explorerName: net.explorerName,
      at: r.at.toISOString(),
      sendId: r.sendId ? r.sendId.toString() : null,
      source: r.source,
      kind: r.kind ?? "transfer",
      swap:
        r.swap && (r.swap.from === "ETH" || r.swap.from === "USDC") && (r.swap.to === "ETH" || r.swap.to === "USDC")
          ? {
              from: r.swap.from,
              to: r.swap.to,
              amountInFormatted: fmtAsset(r.swap.from, r.swap.amountIn, 8),
              amountOutFormatted: fmtAsset(r.swap.to, r.swap.amountOut, 6),
              final: r.swap.final,
            }
          : null,
    };
  });
}

async function unlocked(actor: KeyActor): Promise<LockFailure | null> {
  const wallet = await getWallet(actor.userId);
  if (wallet && !(await checkGrant(actor.userId, actor.sessionId))) return fail("locked");
  return null;
}

export async function listHistory(
  actor: KeyActor,
  filter: HistoryFilter
): Promise<{ ok: true; items: TransferView[]; nextCursor: string | null; unavailable: ScanNetwork[]; indexed: boolean } | LockFailure> {
  const denied = await sendLimited("history", actor.userId);
  if (denied) return denied;
  const locked = await unlocked(actor);
  if (locked) return locked;
  await connectToDatabase();
  const me = oid(actor.userId);

  let unavailable: ScanNetwork[] = [];
  // Only the first page reads the networks; later pages just page through what's known.
  if (!filter.cursor) {
    await refreshUserSends(me);
    if (await getWallet(actor.userId)) unavailable = (await scanWallet(me)).unavailable;
  }

  const limit = Math.min(Math.max(filter.limit ?? 20, 1), MAX_LIMIT);
  const query: FilterQuery<IBeryvaTransfer> = { userId: me };
  if (filter.asset) query.asset = filter.asset;
  if (filter.direction) query.direction = filter.direction;
  // Phase I-6: unfiltered, a swap is one line (its "out" side names both coins).
  if (!filter.asset && !filter.direction) query.$nor = [{ kind: "swap", direction: "in" }];
  const cursor = filter.cursor ? decodeCursor(filter.cursor) : null;
  if (cursor) query.$or = [{ at: { $lt: cursor.createdAt } }, { at: cursor.createdAt, _id: { $lt: cursor.id } }];
  const rows = await BeryvaTransfer.find(query)
    .sort({ at: -1, _id: -1 })
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    ok: true,
    items: await toViews(me, page),
    nextCursor: rows.length > limit && last ? encodeCursor(last.at, last._id) : null,
    unavailable,
    // Phase I-6: with the indexer, ETH from outside Beryl is listed too.
    indexed: evmIndexer() !== null,
  };
}

export async function getTransfer(actor: KeyActor, transferId: string): Promise<{ ok: true; transfer: TransferView } | LockFailure | { ok: false; reason: "not_found" }> {
  const denied = await sendLimited("receipt", actor.userId);
  if (denied) return denied;
  const locked = await unlocked(actor);
  if (locked) return locked;
  if (!Types.ObjectId.isValid(transferId)) return { ok: false, reason: "not_found" };
  await connectToDatabase();
  const me = oid(actor.userId);
  let row = await BeryvaTransfer.findOne({ _id: oid(transferId), userId: me });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.sendId && (row.status === "pending" || row.confirmations < 6)) {
    const send = await BeryvaSend.findById(row.sendId);
    if (send) {
      await refreshSend(send);
      row = (await BeryvaTransfer.findById(row._id)) ?? row;
    }
  }
  const [view] = await toViews(me, [row]);
  return { ok: true, transfer: view! };
}

/** The latest few, for the wallet screen. */
export async function latestTransfers(actor: KeyActor, limit = 5): Promise<TransferView[]> {
  await connectToDatabase();
  const me = oid(actor.userId);
  const rows = await BeryvaTransfer.find({ userId: me, $nor: [{ kind: "swap", direction: "in" }] })
    .sort({ at: -1, _id: -1 })
    .limit(limit);
  return toViews(me, rows);
}
