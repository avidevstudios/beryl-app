import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure, readJson } from "@/server/beryva/http";
import { draftPayout } from "@/server/beryva/naira/transfer.service";
import { nairaPayoutSchema } from "@/validators/beryva-naira";

/** Phase I-7: review a transfer to a Nigerian bank account (name looked up, fee shown). The same idempotency key returns the same review. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaPayoutSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That bank transfer isn't valid.", "bad_request");
  const result = await draftPayout(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ op: result.op, reused: Boolean(result.reused) }, result.reused ? 200 : 201);
}
