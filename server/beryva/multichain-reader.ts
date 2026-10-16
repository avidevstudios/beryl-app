import { createSolanaRpc, address as solAddress } from "@solana/kit";
import { bitcoinEsploraUrl, solanaRpcUrl } from "@/server/beryva/config";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";

/**
 * Phase I-4: balance reads for Solana devnet and Bitcoin signet, on the
 * server only (like I-3's Sepolia reads). Read-only, with a timeout, and
 * errors that never include the endpoint URL. Tests swap in a fake with
 * setMultichainReaderForTests.
 */
export interface MultichainReader {
  /** Lamports. */
  solBalance(address: string): Promise<bigint>;
  /** Satoshis, confirmed plus unconfirmed. */
  btcBalance(address: string): Promise<bigint>;
}

export class NetworkUnavailableError extends ChainUnavailableError {
  constructor(public network: "solana" | "bitcoin") {
    super();
    this.message = network === "solana" ? "Couldn't reach Solana devnet. Try again in a minute." : "Couldn't reach Bitcoin signet. Try again in a minute.";
  }
}

async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, network: "solana" | "bitcoin"): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    return await fn(controller.signal);
  } catch {
    throw new NetworkUnavailableError(network);
  } finally {
    clearTimeout(timer);
  }
}

function realReader(): MultichainReader {
  return {
    async solBalance(addr) {
      const url = solanaRpcUrl();
      if (!url) throw new NetworkUnavailableError("solana");
      const rpc = createSolanaRpc(url);
      return withTimeout(async (signal) => {
        const { value } = await rpc.getBalance(solAddress(addr), { commitment: "confirmed" }).send({ abortSignal: signal });
        return BigInt(value);
      }, "solana");
    },
    async btcBalance(addr) {
      return withTimeout(async (signal) => {
        const res = await fetch(`${bitcoinEsploraUrl()}/address/${encodeURIComponent(addr)}`, { signal, cache: "no-store" });
        if (!res.ok) throw new Error("bad status");
        const body = (await res.json()) as { chain_stats?: Record<string, number>; mempool_stats?: Record<string, number> };
        const sum = (s?: Record<string, number>) => BigInt(s?.funded_txo_sum ?? 0) - BigInt(s?.spent_txo_sum ?? 0);
        return sum(body.chain_stats) + sum(body.mempool_stats);
      }, "bitcoin");
    },
  };
}

let reader: MultichainReader | null = null;

export function multichainReader(): MultichainReader {
  reader ??= realReader();
  return reader;
}

/** Tests only. Pass null to go back to the real networks. */
export function setMultichainReaderForTests(fake: MultichainReader | null) {
  reader = fake;
}
