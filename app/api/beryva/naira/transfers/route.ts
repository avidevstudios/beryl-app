import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure, readJson } from "@/server/beryva/http";
import { draftTransfer } from "@/server/beryva/naira/transfer.service";
import { nairaTransferSchema } from "@/validators/beryva-naira";

/** Phase I-7: review a naira transfer to a Beryva user. The same idempotency key returns the same review. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaTransferSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That transfer isn't valid.", "bad_request");
  const result = await draftTransfer(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ op: result.op, reused: Boolean(result.reused) }, result.reused ? 200 : 201);
}
