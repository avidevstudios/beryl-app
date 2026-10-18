import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, sendFailure } from "@/server/beryva/http";
import { cancelSend, getSend } from "@/server/beryva/send/send.service";
import { sendParamsSchema } from "@/validators/beryva";

/** Phase I-5: one of your sends, with its latest status (checked on the network when it's still moving). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ sendId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = sendParamsSchema.safeParse(await params);
  if (!parsed.success) return Errors.notFound("Send");
  const result = await getSend(route.actor, parsed.data.sendId);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send });
}

/** Phase I-5: leave a send before confirming it. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ sendId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = sendParamsSchema.safeParse(await params);
  if (!parsed.success) return Errors.notFound("Send");
  const result = await cancelSend(route.actor, parsed.data.sendId);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ ok: true });
}
