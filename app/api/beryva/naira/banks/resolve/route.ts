import { NextRequest } from "next/server";
import { jsonError, jsonOk } from "@/server/lib/api-response";
import { keyRoute, nairaFailure } from "@/server/beryva/http";
import { resolveBankAccount } from "@/server/beryva/naira/transfer.service";
import { nairaResolveQuerySchema } from "@/validators/beryva-naira";

/** Phase I-7: the account's name at its bank, looked up before any review, and whether it's in your own name. */
export async function GET(req: NextRequest) {
  const route = await keyRoute(req);
  if (!route.ok) return route.response;
  const parsed = nairaResolveQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Check the bank and account number.", "bad_request");
  const result = await resolveBankAccount(route.actor, parsed.data.bankCode, parsed.data.accountNumber);
  if (!result.ok) return nairaFailure(result);
  return jsonOk({ account: result.account });
}
