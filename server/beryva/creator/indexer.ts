import { getAddress } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { CreatorChainEvent, CreatorIndexCursor, type ICreatorChainEvent } from "@/models/beryva/creator/CreatorChainEvent";
import { PaidPost } from "@/models/beryva/creator/PaidPost";
import { creatorChain, type EvmLog } from "@/server/beryva/creator/chain";
import { sendChains } from "@/server/beryva/send/chains";
import { eventsFromLogs, type TipsEvent } from "@/lib/beryva/creator/solana";
import { decodeCreatorLog, type EvmCreatorEvent } from "@/lib/beryva/creator/evm";
import { DEVNET_USDC_MINT, INDEX_MIN_SECONDS, SEPOLIA_CREATOR_CONTRACTS, type CreatorChain } from "@/lib/beryva/creator/config";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase W-2: the creator programs' events, read on the server and stored
 * (CreatorChainEvent), for the creator dashboard and the admin views.
 *
 * - Solana devnet: Beryl Tips' signatures (newest first, down to the last
 *   one read), then each transaction's logs, decoded only where the
 *   program itself logged them.
 * - Sepolia: both contracts' logs through Alchemy's RPC, from the deploy
 *   block forward in chunks (smaller when the provider refuses a range).
 *
 * At most one run per chain every INDEX_MIN_SECONDS (claimed atomically),
 * triggered when someone opens the dashboard. Price and sales changes
 * also bring PaidPost in line with the chain.
 */
type Row = Omit<ICreatorChainEvent, "_id" | "createdAt" | keyof import("mongoose").Document>;

const usdcSepolia = () => getAddress(walletAsset("USDC")!.tokenAddress!);
const ZERO = "0x0000000000000000000000000000000000000000";

function solRow(e: TipsEvent, txHash: string, index: number, blockTime: number | null): Row {
  const at = new Date((blockTime ?? e.at) * 1000);
  const asset = (m: string | null) => (m === null ? "SOL" : m === DEVNET_USDC_MINT ? "USDC" : null);
  switch (e.name) {
    case "TipSent":
      return { chain: "solana", txHash, index, name: e.name, payer: e.tipper, creator: e.creator, asset: asset(e.mint), amount: e.amount.toString(), fee: e.fee.toString(), reference: e.reference, at } as Row;
    case "PostPurchased":
      return { chain: "solana", txHash, index, name: e.name, payer: e.buyer, creator: e.creator, asset: asset(e.mint), amount: e.price.toString(), fee: e.fee.toString(), reference: e.post, at } as Row;
    case "PostRegistered":
      return { chain: "solana", txHash, index, name: e.name, creator: e.creator, asset: e.asset, price: e.price.toString(), reference: e.post, open: true, at } as Row;
    case "PriceChanged":
      return { chain: "solana", txHash, index, name: e.name, price: e.newPrice.toString(), reference: e.post, at } as Row;
    case "SalesStatusChanged":
      return { chain: "solana", txHash, index, name: e.name, open: e.open, reference: e.post, at } as Row;
  }
}

function evmRow(e: EvmCreatorEvent, log: EvmLog, at: Date): Row {
  const asset = (token: string) => (token === ZERO ? "ETH" : token === usdcSepolia() ? "USDC" : null);
  const base = { chain: "sepolia" as const, txHash: log.txHash.toLowerCase(), index: log.logIndex, at };
  switch (e.name) {
    case "TipSent":
      return { ...base, name: e.name, payer: e.tipper, creator: e.creator, asset: asset(e.token), amount: e.amount.toString(), fee: e.fee.toString(), reference: e.ref.slice(2).toLowerCase() } as Row;
    case "PostPurchased":
      return { ...base, name: e.name, payer: e.buyer, creator: e.creator, asset: asset(e.token), amount: e.price.toString(), fee: e.fee.toString(), reference: e.key.toLowerCase() } as Row;
    case "PostRegistered":
      return { ...base, name: e.name, creator: e.creator, asset: e.currency === 0 ? "ETH" : "USDC", price: e.price.toString(), reference: e.key.toLowerCase(), open: true } as Row;
    case "PriceChanged":
      return { ...base, name: e.name, price: e.newPrice.toString(), reference: e.key.toLowerCase() } as Row;
    case "SalesStatusChanged":
      return { ...base, name: e.name, open: e.open, reference: e.key.toLowerCase() } as Row;
  }
}

async function store(rows: Row[]): Promise<number> {
  let added = 0;
  for (const r of rows) {
    const res = await CreatorChainEvent.updateOne({ chain: r.chain, txHash: r.txHash, index: r.index }, { $setOnInsert: r }, { upsert: true });
    if (res.upsertedCount) {
      added++;
      // Keep Beryl's paid-post record in step with the chain.
      if (r.name === "PriceChanged" && r.price) await PaidPost.updateOne({ chain: r.chain, onchainKey: r.reference }, { $set: { price: r.price } });
      if (r.name === "SalesStatusChanged" && typeof r.open === "boolean") await PaidPost.updateOne({ chain: r.chain, onchainKey: r.reference }, { $set: { open: r.open } });
      if (r.name === "PostRegistered") await PaidPost.updateOne({ chain: r.chain, onchainKey: r.reference, status: "registering" }, { $set: { status: "active", registerTx: r.txHash } });
    }
  }
  return added;
}

/** Claims this chain's run; false when another ran in the last INDEX_MIN_SECONDS. */
async function claim(chain: CreatorChain, force: boolean): Promise<boolean> {
  const cutoff = new Date(Date.now() - INDEX_MIN_SECONDS * 1000);
  try {
    const r = await CreatorIndexCursor.findOneAndUpdate(
      force ? { chain } : { chain, $or: [{ lastRunAt: null }, { lastRunAt: { $lte: cutoff } }] },
      { $set: { lastRunAt: new Date() } },
      { upsert: true, new: true }
    );
    return Boolean(r);
  } catch (err) {
    // A duplicate key here means another run created the cursor at the same moment.
    if ((err as { code?: number })?.code === 11000) return false;
    throw err;
  }
}

async function indexSolana(): Promise<number> {
  const reader = creatorChain();
  const cursor = await CreatorIndexCursor.findOne({ chain: "solana" }).lean();
  const sigs = await reader.sol.programSignatures(cursor?.solanaSignature ?? null, 100);
  if (sigs.length === 0) return 0;
  let added = 0;
  for (const s of [...sigs].reverse()) {
    if (s.failed) continue;
    const tx = await reader.sol.transaction(s.signature);
    if (!tx || tx.failed) continue;
    added += await store(eventsFromLogs(tx.logs).map((e, i) => solRow(e, s.signature, i, tx.blockTime)));
  }
  await CreatorIndexCursor.updateOne({ chain: "solana" }, { $set: { solanaSignature: sigs[0]!.signature, lastError: null } });
  return added;
}

const CHUNKS = [2_000n, 500n, 10n];
const MAX_CHUNKS_PER_RUN = 10;

async function indexSepolia(): Promise<number> {
  const reader = creatorChain();
  const cursor = await CreatorIndexCursor.findOne({ chain: "sepolia" }).lean();
  let from = cursor?.evmBlock ? BigInt(cursor.evmBlock) : SEPOLIA_CREATOR_CONTRACTS.deployBlock;
  const head = await reader.evm.blockNumber();
  let added = 0;
  let size = CHUNKS[0]!;
  const times = new Map<bigint, Date>();
  for (let n = 0; n < MAX_CHUNKS_PER_RUN && from <= head; n++) {
    const to = from + size - 1n < head ? from + size - 1n : head;
    let logs: EvmLog[];
    try {
      logs = await reader.evm.logs(from, to);
    } catch (err) {
      const smaller = CHUNKS.find((c) => c < size);
      if (!smaller) throw err;
      size = smaller;
      continue;
    }
    const rows: Row[] = [];
    for (const log of logs) {
      const e = decodeCreatorLog(log);
      if (!e) continue;
      if (!times.has(log.blockNumber)) times.set(log.blockNumber, await sendChains().evm.blockTime(log.blockNumber).catch(() => new Date()));
      rows.push(evmRow(e, log, times.get(log.blockNumber)!));
    }
    added += await store(rows);
    from = to + 1n;
    await CreatorIndexCursor.updateOne({ chain: "sepolia" }, { $set: { evmBlock: from.toString(), lastError: null } });
  }
  return added;
}

/** Brings the stored events up to date (both chains, or one). Never throws; a chain that doesn't answer is noted. */
export async function indexCreatorEvents(opts: { chains?: CreatorChain[]; force?: boolean } = {}): Promise<{ solana: number | null; sepolia: number | null }> {
  await connectToDatabase();
  const out: { solana: number | null; sepolia: number | null } = { solana: null, sepolia: null };
  for (const chain of opts.chains ?? (["solana", "sepolia"] as CreatorChain[])) {
    if (!(await claim(chain, Boolean(opts.force)))) continue;
    try {
      out[chain] = chain === "solana" ? await indexSolana() : await indexSepolia();
    } catch (err) {
      await CreatorIndexCursor.updateOne({ chain }, { $set: { lastError: err instanceof Error ? err.message.slice(0, 200) : "failed" } });
    }
  }
  return out;
}
