import { describe, it, expect, beforeEach } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Group } from "@/models/Group";
import { Message } from "@/models/Message";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat, getUserChatList } from "@/server/services/chat.service";
import {
  sendMessage,
  getMessages,
  markMessagesRead,
  markMessagesDelivered,
} from "@/server/services/message.service";
import { sendGroupMessage, getGroupMessages, markGroupMessagesRead } from "@/server/services/group-message.service";
import { createGroup, updateGroupInfo, removeGroupMember, promoteToAdmin, getUserGroupList } from "@/server/services/group.service";
import {
  editMessage,
  deleteMessageForMe,
  deleteMessageForEveryone,
  toggleReaction,
  forwardMessage,
  getMessageInfo,
} from "@/server/services/message-actions.service";
import { getLastCapturedRealtimeEvent, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import { MESSAGE_ACTION_RATE_LIMITS } from "@/lib/message-actions-config";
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

async function befriend(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

async function makeFriendChat(a?: Types.ObjectId, b?: Types.ObjectId) {
  const x = a ?? (await makeUser("Alice"));
  const y = b ?? (await makeUser("Bob"));
  await befriend(x, y);
  const created = await findOrCreateChat(x, y);
  if (!created.ok) throw new Error("expected chat creation to succeed in test setup");
  return { a: x, b: y, chatId: created.chatId };
}

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = []) {
  const created = await createGroup(creator, { name: "Test Group", memberIds: members });
  if (!created.ok) throw new Error("expected group creation to succeed in test setup");
  return created.groupId;
}

async function send(chatId: string, sender: Types.ObjectId, text: string) {
  const result = await sendMessage(chatId, sender, text);
  if (!result.ok) throw new Error(`send failed: ${result.reason}`);
  return result.message.messageId;
}

async function sendToGroup(groupId: string, sender: Types.ObjectId, text: string) {
  const result = await sendGroupMessage(groupId, sender, text);
  if (!result.ok) throw new Error(`group send failed: ${result.reason}`);
  return result.message.messageId;
}

/** Moves a message back in time — bypasses Mongoose's immutable createdAt. */
async function ageMessage(messageId: string, ms: number) {
  await Message.collection.updateOne(
    { _id: new Types.ObjectId(messageId) },
    { $set: { createdAt: new Date(Date.now() - ms) } }
  );
}

const MIN = 60 * 1000;

beforeEach(() => clearCapturedRealtimeEvents());

// ---------------------------------------------------------------------------
// Reply
// ---------------------------------------------------------------------------

describe("reply", () => {
  it("quotes the original (text snippet) in the reply and in history", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const original = await send(chatId, a, "What about our plan for this weekend?");

    const reply = await sendMessage(chatId, b, { text: "Sounds great!", replyToMessageId: original });
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.message.replyTo).toEqual({
      messageId: original,
      senderId: a.toString(),
      type: "text",
      text: "What about our plan for this weekend?",
      isDeleted: false,
    });

    const history = await getMessages(chatId, a);
    if (!history.ok) throw new Error("history failed");
    expect(history.page.items[0]?.replyTo?.messageId).toBe(original);
  });

  it("works in groups too", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const original = await sendToGroup(groupId, creator, "Agenda?");
    const reply = await sendGroupMessage(groupId, member, { text: "Here", replyToMessageId: original });
    expect(reply.ok && reply.message.replyTo?.text).toBe("Agenda?");
  });

  it("rejects replying to a message from another conversation", async () => {
    const { a, chatId } = await makeFriendChat();
    const other = await makeFriendChat(a);
    const foreign = await send(other.chatId, a, "elsewhere");
    const result = await sendMessage(chatId, a, { text: "reply", replyToMessageId: foreign });
    expect(result).toEqual({ ok: false, reason: "invalid_reply" });
  });

  it("rejects replying to an already deleted message", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const original = await send(chatId, a, "oops");
    await deleteMessageForEveryone(original, a);
    const result = await sendMessage(chatId, b, { text: "reply", replyToMessageId: original });
    expect(result).toEqual({ ok: false, reason: "invalid_reply" });
  });

  it("shows the quote as deleted once the original is deleted for everyone", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const original = await send(chatId, a, "secret plan");
    const reply = await sendMessage(chatId, b, { text: "ok", replyToMessageId: original });
    expect(reply.ok).toBe(true);
    await deleteMessageForEveryone(original, a);

    const history = await getMessages(chatId, b);
    if (!history.ok) throw new Error("history failed");
    const replyView = history.page.items.find((m) => m.text === "ok");
    expect(replyView?.replyTo).toEqual({ messageId: original, senderId: null, type: null, text: null, isDeleted: true });
  });
});

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

describe("editMessage", () => {
  it("lets the sender edit within 15 minutes, sets editedAt, updates lastMessage and publishes message:edited", async () => {
    const { a, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "Helo");

    const result = await editMessage(id, a, "Hello");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.text).toBe("Hello");
    expect(result.message.editedAt).not.toBeNull();

    const chat = await Chat.findById(chatId);
    expect(chat?.lastMessage?.text).toBe("Hello");

    const event = getLastCapturedRealtimeEvent();
    expect(event?.channel).toBe(`chat:${chatId}`);
    expect(event?.event).toBe("message:edited");
    expect(event?.payload).toMatchObject({ messageId: id, text: "Hello" });
  });

  it("doesn't touch lastMessage when an older message is edited", async () => {
    const { a, chatId } = await makeFriendChat();
    const older = await send(chatId, a, "first");
    await send(chatId, a, "second");
    await editMessage(older, a, "first (fixed)");
    expect((await Chat.findById(chatId))?.lastMessage?.text).toBe("second");
  });

  it("denies a non-owner", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "mine");
    expect(await editMessage(id, b, "hijack")).toEqual({ ok: false, reason: "not_owner" });
  });

  it("denies after the 15-minute window", async () => {
    const { a, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "late");
    await ageMessage(id, 16 * MIN);
    expect(await editMessage(id, a, "too late")).toEqual({ ok: false, reason: "edit_window_expired" });
  });

  it("rejects emptying a text message", async () => {
    const { a, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "keep me");
    expect(await editMessage(id, a, "   ")).toEqual({ ok: false, reason: "empty_text" });
  });

  it("edits a caption but never the attachments", async () => {
    const { a, chatId } = await makeFriendChat();
    const media = await Message.create({
      chatId: new Types.ObjectId(chatId),
      senderId: a,
      type: "image",
      text: "beach",
      attachments: [{ url: "https://res.cloudinary.com/x/image/upload/v1/beryl/a.jpg", type: "image", width: 10, height: 10 }],
      deliveredTo: [a],
      readBy: [a],
    });
    const result = await editMessage(media._id.toString(), a, "the beach");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.text).toBe("the beach");
    expect(result.message.attachments[0]?.url).toBe("https://res.cloudinary.com/x/image/upload/v1/beryl/a.jpg");
  });

  it("denies editing a deleted or forwarded message", async () => {
    const { a, chatId } = await makeFriendChat();
    const deleted = await send(chatId, a, "gone");
    await deleteMessageForEveryone(deleted, a);
    expect(await editMessage(deleted, a, "back")).toEqual({ ok: false, reason: "message_deleted" });

    const source = await send(chatId, a, "fwd me");
    const forwarded = await forwardMessage(source, a, [{ kind: "chat", id: chatId }]);
    if (!forwarded.ok || !forwarded.results[0]?.ok) throw new Error("forward failed");
    expect(await editMessage(forwarded.results[0].messageId, a, "changed")).toEqual({ ok: false, reason: "not_editable" });
  });

  it("denies once the other person has blocked the sender", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "before block");
    await Block.create({ blockerId: b, blockedId: a });
    expect(await editMessage(id, a, "after block")).toEqual({ ok: false, reason: "blocked_by_target" });
  });

  it("denies a removed group member", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const id = await sendToGroup(groupId, member, "hi");
    await removeGroupMember(groupId, creator, member);
    expect(await editMessage(id, member, "edited")).toEqual({ ok: false, reason: "not_member" });
  });

  it("is rate limited", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(MESSAGE_ACTION_RATE_LIMITS.edit.windowSeconds);
    const { a, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "v0");
    for (let i = 1; i <= MESSAGE_ACTION_RATE_LIMITS.edit.limit; i++) {
      expect((await editMessage(id, a, `v${i}`)).ok).toBe(true);
    }
    const limited = await editMessage(id, a, "one too many");
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.reason).toBe("rate_limited");
  });
});

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

describe("deleteMessageForMe", () => {
  it("hides the message only for the viewer", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "hide me");
    expect(await deleteMessageForMe(id, b)).toEqual({ ok: true });

    const forB = await getMessages(chatId, b);
    const forA = await getMessages(chatId, a);
    expect(forB.ok && forB.page.items.map((m) => m.messageId)).not.toContain(id);
    expect(forA.ok && forA.page.items.map((m) => m.messageId)).toContain(id);
  });

  it("denies an outsider", async () => {
    const { a, chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const id = await send(chatId, a, "private");
    expect(await deleteMessageForMe(id, outsider)).toEqual({ ok: false, reason: "not_participant" });
  });
});

describe("deleteMessageForEveryone", () => {
  it("clears text and attachments for everyone, marks lastMessage deleted and publishes message:deleted", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const media = await Message.create({
      chatId: new Types.ObjectId(chatId),
      senderId: a,
      type: "image",
      text: "caption",
      attachments: [{ url: "https://res.cloudinary.com/x/image/upload/v1/beryl/b.jpg", type: "image" }],
      reactions: [{ userId: b, emoji: "❤️" }],
      deliveredTo: [a],
      readBy: [a],
    });
    await Chat.updateOne(
      { _id: chatId },
      { $set: { lastMessage: { messageId: media._id, text: "caption", type: "image", senderId: a, createdAt: media.createdAt } } }
    );

    const result = await deleteMessageForEveryone(media._id.toString(), a);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message).toMatchObject({ isDeleted: true, text: null, attachments: [], reactions: [] });

    const event = getLastCapturedRealtimeEvent();
    expect(event?.event).toBe("message:deleted");
    expect(event?.payload).toMatchObject({ messageId: media._id.toString() });

    const stored = await Message.findById(media._id).lean();
    expect(stored?.text).toBeUndefined();
    expect(stored?.attachments).toEqual([]);

    const forB = await getMessages(chatId, b);
    expect(forB.ok && forB.page.items[0]).toMatchObject({ isDeleted: true, text: null, attachments: [] });

    const list = await getUserChatList(b);
    expect(list.items[0]?.lastMessage).toMatchObject({ isDeleted: true, text: null });
  });

  it("matches a pre-Phase-10 lastMessage (no messageId) by sender and time", async () => {
    const { a, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "legacy");
    await Chat.updateOne({ _id: chatId }, { $unset: { "lastMessage.messageId": "" } });
    await deleteMessageForEveryone(id, a);
    expect((await Chat.findById(chatId))?.lastMessage?.deleted).toBe(true);
  });

  it("leaves lastMessage alone when an older message is deleted", async () => {
    const { a, chatId } = await makeFriendChat();
    const older = await send(chatId, a, "older");
    await send(chatId, a, "newest");
    await deleteMessageForEveryone(older, a);
    const chat = await Chat.findById(chatId);
    expect(chat?.lastMessage?.text).toBe("newest");
    expect(chat?.lastMessage?.deleted).toBeFalsy();
  });

  it("denies the other participant in a private chat", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "mine");
    expect(await deleteMessageForEveryone(id, b)).toEqual({ ok: false, reason: "not_owner" });
  });

  it("denies the owner after 1 hour", async () => {
    const { a, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "old");
    await ageMessage(id, 61 * MIN);
    expect(await deleteMessageForEveryone(id, a)).toEqual({ ok: false, reason: "delete_window_expired" });
  });

  it("still lets the owner retract a message after being blocked", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "regret");
    await Block.create({ blockerId: b, blockedId: a });
    expect((await deleteMessageForEveryone(id, a)).ok).toBe(true);
  });

  it("lets a group admin delete any member's message, even after an hour", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const id = await sendToGroup(groupId, member, "spam");
    await ageMessage(id, 3 * 60 * MIN);

    const result = await deleteMessageForEveryone(id, creator);
    expect(result.ok && result.message.isDeleted).toBe(true);
    expect((await Group.findById(groupId))?.lastMessage?.deleted).toBe(true);
    expect(getLastCapturedRealtimeEvent()?.channel).toBe(`group:${groupId}`);
  });

  it("denies a non-admin deleting another member's group message", async () => {
    const creator = await makeUser();
    const m1 = await makeUser();
    const m2 = await makeUser();
    const groupId = await makeGroup(creator, [m1, m2]);
    const id = await sendToGroup(groupId, m1, "mine");
    expect(await deleteMessageForEveryone(id, m2)).toEqual({ ok: false, reason: "not_owner" });
  });

  it("an admin promoted later can delete too; a removed member can't delete their own", async () => {
    const creator = await makeUser();
    const m1 = await makeUser();
    const m2 = await makeUser();
    const groupId = await makeGroup(creator, [m1, m2]);
    const first = await sendToGroup(groupId, m1, "one");
    const second = await sendToGroup(groupId, m2, "two");

    await promoteToAdmin(groupId, creator, m2);
    expect((await deleteMessageForEveryone(first, m2)).ok).toBe(true);

    await removeGroupMember(groupId, creator, m2);
    expect(await deleteMessageForEveryone(second, m2)).toEqual({ ok: false, reason: "not_member" });
  });
});

// ---------------------------------------------------------------------------
// React
// ---------------------------------------------------------------------------

describe("toggleReaction", () => {
  it("adds, replaces and removes — one reaction per user — and publishes message:reaction", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "nice");

    const added = await toggleReaction(id, b, "❤️");
    expect(added.ok && added.reactions).toEqual([{ userId: b.toString(), emoji: "❤️" }]);

    const replaced = await toggleReaction(id, b, "😂");
    expect(replaced.ok && replaced.reactions).toEqual([{ userId: b.toString(), emoji: "😂" }]);

    const mine = await toggleReaction(id, a, "😂");
    expect(mine.ok && mine.reactions).toHaveLength(2);

    const removed = await toggleReaction(id, b, "😂");
    expect(removed.ok && removed.reactions).toEqual([{ userId: a.toString(), emoji: "😂" }]);

    const event = getLastCapturedRealtimeEvent();
    expect(event?.event).toBe("message:reaction");
    expect(event?.payload).toEqual({ messageId: id, reactions: [{ userId: a.toString(), emoji: "😂" }] });

    const history = await getMessages(chatId, b);
    expect(history.ok && history.page.items[0]?.reactions).toEqual([{ userId: a.toString(), emoji: "😂" }]);
  });

  it("denies reacting to a deleted message", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "gone");
    await deleteMessageForEveryone(id, a);
    expect(await toggleReaction(id, b, "👍")).toEqual({ ok: false, reason: "message_deleted" });
  });

  it("denies a blocked user", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "hi");
    await Block.create({ blockerId: a, blockedId: b });
    expect(await toggleReaction(id, b, "👍")).toEqual({ ok: false, reason: "blocked_by_target" });
  });

  it("lets any group member react (even under admins-only sending) but not a removed member", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const id = await sendToGroup(groupId, creator, "announcement");
    await updateGroupInfo(groupId, creator, { permissions: { whoCanSendMessages: "admins" } });

    expect((await toggleReaction(id, member, "🙏")).ok).toBe(true);

    await removeGroupMember(groupId, creator, member);
    expect(await toggleReaction(id, member, "👍")).toEqual({ ok: false, reason: "not_member" });
  });

  it("is rate limited", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(MESSAGE_ACTION_RATE_LIMITS.reaction.windowSeconds);
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "spam me");
    // The limiter starts one short of its limit: the next reaction is the last allowed, the one after is refused.
    const { limit, windowSeconds } = MESSAGE_ACTION_RATE_LIMITS.reaction;
    await seedRateLimit(`message-reaction:${b}`, windowSeconds, limit - 1);
    expect((await toggleReaction(id, b, "❤️")).ok).toBe(true);
    const limited = await toggleReaction(id, b, "❤️");
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.reason).toBe("rate_limited");
  });
});

// ---------------------------------------------------------------------------
// Forward
// ---------------------------------------------------------------------------

describe("forwardMessage", () => {
  it("copies text and stored attachments to each allowed target, marked forwarded", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const carol = await makeUser("Carol");
    const second = await makeFriendChat(a, carol);
    const groupId = await makeGroup(a, [b]);

    const media = await Message.create({
      chatId: new Types.ObjectId(chatId),
      senderId: b,
      type: "image",
      text: "look",
      attachments: [{ url: "https://res.cloudinary.com/x/image/upload/v1/beryl/c.jpg", type: "image", width: 4, height: 3 }],
      deliveredTo: [b],
      readBy: [b],
    });

    const result = await forwardMessage(media._id.toString(), a, [
      { kind: "chat", id: second.chatId },
      { kind: "group", id: groupId },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.results.every((r) => r.ok)).toBe(true);

    const toCarol = await getMessages(second.chatId, carol);
    if (!toCarol.ok) throw new Error("history failed");
    expect(toCarol.page.items[0]).toMatchObject({
      senderId: a.toString(),
      type: "image",
      text: "look",
      isForwarded: true,
      attachments: [{ url: "https://res.cloudinary.com/x/image/upload/v1/beryl/c.jpg", type: "image", width: 4, height: 3 }],
    });
    expect((await Chat.findById(second.chatId))?.lastMessage?.type).toBe("image");

    const inGroup = await getGroupMessages(groupId, b);
    expect(inGroup.ok && inGroup.page.items[0]?.isForwarded).toBe(true);
  });

  it("reports a per-target denial for a chat the sender can't message, and still delivers the rest", async () => {
    const { a, chatId } = await makeFriendChat();
    const blocker = await makeUser();
    const blocked = await makeFriendChat(a, blocker);
    await Block.create({ blockerId: blocker, blockedId: a });
    const id = await send(chatId, a, "fwd");

    const result = await forwardMessage(id, a, [
      { kind: "chat", id: blocked.chatId },
      { kind: "chat", id: chatId },
    ]);
    if (!result.ok) throw new Error("forward failed");
    expect(result.results[0]).toMatchObject({ ok: false, reason: "blocked_by_target" });
    expect(result.results[1]).toMatchObject({ ok: true });
  });

  it("denies targets the sender isn't part of: someone else's chat, a group they're not in, an admins-only group", async () => {
    const { a, chatId } = await makeFriendChat();
    const strangers = await makeFriendChat();
    const owner = await makeUser();
    const notMyGroup = await makeGroup(owner);
    const adminsOnly = await makeGroup(owner, [a]);
    await updateGroupInfo(adminsOnly, owner, { permissions: { whoCanSendMessages: "admins" } });
    const id = await send(chatId, a, "fwd");

    const result = await forwardMessage(id, a, [
      { kind: "chat", id: strangers.chatId },
      { kind: "group", id: notMyGroup },
      { kind: "group", id: adminsOnly },
    ]);
    if (!result.ok) throw new Error("forward failed");
    expect(result.results.map((r) => (r.ok ? "ok" : r.reason))).toEqual(["not_participant", "not_member", "insufficient_role"]);
  });

  it("denies forwarding a deleted message or one the sender can't see", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const outsiderChat = await makeFriendChat(outsider, a);
    const id = await send(chatId, a, "fwd");

    expect(await forwardMessage(id, outsider, [{ kind: "chat", id: outsiderChat.chatId }])).toEqual({
      ok: false,
      reason: "not_participant",
    });

    await deleteMessageForEveryone(id, a);
    expect(await forwardMessage(id, b, [{ kind: "chat", id: chatId }])).toEqual({ ok: false, reason: "message_deleted" });
  });
});

// ---------------------------------------------------------------------------
// Info + delivery
// ---------------------------------------------------------------------------

describe("delivery and message info", () => {
  it("fetching history marks the page delivered and publishes message:delivered", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "hello");
    clearCapturedRealtimeEvents();

    await getMessages(chatId, b);
    const event = getLastCapturedRealtimeEvent();
    expect(event?.event).toBe("message:delivered");
    expect(event?.payload).toMatchObject({ userId: b.toString(), messageIds: [id] });

    // Already delivered — no second event.
    clearCapturedRealtimeEvents();
    await getMessages(chatId, b);
    expect(getLastCapturedRealtimeEvent()).toBeUndefined();
  });

  it("a live receipt (markMessagesDelivered) only delivers the other person's messages in that chat", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const fromA = await send(chatId, a, "from a");
    const fromB = await send(chatId, b, "from b");
    expect(await markMessagesDelivered(chatId, b, [fromA, fromB])).toEqual({ ok: true });
    expect(getLastCapturedRealtimeEvent()?.payload).toMatchObject({ messageIds: [fromA] });

    const outsider = await makeUser();
    expect(await markMessagesDelivered(chatId, outsider, [fromA])).toEqual({ ok: false, reason: "not_participant" });
  });

  it("loading the chat list delivers that chat's unread messages", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "ping");
    await getUserChatList(b);
    const stored = await Message.findById(id).lean();
    expect(stored?.deliveredTo.map(String)).toContain(b.toString());
    expect(stored?.deliveryReceipts?.[0]?.userId.toString()).toBe(b.toString());
  });

  it("loading the group list delivers that group's unread messages", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    const id = await sendToGroup(groupId, creator, "ping");
    await getUserGroupList(member);
    expect((await Message.findById(id).lean())?.deliveredTo.map(String)).toContain(member.toString());
  });

  it("private info: delivered and read times for the sender only", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const id = await send(chatId, a, "info me");

    const before = await getMessageInfo(id, a);
    expect(before.ok && before.info).toMatchObject({ kind: "chat", delivered: false, read: false, deliveredAt: null, readAt: null });

    await getMessages(chatId, b);
    await markMessagesRead(chatId, b);
    const after = await getMessageInfo(id, a);
    if (!after.ok || after.info.kind !== "chat") throw new Error("expected chat info");
    expect(after.info.delivered).toBe(true);
    expect(after.info.read).toBe(true);
    expect(after.info.deliveredAt).not.toBeNull();
    expect(after.info.readAt).not.toBeNull();

    expect(await getMessageInfo(id, b)).toEqual({ ok: false, reason: "not_owner" });
  });

  it("group info: lists who read it and who it's only delivered to", async () => {
    const creator = await makeUser("Creator");
    const reader = await makeUser("Reader");
    const lurker = await makeUser("Lurker");
    const groupId = await makeGroup(creator, [reader, lurker]);
    const id = await sendToGroup(groupId, creator, "minutes");

    await markGroupMessagesRead(groupId, reader);
    await getGroupMessages(groupId, lurker);

    const result = await getMessageInfo(id, creator);
    if (!result.ok || result.info.kind !== "group") throw new Error("expected group info");
    expect(result.info.readBy.map((p) => p.name)).toEqual(["Reader"]);
    expect(result.info.readBy[0]?.at).not.toBeNull();
    expect(result.info.deliveredTo.map((p) => p.name)).toEqual(["Lurker"]);

    expect(await getMessageInfo(id, reader)).toEqual({ ok: false, reason: "not_owner" });
  });
});
