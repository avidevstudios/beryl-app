import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure, readJson } from "@/server/beryva/http";
import { submitAddress } from "@/server/beryva/naira/kyc.service";
import { nairaAddressSchema } from "@/validators/beryva-naira";

/** Phase I-7: Tier 3: proof of address. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaAddressSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Check the address and try again.", "bad_request");
  const result = await submitAddress(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ kyc: result.kyc });
}
