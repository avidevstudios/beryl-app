import { NextRequest } from "next/server";
import { jsonOk } from "@/server/lib/api-response";
import { beryvaRoute } from "@/server/beryva/http";
import { getBeryvaAccount } from "@/server/beryva/account.service";

/** Phase I-3: has this person opened Beryva (agreed to the test network notice)? */
export async function GET(req: NextRequest) {
  const route = await beryvaRoute(req);
  if (!route.ok) return route.response;
  return jsonOk({ account: await getBeryvaAccount(route.userId) });
}
