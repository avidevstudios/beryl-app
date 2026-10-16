import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, readJson, walletFailure } from "@/server/beryva/http";
import { requestLinkMessage } from "@/server/beryva/wallet.service";
import { linkNonceSchema } from "@/validators/beryva";

/** Phase I-3: the Sign-In with Ethereum message for this address: single use, valid for 10 minutes. */
export async function POST(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const parsed = linkNonceSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, "That isn't a valid wallet address.", "invalid_address");
  const result = await requestLinkMessage(route.userId, parsed.data.address);
  if (!result.ok) return walletFailure(result);
  return jsonOk({ message: result.message, expiresAt: result.expiresAt });
}
