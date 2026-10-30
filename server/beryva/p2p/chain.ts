import { createSolanaRpc, address, type Address, type Signature } from "@solana/kit";
import { createPublicClient, http, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { alchemySepoliaUrl, sepoliaRpcUrl, solanaRpcUrls } from "@/server/beryva/config";
import { withFailover } from "@/server/beryva/failover";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import type { EvmLog, SolTxInfo } from "@/server/beryva/creator/chain";
import { ESCROW_PROGRAM } from "@/lib/beryva/p2p/solana";
import { ESCROW_ABI, escrowContract } from "@/lib/beryva/p2p/evm";

/**
 * Phase I-8: what the P2P services read from the chains (server only): Beryl
 * Escrow's accounts and transactions on Solana devnet, and BerylEscrow on
 * Sepolia, through the same RPCs and failover as W-2. Swappable in tests.
 */
export interface P2pChainReader {
  sol: {
    account(addr: string): Promise<Uint8Array | null>;
    programSignatures(until: string | null, limit: number, before?: string | null): Promise<{ signature: string; failed: boolean; blockTime: number | null }[]>;
    transaction(signature: string): Promise<SolTxInfo | null>;
    balance(addr: string): Promise<bigint>;
    tokenAmount(account: string): Promise<bigint | null>;
  };
  evm: {
    blockNumber(): Promise<bigint>;
    logs(fromBlock: bigint, toBlock: bigint): Promise<EvmLog[]>;
    receiptLogs(hash: string): Promise<{ success: boolean; from: string; logs: EvmLog[] } | null>;
    escrow(key: Hex): Promise<{ seller: string; buyer: string; token: string; deadline: number; feeBps: number; state: number; amount: bigint }>;
    feeBps(): Promise<number>;
  };
}

const TIMEOUT_MS = 10_000;

function liveReader(): P2pChainReader {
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
            .getSignaturesForAddress(ESCROW_PROGRAM as Address, { limit, commitment: "confirmed", ...(until ? { until: until as Signature } : {}), ...(before ? { before: before as Signature } : {}) })
            .send({ abortSignal: signal });
          return rows.map((r) => ({ signature: r.signature, failed: r.err !== null, blockTime: r.blockTime === null ? null : Number(r.blockTime) }));
        }),
      transaction: (sig) =>
        solCall(async (rpc, signal) => {
          const tx = await rpc.getTransaction(sig as Signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }).send({ abortSignal: signal });
          if (!tx) return null;
          return { logs: [...(tx.meta?.logMessages ?? [])], failed: tx.meta?.err !== null && tx.meta?.err !== undefined, feePayer: tx.transaction.message.accountKeys[0] as string, blockTime: tx.blockTime === null ? null : Number(tx.blockTime), slot: BigInt(tx.slot) };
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
            if (/could not find account|Invalid param/i.test(String((err as Error)?.message ?? err))) return null;
            throw err;
          }
        }),
    },
    evm: {
      blockNumber: () => evm((c) => c.getBlockNumber()),
      logs: (fromBlock, toBlock) => evm(async (c) => (await c.getLogs({ address: escrowContract(), fromBlock, toBlock })).map(toLog)),
      receiptLogs: (hash) =>
        evm(async (c) => {
          const r = await c.getTransactionReceipt({ hash: hash as Hex }).catch((err: unknown) => {
            if (/could not be found|not found/i.test(String((err as Error)?.message ?? err))) return null;
            throw err;
          });
          return r ? { success: r.status === "success", from: r.from, logs: r.logs.map(toLog) } : null;
        }),
      escrow: (key) =>
        evm(async (c) => {
          const [seller, buyer, token, deadline, feeBps, state, amount] = await c.readContract({ address: escrowContract(), abi: ESCROW_ABI, functionName: "escrows", args: [key] });
          return { seller, buyer, token, deadline: Number(deadline), feeBps: Number(feeBps), state: Number(state), amount };
        }),
      feeBps: () => evm(async (c) => Number(await c.readContract({ address: escrowContract(), abi: ESCROW_ABI, functionName: "feeBps" }))),
    },
  };
}

let override: P2pChainReader | null = null;

export function p2pChain(): P2pChainReader {
  return override ?? liveReader();
}

export function setP2pChainForTests(fake: P2pChainReader | null) {
  override = fake;
}
