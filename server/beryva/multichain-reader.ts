import { createSolanaRpc, address as solAddress } from "@solana/kit";
import { bitcoinEsploraUrls, solanaRpcUrls } from "@/server/beryva/config";
import { withFailover } from "@/server/beryva/failover";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";

/**
 * Phase I-4: balance reads for Solana devnet and Bitcoin signet, on the
 * server only (like I-3's Sepolia reads). Read-only, with a timeout, and
 * errors that never include the endpoint URL. Tests swap in a fake with
 * setMultichainReaderForTests.
 *
 * Phase I-6: each read falls back to the network's second provider when the
 * first doesn't answer (server/beryva/failover.ts).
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
      const urls = solanaRpcUrls();
      if (urls.length === 0) throw new NetworkUnavailableError("solana");
      return withFailover(urls, (url) =>
        withTimeout(async (signal) => {
          const { value } = await createSolanaRpc(url).getBalance(solAddress(addr), { commitment: "confirmed" }).send({ abortSignal: signal });
          return BigInt(value);
        }, "solana")
      );
    },
    async btcBalance(addr) {
      return withFailover(bitcoinEsploraUrls(), (url) =>
        withTimeout(async (signal) => {
          const res = await fetch(`${url}/address/${encodeURIComponent(addr)}`, { signal, cache: "no-store" });
          if (!res.ok) throw new Error("bad status");
          const body = (await res.json()) as { chain_stats?: Record<string, number>; mempool_stats?: Record<string, number> };
          const sum = (s?: Record<string, number>) => BigInt(s?.funded_txo_sum ?? 0) - BigInt(s?.spent_txo_sum ?? 0);
          return sum(body.chain_stats) + sum(body.mempool_stats);
        }, "bitcoin")
      );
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
