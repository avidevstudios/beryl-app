import { NextRequest } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { getCurrentUserId } from "@/server/lib/session";
import { checkPhoneSearchRateLimit } from "@/server/lib/rate-limit";
import { canDiscoverByPhone } from "@/server/services/relationship.service";
import { phoneSearchSchema } from "@/validators/search";
import { Errors, jsonOk } from "@/server/lib/api-response";

/**
 * Phone-number search. On success, returns a PersonalProfileSummary —
 * enough to open a chat and render the chat header. Never returns the raw
 * phone number back to the client. Deliberately indistinguishable between
 * "no such account" and "found but discovery disabled", so this endpoint
 * can't be used to enumerate which numbers are registered.
 */
export async function POST(req: NextRequest) {
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = phoneSearchSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid phone number.");

  const rateLimit = await checkPhoneSearchRateLimit(viewerId);
  if (!rateLimit.allowed) return Errors.rateLimited(rateLimit.resetAt);

  await connectToDatabase();
  const target = await User.findOne({ phoneNumber: parsed.data.phoneNumber }).select(
    "_id name username avatarUrl bio privacy"
  );

  if (!target) return jsonOk({ found: false });

  const discoverable = await canDiscoverByPhone(viewerId, target._id);
  if (!discoverable.allowed) return jsonOk({ found: false });

  return jsonOk({
    found: true,
    profile: {
      userId: target._id.toString(),
      name: target.name,
      username: target.username,
      avatarUrl: target.avatarUrl ?? null,
      bio: target.bio ?? null,
    },
  });
}
