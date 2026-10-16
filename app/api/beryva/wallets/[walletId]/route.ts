import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { beryvaRoute, readJson, walletFailure } from "@/server/beryva/http";
import { unlinkWallet, updateWallet } from "@/server/beryva/wallet.service";
import { updateWalletSchema, walletParamsSchema } from "@/validators/beryva";

type Params = { params: Promise<{ walletId: string }> };

/** Phase I-3: change a linked wallet's nickname, or make it the main wallet. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const ids = walletParamsSchema.safeParse(await params);
  if (!ids.success) return walletFailure({ ok: false, reason: "not_found" });
  const parsed = updateWalletSchema.safeParse(await readJson(req));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Invalid request.", "bad_request");
  const result = await updateWallet(route.userId, ids.data.walletId, {
    ...(parsed.data.nickname !== undefined ? { nickname: parsed.data.nickname } : {}),
    ...(parsed.data.main ? { main: true as const } : {}),
  });
  if (!result.ok) return walletFailure(result);
  return jsonOk({ wallet: result.wallet });
}

/** Phase I-3: unlink a wallet (the screen asks to confirm first). */
export async function DELETE(req: NextRequest, { params }: Params) {
  const route = await beryvaRoute(req, { lockGate: true });
  if (!route.ok) return route.response;
  const ids = walletParamsSchema.safeParse(await params);
  if (!ids.success) return walletFailure({ ok: false, reason: "not_found" });
  const result = await unlinkWallet(route.userId, ids.data.walletId, await route.context());
  if (!result.ok) return walletFailure(result);
  return jsonOk({ ok: true });
}
