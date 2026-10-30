import { APP_BRAND, type AppBrand } from "@/lib/brand";

/**
 * Phase I-2 — every outside origin the browser is allowed to talk to.
 *
 * The Content-Security-Policy (lib/security/headers.ts) is built only from
 * this file. To allow a new origin (I-3 adds the Sepolia RPC relay and wallet
 * origins), add it to the right list here with a comment saying why. Never
 * add a scheme-wide source such as `https:` or a `*` wildcard.
 *
 * Not listed on purpose:
 * - WebRTC STUN/TURN servers: ICE traffic is not governed by CSP.
 * - Resend (email) and the Cloudinary Admin API: only the server calls them.
 * - Fonts: none of Beryl's own are loaded from outside. The only outside font
 *   is WalletConnect's QR window (below), and only when it's configured.
 * - `data:` URLs: nothing uses them (no data: images, fonts or media).
 * - Phase W-2, IPFS (IPFS_SERVER_ORIGINS below): only the server talks to them.
 *   The browser opens gateway links as plain links (navigation, which CSP
 *   doesn't govern), and paid media comes decrypted from Beryl's own route.
 */

/**
 * Phase W-2: IPFS origins the SERVER uses. Recorded here so every outside
 * origin is in one file, but deliberately not in any CSP list:
 * - https://uploads.pinata.cloud: pinning uploads (Pinata, owner decision 2026-10-29), with the server-only PINATA_JWT.
 * - https://api.pinata.cloud: unpinning when a post is deleted.
 * - https://ipfs.io (or IPFS_GATEWAY_URL), https://gateway.pinata.cloud, https://dweb.link: gateways the
 *   server reads paid posts' encrypted files from, in that order; ipfs.io is also the "Stored on IPFS" link.
 */
export const IPFS_SERVER_ORIGINS = ["https://uploads.pinata.cloud", "https://api.pinata.cloud", "https://ipfs.io", "https://gateway.pinata.cloud", "https://dweb.link"] as const;

/**
 * Cloudinary delivery: images, avatars, attachments, voice notes, status and channel videos (`<img>`, `<video>`, `<audio>`).
 * Phase A-1: also the only outside origin of the admin console (lib/security/headers.ts), for previews of reported posts.
 */
export const CLOUDINARY_DELIVERY_ORIGIN = "https://res.cloudinary.com";

/** Cloudinary upload API: signed direct uploads from the browser (lib/media-upload.ts, XHR POST). */
export const CLOUDINARY_UPLOAD_ORIGIN = "https://api.cloudinary.com";

/**
 * Supabase Realtime: the project URL from NEXT_PUBLIC_SUPABASE_URL, over
 * HTTPS (REST) and WSS (the realtime socket). Empty when Supabase isn't
 * configured (the dev console fallback), so nothing is allowed then.
 */
export function supabaseOrigins(url: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string[] {
  if (!url) return [];
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return [];
  const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  return [parsed.origin, `${wsProtocol}//${parsed.host}`];
}

/**
 * Phase I-3: WalletConnect, for linking a phone wallet to Beryva. Only
 * allowed when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set; without it the
 * phone wallet option is hidden and none of these is allowed. Each one was
 * found in @walletconnect/ethereum-provider 2.25.0 and the QR window it
 * opens (@reown/appkit), and checked in the browser:
 * - wss://relay.walletconnect.org: the relay that carries the connection
 *   and the signature request between Beryl and the phone wallet.
 * - https://api.web3modal.org: the QR window's wallet list and wallet logos
 *   (fetched, then shown as blob: images, already allowed).
 * - https://pulse.walletconnect.org: the QR window's usage events. The
 *   provider gives no option to turn them off; blocking them would only
 *   fill the console with CSP errors.
 * Not allowed: https://rpc.walletconnect.org (WalletConnect's chain
 * gateway). Linking only asks the wallet to sign, and the browser test
 * showed no request to it.
 * - https://fonts.reown.com (font-src): the QR window's font.
 */
export const WALLETCONNECT_CONNECT_ORIGINS = [
  "wss://relay.walletconnect.org",
  "https://api.web3modal.org",
  "https://pulse.walletconnect.org",
];
export const WALLETCONNECT_FONT_ORIGINS = ["https://fonts.reown.com"];

/**
 * Origins per CSP directive, on top of 'self'.
 * Phase S-1: WalletConnect is only for linking wallets in the money area,
 * which lives on BitKorra; Beryl's wallet sign-in uses browser wallets only.
 */
export function allowedOrigins(
  supabaseUrl?: string,
  walletConnectProjectId: string | undefined = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID,
  brand: AppBrand = APP_BRAND
) {
  const walletConnect = brand === "bitkorra" && Boolean(walletConnectProjectId?.trim());
  return {
    /** fetch / XHR / WebSocket targets. */
    connect: [CLOUDINARY_UPLOAD_ORIGIN, ...supabaseOrigins(supabaseUrl), ...(walletConnect ? WALLETCONNECT_CONNECT_ORIGINS : [])],
    /** Fonts (Phase I-3: WalletConnect's QR window only). */
    font: walletConnect ? WALLETCONNECT_FONT_ORIGINS : [],
    /**
     * Images. `blob:` = local previews of a picked photo before upload
     * (message composer). `data:` is not needed: no code or CSS uses data: images.
     */
    img: [CLOUDINARY_DELIVERY_ORIGIN, "blob:"],
    /** Video and audio. `blob:` = local previews of a picked video (status and channel composers). */
    media: [CLOUDINARY_DELIVERY_ORIGIN, "blob:"],
  };
}
