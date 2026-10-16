import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { createChallenge, limited } from "@/server/beryva/lock/lock.service";
import { keyChallengeSchema } from "@/validators/beryva";

/** Phase I-4: a single-use challenge for a PIN try, a device registration or setup. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = keyChallengeSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const denied = await limited("challenge", route.actor.userId);
  if (denied) return lockFailure(denied);
  const ch = await createChallenge(route.actor, parsed.data.purpose, { deviceId: parsed.data.deviceId ?? null });
  return jsonOk({ challengeId: ch.challengeId, challenge: ch.challenge, expiresAt: ch.expiresAt.toISOString() });
}
