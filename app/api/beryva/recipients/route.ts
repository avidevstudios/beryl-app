import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { lookupRecipientByUsername } from "@/server/beryva/send/recipients";
import { recipientQuerySchema } from "@/validators/beryva";

/**
 * Phase I-5: a @username to that person's Beryva address for one network,
 * only when they allow sends by username. Rate-limited; "not found" also
 * covers a blocked person or the setting being off.
 */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = recipientQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, "Enter a valid @username.", "bad_request");
  const result = await lookupRecipientByUsername(route.actor, parsed.data.username.replace(/^@/, ""), parsed.data.asset);
  if (result.ok) return jsonOk({ recipient: result.recipient });
  if (result.reason === "rate_limited") return lockFailure(result);
  if (result.reason === "self") return jsonError(400, "That's you. Pick someone else to send to.", "self_send");
  if (result.reason === "no_wallet") {
    const r = "recipient" in result ? result.recipient : undefined;
    return jsonOk({ recipient: r ? { ...r, address: null } : null, noWallet: true });
  }
  return jsonError(404, "No one with that username can be sent to. Check the spelling, or use their address.", "recipient_not_found");
}
