import { Errors, jsonOk } from "@/server/lib/api-response";
import { getCurrentSession } from "@/server/lib/session";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { listSignInWallets } from "@/server/services/wallet-auth.service";

export const dynamic = "force-dynamic";

/** Phase W-1: how this account signs in: its email (if any) and its sign-in wallets. */
export async function GET() {
  const session = await getCurrentSession();
  if (!session) return Errors.unauthorized();
  await connectToDatabase();
  const [user, wallets] = await Promise.all([User.findById(session.userId).select("email").lean(), listSignInWallets(session.userId)]);
  return jsonOk({ email: user?.email ?? null, wallets });
}
