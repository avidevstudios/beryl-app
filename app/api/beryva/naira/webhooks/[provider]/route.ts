import { NextRequest, NextResponse } from "next/server";
import { jsonError } from "@/server/lib/api-response";
import { isBeryvaEnabled } from "@/server/beryva/config";
import { accountsProvider } from "@/server/beryva/naira/providers";
import { ingestWebhook } from "@/server/beryva/naira/webhook.service";
import { nairaLimited } from "@/server/beryva/naira/common";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

/**
 * Phase I-7: the accounts provider's webhook (deposits into naira accounts,
 * payout results). Set in the Monnify dashboard as
 * `<site>/api/beryva/naira/webhooks/monnify` for both transaction and
 * disbursement events. No session: the signature is what's trusted, the
 * raw body is stored first, and each event is processed once
 * (server/beryva/naira/webhook.service.ts). Only the active provider's
 * path answers.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  if (!isBeryvaEnabled()) return jsonError(404, "Not found.", "not_found");
  const { provider: name } = await params;
  const provider = accountsProvider();
  if (name !== provider.info.name) return jsonError(404, "Not found.", "not_found");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const denied = await nairaLimited("webhook", `${name}:${ip}`);
  if (denied) return jsonError(429, "Too many requests.", "rate_limited");
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return jsonError(413, "Too large.", "too_large");
  const raw = await req.text();
  if (raw.length === 0 || Buffer.byteLength(raw) > MAX_BODY_BYTES) return jsonError(400, "Empty or too large.", "bad_request");
  const result = await ingestWebhook(provider, raw, req.headers);
  return NextResponse.json({ received: result.status < 400, result: result.result }, { status: result.status });
}
