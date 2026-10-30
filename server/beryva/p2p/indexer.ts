import { connectToDatabase } from "@/lib/mongodb";
import { P2pIndexCursor, P2pOrder } from "@/models/beryva/p2p/P2pOrder";
import { p2pChain } from "@/server/beryva/p2p/chain";
import type { EvmLog } from "@/server/beryva/creator/chain";
import { applyEvent, normalEvm, normalSol } from "@/server/beryva/p2p/orders.service";
import { escrowEventsFromLogs } from "@/lib/beryva/p2p/solana";
import { decodeEscrowLog } from "@/lib/beryva/p2p/evm";
import { SEPOLIA_ESCROW, type P2pChain } from "@/lib/beryva/p2p/config";
import { INDEX_MIN_SECONDS } from "@/lib/beryva/creator/config";

/**
 * Phase I-8: the escrow's events, read from both chains with the gap-free
 * index fixed in W-2 (server/beryva/creator/indexer.ts): Solana pages back to
 * the cursor and reads the oldest first, at most SOL_TX_PER_RUN per run;
 * Sepolia reads the largest log range the provider accepts (Alchemy's free
 * plan: 10 blocks), several at a time. The cursor only moves past what was
 * applied. Each event is applied to its order (by escrow), so a step taken in
 * a wallet without telling Beryl still moves the order on.
 */
const SOL_PAGE = 100;
const SOL_MAX_PAGES = 10;
export const SOL_TX_PER_RUN = 40;
const CHUNKS = [2_000n, 500n, 10n];
export const EVM_CALLS_PER_RUN = 300;
const EVM_PARALLEL = 6;

async function claim(chain: P2pChain, force: boolean): Promise<boolean> {
  const cutoff = new Date(Date.now() - INDEX_MIN_SECONDS * 1000);
  try {
    return Boolean(
      await P2pIndexCursor.findOneAndUpdate(force ? { chain } : { chain, $or: [{ lastRunAt: null }, { lastRunAt: { $lte: cutoff } }] }, { $set: { lastRunAt: new Date() } }, { upsert: true, new: true })
    );
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) return false;
    throw err;
  }
}

async function indexSolana(): Promise<number> {
  const reader = p2pChain();
  const cursor = await P2pIndexCursor.findOne({ chain: "solana" }).lean();
  const until = cursor?.solanaSignature ?? null;
  const pending: { signature: string; failed: boolean }[] = [];
  let before: string | null = null;
  for (let page = 0; page < SOL_MAX_PAGES; page++) {
    const rows = await reader.sol.programSignatures(until, SOL_PAGE, before);
    pending.push(...rows);
    if (rows.length < SOL_PAGE) break;
    before = rows[rows.length - 1]!.signature;
  }
  let applied = 0;
  for (const s of pending.reverse().slice(0, SOL_TX_PER_RUN)) {
    if (!s.failed) {
      const tx = await reader.sol.transaction(s.signature);
      if (tx && !tx.failed) {
        for (const e of escrowEventsFromLogs(tx.logs)) {
          const o = await P2pOrder.findOne({ chain: "solana", escrowKey: e.escrow }).select("_id").lean();
          if (o && (await applyEvent(o._id, normalSol(e), s.signature, null))) applied++;
        }
      }
    }
    await P2pIndexCursor.updateOne({ chain: "solana" }, { $set: { solanaSignature: s.signature, lastError: null } });
  }
  return applied;
}

async function indexSepolia(): Promise<number> {
  const reader = p2pChain();
  const cursor = await P2pIndexCursor.findOne({ chain: "sepolia" }).lean();
  let from = cursor?.evmBlock ? BigInt(cursor.evmBlock) : SEPOLIA_ESCROW.deployBlock;
  const head = await reader.evm.blockNumber();
  if (from > head) return 0;
  let size = CHUNKS[0]!;
  let first: EvmLog[] | null = null;
  for (const s of CHUNKS) {
    size = s;
    try {
      first = await reader.evm.logs(from, from + s - 1n < head ? from + s - 1n : head);
      break;
    } catch (err) {
      if (s === CHUNKS[CHUNKS.length - 1]) throw err;
    }
  }
  const ranges: [bigint, bigint][] = [];
  for (let start = from; start <= head && ranges.length < EVM_CALLS_PER_RUN; start += size) ranges.push([start, start + size - 1n < head ? start + size - 1n : head]);
  const results: (EvmLog[] | null)[] = new Array(ranges.length).fill(null);
  results[0] = first;
  for (let i = 1; i < ranges.length; i += EVM_PARALLEL) {
    const got = await Promise.all(ranges.slice(i, i + EVM_PARALLEL).map(([a, b]) => reader.evm.logs(a, b).catch(() => null)));
    got.forEach((g, j) => (results[i + j] = g));
    if (got.some((g) => g === null)) break;
  }
  let applied = 0;
  for (const [i, logs] of results.entries()) {
    if (!logs) break;
    for (const log of logs) {
      const e = decodeEscrowLog(log);
      if (!e || !("key" in e)) continue;
      const n = normalEvm(e);
      const o = n ? await P2pOrder.findOne({ chain: "sepolia", escrowKey: { $regex: new RegExp(`^${e.key}$`, "i") } }).select("_id").lean() : null;
      if (o && n && (await applyEvent(o._id, n, log.txHash.toLowerCase(), null))) applied++;
    }
    from = ranges[i]![1] + 1n;
  }
  await P2pIndexCursor.updateOne({ chain: "sepolia" }, { $set: { evmBlock: from.toString(), lastError: null } });
  return applied;
}

/** Brings orders up to date with both chains. Never throws. */
export async function indexEscrowEvents(opts: { chains?: P2pChain[]; force?: boolean } = {}): Promise<{ solana: number | null; sepolia: number | null }> {
  await connectToDatabase();
  const out: { solana: number | null; sepolia: number | null } = { solana: null, sepolia: null };
  for (const chain of opts.chains ?? (["solana", "sepolia"] as P2pChain[])) {
    if (!(await claim(chain, Boolean(opts.force)))) continue;
    try {
      out[chain] = chain === "solana" ? await indexSolana() : await indexSepolia();
    } catch {
      await P2pIndexCursor.updateOne({ chain }, { $set: { lastError: `${chain === "solana" ? "Solana devnet" : "Sepolia"} didn't answer (it may be rate-limiting). The next run carries on from here.` } });
    }
  }
  return out;
}
