import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { getCurrentUserId } from "@/server/lib/session";
import { Errors, jsonOk } from "@/server/lib/api-response";

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Errors.unauthorized();

  await connectToDatabase();
  // phoneNumber is select:false by default; it's the viewer's OWN number here.
  const user = await User.findById(userId).select("+phoneNumber");
  if (!user) return Errors.notFound("Account");

  const channel = user.hasChannel ? await ChannelProfile.findOne({ userId }) : null;

  return jsonOk({
    user: {
      userId: user._id.toString(),
      email: user.email,
      name: user.name,
      username: user.username,
      avatarUrl: user.avatarUrl ?? null,
      bio: user.bio ?? null,
      hasChannel: user.hasChannel,
      phoneNumber: user.phoneVerified ? (user.phoneNumber ?? null) : null,
      phoneVerified: user.phoneVerified,
      privacy: user.privacy,
      // Phase DEMO: set for "Try the demo" accounts (the banner, and hand-offs between the two apps).
      demo: user.demo?.role === "visitor" && user.demo.expiresAt ? { expiresAt: user.demo.expiresAt.toISOString() } : null,
    },
    channelProfile: channel
      ? {
          username: channel.username,
          displayName: channel.displayName,
          bio: channel.bio ?? null,
          avatarUrl: channel.avatarUrl ?? null,
          coverUrl: channel.coverUrl ?? null,
          followerCount: channel.followerCount,
          followingCount: channel.followingCount,
          videoCount: channel.videoCount,
        }
      : null,
  });
}
