import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure, readJson } from "@/server/beryva/http";
import { submitIdentity } from "@/server/beryva/naira/kyc.service";
import { nairaIdentitySchema } from "@/validators/beryva-naira";

/** Phase I-7: Tier 2: a BVN or NIN with the legal name and date of birth, and a selfie. The number and birthday are never stored. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaIdentitySchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Check the details and try again.", "bad_request");
  const result = await submitIdentity(route.actor, parsed.data);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ kyc: result.kyc });
}
