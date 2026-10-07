import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Block } from "@/models/Relationship";
import { User } from "@/models/User";
import { consumeSettingsRateLimit } from "@/server/services/settings.service";

/**
 * Phase 14 — blocking and unblocking. A block is just the Block row: every
 * read path already checks it in both directions (relationship.service.ts —
 * messages, calls, status, channels, profiles, search; notification.service
 * — nothing new is created, older rows are hidden). Nothing is deleted on a
 * block (follows, chats, notifications), so unblocking restores everything
 * as it was.
 */

export interface BlockedUserView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  blockedAt: string;
}

export type BlockResult =
  | { ok: true; blocked: boolean }
  | { ok: false; reason: "self" | "not_found" }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export async function blockUser(userId: string | Types.ObjectId, targetId: string): Promise<BlockResult> {
  const me = toId(userId);
  if (!Types.ObjectId.isValid(targetId)) return { ok: false, reason: "not_found" };
  const target = new Types.ObjectId(targetId);
  if (target.equals(me)) return { ok: false, reason: "self" };
  await connectToDatabase();
  if (!(await User.exists({ _id: target }))) return { ok: false, reason: "not_found" };
  const limit = await consumeSettingsRateLimit(me);
  if (!limit.ok) return limit;

  await Block.updateOne({ blockerId: me, blockedId: target }, { $setOnInsert: { blockerId: me, blockedId: target } }, { upsert: true });
  return { ok: true, blocked: true };
}

export async function unblockUser(userId: string | Types.ObjectId, targetId: string): Promise<BlockResult> {
  const me = toId(userId);
  if (!Types.ObjectId.isValid(targetId)) return { ok: false, reason: "not_found" };
  await connectToDatabase();
  const limit = await consumeSettingsRateLimit(me);
  if (!limit.ok) return limit;

  // Only your own block can be lifted — someone else's block of you is untouched.
  await Block.deleteOne({ blockerId: me, blockedId: new Types.ObjectId(targetId) });
  return { ok: true, blocked: false };
}

/** The people you've blocked, most recent first. */
export async function listBlockedUsers(userId: string | Types.ObjectId): Promise<BlockedUserView[]> {
  await connectToDatabase();
  const blocks = await Block.find({ blockerId: toId(userId) }).sort({ createdAt: -1 }).limit(500).lean();
  if (blocks.length === 0) return [];
  const users = await User.find({ _id: { $in: blocks.map((b) => b.blockedId) } }).select("name username avatarUrl").lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return blocks.flatMap((b) => {
    const user = byId.get(b.blockedId.toString());
    if (!user) return [];
    return [
      {
        userId: user._id.toString(),
        name: user.name,
        username: user.username,
        avatarUrl: user.avatarUrl ?? null,
        blockedAt: b.createdAt.toISOString(),
      },
    ];
  });
}
