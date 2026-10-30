import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, p2pFailure, readJson } from "@/server/beryva/http";
import { orderChat, postChat } from "@/server/beryva/p2p/orders.service";
import { chatSchema } from "@/validators/beryva-p2p";

type Params = { params: Promise<{ orderId: string }> };

export const dynamic = "force-dynamic";

/** Phase I-8: the order's chat, to its two sides (admins read it in a dispute through the admin console). */
export async function GET(req: NextRequest, ctx: Params) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await orderChat(route.userId, orderId);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ chat: result.chat });
}

export async function POST(req: NextRequest, ctx: Params) {
  const parsed = chatSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Write a message.", "bad_request");
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const { orderId } = await ctx.params;
  const result = await postChat({ userId: route.userId }, orderId, parsed.data.text);
  if (!result.ok) return p2pFailure(result);
  return jsonOk({ sent: true }, 201);
}
