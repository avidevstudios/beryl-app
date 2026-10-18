import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { getTransfer } from "@/server/beryva/send/history.service";
import { transferParamsSchema } from "@/validators/beryva";

/** Phase I-5: one receipt (your own history rows only). Unlocked only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ transferId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = transferParamsSchema.safeParse(await params);
  if (!parsed.success) return Errors.notFound("Transaction");
  const result = await getTransfer(route.actor, parsed.data.transferId);
  if (!result.ok) return result.reason === "not_found" ? Errors.notFound("Transaction") : lockFailure(result);
  return jsonOk({ transfer: result.transfer });
}
