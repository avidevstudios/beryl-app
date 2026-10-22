import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, readJson, sendFailure } from "@/server/beryva/http";
import { createSwapDraft } from "@/server/beryva/swap/swap.service";
import { swapDraftSchema } from "@/validators/beryva";

/** Phase I-6: review a swap (limits, balances, approval, price impact, minimum out). The same idempotency key returns the same swap. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = swapDraftSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That swap isn't valid.", "bad_request");
  const result = await createSwapDraft(route.actor, parsed.data);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send, reused: result.reused }, result.reused ? 200 : 201);
}
