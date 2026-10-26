import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { getKyc } from "@/server/beryva/naira/kyc.service";

/** Phase I-7: your verification tier, what each tier asks for and allows. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await getKyc(route.actor);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ kyc: result.kyc });
}
