import { createSolanaRpc, address as solAddress } from "@solana/kit";
import { bitcoinEsploraUrls, solanaRpcUrls } from "@/server/beryva/config";
import { withFailover } from "@/server/beryva/failover";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { chainFailureReason, endpointProblem, logChainFailure } from "@/server/beryva/chain-log";

/**
 * Phase I-4: balance reads for Solana devnet and Bitcoin signet, on the
 * server only (like I-3's Sepolia reads). Read-only, with a timeout, and
 * errors that never include the endpoint URL. Tests swap in a fake with
 * setMultichainReaderForTests.
 *
 * Phase I-6: each read falls back to the network's second provider when the
 * first doesn't answer (server/beryva/failover.ts).
 *
 * Each endpoint that fails is logged with the reason and never the URL
 * (server/beryva/chain-log.ts): search the logs for
 * "[beryva] solana devnet read failed".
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

const NETWORK_NAME = { solana: "solana devnet", bitcoin: "bitcoin signet" } as const;

async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, network: "solana" | "bitcoin", endpoint: { index: number; of: number }): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    return await fn(controller.signal);
  } catch (err) {
    logChainFailure(NETWORK_NAME[network], endpoint, chainFailureReason(err, controller.signal.aborted));
    throw new NetworkUnavailableError(network);
  } finally {
    clearTimeout(timer);
  }
}

/** Each endpoint in turn (withFailover), each with its timeout and its own log line. */
function readFrom<T>(network: "solana" | "bitcoin", urls: string[], read: (url: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  return withFailover(urls, (url) => {
    const endpoint = { index: urls.indexOf(url) + 1, of: urls.length };
    const problem = endpointProblem(url);
    if (problem) {
      logChainFailure(NETWORK_NAME[network], endpoint, problem);
      return Promise.reject(new NetworkUnavailableError(network));
    }
    return withTimeout((signal) => read(url, signal), network, endpoint);
  });
}

function realReader(): MultichainReader {
  return {
    async solBalance(addr) {
      const urls = solanaRpcUrls();
      if (urls.length === 0) {
        logChainFailure("solana devnet", { index: 0, of: 0 }, "no endpoint set (BERYVA_SOLANA_RPC_URL)");
        throw new NetworkUnavailableError("solana");
      }
      return readFrom("solana", urls, async (url, signal) => {
        const { value } = await createSolanaRpc(url).getBalance(solAddress(addr), { commitment: "confirmed" }).send({ abortSignal: signal });
        return BigInt(value);
      });
    },
    async btcBalance(addr) {
      return readFrom("bitcoin", bitcoinEsploraUrls(), async (url, signal) => {
        const res = await fetch(`${url}/address/${encodeURIComponent(addr)}`, { signal, cache: "no-store" });
        if (!res.ok) throw Object.assign(new Error("bad status"), { statusCode: res.status });
        const body = (await res.json()) as { chain_stats?: Record<string, number>; mempool_stats?: Record<string, number> };
        const sum = (s?: Record<string, number>) => BigInt(s?.funded_txo_sum ?? 0) - BigInt(s?.spent_txo_sum ?? 0);
        return sum(body.chain_stats) + sum(body.mempool_stats);
      });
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
