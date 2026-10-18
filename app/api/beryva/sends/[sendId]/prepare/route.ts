import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, sendFailure } from "@/server/beryva/http";
import { prepareSend } from "@/server/beryva/send/send.service";
import { sendParamsSchema } from "@/validators/beryva";

/** Phase I-5: the confirm page's unsigned transaction (rebuilt when stale) and its approval hash. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ sendId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = sendParamsSchema.safeParse(await params);
  if (!parsed.success) return Errors.notFound("Send");
  const result = await prepareSend(route.actor, parsed.data.sendId);
  if (!result.ok) return sendFailure(result);
  return jsonOk(result.prepared);
}
