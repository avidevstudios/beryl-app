import { NextRequest } from "next/server";
import { z } from "zod";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { paymentStatus } from "@/server/beryva/send/chat-payments";
import { sendLimited } from "@/server/beryva/send/rate";
import { oid } from "@/server/beryva/lock/lock.service";

const paramsSchema = z.object({ paymentId: z.string().regex(/^[0-9a-f]{24}$/i) });

/** Phase I-5: a chat payment bubble's live status, for people in that conversation. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ paymentId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return Errors.notFound("Payment");
  const denied = await sendLimited("payment", route.actor.userId);
  if (denied) return lockFailure(denied);
  const view = await paymentStatus(oid(route.actor.userId), parsed.data.paymentId);
  if (!view) return Errors.notFound("Payment");
  return jsonOk({ payment: view });
}
