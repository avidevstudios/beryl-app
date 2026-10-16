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
  if (process.env.NODE_ENV === "production") return null;
  return sepolia.rpcUrls.default.http[0] ?? null;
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
