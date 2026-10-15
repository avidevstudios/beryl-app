import { NextRequest } from "next/server";
import { z } from "zod";
import { connectToDatabase } from "@/lib/mongodb";
import { Follow } from "@/models/Relationship";
import { ChannelProfile } from "@/models/ChannelProfile";
import { getCurrentUserId } from "@/server/lib/session";
import { canFollow, syncFriendship, getRelationshipState } from "@/server/services/relationship.service";
import { createNotification, removeFollowNotifications } from "@/server/services/notification.service";
import { Errors, jsonOk } from "@/server/lib/api-response";

const paramsSchema = z.object({ targetUserId: z.string().length(24) });

export async function POST(req: NextRequest, props: { params: Promise<{ targetUserId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid user id.");
  const { targetUserId } = parsed.data;

  const permission = await canFollow(viewerId, targetUserId);
  if (!permission.allowed) return Errors.forbidden(permission.reason);

  await connectToDatabase();
  await Follow.updateOne(
    { followerId: viewerId, followingId: targetUserId },
    { $setOnInsert: { followerId: viewerId, followingId: targetUserId } },
    { upsert: true }
  );

  // Keep denormalized channel follower/following counts in sync.
  await Promise.all([
    ChannelProfile.updateOne({ userId: targetUserId }, { $inc: { followerCount: 1 } }),
    ChannelProfile.updateOne({ userId: viewerId }, { $inc: { followingCount: 1 } }),
  ]);

  await syncFriendship(viewerId, targetUserId);
  const state = await getRelationshipState(viewerId, targetUserId);

  // Phase 11: "started following you", or "followed you back" once it's mutual. One row per
  // follower, never across a block; a re-follow inside the cooldown doesn't re-notify. Never throws.
  await createNotification({
    recipientId: targetUserId,
    actorId: viewerId,
    type: state.isFriend ? "friendship" : "follow",
  });

  return jsonOk({ isFollowing: true, isFriend: state.isFriend });
}

export async function DELETE(req: NextRequest, props: { params: Promise<{ targetUserId: string }> }) {
  const params = await props.params;
  const viewerId = await getCurrentUserId();
  if (!viewerId) return Errors.unauthorized();

  const parsed = paramsSchema.safeParse(params);
  if (!parsed.success) return Errors.badRequest("Invalid user id.");
  const { targetUserId } = parsed.data;

  await connectToDatabase();
  const result = await Follow.deleteOne({ followerId: viewerId, followingId: targetUserId });

  if (result.deletedCount > 0) {
    await Promise.all([
      ChannelProfile.updateOne({ userId: targetUserId }, { $inc: { followerCount: -1 } }),
      ChannelProfile.updateOne({ userId: viewerId }, { $inc: { followingCount: -1 } }),
    ]);
    await syncFriendship(viewerId, targetUserId);
    // Phase 11: their "started following you" / "followed you back" no longer holds.
    await removeFollowNotifications(targetUserId, viewerId);
  }

  return jsonOk({ isFollowing: false });
}
