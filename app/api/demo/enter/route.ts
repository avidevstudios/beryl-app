import { NextRequest, NextResponse } from "next/server";
import { setSessionCookie } from "@/server/lib/session";
import { redeemHandoff } from "@/server/demo/handoff.service";
import { welcomeTip } from "@/server/demo/cast-actions.service";
import { afterResponse } from "@/server/demo/after";
import { safeNextPath } from "@/lib/safe-next";

export const dynamic = "force-dynamic";

/**
 * Phase DEMO: arriving from the other app with a hand-off code. A live
 * code signs its demo account in here and goes on to `next` (a path on
 * this site only); anything else goes to sign-in with nothing changed.
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const next = safeNextPath(req.nextUrl.searchParams.get("next")) ?? "/";
  const redeemed = await redeemHandoff(code, { userAgent: req.headers.get("user-agent") ?? undefined, ip: req.headers.get("x-forwarded-for") ?? undefined });
  if (!redeemed) return NextResponse.redirect(new URL("/login?demo=expired", req.url), 303);
  await setSessionCookie(redeemed.token);
  // A demo started on Beryl gets its welcome tip on its first visit here (once per account; skipped where no demo keys are set).
  afterResponse("welcome tip", () => welcomeTip(redeemed.userId));
  const res = NextResponse.redirect(new URL(next, req.url), 303);
  // The code is in this URL: keep it out of the next page's Referer.
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
