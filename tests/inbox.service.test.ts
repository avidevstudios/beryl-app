import { describe, it, expect, beforeEach } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Group } from "@/models/Group";
import { Follow } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage, markMessagesRead } from "@/server/services/message.service";
import { sendGroupMessage } from "@/server/services/group-message.service";
import { createGroup, addGroupMembers, removeGroupMember } from "@/server/services/group.service";
import { getInbox, setConversationMuted, compareInboxItems } from "@/server/services/inbox.service";
import { getCapturedRealtimeEvents, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";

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

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = [], name = "Test Group") {
  const created = await createGroup(creator, { name, memberIds: members });
  if (!created.ok) throw new Error("group setup failed");
  return created.groupId;
}

/** Sets a conversation's last-activity time directly (the list's sort key). */
async function touch(kind: "chat" | "group", id: string, minutesAgo: number) {
  const at = new Date(Date.now() - minutesAgo * 60_000);
  const collection = kind === "chat" ? Chat.collection : Group.collection;
  await collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: { updatedAt: at } });
}

const userEvents = (userId: Types.ObjectId) =>
  getCapturedRealtimeEvents().filter((e) => e.channel === `user:${userId.toString()}`);

beforeEach(() => clearCapturedRealtimeEvents());

describe("getInbox — merging and sorting", () => {
  it("lists chats and groups together, most recent activity first", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    const chatAnn = await friendChat(me, ann);
    const chatBob = await friendChat(me, bob);
    const team = await makeGroup(me, [], "Team");
    const family = await makeGroup(me, [], "Family");

    await touch("chat", chatAnn, 40);
    await touch("group", team, 30);
    await touch("chat", chatBob, 20);
    await touch("group", family, 10);

    const page = await getInbox(me);
    expect(page.items.map((i) => `${i.kind}:${i.name}`)).toEqual(["group:Family", "chat:Bob", "group:Team", "chat:Ann"]);
    expect(page.items.find((i) => i.kind === "chat")?.href).toBe(`/chat/${chatBob}`);
    expect(page.items.find((i) => i.kind === "group")?.href).toBe(`/groups/${family}`);
    expect(page.nextCursor).toBeNull();
  });

  it("paginates across both collections without gaps or duplicates", async () => {
    const me = await makeUser("Me");
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const other = await makeUser(`Friend ${i}`);
      const chatId = await friendChat(me, other);
      await touch("chat", chatId, i * 2 + 1);
      const groupId = await makeGroup(me, [], `Group ${i}`);
      await touch("group", groupId, i * 2 + 2);
      ids.push(chatId, groupId);
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await getInbox(me, { limit: 3, cursor });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toEqual(ids); // created newest-to-oldest above
  });

  it("compareInboxItems breaks timestamp ties by id, descending", () => {
    const t = new Date().toISOString();
    const sorted = [
      { updatedAt: t, id: "aaaaaaaaaaaaaaaaaaaaaaaa" },
      { updatedAt: t, id: "bbbbbbbbbbbbbbbbbbbbbbbb" },
    ].sort(compareInboxItems);
    expect(sorted[0]?.id).toBe("bbbbbbbbbbbbbbbbbbbbbbbb");
  });
});

describe("getInbox — tabs and search", () => {
  it("Unread shows only conversations with unread messages; Groups shows only groups", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    const chatAnn = await friendChat(me, ann);
    await friendChat(me, bob);
    const team = await makeGroup(me, [ann], "Team");
    await makeGroup(me, [], "Quiet");

    await sendMessage(chatAnn, ann, "hi");
    await sendGroupMessage(team, ann, "meeting?");

    const unread = await getInbox(me, { filter: "unread" });
    expect(unread.items.map((i) => i.name).sort()).toEqual(["Ann", "Team"]);
    expect(unread.items.every((i) => i.unreadCount > 0)).toBe(true);

    await markMessagesRead(chatAnn, me);
    expect((await getInbox(me, { filter: "unread" })).items.map((i) => i.name)).toEqual(["Team"]);

    const groups = await getInbox(me, { filter: "groups" });
    expect(groups.items.map((i) => i.name).sort()).toEqual(["Quiet", "Team"]);
    expect(groups.items.every((i) => i.kind === "group")).toBe(true);
  });

  it("search filters by person name/username and group name, case-insensitively and safely", async () => {
    const me = await makeUser("Me");
    const sarah = await makeUser("Sarah Daily");
    const mike = await makeUser("Michael Brown");
    await friendChat(me, sarah);
    await friendChat(me, mike);
    await makeGroup(me, [], "Travel Buddies");
    await makeGroup(me, [], "Design Squad");

    expect((await getInbox(me, { q: "sar" })).items.map((i) => i.name)).toEqual(["Sarah Daily"]);
    expect((await getInbox(me, { q: "TRAVEL" })).items.map((i) => i.name)).toEqual(["Travel Buddies"]);
    expect((await getInbox(me, { q: "zzz" })).items).toEqual([]);
    // Regex metacharacters are matched literally, not executed.
    expect((await getInbox(me, { q: "(.*" })).items).toEqual([]);
  });

  it("search never surfaces people you don't have a chat with", async () => {
    const me = await makeUser("Me");
    await makeUser("Sarah Stranger");
    expect((await getInbox(me, { q: "Sarah" })).items).toEqual([]);
  });
});

describe("mute", () => {
  it("mutes and unmutes a chat for one user only; unread keeps counting; the row doesn't move", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const chatId = await friendChat(me, ann);
    const before = (await Chat.findById(chatId))!.updatedAt.getTime();

    expect(await setConversationMuted(me, "chat", chatId, true)).toEqual({ ok: true, isMuted: true });
    expect((await Chat.findById(chatId))!.updatedAt.getTime()).toBe(before);
    expect((await getInbox(me)).items[0]?.isMuted).toBe(true);
    expect((await getInbox(ann)).items[0]?.isMuted).toBe(false);

    await sendMessage(chatId, ann, "still counted");
    expect((await getInbox(me)).items[0]?.unreadCount).toBe(1);

    await setConversationMuted(me, "chat", chatId, false);
    expect((await getInbox(me)).items[0]?.isMuted).toBe(false);
  });

  it("mutes a group for one member", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const groupId = await makeGroup(me, [ann]);
    await setConversationMuted(ann, "group", groupId, true);
    expect((await getInbox(ann)).items[0]?.isMuted).toBe(true);
    expect((await getInbox(me)).items[0]?.isMuted).toBe(false);
  });

  it("denies muting a chat or group you're not part of", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    const outsider = await makeUser();
    const chatId = await friendChat(me, ann);
    const groupId = await makeGroup(me);
    expect(await setConversationMuted(outsider, "chat", chatId, true)).toEqual({ ok: false, reason: "not_participant" });
    expect(await setConversationMuted(outsider, "group", groupId, true)).toEqual({ ok: false, reason: "not_member" });
  });
});

describe("live list updates on user:{id}", () => {
  it("a new private message updates both users' lists, with a preview and each user's own mute state", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const chatId = await friendChat(me, ann);
    await setConversationMuted(me, "chat", chatId, true);
    clearCapturedRealtimeEvents();

    await sendMessage(chatId, ann, "dinner?");

    const forMe = userEvents(me).find((e) => e.event === "inbox:update");
    expect(forMe?.payload).toMatchObject({
      kind: "chat",
      id: chatId,
      reason: "message",
      message: { senderName: "Ann", conversationName: "Ann", preview: "dinner?", muted: true },
    });
    const forAnn = userEvents(ann).find((e) => e.event === "inbox:update");
    expect(forAnn?.payload).toMatchObject({ message: { conversationName: "Me", muted: false } });
  });

  it("a group message reaches every member's topic", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    const groupId = await makeGroup(me, [ann, bob], "Team");
    clearCapturedRealtimeEvents();

    await sendGroupMessage(groupId, ann, "standup");
    for (const user of [me, ann, bob]) {
      expect(userEvents(user).find((e) => e.event === "inbox:update")?.payload).toMatchObject({
        kind: "group",
        id: groupId,
        message: { conversationName: "Team", senderName: "Ann", preview: "standup" },
      });
    }
  });

  it("publishes read, new chat, added and removed updates to the right users", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");

    const chatId = await friendChat(me, ann);
    expect(userEvents(ann).some((e) => (e.payload as { reason: string }).reason === "created")).toBe(true);

    clearCapturedRealtimeEvents();
    await markMessagesRead(chatId, me);
    expect(userEvents(me).map((e) => (e.payload as { reason: string }).reason)).toContain("read");
    expect(userEvents(ann)).toHaveLength(0);

    const groupId = await makeGroup(me, [], "Team");
    clearCapturedRealtimeEvents();
    await addGroupMembers(groupId, me, [bob]);
    expect(userEvents(bob).find((e) => e.event === "inbox:update")?.payload).toMatchObject({ id: groupId, reason: "added" });

    clearCapturedRealtimeEvents();
    await removeGroupMember(groupId, me, bob);
    expect(userEvents(bob).find((e) => e.event === "inbox:update")?.payload).toMatchObject({ id: groupId, reason: "removed" });
  });
});
