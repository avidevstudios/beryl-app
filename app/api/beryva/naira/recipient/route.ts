import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { lookupNairaRecipient } from "@/server/beryva/naira/transfer.service";
import { nairaRecipientQuerySchema } from "@/validators/beryva-naira";

/** Phase I-7: a Beryva user who can receive naira by @username (same privacy rules as crypto by username). */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaRecipientQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Enter a BitKorra username.", "bad_request");
  const result = await lookupNairaRecipient(route.actor, parsed.data.username);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ recipient: result.recipient });
}
