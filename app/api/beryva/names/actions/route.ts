import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, keyRoute, nameFailure, readJson } from "@/server/beryva/http";
import { createNameDraft, externalNameTx } from "@/server/beryva/names/actions.service";
import { nameActionSchema } from "@/validators/beryva";

/**
 * Phase W-1: a Beryl Names action. From the Beryva wallet: a draft to
 * confirm on the key page with the Beryva lock. From a sign-in wallet
 * (Phantom and others): the unsigned transaction for that wallet to sign
 * and send.
 */
export async function POST(req: NextRequest) {
  const parsed = nameActionSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "That request isn't valid.", "bad_request");
  if (parsed.data.wallet === "beryva") {
    const route = await keyRoute(req);
    if (!route.ok) return route.response;
    const result = await createNameDraft(route.actor, parsed.data);
    if (!result.ok) return nameFailure(result);
    return jsonOk({ send: result.send }, result.reused ? 200 : 201);
  }
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const result = await externalNameTx(route.userId, parsed.data);
  if (!result.ok) return nameFailure(result);
  return jsonOk({ message: result.message, intent: result.intent });
}
