import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, readJson, walletFailure } from "@/server/beryva/http";
import { linkWallet, listWallets } from "@/server/beryva/wallet.service";
import { linkWalletSchema } from "@/validators/beryva";

/** Phase I-3: my linked wallets (main first). */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  return jsonOk({ wallets: await listWallets(route.userId) });
}

/** Phase I-3: link a wallet with its signed Sign-In with Ethereum message (from POST /api/beryva/wallets/nonce). */
export async function POST(req: NextRequest) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const parsed = linkWalletSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Invalid request.", "bad_request");
  const result = await linkWallet(route.userId, parsed.data, await route.context());
  if (!result.ok) return walletFailure(result);
  return jsonOk({ wallet: result.wallet, alreadyLinked: result.alreadyLinked }, result.alreadyLinked ? 200 : 201);
}
