import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, sendFailure } from "@/server/beryva/http";
import { demoConfirmSend } from "@/server/demo/signer.service";
import { sendParamsSchema } from "@/validators/beryva";

/**
 * Phase DEMO: a demo account confirms a reviewed action. The server signs
 * it for the account's pool wallet, within the demo's caps, then relays it
 * like any other send. Refuses anyone who isn't a demo visitor.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ sendId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const p = sendParamsSchema.safeParse(await params);
  if (!p.success) return Errors.notFound("Send");
  const result = await demoConfirmSend(route.actor, p.data.sendId);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send });
}
