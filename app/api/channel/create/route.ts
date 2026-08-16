import { NextRequest } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { createChannelSchema } from "@/validators/auth";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  const body = await req.json().catch(() => null);
  const parsed = createChannelSchema.safeParse(body);
  if (!parsed.success) return Errors.badRequest(parsed.error.errors[0]?.message ?? "Invalid channel profile.");

  await connectToDatabase();

  const existing = await ChannelProfile.exists({ userId });
  if (existing) return Errors.badRequest("You already have a channel.");

  const usernameTaken = await ChannelProfile.exists({ username: parsed.data.username });
  if (usernameTaken) return Errors.badRequest("That channel username is already taken.");

  const channel = await ChannelProfile.create({
    userId,
    username: parsed.data.username,
    displayName: parsed.data.displayName,
    bio: parsed.data.bio,
  });

  await User.updateOne({ _id: userId }, { $set: { hasChannel: true } });

  return jsonOk({
    channelProfile: {
      userId: channel.userId.toString(),
      username: channel.username,
      displayName: channel.displayName,
      bio: channel.bio ?? null,
    },
  });
}
