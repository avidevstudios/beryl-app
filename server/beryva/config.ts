import { sepolia } from "@/lib/beryva/chains";

/**
 * Phase I-3: Beryva's server settings. Everything here is read on the
 * server only; none of these values is ever sent to the browser.
 *
 * - BERYVA_ENABLED: "true" turns the money area on. Anything else (or
 *   unset) turns it off: the Wallet tab shows "not available" and every
 *   /api/beryva route answers 404.
 * - BERYVA_SEPOLIA_RPC_URL: the Sepolia RPC endpoint (it usually carries an
 *   API key). Required in production. In development, without it, a free
 *   public Sepolia endpoint is used so the screen still works.
 */
export function isBeryvaEnabled(): boolean {
  return process.env.BERYVA_ENABLED === "true";
}

export function sepoliaRpcUrl(): string | null {
  const configured = process.env.BERYVA_SEPOLIA_RPC_URL?.trim();
  if (configured) return configured;
  // Phase I-6: the Alchemy key (for the indexer) also gives a Sepolia RPC.
  const alchemy = alchemySepoliaUrl();
  if (alchemy) return alchemy;
  if (process.env.NODE_ENV === "production") return null;
  return sepolia.rpcUrls.default.http[0] ?? null;
}

/**
 * Phase I-6: ALCHEMY_API_KEY (server-only, a secret) turns on the Sepolia
 * indexer (alchemy_getAssetTransfers): ETH and USDC sent to or from a
 * Beryva wallet outside Beryl then show in history. Without it, USDC is
 * still read from Transfer logs and outside ETH shows in the balance only.
 */
export function alchemySepoliaUrl(): string | null {
  const key = process.env.ALCHEMY_API_KEY?.trim();
  return key && /^[A-Za-z0-9_-]{8,128}$/.test(key) ? `https://eth-sepolia.g.alchemy.com/v2/${key}` : null;
}

/**
 * The site wallets are asked to sign in to (Sign-In with Ethereum). Taken
 * from NEXT_PUBLIC_APP_URL, never from the request, so a forged Host
 * header can't change what the server accepts. Wallets compare the
 * message's domain with the page they're on and warn on a mismatch, which
 * is what stops another site from collecting signatures for Beryl.
 */
export function siweSite(): { domain: string; origin: string; scheme: "http" | "https" } {
  const url = new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000");
  return { domain: url.host, origin: url.origin, scheme: url.protocol === "https:" ? "https" : "http" };
}

/**
 * Phase I-4: where passkeys for the Beryva lock belong.
 *
 * - BERYVA_ORIGIN: the exact origin the wallet pages are served from
 *   (scheme, host and port). Defaults to NEXT_PUBLIC_APP_URL's origin, which
 *   is http://localhost:3000 in development and the tunnel's https URL under
 *   `npm run dev:phone`.
 * - BERYVA_RP_ID: the passkey relying party ID. Defaults to that origin's
 *   host name (localhost in development). Phase S-1: the money area is its
 *   own app now, so this is BitKorra's own host (bitkorra.vercel.app today).
 *   Changing it later breaks every passkey made on the old one
 *   (docs/DEPLOY.md, "Moving to a custom domain").
 *
 * Passkeys only work on the exact relying party they were made for, and
 * only over https (or http://localhost).
 */
export function passkeySite(): { rpId: string; origin: string; rpName: string } {
  const origin = new URL(process.env.BERYVA_ORIGIN?.trim() || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").origin;
  const rpId = process.env.BERYVA_RP_ID?.trim() || new URL(origin).hostname;
  return { rpId, origin, rpName: "BitKorra" };
}

/**
 * Phase I-4: BERYVA_OPRF_KEY_ENCRYPTION_KEY (server-only, 32 random bytes as
 * base64 or hex) encrypts each device's OPRF key in the database, so a
 * database leak alone can't even run the server's half of a PIN check.
 * Required in production. In development and tests, without it, a fixed
 * development key is used (never use that with real data).
 */
export function oprfKeyEncryptionKey(): Uint8Array | null {
  const raw = process.env.BERYVA_OPRF_KEY_ENCRYPTION_KEY?.trim();
  if (raw) {
    const bytes = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    return bytes.length === 32 ? new Uint8Array(bytes) : null;
  }
  if (process.env.NODE_ENV === "production") return null;
  return new Uint8Array(Buffer.from("beryva-development-only-oprf-key!", "utf8").subarray(0, 32));
}

const PUBLIC_SOLANA_DEVNET = "https://api.devnet.solana.com";
const MEMPOOL_SIGNET = "https://mempool.space/signet/api";
const BLOCKSTREAM_SIGNET = "https://blockstream.info/signet/api";

/** Phase I-4: Solana devnet RPC (server-only). Development falls back to the public devnet endpoint. */
export function solanaRpcUrl(): string | null {
  const configured = process.env.BERYVA_SOLANA_RPC_URL?.trim();
  if (configured) return configured;
  return process.env.NODE_ENV === "production" ? null : PUBLIC_SOLANA_DEVNET;
}

/**
 * Phase I-6: every Solana devnet endpoint to try, in order (server/beryva/failover.ts).
 * BERYVA_SOLANA_RPC_FALLBACK_URL is the second one. In development, a configured
 * first endpoint gets the public devnet endpoint as its fallback.
 */
export function solanaRpcUrls(): string[] {
  const primary = solanaRpcUrl();
  const fallback = process.env.BERYVA_SOLANA_RPC_FALLBACK_URL?.trim() || (process.env.NODE_ENV === "production" ? null : PUBLIC_SOLANA_DEVNET);
  return [...new Set([primary, fallback].filter((u): u is string => Boolean(u)))];
}

/** Phase I-4: an Esplora API for Bitcoin signet (server-only). Defaults to mempool.space's signet API. */
export function bitcoinEsploraUrl(): string {
  return (process.env.BERYVA_BITCOIN_ESPLORA_URL?.trim() || MEMPOOL_SIGNET).replace(/\/+$/, "");
}

/**
 * Phase I-6: both signet Esploras, in order: BERYVA_BITCOIN_ESPLORA_URL (default
 * mempool.space), then BERYVA_BITCOIN_ESPLORA_FALLBACK_URL (default Blockstream,
 * or mempool.space when the first one is Blockstream's).
 */
export function bitcoinEsploraUrls(): string[] {
  const primary = bitcoinEsploraUrl();
  const fallback = (process.env.BERYVA_BITCOIN_ESPLORA_FALLBACK_URL?.trim() || (primary === BLOCKSTREAM_SIGNET ? MEMPOOL_SIGNET : BLOCKSTREAM_SIGNET)).replace(/\/+$/, "");
  return [...new Set([primary, fallback])];
}
