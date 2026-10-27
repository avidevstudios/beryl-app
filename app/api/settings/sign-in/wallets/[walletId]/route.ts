import { NextRequest } from "next/server";
import { Errors, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { removeSignInWallet } from "@/server/services/wallet-auth.service";
import { requestContext } from "@/server/beryva/request-context";
import { walletAuthFailure } from "@/server/lib/wallet-auth-route";

type Params = { params: Promise<{ walletId: string }> };

/** Phase W-1: removes a sign-in wallet (not the account's only way in). */
export async function DELETE(req: NextRequest, props: Params) {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  const { walletId } = await props.params;
  const result = await removeSignInWallet(session.userId, walletId, await requestContext(session.sessionId, req.headers));
  if (!result.ok) return walletAuthFailure(result);
  return jsonOk({ removed: true });
}
