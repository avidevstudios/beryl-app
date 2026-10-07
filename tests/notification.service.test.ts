import { describe, it, expect, beforeEach } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Notification } from "@/models/Misc";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage } from "@/server/services/message.service";
import { sendGroupMessage } from "@/server/services/group-message.service";
import { createGroup, addGroupMembers, promoteToAdmin } from "@/server/services/group.service";
import { toggleReaction, deleteMessageForEveryone } from "@/server/services/message-actions.service";
import {
  createNotification,
  listNotifications,
  getUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  NOTIFICATION_READ_RATE_LIMIT,
} from "@/server/services/notification.service";
import { getCapturedRealtimeEvents, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import { startAtFreshRateLimitWindow, seedRateLimit } from "./helpers/rate-limit-window";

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

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = [], name = "Team") {
  const created = await createGroup(creator, { name, memberIds: members });
  if (!created.ok) throw new Error("group setup failed");
  return created.groupId;
}

const items = async (userId: Types.ObjectId) => (await listNotifications(userId)).items;

beforeEach(() => clearCapturedRealtimeEvents());

describe("notification types", () => {
  it("new follower → 'follow', linking to their profile, delivered live on user:{id}", async () => {
    const me = await makeUser("Me");
    const fan = await makeUser("Fan");
    await createNotification({ recipientId: me, actorId: fan, type: "follow" });

    const [n] = await items(me);
    expect(n).toMatchObject({ type: "follow", read: false, actor: { userId: fan.toString(), name: "Fan" }, href: `/u/${fan}` });

    const live = getCapturedRealtimeEvents().find((e) => e.channel === `user:${me}` && e.event === "notification:new");
    expect(live?.payload).toMatchObject({ type: "follow", notificationId: n?.notificationId });
  });

  it("follow back → 'friendship' replaces the earlier follow from the same person (no pile-up)", async () => {
    const me = await makeUser();
    const fan = await makeUser();
    await createNotification({ recipientId: me, actorId: fan, type: "follow" });
    await createNotification({ recipientId: me, actorId: fan, type: "follow" });
    expect(await items(me)).toHaveLength(1);
    await createNotification({ recipientId: me, actorId: fan, type: "friendship" });
    expect((await items(me)).map((n) => n.type)).toEqual(["friendship"]);
  });

  it("added to a group → 'group_added' for each added member, not the person who added them", async () => {
    const owner = await makeUser("Owner");
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    const groupId = await makeGroup(owner, [ann], "Travel Buddies");

    expect(await items(ann)).toMatchObject([
      { type: "group_added", actor: { name: "Owner" }, group: { groupId, name: "Travel Buddies" }, href: `/groups/${groupId}` },
    ]);
    expect(await items(owner)).toHaveLength(0);

    await addGroupMembers(groupId, owner, [bob]);
    expect((await items(bob)).map((n) => n.type)).toEqual(["group_added"]);
  });

  it("made admin → 'group_admin'", async () => {
    const owner = await makeUser();
    const ann = await makeUser();
    const groupId = await makeGroup(owner, [ann]);
    await promoteToAdmin(groupId, owner, ann);
    expect((await items(ann)).map((n) => n.type)).toEqual(["group_admin", "group_added"]);
  });

  it("a reaction on your message → 'message_reaction' with the emoji, linking to the chat; removing it removes the notification", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const chatId = await friendChat(me, ann);
    const sent = await sendMessage(chatId, me, "photo!");
    if (!sent.ok) throw new Error("send failed");

    await toggleReaction(sent.message.messageId, ann, "❤️");
    expect(await items(me)).toMatchObject([{ type: "message_reaction", emoji: "❤️", actor: { name: "Ann" }, href: `/chat/${chatId}` }]);

    await toggleReaction(sent.message.messageId, ann, "😂");
    expect((await items(me)).map((n) => n.emoji)).toEqual(["😂"]);

    await toggleReaction(sent.message.messageId, ann, "😂");
    expect(await items(me)).toHaveLength(0);
  });

  it("group reactions link to the group; reacting to your own message notifies no one; deleting the message removes it", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const groupId = await makeGroup(me, [ann]);
    const sent = await sendGroupMessage(groupId, me, "vote");
    if (!sent.ok) throw new Error("send failed");

    await toggleReaction(sent.message.messageId, me, "👍");
    await toggleReaction(sent.message.messageId, ann, "👍");
    const reactions = (await items(me)).filter((n) => n.type === "message_reaction");
    expect(reactions).toHaveLength(1);
    expect(reactions[0]?.href).toBe(`/groups/${groupId}`);

    await deleteMessageForEveryone(sent.message.messageId, me);
    expect((await items(me)).filter((n) => n.type === "message_reaction")).toHaveLength(0);
  });

  it("ordinary messages never create notifications", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const chatId = await friendChat(me, ann);
    await sendMessage(chatId, ann, "hello");
    expect(await Notification.countDocuments({ userId: me })).toBe(0);
  });
});

describe("blocks", () => {
  it("nothing is created for yourself or across a block in either direction", async () => {
    const me = await makeUser();
    const blocker = await makeUser();
    const blocked = await makeUser();
    await Block.create({ blockerId: blocker, blockedId: me });
    await Block.create({ blockerId: me, blockedId: blocked });

    await createNotification({ recipientId: me, actorId: me, type: "follow" });
    await createNotification({ recipientId: me, actorId: blocker, type: "follow" });
    await createNotification({ recipientId: me, actorId: blocked, type: "follow" });
    expect(await Notification.countDocuments({ userId: me })).toBe(0);
  });

  it("notifications from someone you block later disappear from the list, the count and mark-read", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const bob = await makeUser();
    await createNotification({ recipientId: me, actorId: ann, type: "follow" });
    await createNotification({ recipientId: me, actorId: bob, type: "follow" });
    const annNotification = (await items(me)).find((n) => n.actor?.userId === ann.toString())!;

    await Block.create({ blockerId: me, blockedId: ann });

    expect((await items(me)).map((n) => n.actor?.userId)).toEqual([bob.toString()]);
    expect(await getUnreadNotificationCount(me)).toBe(1);
    expect(await markNotificationRead(me, annNotification.notificationId)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("mark read", () => {
  it("marks one read, counts unread, and marks all read", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const bob = await makeUser();
    await createNotification({ recipientId: me, actorId: ann, type: "follow" });
    await createNotification({ recipientId: me, actorId: bob, type: "follow" });
    expect(await getUnreadNotificationCount(me)).toBe(2);

    const [first] = await items(me);
    expect(await markNotificationRead(me, first!.notificationId)).toEqual({ ok: true });
    expect(await getUnreadNotificationCount(me)).toBe(1);
    expect((await listNotifications(me)).unreadCount).toBe(1);

    expect(await markAllNotificationsRead(me)).toEqual({ ok: true });
    expect(await getUnreadNotificationCount(me)).toBe(0);
  });

  it("can't mark someone else's notification", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const snoop = await makeUser();
    await createNotification({ recipientId: me, actorId: ann, type: "follow" });
    const [n] = await items(me);
    expect(await markNotificationRead(snoop, n!.notificationId)).toEqual({ ok: false, reason: "not_found" });
    expect((await items(me))[0]?.read).toBe(false);
  });

  it("is rate limited", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(NOTIFICATION_READ_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    const id = new Types.ObjectId().toString();
    // The limiter starts one short of its limit: the next call is the last allowed, the one after is refused.
    await seedRateLimit(`notifications-read:${me}`, NOTIFICATION_READ_RATE_LIMIT.windowSeconds, NOTIFICATION_READ_RATE_LIMIT.limit - 1);
    await markNotificationRead(me, id);
    const limited = await markNotificationRead(me, id);
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.reason).toBe("rate_limited");
  });
});
