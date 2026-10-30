import { createSolanaRpc, address, type Address, type Signature } from "@solana/kit";
import { createPublicClient, http, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { alchemySepoliaUrl, sepoliaRpcUrl, solanaRpcUrls } from "@/server/beryva/config";
import { withFailover } from "@/server/beryva/failover";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { TIPS_PROGRAM } from "@/lib/beryva/creator/solana";
import { POSTS_ABI, TIPS_ABI, postsContract, tipsContract } from "@/lib/beryva/creator/evm";

/**
 * Phase W-2: what the creator services read from the chains (server only):
 * Beryl Tips' accounts and transactions on Solana devnet (the devnet RPCs
 * with failover, as in I-6), and BerylTips / BerylPaidPosts on Sepolia
 * (Alchemy's RPC when ALCHEMY_API_KEY is set, the I-6 indexer key).
 * Swappable in tests. Every failure is a ChainUnavailableError, which
 * never contains an RPC URL.
 */
export interface SolTxInfo {
  logs: string[];
  failed: boolean;
  feePayer: string;
  blockTime: number | null;
  slot: bigint;
}

export interface EvmLog {
  address: string;
  topics: Hex[];
  data: Hex;
  txHash: string;
  logIndex: number;
  blockNumber: bigint;
}

export interface CreatorChainReader {
  sol: {
    account(addr: string): Promise<Uint8Array | null>;
    /** Newest first, down to (not including) `until`, starting below `before` when given. */
    programSignatures(until: string | null, limit: number, before?: string | null): Promise<{ signature: string; failed: boolean; blockTime: number | null }[]>;
    transaction(signature: string): Promise<SolTxInfo | null>;
    balance(addr: string): Promise<bigint>;
    /** A token account's amount, or null when it doesn't exist. */
    tokenAmount(account: string): Promise<bigint | null>;
  };
  evm: {
    blockNumber(): Promise<bigint>;
    /** Both contracts' logs in [from, to]. */
    logs(fromBlock: bigint, toBlock: bigint): Promise<EvmLog[]>;
    receiptLogs(hash: string): Promise<{ success: boolean; from: string; logs: EvmLog[] } | null>;
    hasAccess(key: Hex, buyer: string): Promise<boolean>;
    post(key: Hex): Promise<{ creator: string; open: boolean; currency: number; sales: bigint; price: bigint } | null>;
    feeBps(contract: "tips" | "paidPosts"): Promise<number>;
  };
}

const TIMEOUT_MS = 10_000;

function liveReader(): CreatorChainReader {
  const solCall = async <T>(fn: (rpc: ReturnType<typeof createSolanaRpc>, signal: AbortSignal) => Promise<T>): Promise<T> => {
    const urls = solanaRpcUrls();
    if (urls.length === 0) throw new ChainUnavailableError();
    try {
      return await withFailover(urls, (url) => fn(createSolanaRpc(url), AbortSignal.timeout(TIMEOUT_MS)));
    } catch {
      throw new ChainUnavailableError();
    }
  };
  const url = alchemySepoliaUrl() ?? sepoliaRpcUrl();
  const client = url ? createPublicClient({ chain: sepolia, ccipRead: false, transport: http(url, { timeout: TIMEOUT_MS, retryCount: 1 }) }) : null;
  const evm = async <T>(fn: (c: NonNullable<typeof client>) => Promise<T>): Promise<T> => {
    if (!client) throw new ChainUnavailableError();
    try {
      return await fn(client);
    } catch {
      throw new ChainUnavailableError();
    }
  };
  const toLog = (l: { address: string; topics: readonly Hex[]; data: Hex; transactionHash: Hex | null; logIndex: number | null; blockNumber: bigint | null }): EvmLog => ({
    address: l.address,
    topics: [...l.topics],
    data: l.data,
    txHash: l.transactionHash ?? "",
    logIndex: l.logIndex ?? 0,
    blockNumber: l.blockNumber ?? 0n,
  });
  return {
    sol: {
      account: (a) =>
        solCall(async (rpc, signal) => {
          const { value } = await rpc.getAccountInfo(address(a), { encoding: "base64", commitment: "confirmed" }).send({ abortSignal: signal });
          return value ? Uint8Array.from(Buffer.from(value.data[0], "base64")) : null;
        }),
      programSignatures: (until, limit, before) =>
        solCall(async (rpc, signal) => {
          const rows = await rpc
            .getSignaturesForAddress(TIPS_PROGRAM as Address, { limit, commitment: "confirmed", ...(until ? { until: until as Signature } : {}), ...(before ? { before: before as Signature } : {}) })
            .send({ abortSignal: signal });
          return rows.map((r) => ({ signature: r.signature, failed: r.err !== null, blockTime: r.blockTime === null ? null : Number(r.blockTime) }));
        }),
      transaction: (sig) =>
        solCall(async (rpc, signal) => {
          const tx = await rpc
            .getTransaction(sig as Signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 })
            .send({ abortSignal: signal });
          if (!tx) return null;
          return {
            logs: [...(tx.meta?.logMessages ?? [])],
            failed: tx.meta?.err !== null && tx.meta?.err !== undefined,
            feePayer: tx.transaction.message.accountKeys[0] as string,
            blockTime: tx.blockTime === null ? null : Number(tx.blockTime),
            slot: BigInt(tx.slot),
          };
        }),
      balance: (a) =>
        solCall(async (rpc, signal) => {
          const { value } = await rpc.getBalance(address(a), { commitment: "confirmed" }).send({ abortSignal: signal });
          return BigInt(value);
        }),
      tokenAmount: (a) =>
        solCall(async (rpc, signal) => {
          try {
            const { value } = await rpc.getTokenAccountBalance(address(a), { commitment: "confirmed" }).send({ abortSignal: signal });
            return BigInt(value.amount);
          } catch (err) {
            // "could not find account": it doesn't exist yet.
            if (/could not find account|Invalid param/i.test(String((err as Error)?.message ?? err))) return null;
            throw err;
          }
        }),
    },
    evm: {
      blockNumber: () => evm((c) => c.getBlockNumber()),
      logs: (fromBlock, toBlock) =>
        evm(async (c) => (await c.getLogs({ address: [tipsContract(), postsContract()], fromBlock, toBlock })).map(toLog)),
      receiptLogs: (hash) =>
        evm(async (c) => {
          const r = await c.getTransactionReceipt({ hash: hash as Hex }).catch((err: unknown) => {
            if (/could not be found|not found/i.test(String((err as Error)?.message ?? err))) return null;
            throw err;
          });
          if (!r) return null;
          return { success: r.status === "success", from: r.from, logs: r.logs.map(toLog) };
        }),
      hasAccess: (key, buyer) => evm((c) => c.readContract({ address: postsContract(), abi: POSTS_ABI, functionName: "hasAccess", args: [key, buyer as Hex] })),
      post: (key) =>
        evm(async (c) => {
          const [creator, open, currency, sales, price] = await c.readContract({ address: postsContract(), abi: POSTS_ABI, functionName: "posts", args: [key] });
          if (/^0x0{40}$/i.test(creator)) return null;
          return { creator, open, currency: Number(currency), sales: BigInt(sales), price };
        }),
      feeBps: (which) =>
        evm(async (c) => Number(await c.readContract({ address: which === "tips" ? tipsContract() : postsContract(), abi: which === "tips" ? TIPS_ABI : POSTS_ABI, functionName: "feeBps" }))),
    },
  };
}

let override: CreatorChainReader | null = null;

export function creatorChain(): CreatorChainReader {
  return override ?? liveReader();
}

export function setCreatorChainForTests(fake: CreatorChainReader | null) {
  override = fake;
}
