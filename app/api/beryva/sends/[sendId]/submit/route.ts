import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, readJson, sendFailure } from "@/server/beryva/http";
import { submitSend } from "@/server/beryva/send/send.service";
import { sendParamsSchema, sendSubmitSchema } from "@/validators/beryva";

/** Phase I-5: the signed transaction. Relayed only if it's exactly the approved one, signed by the wallet. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ sendId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const p = sendParamsSchema.safeParse(await params);
  if (!p.success) return Errors.notFound("Send");
  const parsed = sendSubmitSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That signed transaction isn't valid.", "bad_request");
  const result = await submitSend(route.actor, p.data.sendId, parsed.data.signed);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send });
}
