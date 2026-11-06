import { Errors, jsonOk } from "@/server/lib/api-response";
import { getCurrentUserId } from "@/server/lib/session";
import { demoAccountView } from "@/server/demo/account.service";

export const dynamic = "force-dynamic";

/** Phase DEMO: the demo banner's data: when this demo account is deleted, and its pool wallet's name. Null for real accounts. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();
  return jsonOk({ demo: await demoAccountView(userId) });
}
