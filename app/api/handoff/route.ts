import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserId } from "@/server/lib/session";
import { createHandoff } from "@/server/demo/handoff.service";
import { APP_BRAND, berylOrigin, bitkorraOrigin } from "@/lib/brand";
import { safeNextPath } from "@/lib/safe-next";

export const dynamic = "force-dynamic";

/**
 * Phase DEMO: every link from one app to the other (Beryl's Wallet tab,
 * Tip, Unlock, crypto in chats, the receipt of a payment bubble, and the
 * demo banner) goes through here. A real account goes straight to the
 * page on the other app (and signs in there as usual). A demo account
 * takes a one-time code along, so it arrives signed in as itself
 * (server/demo/handoff.service.ts).
 *
 * `next` is a path only, and the other app's address comes from this
 * server's settings, so this can't send anyone to a third site.
 */
export async function GET(req: NextRequest) {
  const next = safeNextPath(req.nextUrl.searchParams.get("next")) ?? (APP_BRAND === "beryl" ? "/wallet" : "/chat");
  const other = APP_BRAND === "beryl" ? bitkorraOrigin() : berylOrigin();
  // Without the other app's address, this site's middleware answers the path (it redirects or says not found).
  if (!other) return NextResponse.redirect(new URL(next, req.url), 303);

  let target = new URL(next, other);
  const userId = await getCurrentUserId();
  if (userId) {
    const handoff = await createHandoff(userId);
    if (handoff.ok) {
      target = new URL("/api/demo/enter", other);
      target.searchParams.set("code", handoff.code);
      target.searchParams.set("next", next);
    }
  }
  const res = NextResponse.redirect(target, 303);
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
