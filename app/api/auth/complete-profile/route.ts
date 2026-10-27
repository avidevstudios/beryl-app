import { NextRequest } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { completeProfileSchema } from "@/validators/auth";
import { createUser, issueSession } from "@/server/services/auth.service";
import { attachFirstWallet } from "@/server/services/wallet-auth.service";
import { requestContext } from "@/server/beryva/request-context";
import { getPendingSignupEmail, getPendingWallet, setSessionCookie, clearPendingSignupCookie } from "@/server/lib/session";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function POST(req: NextRequest) {
  const email = await getPendingSignupEmail();
  // Phase W-1: or a wallet that just signed in and has no account yet.
  const wallet = email ? null : await getPendingWallet();
  if (!email && !wallet) {
    return Errors.badRequest(
      "Your verification has expired. Please verify your email again to continue signing up."
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = completeProfileSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid profile.");

  await connectToDatabase();

  // Re-check both uniqueness constraints right before creating — the
  // availability-check endpoint is advisory (UX only); this is the real
  // enforcement, right up against the write.
  const [emailTaken, usernameTaken] = await Promise.all([
    email ? User.exists({ email }) : Promise.resolve(null),
    User.exists({ username: parsed.data.username }),
  ]);
  if (emailTaken) return Errors.badRequest("An account already exists for this email.");
  if (usernameTaken) return Errors.badRequest("That username is already taken.");

  const user = await createUser({ email: email ?? undefined, name: parsed.data.name, username: parsed.data.username });
  if (wallet && !(await attachFirstWallet(user._id, wallet, await requestContext(undefined, req.headers)))) {
    // Someone else made an account with this wallet in the meantime.
    await User.deleteOne({ _id: user._id });
    await clearPendingSignupCookie();
    return Errors.badRequest("This wallet already signs in to a Beryl account. Sign in with it instead.");
  }
  if (parsed.data.bio) {
    user.bio = parsed.data.bio;
    await user.save();
  }

  const token = await issueSession(user._id, {
    userAgent: req.headers.get("user-agent") ?? undefined,
    ip: req.headers.get("x-forwarded-for") ?? undefined,
  });
  await setSessionCookie(token);
  await clearPendingSignupCookie();

  return jsonOk({
    user: {
      userId: user._id.toString(),
      name: user.name,
      username: user.username,
    },
  });
}
