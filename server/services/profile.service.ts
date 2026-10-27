import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { toPresenceView } from "@/server/services/presence.service";
import {
  canViewProfile,
  canMessage,
  resolveCanSeePresence,
  getRelationshipState,
  resolveCanMessage,
} from "@/server/services/relationship.service";
import type { UpdatePersonalProfileInput, UpdateChannelProfileInput } from "@/validators/profile";
import { profileVerifiedName } from "@/server/beryva/names/badge";

export interface PersonalProfileView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  isOnline: boolean | null; // null = hidden by privacy, not "unknown"
  lastSeenAt: string | null;
  /** Phase W-1: their name.beryl, when it resolves on Solana devnet to one of their own wallets. */
  verifiedName: string | null;
  relationship: {
    isSelf: boolean;
    isFollowing: boolean;
    isFollowedBy: boolean;
    isFriend: boolean;
    isBlocked: boolean;
    canMessage: boolean;
  };
}

export type PersonalProfileResult =
  | { ok: true; profile: PersonalProfileView }
  | { ok: false; reason: "blocked" | "not_found" };

/**
 * Builds the Personal Profile DTO — used by the "tap the name/avatar in a
 * chat header" flow (phone-discovered chats) and by GET /api/auth/me for
 * the viewer's own profile. Applies canViewProfile (block check) and
 * canSeeLastSeen (privacy-gated presence) — both from relationship.service.ts,
 * never re-implemented here.
 */
export async function getPersonalProfileView(
  viewerId: string | Types.ObjectId,
  targetUserId: string | Types.ObjectId
): Promise<PersonalProfileResult> {
  await connectToDatabase();

  const permission = await canViewProfile(viewerId, targetUserId);
  if (!permission.allowed) {
    // "self" is always allowed by canViewProfile, so a denial here is
    // always a block — never leak that distinction to the client beyond
    // "not found", to avoid confirming block state to the blocked party.
    return { ok: false, reason: "blocked" };
  }

  const user = await User.findById(targetUserId).select(
    "name username avatarUrl bio isOnline lastSeenAt privacy.whoCanMessage privacy.whoCanSeeLastSeen"
  );
  if (!user) return { ok: false, reason: "not_found" };

  const relationship = await getRelationshipState(viewerId, targetUserId);
  // Phase 9: friends / chat participants only, and only if whoCanSeeLastSeen allows.
  const presence = toPresenceView(
    user,
    resolveCanSeePresence(relationship, user.privacy?.whoCanSeeLastSeen ?? "everyone").allowed
  );

  return {
    ok: true,
    profile: {
      userId: user._id.toString(),
      name: user.name,
      username: user.username,
      avatarUrl: user.avatarUrl ?? null,
      bio: user.bio ?? null,
      isOnline: presence.isOnline,
      lastSeenAt: presence.lastSeenAt,
      verifiedName: await profileVerifiedName(user._id),
      relationship: {
        isSelf: relationship.isSelf,
        isFollowing: relationship.isFollowingTarget,
        isFollowedBy: relationship.isFollowedByTarget,
        isFriend: relationship.isFriend,
        isBlocked: relationship.isBlockedByViewer,
        // Phase 8: the same rule message sending enforces (friends, or the
        // target's whoCanMessage policy) — previously friends-only, which
        // hid Message from people who allow messages from everyone.
        canMessage: resolveCanMessage(relationship, user.privacy?.whoCanMessage ?? "friends").allowed,
      },
    },
  };
}

export async function updatePersonalProfile(
  userId: string | Types.ObjectId,
  input: UpdatePersonalProfileInput
): Promise<void> {
  await connectToDatabase();
  const update: Record<string, unknown> = {};

  if (input.name !== undefined) update.name = input.name;
  if (input.bio !== undefined) update.bio = input.bio;
  if (input.privacy) {
    for (const [key, value] of Object.entries(input.privacy)) {
      if (value !== undefined) update[`privacy.${key}`] = value;
    }
  }

  if (Object.keys(update).length === 0) return;
  await User.updateOne({ _id: userId }, { $set: update });
}

export interface ChannelProfileView {
  userId: string;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  followerCount: number;
  followingCount: number;
  videoCount: number;
  /** Phase W-1: their name.beryl, when it resolves on Solana devnet to one of their own wallets. */
  verifiedName: string | null;
  relationship: {
    isSelf: boolean;
    isFollowing: boolean;
    isFriend: boolean;
    isBlocked: boolean;
    canMessage: boolean;
  };
}

export type ChannelProfileResult =
  | { ok: true; profile: ChannelProfileView }
  | { ok: false; reason: "blocked" | "not_found" };

/**
 * Builds the Channel Profile DTO — the SAME shape used by username
 * search, the channel feed, and (later) video author cards, so there is
 * exactly one place that decides what a channel profile looks like. A
 * channel profile is public by design (that's the point of a channel);
 * the only thing that hides it is a block, same rule as canViewProfile.
 */
export async function getChannelProfileView(
  viewerId: string | Types.ObjectId,
  lookup: { username: string } | { userId: string | Types.ObjectId }
): Promise<ChannelProfileResult> {
  await connectToDatabase();

  const channel =
    "username" in lookup
      ? await ChannelProfile.findOne({ username: lookup.username })
      : await ChannelProfile.findOne({ userId: lookup.userId });

  if (!channel) return { ok: false, reason: "not_found" };

  const permission = await canViewProfile(viewerId, channel.userId);
  if (!permission.allowed) return { ok: false, reason: "blocked" };

  const [relationship, messagePermission, verifiedName] = await Promise.all([
    getRelationshipState(viewerId, channel.userId),
    canMessage(viewerId, channel.userId),
    profileVerifiedName(channel.userId),
  ]);

  return {
    ok: true,
    profile: {
      userId: channel.userId.toString(),
      username: channel.username,
      displayName: channel.displayName,
      bio: channel.bio ?? null,
      avatarUrl: channel.avatarUrl ?? null,
      coverUrl: channel.coverUrl ?? null,
      followerCount: channel.followerCount,
      followingCount: channel.followingCount,
      videoCount: channel.videoCount,
      verifiedName,
      relationship: {
        isSelf: relationship.isSelf,
        isFollowing: relationship.isFollowingTarget,
        isFriend: relationship.isFriend,
        isBlocked: relationship.isBlockedByViewer,
        canMessage: messagePermission.allowed,
      },
    },
  };
}

export async function updateChannelProfile(
  userId: string | Types.ObjectId,
  input: UpdateChannelProfileInput
): Promise<boolean> {
  await connectToDatabase();
  const update: Record<string, unknown> = {};

  if (input.displayName !== undefined) update.displayName = input.displayName;
  if (input.bio !== undefined) update.bio = input.bio;

  if (Object.keys(update).length === 0) return true;

  const result = await ChannelProfile.updateOne({ userId }, { $set: update });
  return result.matchedCount > 0;
}
