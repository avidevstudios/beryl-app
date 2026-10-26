import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure, readJson } from "@/server/beryva/http";
import { simulateDeposit } from "@/server/beryva/naira/account.service";
import { nairaSimulateDepositSchema } from "@/validators/beryva-naira";

/** Phase I-7: the simulator's "Simulate a deposit" (only when accounts run on the Beryva simulator). Goes through the real webhook path. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaSimulateDepositSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That deposit isn't valid.", "bad_request");
  const result = await simulateDeposit(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ result: result.result });
}
