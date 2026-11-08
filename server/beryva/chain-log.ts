/**
 * Why a network read failed, for the server log, without the endpoint.
 *
 * The person only ever sees "Couldn't reach Solana devnet" (or Bitcoin
 * signet); this line says why, so a wrong setting, a provider refusing the
 * key (401/403), a rate limit (429) or a timeout can be told apart in the
 * Vercel logs. RPC URLs often carry an API key, so the reason is built only
 * from structured fields (error name and code, HTTP status, the network
 * error code), never from an error message, which can quote the URL.
 */
export type ChainNetwork = "solana devnet" | "bitcoin signet";

type Loose = { name?: unknown; code?: unknown; context?: Record<string, unknown>; cause?: unknown; statusCode?: unknown };

const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

function safeCode(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && SAFE_CODE.test(value)) return value;
  return null;
}

/** A setting that can't be an RPC endpoint (a wss:// address, quotes around it, no scheme), or null when it looks right. */
export function endpointProblem(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "the endpoint setting isn't a valid URL (check for quotes or a missing https://)";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return `the endpoint setting is a ${parsed.protocol.replace(":", "")} address; use the https one`;
  return null;
}

/** A short, URL-free description of a failed network call. */
export function chainFailureReason(err: unknown, aborted = false): string {
  if (aborted) return "timed out";
  const parts: string[] = [];
  let e: unknown = err;
  // The error, then up to two causes (fetch failures keep the network code in `cause`).
  for (let depth = 0; depth < 3 && e && typeof e === "object"; depth++) {
    const x = e as Loose;
    const name = safeCode(x.name);
    if (name && name !== "Error") parts.push(name);
    if (name === "AbortError" || name === "TimeoutError") return "timed out";
    const status = x.context?.statusCode ?? x.statusCode;
    if (safeCode(status)) parts.push(`HTTP ${String(status)}`);
    const code = safeCode(x.context?.__code ?? x.code);
    if (code) parts.push(`code ${code}`);
    e = x.cause;
  }
  return parts.length > 0 ? [...new Set(parts)].join(", ") : "unknown error";
}

/** One warning per failed endpoint, e.g. `[beryva] solana devnet read failed (endpoint 1 of 2): SolanaError, HTTP 401, code 8100002`. */
export function logChainFailure(network: ChainNetwork, endpoint: { index: number; of: number }, reason: string): void {
  console.warn(`[beryva] ${network} read failed (endpoint ${endpoint.index} of ${endpoint.of}): ${reason}`);
}
