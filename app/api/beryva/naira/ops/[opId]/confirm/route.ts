import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { confirmNairaOp } from "@/server/beryva/naira/transfer.service";
import { nairaOpParamsSchema } from "@/validators/beryva-naira";

/**
 * Phase I-7: runs a reviewed transfer, bank payout or buy. Only with this
 * session's one-time Beryva lock approval for exactly this operation
 * (made on the naira key page); a repeat answers with the same operation.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ opId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const p = nairaOpParamsSchema.safeParse(await params);
  if (!p.success) return Errors.notFound("Operation");
  const result = await confirmNairaOp(route.actor, p.data.opId);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ op: result.op });
}
