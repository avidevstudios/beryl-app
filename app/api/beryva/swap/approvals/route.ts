import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, readJson, sendFailure } from "@/server/beryva/http";
import { createApprovalDraft } from "@/server/beryva/swap/swap.service";
import { swapApprovalSchema } from "@/validators/beryva";

/** Phase I-6: review USDC's approval for exactly a swap's amount (confirmed with the Beryva lock like a send). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = swapApprovalSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = await createApprovalDraft(route.actor, parsed.data);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send, alreadyApproved: result.alreadyApproved }, result.send ? 201 : 200);
}
