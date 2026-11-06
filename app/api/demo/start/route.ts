import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { setSessionCookie } from "@/server/lib/session";
import { startDemo } from "@/server/demo/account.service";
import { welcomeTip } from "@/server/demo/cast-actions.service";
import { afterResponse } from "@/server/demo/after";
import { APP_BRAND, BRAND } from "@/lib/brand";

export const dynamic = "force-dynamic";

/**
 * Phase DEMO: "Try the demo". A fresh demo account, filled and signed in,
 * with no email, wallet or PIN. Rate-limited per IP and overall.
 * BitKorra opens on the wallet; Beryl on chats.
 */
export async function POST(req: NextRequest) {
  const result = await startDemo({ userAgent: req.headers.get("user-agent") ?? undefined, ip: req.headers.get("x-forwarded-for") ?? undefined });
  if (!result.ok) return Errors.rateLimited(result.resetAt);
  await setSessionCookie(result.token);
  // A real welcome tip from the demo cast, after the response (BitKorra only: Beryl holds no demo keys).
  if (result.hasWallet) afterResponse("welcome tip", () => welcomeTip(result.userId));
  return jsonOk({ next: APP_BRAND === "bitkorra" ? BRAND.homePath : "/chat", hasWallet: result.hasWallet });
}
