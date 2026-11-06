import { noticeHref } from "@/lib/notices";
import { realmSeparatedPair, withRealmHidden } from "@/server/demo/realm";
import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Notification, type INotification } from "@/models/Misc";
import { Block } from "@/models/Relationship";
import { User } from "@/models/User";
import { Group, GroupMember } from "@/models/Group";
import { Chat } from "@/models/Chat";
import { Community } from "@/models/Community";
import { getRelationshipStates } from "@/server/services/relationship.service";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import { userTopic } from "@/server/services/realtime/user-topic.service";
import { encodeCursor, decodeCursor, cursorFilter } from "@/server/lib/cursor-pagination";
import { rateLimiter } from "@/server/lib/rate-limit";
import { NOTIFICATION_PREF_FOR_TYPE } from "@/lib/notification-prefs";

/**
 * Phase 11 — in-app notifications. Created by the services where the
 * thing happens (follow route, group.service, message-actions.service),
 * delivered live on user:{userId} as notification:new, and listed from
 * MongoDB. Never for ordinary messages (those reach the user through the
 * unified list instead).
 *
 * Blocks: nothing is created between users who block each other (either
 * direction), and anything created earlier from someone now blocked is
 * filtered out of every read — the list, the unread count and mark-read.
 */

export const APP_NOTIFICATION_TYPES = [
  "follow",
  "friendship",
  "group_added",
  "group_admin",
  "message_reaction",
  // Phase 12 — join approvals: admins get group_join_request (actor = the requester), the requester gets group_join_approved.
  "group_join_request",
  "group_join_approved",
  // Phase 12b — you missed a call (no answer, the caller hung up while ringing, or you were busy).
  "missed_call",
  // Phase 12c — you were rung for a group call and never joined it.
  "missed_group_call",
  // Phase 13b — on your channel videos (actor = who liked / commented).
  "video_like",
  "video_comment",
  // Phase C-2 — communities: on your posts (actor = who replied / liked / reposted / mentioned you),
  // your approved request, and for moderators new join requests and reports (the reporter isn't shown).
  "community_reply",
  "community_like",
  "community_repost",
  "community_mention",
  "community_join_request",
  "community_join_approved",
  "community_report",
] as const;
export type AppNotificationType = (typeof APP_NOTIFICATION_TYPES)[number];

/**
 * Phase I-3: security alerts about the person's own account (a Beryva
 * wallet linked or unlinked). Kept apart from APP_NOTIFICATION_TYPES on
 * purpose: no other person is involved and there's no Settings switch for
 * them, so they can't be turned off. Created by createSecurityNotification.
 */
// Phase A-1: "beryl_notice" (a review result, a warning, a removed post) is sent the same way and can't be switched off either.
export const SECURITY_NOTIFICATION_TYPES = ["beryva_wallet_linked", "beryva_wallet_unlinked", "beryva_security", "beryl_notice"] as const;
export type SecurityNotificationType = (typeof SECURITY_NOTIFICATION_TYPES)[number];
/**
 * Phase I-5: Beryva payments: your send went out, confirmed or failed, or
 * crypto arrived in your Beryva wallet. Like a bank's receipts they can't
 * be switched off. `detail` is "event|amount|symbol", `entityId` the
 * history row the receipt opens. Created by createPaymentNotification.
 */
export const PAYMENT_NOTIFICATION_TYPES = ["beryva_payment"] as const;
/** Phase I-7: naira events, sent as beryva_payment with a naira operation as the entity. */
export type NairaNotificationEvent =
  | "naira_deposit"
  | "naira_received_from"
  | "naira_sent"
  | "naira_payout_done"
  | "naira_payout_failed"
  | "naira_buy_done"
  | "naira_buy_failed"
  | "naira_sell_done"
  | "naira_sell_failed";
/** Phase W-2: tips and paid-post sales, for the creator; a tip sent or a post unlocked, for the payer. */
export type CreatorNotificationEvent = "tip_received" | "sale_received" | "tip_sent" | "purchase_done";
/** Phase I-8: every step of a P2P order, for the buyer and the seller. `detail` is "event|ref|amount". */
export type P2pNotificationEvent =
  | "p2p_order_opened"
  | "p2p_escrow_funded"
  | "p2p_marked_paid"
  | "p2p_released"
  | "p2p_refunded"
  | "p2p_cancelled"
  | "p2p_expired"
  | "p2p_dispute_opened"
  | "p2p_resolved_buyer"
  | "p2p_resolved_seller"
  | "p2p_message";
const LISTED_NOTIFICATION_TYPES: readonly string[] = [...APP_NOTIFICATION_TYPES, ...SECURITY_NOTIFICATION_TYPES, ...PAYMENT_NOTIFICATION_TYPES];

export const NOTIFICATION_READ_RATE_LIMIT = { limit: 120, windowSeconds: 60 };
export const NOTIFICATION_READ_ALL_RATE_LIMIT = { limit: 20, windowSeconds: 60 };

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export interface NotificationView {
  notificationId: string;
  type: AppNotificationType | SecurityNotificationType | "beryva_payment";
  read: boolean;
  createdAt: string;
  actor: { userId: string; name: string; username: string; avatarUrl: string | null } | null;
  group: { groupId: string; name: string } | null;
  chatId: string | null;
  emoji: string | null;
  /** Phase 12b — missed_call: which kind of call. */
  callType: "voice" | "video" | null;
  /** Phase C-2 — community_* types. */
  community: { communityId: string; slug: string; name: string } | null;
  /** Phase I-3: beryva_wallet_*: the wallet's short address. */
  detail: string | null;
  /** Where clicking it goes — null if the target no longer exists. */
  href: string | null;
}

export interface CreateNotificationInput {
  recipientId: string | Types.ObjectId;
  actorId: string | Types.ObjectId;
  type: AppNotificationType;
  groupId?: Types.ObjectId;
  chatId?: Types.ObjectId;
  /** message_reaction: the reacted-to message. */
  messageId?: Types.ObjectId;
  emoji?: string;
  /** missed_call: the call and its kind. */
  callId?: Types.ObjectId;
  /** Phase 13b — video_like / video_comment: the video. */
  videoId?: Types.ObjectId;
  callType?: "voice" | "video";
  /** Phase C-2 — community_* types: the community, and the post (the reply itself for community_reply). */
  communityId?: Types.ObjectId;
  communityPostId?: Types.ObjectId;
}

/**
 * One row per (recipient, source), enforced by a unique index on
 * dedupeKey: a re-follow, follow→friendship, re-add or changed reaction
 * updates that row instead of piling up, and concurrent requests upsert
 * into the same row instead of racing a delete + insert.
 */
function dedupeKey(recipient: Types.ObjectId, actor: Types.ObjectId, input: Omit<CreateNotificationInput, "recipientId">): string {
  switch (input.type) {
    case "follow":
    case "friendship":
      return `follow:${recipient}:${actor}`;
    case "group_added":
    case "group_admin":
      return `${input.type}:${recipient}:${input.groupId?.toString() ?? ""}`;
    case "message_reaction":
      return `reaction:${recipient}:${actor}:${input.messageId?.toString() ?? ""}`;
    case "group_join_request":
      return `join_request:${recipient}:${input.groupId?.toString() ?? ""}:${actor}`;
    case "group_join_approved":
      return `join_approved:${recipient}:${input.groupId?.toString() ?? ""}`;
    case "missed_call":
      // One row per caller: repeated missed calls from the same person update it (and the cooldown keeps them quiet).
      return `missed_call:${recipient}:${actor}`;
    case "missed_group_call":
      // One row per group: repeated missed calls in the same group update it.
      return `missed_group_call:${recipient}:${input.groupId?.toString() ?? ""}`;
    case "video_like":
    case "video_comment":
      // One row per person per video (more comments from them update it, quietly inside the cooldown).
      return `${input.type}:${recipient}:${input.videoId?.toString() ?? ""}:${actor}`;
    case "community_reply":
    case "community_mention":
      // One row per reply or post: each one is its own conversation.
      return `${input.type}:${recipient}:${input.communityPostId?.toString() ?? ""}`;
    case "community_like":
    case "community_repost":
      // One row per person per post (unlike / like again updates it quietly).
      return `${input.type}:${recipient}:${input.communityPostId?.toString() ?? ""}:${actor}`;
    case "community_join_request":
      return `community_join_request:${recipient}:${input.communityId?.toString() ?? ""}:${actor}`;
    case "community_join_approved":
      return `community_join_approved:${recipient}:${input.communityId?.toString() ?? ""}`;
    case "community_report":
      // One row per reported post per moderator, whoever reported it.
      return `community_report:${recipient}:${input.communityPostId?.toString() ?? ""}`;
  }
}

/**
 * Anti-spam: per actor + source (dedupeKey), only the first notification
 * in each window comes back unread and is pushed live. Repeats inside the
 * window (reaction off/on, unfollow/follow, remove/re-add) still keep the
 * row accurate — re-created or updated — but quietly: no new unread, no
 * push, no desktop popup. Uses the shared fixed-window rate limiter.
 */
export const NOTIFICATION_COOLDOWN_SECONDS = 10 * 60;

async function firstInCooldown(actor: Types.ObjectId, key: string): Promise<boolean> {
  const result = await rateLimiter.consume(`notify:${actor}:${key}`, 1, NOTIFICATION_COOLDOWN_SECONDS);
  return result.allowed;
}

/** Notifications are a side effect: a failure is logged and never fails the action that caused it. */
async function safely(what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[notifications] ${what} failed — the action itself succeeded.`, err instanceof Error ? err.message : err);
  }
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: number; writeErrors?: { code?: number }[] };
  return e.code === 11000 || Boolean(e.writeErrors?.some((w) => w.code === 11000));
}

/** Creates (or refreshes) a notification and pushes it live. No-op for yourself or across a block. Never throws. */
export async function createNotification(input: CreateNotificationInput): Promise<void> {
  const { recipientId, ...rest } = input;
  await createNotifications([recipientId], rest);
}

/**
 * Many recipients, same event (e.g. several people added to a group): one
 * block lookup, one bulk upsert, one batched broadcast. Never throws.
 */
export async function createNotifications(
  recipientIds: (string | Types.ObjectId)[],
  input: Omit<CreateNotificationInput, "recipientId">
): Promise<void> {
  await safely(`creating ${input.type}`, async () => {
    await connectToDatabase();
    const actor = toId(input.actorId);
    const unique = Array.from(new Map(recipientIds.map((id) => toId(id)).map((id) => [id.toString(), id])).values());
    const candidates = unique.filter((id) => !id.equals(actor));
    if (candidates.length === 0) return;

    const states = await getRelationshipStates(actor, candidates);
    const unblocked = candidates.filter((id) => {
      const state = states.get(id.toString());
      return state && !state.isBlockedByViewer && !state.isBlockedByTarget;
    });
    if (unblocked.length === 0) return;

    // Phase 14: a type switched off in Settings → Notifications creates nothing — no row, no push.
    const prefKey = NOTIFICATION_PREF_FOR_TYPE[input.type];
    const optedOut = await User.find({ _id: { $in: unblocked }, [`notificationPrefs.${prefKey}`]: false }).select("_id").lean();
    const recipients = unblocked.filter((id) => !optedOut.some((u) => u._id.equals(id)));
    if (recipients.length === 0) return;

    const entries = await Promise.all(
      recipients.map(async (recipient) => {
        const key = dedupeKey(recipient, actor, input);
        return { recipient, key, fresh: await firstInCooldown(actor, key) };
      })
    );

    const now = new Date();
    const fields = {
      actorId: actor,
      type: input.type,
      ...(input.groupId ? { groupId: input.groupId } : {}),
      ...(input.chatId ? { chatId: input.chatId } : {}),
      ...(input.messageId ? { entityId: input.messageId, entityType: "message" } : {}),
      ...(input.emoji ? { emoji: input.emoji } : {}),
      ...(input.callId ? { entityId: input.callId, entityType: `call_${input.callType ?? "voice"}` } : {}),
      ...(input.videoId ? { entityId: input.videoId, entityType: "video" } : {}),
      ...(input.communityId ? { communityId: input.communityId } : {}),
      ...(input.communityPostId ? { entityId: input.communityPostId, entityType: "community_post" } : {}),
    };
    const ops = entries.map(({ recipient, key, fresh }) => ({
      updateOne: {
        filter: { dedupeKey: key },
        update: fresh
          ? { $set: { ...fields, userId: recipient, dedupeKey: key, read: false, createdAt: now } }
          : { $set: { ...fields, userId: recipient, dedupeKey: key }, $setOnInsert: { read: true, createdAt: now } },
        upsert: true,
        timestamps: false,
      },
    }));
    try {
      await Notification.bulkWrite(ops, { ordered: false });
    } catch (err) {
      // Two concurrent upserts of a new key: one inserts, the other hits the unique index — retrying updates that row.
      if (!isDuplicateKeyError(err)) throw err;
      await Notification.bulkWrite(ops, { ordered: false });
    }

    const freshKeys = entries.filter((e) => e.fresh).map((e) => e.key);
    if (freshKeys.length === 0) return;
    const rows = await Notification.find({ dedupeKey: { $in: freshKeys } }).lean<LeanNotification[]>();
    const views = await toViews(rows);
    const messages = await Promise.all(
      rows.map(async (row, i) => {
        // `muted` lets the client skip a desktop notification for a reaction inside a muted chat/group.
        const muted = await isConversationMutedFor(row.userId, input);
        return { channel: userTopic(row.userId), event: "notification:new", payload: { ...views[i], muted } };
      })
    );
    await realtimeProvider.publishMany(messages);
  });
}

/**
 * Phase I-5: one payment event for one history row, once (the dedupe key
 * is the row and the event, and the row is only inserted, never reset).
 * The actor is the other person when they're on Beryl (so blocks hide it),
 * or the recipient themselves. Pushed live. Never throws.
 */
export async function createPaymentNotification(input: {
  userId: string | Types.ObjectId;
  actorId?: Types.ObjectId | null;
  event: "sent" | "confirmed" | "failed" | "received" | "received_from" | "swap_sent" | "swap_confirmed" | "swap_failed" | NairaNotificationEvent | CreatorNotificationEvent | P2pNotificationEvent;
  detail: string;
  transferId: Types.ObjectId;
  /** Phase I-7: "naira_op" when `transferId` is a naira operation (its receipt is /wallet/naira/op/…). */
  entityType?: "beryva_transfer" | "naira_op" | "p2p_order";
}): Promise<void> {
  await safely("creating beryva_payment", async () => {
    await connectToDatabase();
    const userId = toId(input.userId);
    const actorId = input.actorId ?? userId;
    if (!actorId.equals(userId)) {
      const blocked = await Block.exists({ $or: [{ blockerId: userId, blockedId: actorId }, { blockerId: actorId, blockedId: userId }] });
      if (blocked || (await realmSeparatedPair(userId, actorId))) return;
    }
    // Phase I-8: a P2P order's events go to both sides, so its key also names the recipient.
    const key = `beryva_payment:${input.transferId.toString()}:${input.event}${input.entityType === "p2p_order" ? `:${userId.toString()}` : ""}`;
    const now = new Date();
    const res = await Notification.updateOne(
      { dedupeKey: key },
      {
        $setOnInsert: {
          userId,
          actorId,
          type: "beryva_payment",
          detail: input.detail.slice(0, 64),
          entityId: input.transferId,
          entityType: input.entityType ?? "beryva_transfer",
          dedupeKey: key,
          read: false,
          createdAt: now,
        },
      },
      { upsert: true, timestamps: false }
    ).catch((err) => {
      if (isDuplicateKeyError(err)) return { upsertedCount: 0 };
      throw err;
    });
    if (!res.upsertedCount) return;
    const row = await Notification.findOne({ dedupeKey: key }).lean<LeanNotification>();
    if (!row) return;
    const [view] = await toViews([row]);
    if (view) await realtimeProvider.publishMany([{ channel: userTopic(userId), event: "notification:new", payload: { ...view, muted: false } }]);
  });
}

/**
 * Phase I-3: a security alert about the person's own account (a wallet
 * linked or unlinked). Unlike every other notification there's no other
 * person: it can't be blocked or switched off in Settings, and it's always
 * unread and pushed live. Never throws.
 */
export async function createSecurityNotification(input: {
  userId: string | Types.ObjectId;
  type: SecurityNotificationType;
  detail: string;
}): Promise<void> {
  await safely(`creating ${input.type}`, async () => {
    await connectToDatabase();
    const userId = toId(input.userId);
    const row = await Notification.create({
      userId,
      actorId: userId,
      type: input.type,
      detail: input.detail.slice(0, 64),
      dedupeKey: `${input.type}:${userId}:${new Types.ObjectId().toString()}`,
      read: false,
    });
    const [view] = await toViews([row.toObject() as LeanNotification]);
    if (view) await realtimeProvider.publishMany([{ channel: userTopic(userId), event: "notification:new", payload: { ...view, muted: false } }]);
  });
}

async function isConversationMutedFor(recipient: Types.ObjectId, input: Omit<CreateNotificationInput, "recipientId">): Promise<boolean> {
  if (input.type !== "message_reaction") return false;
  if (input.chatId) return Boolean(await Chat.exists({ _id: input.chatId, mutedBy: recipient }));
  if (input.groupId) {
    return Boolean(await GroupMember.exists({ groupId: input.groupId, userId: recipient, mutedUntil: { $gt: new Date() } }));
  }
  return false;
}

/** A reaction was removed: its notification goes too. Never throws. */
export async function removeReactionNotification(
  recipientId: string | Types.ObjectId,
  actorId: string | Types.ObjectId,
  messageId: Types.ObjectId
): Promise<void> {
  await safely("removing a reaction notification", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ userId: toId(recipientId), actorId: toId(actorId), type: "message_reaction", entityId: messageId });
  });
}

/** An unfollow: the follower's follow/friendship notification to the person they unfollowed goes. Never throws. */
export async function removeFollowNotifications(
  recipientId: string | Types.ObjectId,
  actorId: string | Types.ObjectId
): Promise<void> {
  await safely("removing follow notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ userId: toId(recipientId), actorId: toId(actorId), type: { $in: ["follow", "friendship"] } });
  });
}

type GroupNotificationType = "group_added" | "group_admin" | "group_join_request" | "group_join_approved";

/**
 * Group notifications that no longer hold for these users: by default all
 * of them (members who left or were removed); a demoted admin passes
 * group_admin + group_join_request. Never throws.
 */
export async function removeGroupNotifications(
  groupId: Types.ObjectId,
  userIds: (string | Types.ObjectId)[],
  types: GroupNotificationType[] = ["group_added", "group_admin", "group_join_request", "group_join_approved"]
): Promise<void> {
  await safely("removing group notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ groupId, userId: { $in: userIds.map((id) => toId(id)) }, type: { $in: types } });
  });
}

/** Phase 12 — a join request was approved, declined or cancelled: every admin's "X requested to join" row goes. Never throws. */
export async function removeJoinRequestNotifications(groupId: Types.ObjectId, requesterIds: (string | Types.ObjectId)[]): Promise<void> {
  await safely("removing join request notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({
      groupId,
      type: "group_join_request",
      actorId: { $in: requesterIds.map((id) => toId(id)) },
    });
  });
}

/** Phase 13b — a like taken back, or someone's last comment on a video deleted: their row for that video goes. Never throws. */
export async function removeVideoNotification(
  type: "video_like" | "video_comment",
  recipientId: Types.ObjectId,
  actorId: Types.ObjectId,
  videoId: Types.ObjectId
): Promise<void> {
  await safely(`removing a ${type} notification`, async () => {
    await connectToDatabase();
    await Notification.deleteMany({ type, userId: recipientId, actorId, entityId: videoId });
  });
}

/** Phase 13b — a deleted video takes its like/comment notifications with it. Never throws. */
export async function removeNotificationsForVideo(videoId: Types.ObjectId): Promise<void> {
  await safely("removing a deleted video's notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ type: { $in: ["video_like", "video_comment"] }, entityId: videoId });
  });
}

/** A deleted group takes every notification pointing at it (added, admin, reactions, join requests). Never throws. */
export async function removeNotificationsForGroup(groupId: Types.ObjectId): Promise<void> {
  await safely("removing a deleted group's notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ groupId });
  });
}

type LeanNotification = Pick<
  INotification,
  "_id" | "userId" | "type" | "read" | "createdAt" | "actorId" | "groupId" | "chatId" | "emoji" | "entityType" | "entityId" | "communityId" | "detail"
>;

async function blockedUserIds(userId: Types.ObjectId): Promise<Types.ObjectId[]> {
  const blocks = await Block.find({ $or: [{ blockerId: userId }, { blockedId: userId }] }).select("blockerId blockedId").lean();
  // Phase DEMO: nothing from the other side of demo mode is listed.
  return withRealmHidden(userId, blocks.map((b) => (b.blockerId.equals(userId) ? b.blockedId : b.blockerId)));
}

async function visibleFilter(userId: Types.ObjectId): Promise<FilterQuery<INotification>> {
  const blocked = await blockedUserIds(userId);
  return { userId, type: { $in: LISTED_NOTIFICATION_TYPES }, ...(blocked.length > 0 ? { actorId: { $nin: blocked } } : {}) };
}

async function toViews(rows: LeanNotification[]): Promise<NotificationView[]> {
  const actorIds = rows.map((r) => r.actorId).filter((id): id is Types.ObjectId => Boolean(id));
  const groupIds = rows.map((r) => r.groupId).filter((id): id is Types.ObjectId => Boolean(id));
  const communityIds = rows.map((r) => r.communityId).filter((id): id is Types.ObjectId => Boolean(id));
  const [actors, groups, communities] = await Promise.all([
    actorIds.length > 0 ? User.find({ _id: { $in: actorIds } }).select("name username avatarUrl").lean() : [],
    groupIds.length > 0 ? Group.find({ _id: { $in: groupIds } }).select("name").lean() : [],
    communityIds.length > 0 ? Community.find({ _id: { $in: communityIds } }).select("name slug").lean() : [],
  ]);
  const actorById = new Map(actors.map((u) => [u._id.toString(), u]));
  const groupById = new Map(groups.map((g) => [g._id.toString(), g]));
  const communityById = new Map(communities.map((c) => [c._id.toString(), c]));

  return rows.map((row) => {
    const actor = row.actorId ? actorById.get(row.actorId.toString()) : undefined;
    const group = row.groupId ? groupById.get(row.groupId.toString()) : undefined;
    const community = row.communityId ? communityById.get(row.communityId.toString()) : undefined;
    const type = row.type as AppNotificationType | SecurityNotificationType | "beryva_payment";
    let href: string | null = null;
    if (type === "follow" || type === "friendship") href = actor ? `/u/${actor._id.toString()}` : null;
    else if (type === "group_added" || type === "group_admin" || type === "group_join_approved") {
      href = group ? `/groups/${group._id.toString()}` : null;
    }
    // Pending requests are reviewed in group info.
    else if (type === "group_join_request") href = group ? `/groups/${group._id.toString()}/info` : null;
    else if (type === "missed_call" || type === "missed_group_call") href = "/calls";
    else if ((type === "video_like" || type === "video_comment") && row.entityId) href = `/channels/v/${row.entityId.toString()}`;
    // Phase C-2: a post's page; join requests and reports go to the moderator tools.
    else if (type.startsWith("community_")) {
      if (!community) href = null;
      else if (type === "community_join_request") href = `/channels/c/${community.slug}/manage?tab=requests`;
      else if (type === "community_report") href = `/channels/c/${community.slug}/manage?tab=reports`;
      else if (type === "community_join_approved" || !row.entityId) href = `/channels/c/${community.slug}`;
      else href = `/channels/c/${community.slug}/post/${row.entityId.toString()}`;
    }
    // Phase I-3: security alerts open the wallet screen.
    else if (type === "beryva_wallet_linked" || type === "beryva_wallet_unlinked") href = "/wallet";
    // Phase I-4: in-app wallet security events open Beryva security.
    else if (type === "beryva_security") href = "/wallet/security";
    // Phase A-1: notices open where the person can act on them, if anywhere.
    else if (type === "beryl_notice") href = noticeHref(row.detail);
    // Phase I-5: payments open their receipt.
    else if (type === "beryva_payment" && row.entityType === "naira_op") href = row.entityId ? `/wallet/naira/op/${row.entityId.toString()}` : "/wallet/naira";
    // Phase I-8: a P2P order's page.
    else if (type === "beryva_payment" && row.entityType === "p2p_order") href = row.entityId ? `/wallet/p2p/order/${row.entityId.toString()}` : "/wallet/p2p";
    else if (type === "beryva_payment") href = row.entityId ? `/wallet/tx/${row.entityId.toString()}` : "/wallet/history";
    else if (row.chatId) href = `/chat/${row.chatId.toString()}`;
    else if (row.groupId) href = group ? `/groups/${group._id.toString()}` : null;

    return {
      notificationId: row._id.toString(),
      type,
      read: row.read,
      createdAt: row.createdAt.toISOString(),
      actor: actor
        ? { userId: actor._id.toString(), name: actor.name, username: actor.username, avatarUrl: actor.avatarUrl ?? null }
        : null,
      group: group ? { groupId: group._id.toString(), name: group.name } : null,
      chatId: row.chatId?.toString() ?? null,
      emoji: row.emoji ?? null,
      callType: row.entityType === "call_video" ? "video" : row.entityType === "call_voice" ? "voice" : null,
      community: community ? { communityId: community._id.toString(), slug: community.slug, name: community.name } : null,
      detail: row.detail ?? null,
      // A report never names who reported.
      ...(type === "community_report" ? { actor: null } : {}),
      href,
    };
  });
}

export interface NotificationPage {
  items: NotificationView[];
  nextCursor: string | null;
  unreadCount: number;
}

export async function listNotifications(
  userId: string | Types.ObjectId,
  options?: { cursor?: string | null; limit?: number }
): Promise<NotificationPage> {
  await connectToDatabase();
  const uid = toId(userId);
  const take = Math.min(Math.max(options?.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const visible = await visibleFilter(uid);

  const filter: FilterQuery<INotification> = { ...visible };
  if (options?.cursor) {
    const decoded = decodeCursor(options.cursor);
    if (decoded) Object.assign(filter, cursorFilter(decoded));
  }

  const [rows, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).limit(take + 1).lean<LeanNotification[]>(),
    Notification.countDocuments({ ...visible, read: false }),
  ]);
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const last = page[page.length - 1];

  return {
    items: await toViews(page),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
    unreadCount,
  };
}

export async function getUnreadNotificationCount(userId: string | Types.ObjectId): Promise<number> {
  await connectToDatabase();
  const uid = toId(userId);
  return Notification.countDocuments({ ...(await visibleFilter(uid)), read: false });
}

export type MarkNotificationResult = { ok: true } | { ok: false; reason: "not_found" } | { ok: false; reason: "rate_limited"; resetAt: Date };

/** Only the recipient can mark their own notification. */
export async function markNotificationRead(
  userId: string | Types.ObjectId,
  notificationId: string
): Promise<MarkNotificationResult> {
  await connectToDatabase();
  const uid = toId(userId);
  const limit = await rateLimiter.consume(`notifications-read:${uid}`, NOTIFICATION_READ_RATE_LIMIT.limit, NOTIFICATION_READ_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  if (!Types.ObjectId.isValid(notificationId)) return { ok: false, reason: "not_found" };

  const result = await Notification.updateOne(
    { ...(await visibleFilter(uid)), _id: new Types.ObjectId(notificationId) },
    { $set: { read: true } }
  );
  return result.matchedCount === 0 ? { ok: false, reason: "not_found" } : { ok: true };
}

export async function markAllNotificationsRead(
  userId: string | Types.ObjectId
): Promise<{ ok: true } | { ok: false; reason: "rate_limited"; resetAt: Date }> {
  await connectToDatabase();
  const uid = toId(userId);
  const limit = await rateLimiter.consume(
    `notifications-read-all:${uid}`,
    NOTIFICATION_READ_ALL_RATE_LIMIT.limit,
    NOTIFICATION_READ_ALL_RATE_LIMIT.windowSeconds
  );
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  await Notification.updateMany({ userId: uid, read: false }, { $set: { read: true } });
  return { ok: true };
}

/** A message deleted for everyone takes its reaction notifications with it. */
export async function removeNotificationsForMessage(messageId: Types.ObjectId): Promise<void> {
  await safely("removing a deleted message's notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ type: "message_reaction", entityId: messageId });
  });
}

// ---------------------------------------------------------------------------
// Phase C-2 — community cleanup
// ---------------------------------------------------------------------------

/** A like or repost was undone: its notification goes. Never throws. */
export async function removeCommunityPostNotification(
  type: "community_like" | "community_repost",
  recipientId: Types.ObjectId,
  actorId: Types.ObjectId,
  postId: Types.ObjectId
): Promise<void> {
  await safely(`removing a ${type} notification`, async () => {
    await connectToDatabase();
    await Notification.deleteMany({ userId: recipientId, actorId, type, entityId: postId });
  });
}

/** Posts deleted or removed: every notification about them goes. Never throws. */
export async function removeNotificationsForCommunityPosts(postIds: Types.ObjectId[]): Promise<void> {
  if (postIds.length === 0) return;
  await safely("removing community post notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ entityType: "community_post", entityId: { $in: postIds } });
  });
}

/** A join request was answered or withdrawn: the moderators' request notifications go. Never throws. */
export async function removeCommunityJoinRequestNotifications(communityId: Types.ObjectId, requesterId: Types.ObjectId): Promise<void> {
  await safely("removing community join request notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ type: "community_join_request", communityId, actorId: requesterId });
  });
}

/** A community was deleted: everything about it goes. Never throws. */
export async function removeNotificationsForCommunity(communityId: Types.ObjectId): Promise<void> {
  await safely("removing community notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ communityId });
  });
}

/** Reports on a post were dismissed: the moderators' report notifications for it go. Never throws. */
export async function removeCommunityReportNotifications(postId: Types.ObjectId): Promise<void> {
  await safely("removing community report notifications", async () => {
    await connectToDatabase();
    await Notification.deleteMany({ type: "community_report", entityId: postId });
  });
}
