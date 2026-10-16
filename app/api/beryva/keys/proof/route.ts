import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { submitProof } from "@/server/beryva/lock/lock.service";
import { lockProofSchema } from "@/validators/beryva";

/** Phase I-4: proof that the browser opened the wallet (signed with the lock-proof key). */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = lockProofSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = await submitProof(route.actor, parsed.data);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ intent: result.intent, unlock: result.unlock });
}
