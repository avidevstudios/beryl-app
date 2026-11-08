import { createPublicClient, erc20Abi, getAddress, http, parseAbiItem, type Address, type Hex } from "viem";
import {
  SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM,
  SOLANA_ERROR__INSTRUCTION_ERROR__INSUFFICIENT_FUNDS,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_TRANSACTION_SIGNATURE_VERIFICATION_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_RENT_PAYING_ACCOUNT,
  createSolanaRpc,
  isSolanaError,
  address as solAddress,
  signature as solSignature,
} from "@solana/kit";
import { sepolia } from "@/lib/beryva/chains";
import { PAIR_ABI } from "@/lib/beryva/tx/swap";
import { walletAsset } from "@/lib/beryva/networks";
import { bitcoinEsploraUrls, sepoliaRpcUrl, solanaRpcUrls } from "@/server/beryva/config";
import { withFailover } from "@/server/beryva/failover";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { NetworkUnavailableError } from "@/server/beryva/multichain-reader";
import { chainFailureReason, endpointProblem, logChainFailure } from "@/server/beryva/chain-log";

/**
 * Phase I-5: everything the send, status and history code asks the three
 * test networks, on the server only (the browser never gets an RPC URL).
 * Every call has a timeout; a network that doesn't answer throws
 * ChainUnavailableError / NetworkUnavailableError (whose messages never
 * include an endpoint), and a network that refuses a transaction throws
 * BroadcastRejectedError with a reason the person can act on.
 * Tests swap in a fake with setSendChainsForTests.
 *
 * Phase I-6: Solana and Bitcoin calls fall back to the network's second
 * provider when the first doesn't answer (server/beryva/failover.ts); a
 * refusal is an answer and is never retried elsewhere.
 */
export type RejectReason = "insufficient_funds" | "nonce" | "expired" | "fee_too_low" | "spent" | "rent" | "rejected";

export class BroadcastRejectedError extends Error {
  constructor(public reason: RejectReason) {
    super(`The network refused the transaction (${reason}).`);
    this.name = "BroadcastRejectedError";
  }
}

export interface EvmFees {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** The current base fee, for the "likely" fee. */
  baseFeePerGas: bigint;
}

export interface EvmChain {
  pendingNonce(address: string): Promise<number>;
  latestNonce(address: string): Promise<number>;
  fees(): Promise<EvmFees>;
  estimateGas(p: { from: string; to: string; data?: Hex; value?: bigint }): Promise<bigint>;
  nativeBalance(address: string): Promise<bigint>;
  tokenBalance(token: string, owner: string): Promise<bigint>;
  broadcast(raw: Hex): Promise<string>;
  /** Phase I-6: `logs` (for a swap's real payout); fakes may leave it out. */
  receipt(hash: string): Promise<{ success: boolean; blockNumber: bigint; gasUsed: bigint; effectiveGasPrice: bigint; logs?: { address: string; topics: Hex[]; data: Hex }[] } | null>;
  transaction(hash: string): Promise<{ from: string; to: string | null; value: bigint; input: Hex; nonce: number; blockNumber: bigint | null } | null>;
  blockNumber(): Promise<bigint>;
  blockTime(blockNumber: bigint): Promise<Date>;
  /** USDC Transfer logs to or from `address` in [fromBlock, toBlock]. */
  usdcTransfers(address: string, fromBlock: bigint, toBlock: bigint): Promise<{ hash: string; from: string; to: string; amount: bigint; blockNumber: bigint }[]>;
  /** Phase I-6: a Beryva Swap pool's reserves and its first token. */
  pairReserves(pair: string): Promise<{ reserve0: bigint; reserve1: bigint; token0: string }>;
  /** Phase I-6: how much of `token` `spender` may take from `owner`. */
  allowance(token: string, owner: string, spender: string): Promise<bigint>;
}

export interface SolChain {
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: bigint }>;
  /** Recent priority fees paid by transactions touching these accounts (micro-lamports per CU). */
  recentPriorityFees(accounts: string[]): Promise<bigint[]>;
  rentExemptMinimum(): Promise<bigint>;
  balance(address: string): Promise<bigint>;
  broadcast(wireBase64: string): Promise<string>;
  status(sig: string): Promise<{ confirmations: number | null; level: "processed" | "confirmed" | "finalized"; failed: boolean } | null>;
  blockHeight(): Promise<bigint>;
  signatures(address: string, limit: number): Promise<{ signature: string; blockTime: number | null; failed: boolean }[]>;
  /** SOL moved by system transfers in this transaction (involving `address`), and its fee. */
  transfers(sig: string): Promise<{ transfers: { from: string; to: string; lamports: bigint }[]; fee: bigint; feePayer: string; blockTime: number | null; failed: boolean } | null>;
}

export interface EsploraTx {
  txid: string;
  status: { confirmed: boolean; block_height?: number; block_time?: number };
  fee?: number;
  vin: { txid: string; vout: number; prevout?: { scriptpubkey_address?: string; value: number } | null }[];
  vout: { scriptpubkey_address?: string; value: number }[];
}

export interface BtcChain {
  utxos(address: string): Promise<{ txid: string; vout: number; value: bigint; confirmed: boolean }[]>;
  /** Confirmation target (blocks) → sat/vB. */
  feeRates(): Promise<Record<string, number>>;
  broadcast(hex: string): Promise<string>;
  tx(txid: string): Promise<EsploraTx | null>;
  tipHeight(): Promise<number>;
  /** Newest first (Esplora gives up to 25 mempool + confirmed per page). */
  addressTxs(address: string): Promise<EsploraTx[]>;
}

export interface SendChains {
  evm: EvmChain;
  sol: SolChain;
  btc: BtcChain;
}

const TIMEOUT_MS = 10_000;

function evmChain(): EvmChain {
  const url = sepoliaRpcUrl();
  const client = url ? createPublicClient({ chain: sepolia, ccipRead: false, transport: http(url, { timeout: TIMEOUT_MS, retryCount: 1 }) }) : null;
  const need = () => {
    if (!client) throw new ChainUnavailableError();
    return client;
  };
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof BroadcastRejectedError) throw err;
      throw new ChainUnavailableError();
    }
  };
  const usdc = walletAsset("USDC")!.tokenAddress as Address;
  const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
  return {
    pendingNonce: (a) => guard(() => need().getTransactionCount({ address: a as Address, blockTag: "pending" })),
    latestNonce: (a) => guard(() => need().getTransactionCount({ address: a as Address, blockTag: "latest" })),
    fees: () =>
      guard(async () => {
        const c = need();
        const [est, block] = await Promise.all([c.estimateFeesPerGas({ type: "eip1559" }), c.getBlock({ blockTag: "latest" })]);
        return { maxFeePerGas: est.maxFeePerGas, maxPriorityFeePerGas: est.maxPriorityFeePerGas, baseFeePerGas: block.baseFeePerGas ?? est.maxFeePerGas };
      }),
    estimateGas: (p) => guard(() => need().estimateGas({ account: p.from as Address, to: p.to as Address, data: p.data, value: p.value })),
    nativeBalance: (a) => guard(() => need().getBalance({ address: a as Address })),
    tokenBalance: (t, o) => guard(() => need().readContract({ address: t as Address, abi: erc20Abi, functionName: "balanceOf", args: [o as Address] })),
    broadcast: async (raw) => {
      const c = need();
      try {
        return await c.sendRawTransaction({ serializedTransaction: raw });
      } catch (err) {
        const text = `${(err as Error)?.message ?? ""} ${(err as { details?: string })?.details ?? ""}`.toLowerCase();
        if (text.includes("already known")) return "known";
        if (text.includes("insufficient funds")) throw new BroadcastRejectedError("insufficient_funds");
        if (text.includes("nonce too low") || text.includes("replacement transaction underpriced") || text.includes("nonce too high")) throw new BroadcastRejectedError("nonce");
        if (text.includes("fee cap") || text.includes("underpriced") || text.includes("max fee per gas less than block base fee")) throw new BroadcastRejectedError("fee_too_low");
        if (/execution reverted|invalid sender|invalid transaction|rlp/.test(text)) throw new BroadcastRejectedError("rejected");
        throw new ChainUnavailableError();
      }
    },
    receipt: (hash) =>
      guard(async () => {
        try {
          const r = await need().getTransactionReceipt({ hash: hash as Hex });
          return {
            success: r.status === "success",
            blockNumber: r.blockNumber,
            gasUsed: r.gasUsed,
            effectiveGasPrice: r.effectiveGasPrice,
            logs: r.logs.map((l) => ({ address: l.address, topics: l.topics as Hex[], data: l.data })),
          };
        } catch (err) {
          if ((err as Error)?.name === "TransactionReceiptNotFoundError") return null;
          throw err;
        }
      }),
    transaction: (hash) =>
      guard(async () => {
        try {
          const t = await need().getTransaction({ hash: hash as Hex });
          return { from: t.from, to: t.to ?? null, value: t.value, input: t.input, nonce: t.nonce, blockNumber: t.blockNumber ?? null };
        } catch (err) {
          if ((err as Error)?.name === "TransactionNotFoundError") return null;
          throw err;
        }
      }),
    blockNumber: () => guard(() => need().getBlockNumber()),
    pairReserves: (pair) =>
      guard(async () => {
        const c = need();
        const [[reserve0, reserve1], token0] = await Promise.all([
          c.readContract({ address: pair as Address, abi: PAIR_ABI, functionName: "getReserves" }),
          c.readContract({ address: pair as Address, abi: PAIR_ABI, functionName: "token0" }),
        ]);
        return { reserve0: BigInt(reserve0), reserve1: BigInt(reserve1), token0 };
      }),
    allowance: (token, owner, spender) =>
      guard(() => need().readContract({ address: token as Address, abi: erc20Abi, functionName: "allowance", args: [owner as Address, spender as Address] })),
    blockTime: (n) => guard(async () => new Date(Number((await need().getBlock({ blockNumber: n })).timestamp) * 1000)),
    usdcTransfers: (a, fromBlock, toBlock) =>
      guard(async () => {
        const c = need();
        const owner = getAddress(a);
        const [incoming, outgoing] = await Promise.all([
          c.getLogs({ address: usdc, event: transferEvent, args: { to: owner }, fromBlock, toBlock }),
          c.getLogs({ address: usdc, event: transferEvent, args: { from: owner }, fromBlock, toBlock }),
        ]);
        return [...incoming, ...outgoing].map((l) => ({
          hash: l.transactionHash!,
          from: l.args.from!,
          to: l.args.to!,
          amount: l.args.value!,
          blockNumber: l.blockNumber!,
        }));
      }),
  };
}

type SolRpc = ReturnType<typeof createSolanaRpc>;

const isRefusal = (err: unknown) => err instanceof BroadcastRejectedError;

async function solCall<T>(rpcs: SolRpc[], fn: (rpc: SolRpc, signal: AbortSignal) => Promise<T>, problems: (string | null)[] = []): Promise<T> {
  if (rpcs.length === 0) {
    logChainFailure("solana devnet", { index: 0, of: 0 }, "no endpoint set (BERYVA_SOLANA_RPC_URL)");
    throw new NetworkUnavailableError("solana");
  }
  try {
    return await withFailover(
      rpcs.map((_, i) => String(i)),
      async (i) => {
        const endpoint = { index: Number(i) + 1, of: rpcs.length };
        const problem = problems[Number(i)];
        if (problem) {
          logChainFailure("solana devnet", endpoint, problem);
          throw new NetworkUnavailableError("solana");
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
          return await fn(rpcs[Number(i)]!, controller.signal);
        } catch (err) {
          // A refusal is the network's answer, not a failure to reach it.
          if (!isRefusal(err)) logChainFailure("solana devnet", endpoint, chainFailureReason(err, controller.signal.aborted));
          throw err;
        } finally {
          clearTimeout(timer);
        }
      },
      isRefusal
    );
  } catch (err) {
    if (err instanceof BroadcastRejectedError) throw err;
    throw new NetworkUnavailableError("solana");
  }
}

/** The System Program's "ResultWithNegativeLamports": the transfer is more than the balance. */
const SYSTEM_INSUFFICIENT_LAMPORTS = 1;

/**
 * Why Solana refused a transaction, from @solana/kit's error codes (its
 * messages are stripped in production builds, so text can't be matched).
 * "known" means it's already on the network. null: not a refusal (a network
 * that didn't answer).
 */
export function solRejection(err: unknown): RejectReason | "known" | null {
  if (isSolanaError(err, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_TRANSACTION_SIGNATURE_VERIFICATION_FAILURE)) return "rejected";
  if (!isSolanaError(err, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) return null;
  const cause = err.cause;
  if (isSolanaError(cause, SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED)) return "known";
  if (isSolanaError(cause, SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND)) return "expired";
  if (
    isSolanaError(cause, SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND) ||
    isSolanaError(cause, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE) ||
    isSolanaError(cause, SOLANA_ERROR__INSTRUCTION_ERROR__INSUFFICIENT_FUNDS) ||
    (isSolanaError(cause, SOLANA_ERROR__INSTRUCTION_ERROR__CUSTOM) && cause.context.code === SYSTEM_INSUFFICIENT_LAMPORTS)
  ) {
    return "insufficient_funds";
  }
  if (isSolanaError(cause, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT) || isSolanaError(cause, SOLANA_ERROR__TRANSACTION_ERROR__INVALID_RENT_PAYING_ACCOUNT)) {
    return "rent";
  }
  // Any other failed simulation: the network looked at it and said no.
  return "rejected";
}

function solChain(): SolChain {
  const urls = solanaRpcUrls();
  const rpcs = urls.map((u) => createSolanaRpc(u));
  const problems = urls.map(endpointProblem);
  const call = <T>(fn: (rpc: SolRpc, signal: AbortSignal) => Promise<T>) => solCall(rpcs, fn, problems);
  return {
    latestBlockhash: () =>
      call(async (rpc, signal) => {
        const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send({ abortSignal: signal });
        return { blockhash: value.blockhash, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) };
      }),
    recentPriorityFees: (accounts) =>
      call(async (rpc, signal) => {
        const rows = await rpc
          .getRecentPrioritizationFees(accounts.map((a) => solAddress(a)))
          .send({ abortSignal: signal });
        return rows.map((r) => BigInt(r.prioritizationFee));
      }),
    rentExemptMinimum: () => call(async (rpc, signal) => BigInt(await rpc.getMinimumBalanceForRentExemption(0n).send({ abortSignal: signal }))),
    balance: (a) => call(async (rpc, signal) => BigInt((await rpc.getBalance(solAddress(a), { commitment: "confirmed" }).send({ abortSignal: signal })).value)),
    broadcast: (wire) =>
      call(async (rpc, signal) => {
        try {
          return await rpc
            // No maxRetries: the RPC node keeps forwarding it to block leaders until its blockhash expires.
            .sendTransaction(wire as never, { encoding: "base64", preflightCommitment: "confirmed" })
            .send({ abortSignal: signal });
        } catch (err) {
          const reason = solRejection(err);
          if (reason === "known") return "known";
          if (reason) throw new BroadcastRejectedError(reason);
          // Not an answer: the next endpoint gets it.
          throw err;
        }
      }),
    status: (sig) =>
      call(async (rpc, signal) => {
        const { value } = await rpc
          .getSignatureStatuses([solSignature(sig)], { searchTransactionHistory: true })
          .send({ abortSignal: signal });
        const s = value[0];
        if (!s) return null;
        return {
          confirmations: s.confirmations === null ? null : Number(s.confirmations),
          level: (s.confirmationStatus ?? "processed") as "processed" | "confirmed" | "finalized",
          failed: s.err !== null,
        };
      }),
    blockHeight: () => call(async (rpc, signal) => BigInt(await rpc.getBlockHeight({ commitment: "confirmed" }).send({ abortSignal: signal }))),
    signatures: (a, limit) =>
      call(async (rpc, signal) => {
        const rows = await rpc.getSignaturesForAddress(solAddress(a), { limit, commitment: "confirmed" }).send({ abortSignal: signal });
        return rows.map((r) => ({ signature: r.signature, blockTime: r.blockTime === null ? null : Number(r.blockTime), failed: r.err !== null }));
      }),
    transfers: (sig) =>
      call(async (rpc, signal) => {
        const tx = await rpc
          .getTransaction(solSignature(sig), { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" })
          .send({ abortSignal: signal });
        if (!tx) return null;
        const keys = tx.transaction.message.accountKeys as unknown as { pubkey: string; signer: boolean }[];
        const out: { from: string; to: string; lamports: bigint }[] = [];
        for (const ix of tx.transaction.message.instructions as unknown as { program?: string; parsed?: { type?: string; info?: Record<string, unknown> } }[]) {
          if (ix.program !== "system" || !ix.parsed?.info) continue;
          if (ix.parsed.type === "transfer" || ix.parsed.type === "transferWithSeed") {
            const info = ix.parsed.info;
            out.push({ from: String(info.source), to: String(info.destination), lamports: BigInt(String(info.lamports)) });
          }
        }
        return {
          transfers: out,
          fee: BigInt(tx.meta?.fee ?? 0),
          feePayer: keys[0]?.pubkey ?? "",
          blockTime: tx.blockTime === null ? null : Number(tx.blockTime),
          failed: Boolean(tx.meta?.err),
        };
      }),
  };
}

async function esplora<T>(path: string, init?: RequestInit & { text?: boolean }): Promise<T> {
  try {
    return await withFailover(bitcoinEsploraUrls(), (url) => esploraAt<T>(url, path, init), isRefusal);
  } catch (err) {
    if (err instanceof BroadcastRejectedError) throw err;
    throw new NetworkUnavailableError("bitcoin");
  }
}

async function esploraAt<T>(base: string, path: string, init?: RequestInit & { text?: boolean }): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base}${path}`, { ...init, signal: controller.signal, cache: "no-store" });
    if (res.status === 404) return null as T;
    if (!res.ok) {
      const body = (await res.text()).toLowerCase();
      if (init?.method === "POST" && res.status === 400) {
        // Ours is already in the mempool or a block (a hand-over again that crossed with the network).
        if (/already in block chain|txn-already-known|txn-already-in-mempool/.test(body)) return "known" as T;
        if (/missingorspent|mempool-conflict/.test(body)) throw new BroadcastRejectedError("spent");
        if (/min relay fee|insufficient fee|mempool min fee/.test(body)) throw new BroadcastRejectedError("fee_too_low");
        throw new BroadcastRejectedError("rejected");
      }
      throw new Error("bad status");
    }
    return (init?.text ? await res.text() : await res.json()) as T;
  } catch (err) {
    if (err instanceof BroadcastRejectedError) throw err;
    throw new NetworkUnavailableError("bitcoin");
  } finally {
    clearTimeout(timer);
  }
}

function btcChain(): BtcChain {
  return {
    utxos: async (a) => {
      const rows = (await esplora<{ txid: string; vout: number; value: number; status: { confirmed: boolean } }[] | null>(`/address/${encodeURIComponent(a)}/utxo`)) ?? [];
      return rows.map((r) => ({ txid: r.txid, vout: r.vout, value: BigInt(r.value), confirmed: r.status.confirmed }));
    },
    feeRates: async () => (await esplora<Record<string, number> | null>("/fee-estimates")) ?? {},
    broadcast: (hex) => esplora<string>("/tx", { method: "POST", body: hex, text: true }),
    tx: (txid) => esplora<EsploraTx | null>(`/tx/${encodeURIComponent(txid)}`),
    tipHeight: async () => Number(await esplora<string>("/blocks/tip/height", { text: true })),
    addressTxs: async (a) => (await esplora<EsploraTx[] | null>(`/address/${encodeURIComponent(a)}/txs`)) ?? [],
  };
}

let chains: SendChains | null = null;

export function sendChains(): SendChains {
  chains ??= { evm: evmChain(), sol: solChain(), btc: btcChain() };
  return chains;
}

/** Tests only. Pass null to go back to the real networks. */
export function setSendChainsForTests(fake: SendChains | null) {
  chains = fake;
}
