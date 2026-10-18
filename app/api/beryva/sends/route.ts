import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, readJson, sendFailure } from "@/server/beryva/http";
import { createDraft } from "@/server/beryva/send/send.service";
import { sendDraftSchema } from "@/validators/beryva";

/** Phase I-5: review a send (checks, fee, unsigned transaction). The same idempotency key returns the same send. */
export async function POST(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = sendDraftSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That send isn't valid.", "bad_request");
  const result = await createDraft(route.actor, parsed.data);
  if (!result.ok) return sendFailure(result);
  return jsonOk({ send: result.send, reused: result.reused }, result.reused ? 200 : 201);
}
