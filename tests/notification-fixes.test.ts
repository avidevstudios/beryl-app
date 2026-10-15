import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { Types } from "mongoose";
import { NextRequest } from "next/server";
import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { GroupMember } from "@/models/Group";
import { Notification } from "@/models/Misc";
import { Follow } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage } from "@/server/services/message.service";
import { sendGroupMessage } from "@/server/services/group-message.service";
import {
  createGroup,
  addGroupMembers,
  promoteToAdmin,
  demoteAdmin,
  removeGroupMember,
  leaveGroup,
  deleteGroup,
} from "@/server/services/group.service";
import { toggleReaction } from "@/server/services/message-actions.service";
import {
  createNotification,
  listNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  NOTIFICATION_COOLDOWN_SECONDS,
} from "@/server/services/notification.service";
import {
  realtimeProvider,
  getCapturedRealtimeEvents,
  clearCapturedRealtimeEvents,
  __setRealtimeTransportForTests,
} from "@/server/services/realtime/realtime-provider";
import { getCurrentUserId } from "@/server/lib/session";
import { POST as followRoute, DELETE as unfollowRoute } from "@/app/api/users/[targetUserId]/follow/route";
import { startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));

async function makeUser(name = "Test User") {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name,
    phoneNumber: `+1555${id.toString().slice(-7)}`,
  });
  return id;
}

async function friendChat(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
  const created = await findOrCreateChat(a, b);
  if (!created.ok) throw new Error("chat setup failed");
  return created.chatId;
}

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = []) {
  const created = await createGroup(creator, { name: "Team", memberIds: members });
  if (!created.ok) throw new Error("group setup failed");
  return created.groupId;
}

/** Calls the follow route as `viewer`. */
async function follow(viewer: Types.ObjectId, target: Types.ObjectId, method: "POST" | "DELETE" = "POST") {
  vi.mocked(getCurrentUserId).mockResolvedValue(viewer.toString());
  const req = new NextRequest(`http://localhost/api/users/${target}/follow`, { method });
  const handler = method === "POST" ? followRoute : unfollowRoute;
  return handler(req, { params: Promise.resolve({ targetUserId: target.toString() }) });
}

const items = async (userId: Types.ObjectId) => (await listNotifications(userId)).items;
const livePushes = (userId: Types.ObjectId) =>
  getCapturedRealtimeEvents().filter((e) => e.channel === `user:${userId}` && e.event === "notification:new");

beforeAll(async () => {
  await Notification.createIndexes();
});

beforeEach(() => clearCapturedRealtimeEvents());

afterEach(() => {
  __setRealtimeTransportForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a notification failure never fails the action that caused it", () => {
  it("follow, create group, add members, promote and react all succeed when writing notifications throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Notification, "bulkWrite").mockRejectedValue(new Error("Mongo is having a bad day"));
    const me = await makeUser();
    const ann = await makeUser();
    const bob = await makeUser();

    const res = await follow(ann, me);
    expect(res.status).toBe(200);
    expect(await Follow.exists({ followerId: ann, followingId: me })).toBeTruthy();

    const groupId = await makeGroup(me, [ann]);
    expect(await addGroupMembers(groupId, me, [bob])).toMatchObject({ ok: true });
    expect(await promoteToAdmin(groupId, me, ann)).toMatchObject({ allowed: true });

    const sent = await sendGroupMessage(groupId, me, "hi");
    if (!sent.ok) throw new Error("send failed");
    expect(await toggleReaction(sent.message.messageId, ann, "👍")).toMatchObject({ ok: true });

    expect(await Notification.countDocuments({})).toBe(0);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[notifications]"), "Mongo is having a bad day");
  });

  it("a realtime publish failure still stores the notification", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    __setRealtimeTransportForTests({ publish: vi.fn().mockRejectedValue(new Error("Supabase is down")) });
    const me = await makeUser();
    const ann = await makeUser();

    const res = await follow(ann, me);
    expect(res.status).toBe(200);
    expect((await items(me)).map((n) => n.type)).toEqual(["follow"]);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("anti-spam cooldown", () => {
  it("toggling a reaction off and on doesn't produce a fresh unread notification or push", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(NOTIFICATION_COOLDOWN_SECONDS);
    const me = await makeUser();
    const ann = await makeUser();
    const chatId = await friendChat(me, ann);
    const sent = await sendMessage(chatId, me, "photo!");
    if (!sent.ok) throw new Error("send failed");

    await toggleReaction(sent.message.messageId, ann, "❤️");
    expect(livePushes(me)).toHaveLength(1);
    await markAllNotificationsRead(me);

    for (let i = 0; i < 3; i++) {
      await toggleReaction(sent.message.messageId, ann, "❤️"); // off
      await toggleReaction(sent.message.messageId, ann, "❤️"); // on
    }
    expect(livePushes(me)).toHaveLength(1);
    expect(await getUnreadNotificationCount(me)).toBe(0);
    // The list still reflects the current reaction — just quietly.
    expect(await items(me)).toMatchObject([{ type: "message_reaction", emoji: "❤️", read: true }]);
  });

  it("unfollow / follow / unfollow / follow notifies once", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(NOTIFICATION_COOLDOWN_SECONDS);
    const me = await makeUser();
    const ann = await makeUser();
    await follow(ann, me);
    await follow(ann, me, "DELETE");
    await follow(ann, me);
    await follow(ann, me, "DELETE");
    await follow(ann, me);

    expect(livePushes(me)).toHaveLength(1);
    expect(await items(me)).toHaveLength(1);
    expect(await getUnreadNotificationCount(me)).toBe(0);
  });

  it("an unread notification stays unread through repeats, and the next window notifies again", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(NOTIFICATION_COOLDOWN_SECONDS);
    const me = await makeUser();
    const ann = await makeUser();
    await createNotification({ recipientId: me, actorId: ann, type: "follow" });
    await createNotification({ recipientId: me, actorId: ann, type: "follow" });
    expect(await getUnreadNotificationCount(me)).toBe(1);
    expect(livePushes(me)).toHaveLength(1);

    await markAllNotificationsRead(me);
    vi.setSystemTime(Date.now() + (NOTIFICATION_COOLDOWN_SECONDS + 1) * 1000);
    await createNotification({ recipientId: me, actorId: ann, type: "follow" });
    expect(await getUnreadNotificationCount(me)).toBe(1);
    expect(livePushes(me)).toHaveLength(2);
  });

  it("is per actor: two different people reacting both notify", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const bob = await makeUser();
    const groupId = await makeGroup(me, [ann, bob]);
    const sent = await sendGroupMessage(groupId, me, "vote");
    if (!sent.ok) throw new Error("send failed");
    await toggleReaction(sent.message.messageId, ann, "👍");
    await toggleReaction(sent.message.messageId, bob, "👍");
    expect(livePushes(me)).toHaveLength(2);
    expect(await getUnreadNotificationCount(me)).toBe(2);
  });
});

describe("atomic dedupe", () => {
  it("concurrent creates for the same source leave exactly one row", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    await Promise.all(Array.from({ length: 10 }, () => createNotification({ recipientId: me, actorId: ann, type: "follow" })));
    expect(await Notification.countDocuments({ userId: me })).toBe(1);
    expect(await getUnreadNotificationCount(me)).toBe(1);
  });

  it("concurrent reactions with different emoji leave one row", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const chatId = new Types.ObjectId(await friendChat(me, ann));
    const messageId = new Types.ObjectId();
    await Promise.all(
      ["👍", "❤️", "😂", "😮"].map((emoji) =>
        createNotification({ recipientId: me, actorId: ann, type: "message_reaction", messageId, chatId, emoji })
      )
    );
    expect(await Notification.countDocuments({ userId: me, type: "message_reaction" })).toBe(1);
  });

  it("has the unique dedupeKey index and the {type, entityId} index", async () => {
    const indexes = await Notification.collection.indexes();
    expect(indexes.find((i) => i.key.dedupeKey === 1)).toMatchObject({ unique: true });
    expect(indexes.some((i) => i.key.type === 1 && i.key.entityId === 1)).toBe(true);
  });
});

describe("cleanup when the source goes away", () => {
  it("unfollow removes the follower's follow/friendship notification", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    await follow(me, ann);
    await follow(ann, me); // mutual → ann gets nothing new, me gets "friendship" from ann
    expect((await items(me)).map((n) => n.type)).toEqual(["friendship"]);

    await follow(ann, me, "DELETE");
    expect(await items(me)).toHaveLength(0);
    expect((await items(ann)).map((n) => n.type)).toEqual(["follow"]); // me still follows ann
  });

  it("removal and leaving remove group_added/group_admin; demotion removes group_admin", async () => {
    const owner = await makeUser();
    const ann = await makeUser();
    const bob = await makeUser();
    const cat = await makeUser();
    const groupId = await makeGroup(owner, [ann, bob, cat]);
    const gid = new Types.ObjectId(groupId);
    await promoteToAdmin(groupId, owner, ann);
    await promoteToAdmin(groupId, owner, bob);
    await promoteToAdmin(groupId, owner, cat);

    await demoteAdmin(groupId, owner, cat);
    expect((await items(cat)).map((n) => n.type)).toEqual(["group_added"]);

    await removeGroupMember(groupId, owner, ann);
    expect(await items(ann)).toHaveLength(0);

    await leaveGroup(groupId, bob);
    expect(await items(bob)).toHaveLength(0);

    expect(await Notification.countDocuments({ groupId: gid, userId: cat })).toBe(1);
  });

  it("deleting a group removes all its notifications, reactions included", async () => {
    const owner = await makeUser();
    const ann = await makeUser();
    const groupId = await makeGroup(owner, [ann]);
    const sent = await sendGroupMessage(groupId, owner, "hi");
    if (!sent.ok) throw new Error("send failed");
    await toggleReaction(sent.message.messageId, ann, "👍");
    expect(await Notification.countDocuments({ groupId: new Types.ObjectId(groupId) })).toBe(2);

    await deleteGroup(groupId, owner);
    expect(await Notification.countDocuments({ groupId: new Types.ObjectId(groupId) })).toBe(0);
  });

  it("the last member leaving (group deleted) removes its notifications", async () => {
    const owner = await makeUser();
    const ann = await makeUser();
    const groupId = await makeGroup(owner, [ann]);
    const sent = await sendGroupMessage(groupId, ann, "hi");
    if (!sent.ok) throw new Error("send failed");
    await toggleReaction(sent.message.messageId, owner, "👍");
    await leaveGroup(groupId, owner);
    await leaveGroup(groupId, ann);
    expect(await Notification.countDocuments({ groupId: new Types.ObjectId(groupId) })).toBe(0);
  });
});

describe("batched fan-out", () => {
  it("adding several members is one bulk write and one batched broadcast", async () => {
    const owner = await makeUser();
    const groupId = await makeGroup(owner);
    const members = await Promise.all([makeUser(), makeUser(), makeUser(), makeUser()]);

    const bulk = vi.spyOn(Notification, "bulkWrite");
    const many = vi.spyOn(realtimeProvider, "publishMany");
    await addGroupMembers(groupId, owner, members);

    expect(bulk).toHaveBeenCalledTimes(1);
    const notificationBatches = many.mock.calls.filter(([msgs]) => msgs.some((m) => m.event === "notification:new"));
    expect(notificationBatches).toHaveLength(1);
    expect(notificationBatches[0]![0].map((m) => m.channel).sort()).toEqual(members.map((m) => `user:${m}`).sort());
    for (const m of members) expect((await items(m)).map((n) => n.type)).toEqual(["group_added"]);
  });
});

describe("the muted flag on notification:new", () => {
  it("is true for a reaction in a muted chat or group, false otherwise", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const chatId = await friendChat(me, ann);
    const groupId = await makeGroup(me, [ann]);

    const inChat = await sendMessage(chatId, me, "a");
    const inGroup = await sendGroupMessage(groupId, me, "b");
    const unmutedChat = await sendMessage(chatId, me, "c");
    if (!inChat.ok || !inGroup.ok || !unmutedChat.ok) throw new Error("send failed");

    await toggleReaction(unmutedChat.message.messageId, ann, "👍");
    expect(livePushes(me).at(-1)?.payload).toMatchObject({ muted: false });

    await Chat.updateOne({ _id: chatId }, { $addToSet: { mutedBy: me } });
    await toggleReaction(inChat.message.messageId, ann, "👍");
    expect(livePushes(me).at(-1)?.payload).toMatchObject({ muted: true });

    await GroupMember.updateOne({ groupId, userId: me }, { $set: { mutedUntil: new Date(Date.now() + 60_000) } });
    await toggleReaction(inGroup.message.messageId, ann, "👍");
    expect(livePushes(me).at(-1)?.payload).toMatchObject({ muted: true });

    // Muting never stops the notification itself — only the desktop popup.
    expect(await Notification.countDocuments({ userId: me, type: "message_reaction" })).toBe(3);
  });
});
