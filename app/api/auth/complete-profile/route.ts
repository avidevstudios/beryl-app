import { NextRequest } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { completeProfileSchema } from "@/validators/auth";
import { createUser, issueSession } from "@/server/services/auth.service";
import { getPendingSignupEmail, setSessionCookie, clearPendingSignupCookie } from "@/server/lib/session";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function POST(req: NextRequest) {
  const email = await getPendingSignupEmail();
  if (!email) {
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
    User.exists({ email }),
    User.exists({ username: parsed.data.username }),
  ]);
  if (emailTaken) return Errors.badRequest("An account already exists for this email.");
  if (usernameTaken) return Errors.badRequest("That username is already taken.");

  const user = await createUser({ email, name: parsed.data.name, username: parsed.data.username });
  if (parsed.data.bio) {
    user.bio = parsed.data.bio;
    await user.save();
  }

  const deviceName = req.headers.get("user-agent")?.slice(0, 80) ?? "Unknown device";
  const token = await issueSession(user._id, {
    deviceName,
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
