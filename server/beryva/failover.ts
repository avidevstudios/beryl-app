/**
 * Phase I-6: a second provider for Bitcoin signet (mempool.space and
 * Blockstream's Esplora) and Solana devnet (two RPC endpoints). A call
 * tries the endpoints in turn; an endpoint that didn't answer goes to the
 * back of the line for FAILOVER_COOLDOWN_MS, so while mempool.space is down
 * Blockstream is asked first, and the other way round.
 *
 * Only "didn't answer" moves on to the next endpoint. A real answer from
 * the network (a transaction refused, a 404) is returned or thrown as it
 * is: asking a second provider wouldn't change it.
 */
export const FAILOVER_COOLDOWN_MS = 60_000;

const downUntil = new Map<string, number>();

/** Healthy endpoints first (in their configured order), then the ones that failed recently. */
export function orderEndpoints(urls: string[], now = Date.now()): string[] {
  const healthy = urls.filter((u) => (downUntil.get(u) ?? 0) <= now);
  const resting = urls.filter((u) => (downUntil.get(u) ?? 0) > now);
  return [...healthy, ...resting];
}

export async function withFailover<T>(urls: string[], call: (url: string) => Promise<T>, isAnswer: (err: unknown) => boolean = () => false): Promise<T> {
  if (urls.length === 0) throw new Error("No endpoint configured.");
  let last: unknown;
  for (const url of orderEndpoints(urls)) {
    try {
      const result = await call(url);
      downUntil.delete(url);
      return result;
    } catch (err) {
      if (isAnswer(err)) throw err;
      downUntil.set(url, Date.now() + FAILOVER_COOLDOWN_MS);
      last = err;
    }
  }
  throw last;
}

/** Tests only. */
export function resetFailoverForTests() {
  downUntil.clear();
}
