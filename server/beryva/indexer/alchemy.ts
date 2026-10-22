import { alchemySepoliaUrl } from "@/server/beryva/config";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase I-6: the Sepolia indexer (owner decision, 2026-10-22: Alchemy's
 * alchemy_getAssetTransfers). Plain RPC can't list ETH sent to an address;
 * an indexer can. With ALCHEMY_API_KEY set, ETH (plain and internal
 * transfers, such as the ETH a swap pays out) and USDC sent to or from a
 * Beryva wallet show in its history, and arrivals are notified.
 *
 * Server-only. Amounts come from the exact hex in `rawContract.value`,
 * never from Alchemy's rounded `value` number. Other tokens are ignored.
 * Several transfers of one asset in one transaction (one direction) are
 * added up, since history keeps one row per transaction, asset and
 * direction.
 */
export interface IndexedTransfer {
  hash: string;
  from: string;
  to: string;
  asset: "ETH" | "USDC";
  amount: bigint;
  blockNumber: bigint;
  at: Date | null;
}

export interface IndexedPage {
  items: IndexedTransfer[];
  pageKey: string | null;
  /** The newest block on this page, counting rows that were skipped. */
  lastBlock: bigint | null;
}

export interface EvmIndexer {
  /** Transfers to (`in`) or from (`out`) `address`, oldest first, from `fromBlock`. */
  transfers(address: string, direction: "in" | "out", fromBlock: bigint, pageKey?: string | null): Promise<IndexedPage>;
}

interface RawTransfer {
  hash?: unknown;
  from?: unknown;
  to?: unknown;
  asset?: unknown;
  category?: unknown;
  blockNum?: unknown;
  rawContract?: { value?: unknown; address?: unknown } | null;
  metadata?: { blockTimestamp?: unknown } | null;
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x[0-9a-fA-F]{1,64}$/;

/** Turns one page of Alchemy's answer into transfers Beryva knows (pure; tested on its own). */
export function parseAlchemyTransfers(result: unknown): IndexedPage {
  const body = (result ?? {}) as { transfers?: unknown; pageKey?: unknown };
  const usdc = walletAsset("USDC")!.tokenAddress!.toLowerCase();
  const rows = Array.isArray(body.transfers) ? (body.transfers as RawTransfer[]) : [];
  const merged = new Map<string, IndexedTransfer>();
  let lastBlock: bigint | null = null;
  for (const r of rows) {
    if (typeof r.blockNum === "string" && HEX.test(r.blockNum) && (lastBlock === null || BigInt(r.blockNum) > lastBlock)) lastBlock = BigInt(r.blockNum);
    if (typeof r.hash !== "string" || !HASH.test(r.hash)) continue;
    if (typeof r.from !== "string" || !ADDRESS.test(r.from) || typeof r.to !== "string" || !ADDRESS.test(r.to)) continue;
    if (typeof r.blockNum !== "string" || !HEX.test(r.blockNum)) continue;
    const raw = r.rawContract?.value;
    if (typeof raw !== "string" || !HEX.test(raw)) continue;
    let asset: "ETH" | "USDC";
    if ((r.category === "external" || r.category === "internal") && r.asset === "ETH") asset = "ETH";
    else if (r.category === "erc20" && typeof r.rawContract?.address === "string" && r.rawContract.address.toLowerCase() === usdc) asset = "USDC";
    else continue;
    const amount = BigInt(raw);
    if (amount <= 0n) continue;
    const ts = typeof r.metadata?.blockTimestamp === "string" ? new Date(r.metadata.blockTimestamp) : null;
    const item: IndexedTransfer = {
      hash: r.hash.toLowerCase(),
      from: r.from.toLowerCase(),
      to: r.to.toLowerCase(),
      asset,
      amount,
      blockNumber: BigInt(r.blockNum),
      at: ts && !Number.isNaN(ts.getTime()) ? ts : null,
    };
    // One query is one direction, so (hash, asset) is one history row.
    const key = `${item.hash}|${item.asset}`;
    const seen = merged.get(key);
    if (seen) seen.amount += item.amount;
    else merged.set(key, item);
  }
  return { items: [...merged.values()], lastBlock, pageKey: typeof body.pageKey === "string" && body.pageKey.length > 0 && body.pageKey.length < 1000 ? body.pageKey : null };
}

const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;

async function rpc(url: string, params: Record<string, unknown>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "alchemy_getAssetTransfers", params: [params] }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error("bad status");
    const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (body.error) throw new IndexerAnswerError(String(body.error.message ?? ""));
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

class IndexerAnswerError extends Error {}

function alchemyIndexer(url: string): EvmIndexer {
  // Some networks don't offer "internal" transfers; then the next calls leave it out.
  let withInternal = true;
  return {
    async transfers(address, direction, fromBlock, pageKey) {
      const params = (categories: string[]) => ({
        fromBlock: `0x${fromBlock.toString(16)}`,
        toBlock: "latest",
        [direction === "in" ? "toAddress" : "fromAddress"]: address.toLowerCase(),
        category: categories,
        withMetadata: true,
        excludeZeroValue: true,
        maxCount: `0x${PAGE_SIZE.toString(16)}`,
        order: "asc",
        ...(pageKey ? { pageKey } : {}),
      });
      try {
        try {
          return parseAlchemyTransfers(await rpc(url, params(withInternal ? ["external", "internal", "erc20"] : ["external", "erc20"])));
        } catch (err) {
          if (!(err instanceof IndexerAnswerError) || !withInternal || !/internal/i.test(err.message)) throw err;
          withInternal = false;
          return parseAlchemyTransfers(await rpc(url, params(["external", "erc20"])));
        }
      } catch {
        // Never the URL: it carries the key.
        throw new ChainUnavailableError();
      }
    },
  };
}

let indexer: EvmIndexer | null | undefined;

/** The indexer, or null when ALCHEMY_API_KEY isn't set. */
export function evmIndexer(): EvmIndexer | null {
  if (indexer === undefined) {
    const url = alchemySepoliaUrl();
    indexer = url ? alchemyIndexer(url) : null;
  }
  return indexer;
}

/** Tests only. Pass undefined to go back to the real one. */
export function setEvmIndexerForTests(fake: EvmIndexer | null | undefined) {
  indexer = fake;
}
