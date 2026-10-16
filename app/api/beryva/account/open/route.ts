import { NextRequest } from "next/server";
import { Errors, jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, readJson } from "@/server/beryva/http";
import { openBeryva } from "@/server/beryva/account.service";
import { openBeryvaSchema } from "@/validators/beryva";

/** Phase I-3: open Beryva after agreeing that it's a test network with no real money. */
export async function POST(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  const parsed = openBeryvaSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Agree to the test network notice to continue.", "bad_request");
  const result = await openBeryva(route.userId);
  if (!result.ok) return Errors.rateLimited(result.resetAt);
  return jsonOk({ account: result.account });
}
