import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, creatorFailure, readJson } from "@/server/beryva/http";
import { paidPostTxSubmitted } from "@/server/beryva/creator/paid-posts.service";
import { creatorHashSchema } from "@/validators/beryva-creator";

/** Phase W-2: Phantom or MetaMask sent a paid-post step; Beryl reads its events on chain. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ paidPostId: string }> }) {
  const parsed = creatorHashSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That isn't a transaction hash.", "bad_request");
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const { paidPostId } = await ctx.params;
  const result = await paidPostTxSubmitted({ userId: route.userId, context: await route.context() }, paidPostId, parsed.data.hash);
  if (!result.ok) return creatorFailure(result);
  return jsonOk({ paidPost: result.paidPost, found: result.found });
}
