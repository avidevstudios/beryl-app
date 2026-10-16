import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure, readJson } from "@/server/beryva/http";
import { cancelStartOver, requestStartOver } from "@/server/beryva/lock/start-over.service";
import { startOverSchema } from "@/validators/beryva";

/** Phase I-4: ask to start over (with the email code). A new wallet can replace the old one after 72 hours. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = startOverSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  const result = await requestStartOver(route.actor, parsed.data);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ readyAt: result.readyAt });
}

/** Phase I-4: cancel starting over (unlocked only). */
export async function DELETE(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const result = await cancelStartOver(route.actor);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ ok: true });
}
