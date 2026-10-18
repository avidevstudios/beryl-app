import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, readJson, sendFailure } from "@/server/beryva/http";
import { submitExternal } from "@/server/beryva/send/send.service";
import { sendExternalSchema, sendParamsSchema } from "@/validators/beryva";

/** Phase I-5: a linked wallet signed and sent it; Beryl records the hash and checks it on the network. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ sendId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const p = sendParamsSchema.safeParse(await params);
  if (!p.success) return Errors.notFound("Send");
  const parsed = sendExternalSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That transaction hash isn't valid.", "bad_request");
  const result = await submitExternal(route.actor, p.data.sendId, parsed.data.hash);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send });
}
