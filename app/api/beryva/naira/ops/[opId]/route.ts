import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { cancelNairaOp, getNairaOp } from "@/server/beryva/naira/transfer.service";
import { nairaOpParamsSchema } from "@/validators/beryva-naira";

/** Phase I-7: one naira operation (status and receipt). Moving ones are checked with their provider or network. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ opId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const p = nairaOpParamsSchema.safeParse(await params);
  if (!p.success) return Errors.notFound("Operation");
  const result = await getNairaOp(route.actor, p.data.opId);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ op: result.op });
}

/** Leaves a review before it's confirmed. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ opId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const p = nairaOpParamsSchema.safeParse(await params);
  if (!p.success) return Errors.notFound("Operation");
  const result = await cancelNairaOp(route.actor, p.data.opId);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ ok: true });
}
