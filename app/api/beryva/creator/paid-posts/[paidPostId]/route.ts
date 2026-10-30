import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure, keyRoute, readJson } from "@/server/beryva/http";
import { changePaid, getOwnPaidPost } from "@/server/beryva/creator/paid-posts.service";
import { changePaidSchema } from "@/validators/beryva-creator";

export const dynamic = "force-dynamic";

/** Phase W-2: the creator's own paid post (checked on chain while it's registering). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ paidPostId: string }> }) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const { paidPostId } = await ctx.params;
  const paidPost = await getOwnPaidPost(route.userId, paidPostId);
  if (!paidPost) return jsonError(404, "That paid post isn't yours.", "not_found");
  return jsonOk({ paidPost });
}

/** Phase W-2: change the price, or close or reopen sales (an on-chain step from the creator's wallet). */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ paidPostId: string }> }) {
  const parsed = changePaidSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  let actor;
  if (parsed.data.method === "beryva") {
    const route = await keyRoute(req);
    if (!route.ok) return route.response;
    actor = route.actor;
  } else {
    const route = await beryvaRoute(req);
    if (!route.ok) return route.response;
    actor = { userId: route.userId, sessionId: route.sessionId, context: await route.context() };
  }
  const { paidPostId } = await ctx.params;
  const result = await changePaid(actor, paidPostId, parsed.data);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ step: result.step });
}
