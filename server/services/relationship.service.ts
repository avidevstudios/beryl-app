import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Block, Follow, Friendship } from "@/models/Relationship";
import { Chat } from "@/models/Chat";
import { Status, type IStatus } from "@/models/Status";
import { User } from "@/models/User";
import { allow, deny, type PermissionResult, type RelationshipState } from "@/types/relationship";
import { realmSeparatedFrom } from "@/server/demo/realm";

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

/** Canonical, order-independent pair for the Friendship unique index. */
function orderedPair(a: Types.ObjectId, b: Types.ObjectId): [Types.ObjectId, Types.ObjectId] {
  return a.toString() < b.toString() ? [a, b] : [b, a];
}

/**
 * Computes the full relationship between a viewer and MANY targets in a
 * fixed number of queries (independent of how many targets there are) —
 * this is what makes rendering a followers/following list not issue one
 * round-trip per row. getRelationshipState (below) is now just this
 * function called with a single target; there is exactly one
 * implementation of "what is the relationship between two users", not
 * one for the single case and a separate copy for lists.
 */
export async function getRelationshipStates(
  viewerId: string | Types.ObjectId,
  targetIds: (string | Types.ObjectId)[]
): Promise<Map<string, RelationshipState>> {
  await connectToDatabase();
  const viewer = toId(viewerId);

  const result = new Map<string, RelationshipState>();
  const selfState: RelationshipState = {
    isSelf: true,
    isBlockedByViewer: false,
    isBlockedByTarget: false,
    isFollowingTarget: false,
    isFollowedByTarget: false,
    isFriend: false,
    hasExistingChat: false,
  };

  const seen = new Map<string, Types.ObjectId>();
  for (const raw of targetIds) {
    const id = toId(raw);
    const key = id.toString();
    if (id.equals(viewer)) {
      result.set(key, selfState);
    } else if (!seen.has(key)) {
      seen.set(key, id);
    }
  }

  const targets = Array.from(seen.values());
  if (targets.length === 0) return result;

  const [blocksByViewer, blocksOnViewer, followingForward, followingBack, friendships, viewerChats, separated] =
    await Promise.all([
      Block.find({ blockerId: viewer, blockedId: { $in: targets } }).select("blockedId").lean(),
      Block.find({ blockerId: { $in: targets }, blockedId: viewer }).select("blockerId").lean(),
      Follow.find({ followerId: viewer, followingId: { $in: targets } }).select("followingId").lean(),
      Follow.find({ followerId: { $in: targets }, followingId: viewer }).select("followerId").lean(),
      // Friendship docs always store the canonically-ordered pair (see
      // orderedPair/syncFriendship below), so only one branch of this $or
      // ever actually matches in practice — the second is a harmless
      // defensive redundancy, not a second source of truth.
      Friendship.find({
        $or: [
          { userAId: viewer, userBId: { $in: targets } },
          { userAId: { $in: targets }, userBId: viewer },
        ],
      }).lean(),
      Chat.find({ participantIds: viewer }).select("participantIds").lean(),
      // Phase DEMO: demo and real accounts never see each other (server/demo/realm.ts).
      realmSeparatedFrom(viewer, targets),
    ]);

  const blockedByViewerSet = new Set(blocksByViewer.map((b) => b.blockedId.toString()));
  // Phase DEMO: a demo/real pair reads as blocked by the other side, so every check built on this denies it and nothing offers "Unblock".
  const blockedByTargetSet = new Set([...blocksOnViewer.map((b) => b.blockerId.toString()), ...separated]);
  const followingSet = new Set(followingForward.map((f) => f.followingId.toString()));
  const followedBySet = new Set(followingBack.map((f) => f.followerId.toString()));

  const friendSet = new Set<string>();
  for (const f of friendships) {
    const other = f.userAId.equals(viewer) ? f.userBId : f.userAId;
    friendSet.add(other.toString());
  }

  // Every private chat has exactly two participants (schema-enforced) —
  // for each of the viewer's chats, the "other" participant is a chat
  // partner. One query covers every target at once.
  const chatPartnerSet = new Set<string>();
  for (const chat of viewerChats) {
    const other = chat.participantIds.find((p) => !p.equals(viewer));
    if (other) chatPartnerSet.add(other.toString());
  }

  for (const target of targets) {
    const key = target.toString();
    result.set(key, {
      isSelf: false,
      isBlockedByViewer: blockedByViewerSet.has(key),
      isBlockedByTarget: blockedByTargetSet.has(key),
      isFollowingTarget: followingSet.has(key),
      isFollowedByTarget: followedBySet.has(key),
      isFriend: friendSet.has(key),
      hasExistingChat: chatPartnerSet.has(key),
    });
  }

  return result;
}

/**
 * Computes the full relationship between two users. Delegates to
 * getRelationshipStates — every permission function below is ultimately
 * built on that one batch implementation, not a separate single-target
 * copy of the same logic.
 */
export async function getRelationshipState(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<RelationshipState> {
  const states = await getRelationshipStates(viewerId, [targetId]);
  const state = states.get(toId(targetId).toString());
  if (!state) {
    // Unreachable in practice: getRelationshipStates always sets an entry
    // for every id it's given (self or not). Thrown instead of silently
    // returning a default so a real bug here fails loudly, not quietly.
    throw new Error("getRelationshipStates did not return a state for the requested target.");
  }
  return state;
}

/** Call after detecting a new mutual follow (or unfollow) to keep Friendship in sync. */
export async function syncFriendship(
  userId: string | Types.ObjectId,
  otherUserId: string | Types.ObjectId
): Promise<void> {
  await connectToDatabase();
  const u1 = toId(userId);
  const u2 = toId(otherUserId);
  const [a, b] = orderedPair(u1, u2);

  const [followsForward, followsBack] = await Promise.all([
    Follow.exists({ followerId: u1, followingId: u2 }),
    Follow.exists({ followerId: u2, followingId: u1 }),
  ]);

  if (followsForward && followsBack) {
    await Friendship.updateOne(
      { userAId: a, userBId: b },
      { $setOnInsert: { userAId: a, userBId: b } },
      { upsert: true }
    );
  } else {
    await Friendship.deleteOne({ userAId: a, userBId: b });
  }
}

export async function canFollow(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  const state = await getRelationshipState(viewerId, targetId);
  if (state.isSelf) return deny("self");
  if (state.isBlockedByViewer) return deny("blocked");
  if (state.isBlockedByTarget) return deny("blocked_by_target");
  return allow();
}

/**
 * Pure decision function — given an already-computed relationship state
 * and the target's messaging policy, decides if messaging is allowed.
 * Exported so batch call sites (e.g. chat.service.ts's conversation list,
 * which already has both pieces from a single batched query) can reuse
 * the EXACT same rule instead of re-deriving an approximation of it.
 */
export function resolveCanMessage(
  state: RelationshipState,
  whoCanMessagePolicy: "everyone" | "contacts" | "friends"
): PermissionResult {
  if (state.isSelf) return deny("self");
  if (state.isBlockedByViewer) return deny("blocked");
  if (state.isBlockedByTarget) return deny("blocked_by_target");
  if (state.isFriend) return allow();
  if (whoCanMessagePolicy === "everyone") return allow();
  // "contacts": honor pre-existing chats (e.g. phone-discovered chats that
  // predate a formal mutual follow) so existing conversations don't break.
  if (whoCanMessagePolicy === "contacts" && state.hasExistingChat) return allow();
  return deny("not_friends");
}

export async function canMessage(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  const state = await getRelationshipState(viewerId, targetId);
  await connectToDatabase();
  const target = await User.findById(toId(targetId)).select("privacy.whoCanMessage").lean();
  const policy = target?.privacy?.whoCanMessage ?? "friends";
  return resolveCanMessage(state, policy);
}

export async function canCall(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  // Calling requires the same trust level as messaging, re-checked
  // independently at call time in case privacy settings changed since the
  // chat was opened.
  return canMessage(viewerId, targetId);
}

/**
 * Phase 13a — the status audience rule, as a pure function of an
 * already-computed relationship state (viewer → author), so the status feed
 * can check many statuses with one batched relationship lookup:
 * - never across a block, either way;
 * - "friends": a friend; "followers": anyone following the author;
 * - "custom" (selected friends): on the list AND still a friend.
 */
export function resolveCanViewStatus(
  state: RelationshipState,
  status: Pick<IStatus, "privacy" | "customAudienceIds">,
  viewerId: Types.ObjectId
): PermissionResult {
  if (state.isSelf) return allow();
  if (state.isBlockedByViewer || state.isBlockedByTarget) return deny("blocked");
  switch (status.privacy) {
    case "friends":
      return state.isFriend ? allow() : deny("private_status");
    case "followers":
      return state.isFollowingTarget ? allow() : deny("private_status");
    case "custom": {
      const inAudience = (status.customAudienceIds ?? []).some((id) => (id as unknown as Types.ObjectId).equals(viewerId));
      if (!inAudience) return deny("not_in_audience");
      return state.isFriend ? allow() : deny("private_status");
    }
    default:
      return deny("private_status");
  }
}

export async function canViewStatus(
  viewerId: string | Types.ObjectId,
  status: Pick<IStatus, "authorId" | "privacy" | "customAudienceIds">
): Promise<PermissionResult> {
  const authorId = status.authorId as unknown as Types.ObjectId;
  const state = await getRelationshipState(viewerId, authorId);
  return resolveCanViewStatus(state, status, toId(viewerId));
}

/**
 * Governs whether viewerId may see targetId's isOnline/lastSeenAt fields
 * (privacy.whoCanSeeLastSeen: "everyone" | "contacts" | "nobody").
 * "contacts" is treated the same way it is elsewhere in this service —
 * an existing chat or a formal friendship both count.
 */
export async function canSeeLastSeen(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  const state = await getRelationshipState(viewerId, targetId);
  if (state.isSelf) return allow();
  if (state.isBlockedByViewer || state.isBlockedByTarget) return deny("blocked");

  await connectToDatabase();
  const target = await User.findById(toId(targetId)).select("privacy.whoCanSeeLastSeen").lean();
  const policy = target?.privacy?.whoCanSeeLastSeen ?? "everyone";

  if (policy === "everyone") return allow();
  if (policy === "contacts" && (state.hasExistingChat || state.isFriend)) return allow();

  return deny("last_seen_hidden");
}

/**
 * Phase 9 — presence (online dot + last seen) is only ever shown to the
 * user's friends or chat participants (never strangers, never across a
 * block), AND only when the target's existing whoCanSeeLastSeen setting
 * allows it: "nobody" hides it from everyone; "everyone"/"contacts" both
 * mean "friends and chat participants" here, since presence is never
 * exposed beyond that circle. Pure, so batch callers (chat list) reuse
 * the exact same rule.
 */
export function resolveCanSeePresence(
  state: RelationshipState,
  whoCanSeeLastSeen: "everyone" | "contacts" | "nobody"
): PermissionResult {
  if (state.isSelf) return allow();
  if (state.isBlockedByViewer || state.isBlockedByTarget) return deny("blocked");
  if (!state.isFriend && !state.hasExistingChat) return deny("last_seen_hidden");
  if (whoCanSeeLastSeen === "nobody") return deny("last_seen_hidden");
  return allow();
}

export async function canSeePresence(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  const state = await getRelationshipState(viewerId, targetId);
  await connectToDatabase();
  const target = await User.findById(toId(targetId)).select("privacy.whoCanSeeLastSeen").lean();
  return resolveCanSeePresence(state, target?.privacy?.whoCanSeeLastSeen ?? "everyone");
}

export async function canViewProfile(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  const state = await getRelationshipState(viewerId, targetId);
  if (state.isSelf) return allow();
  if (state.isBlockedByViewer || state.isBlockedByTarget) return deny("blocked");
  return allow();
}

/**
 * Server-side check for whether `viewerId` may resolve `targetId`'s raw
 * phone number via phone search, based on the target's own privacy setting.
 * Does not by itself confirm existence — callers must still return a
 * generic "not found" for both "no such number" and "found but hidden" so
 * this setting can't be used to enumerate accounts.
 */
export async function canDiscoverByPhone(
  viewerId: string | Types.ObjectId,
  targetId: string | Types.ObjectId
): Promise<PermissionResult> {
  await connectToDatabase();
  const target = await User.findById(toId(targetId)).select("privacy.findByPhone").lean();
  if (!target) return deny("not_found");
  // Phase DEMO: a demo account and a real account can't find each other by phone either.
  if ((await realmSeparatedFrom(viewerId, [targetId])).size > 0) return deny("not_found");

  const policy = target.privacy?.findByPhone ?? "everyone";
  if (policy === "nobody") return deny("phone_discovery_disabled");

  if (policy === "contacts") {
    const state = await getRelationshipState(viewerId, targetId);
    if (!state.hasExistingChat && !state.isFriend) return deny("phone_discovery_disabled");
  }

  return allow();
}
