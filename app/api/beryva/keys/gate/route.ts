import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { openGate, sealGate } from "@/server/beryva/lock/gate.service";
import { gateSchema } from "@/validators/beryva";

/**
 * Phase I-5: the passkey gate (a passkey without PRF confirms sends on this
 * device). "seal": with a lock proof, once. "open": after the passkey signed
 * a send's challenge; it also records that send's approval.
 */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = gateSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = parsed.data.mode === "seal" ? await sealGate(route.actor, parsed.data) : await openGate(route.actor, parsed.data as never);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ evaluated: result.evaluated });
}
