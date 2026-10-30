import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, lockFailure } from "@/server/beryva/http";
import { removePasskey } from "@/server/beryva/lock/passkey.service";
import { passkeyParamsSchema } from "@/validators/beryva";

/** Phase I-4: remove a passkey. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ passkeyId: string }> }) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = passkeyParamsSchema.safeParse(await params);
  if (!parsed.success) return jsonError(404, "That passkey isn't set up for your BitKorra wallet.", "passkey_unknown");
  const result = await removePasskey(route.actor, parsed.data.passkeyId);
  if (!result.ok) return lockFailure(result);
  return jsonOk({ ok: true });
}
