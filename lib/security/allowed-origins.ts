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
 * - Fonts: none are loaded from outside (`font-src` stays 'self').
 * - `data:` URLs: nothing uses them (no data: images, fonts or media).
 */

/** Cloudinary delivery: images, avatars, attachments, voice notes, status and channel videos (`<img>`, `<video>`, `<audio>`). */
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

/** Origins per CSP directive, on top of 'self'. */
export function allowedOrigins(supabaseUrl?: string) {
  return {
    /** fetch / XHR / WebSocket targets. */
    connect: [CLOUDINARY_UPLOAD_ORIGIN, ...supabaseOrigins(supabaseUrl)],
    /**
     * Images. `blob:` = local previews of a picked photo before upload
     * (message composer). `data:` is not needed: no code or CSS uses data: images.
     */
    img: [CLOUDINARY_DELIVERY_ORIGIN, "blob:"],
    /** Video and audio. `blob:` = local previews of a picked video (status and channel composers). */
    media: [CLOUDINARY_DELIVERY_ORIGIN, "blob:"],
  };
}
