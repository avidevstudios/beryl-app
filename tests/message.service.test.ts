import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Message } from "@/models/Message";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage, getMessages, markMessagesRead } from "@/server/services/message.service";
import { getLastCapturedRealtimeEvent, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";

async function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name: "Test User",
    phoneNumber: `+1555${id.toString().slice(-7)}`,
    ...overrides,
  });
  return id;
}

async function makeFriendChat(): Promise<{ a: Types.ObjectId; b: Types.ObjectId; chatId: string }> {
  const a = await makeUser();
  const b = await makeUser();
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
  const created = await findOrCreateChat(a, b);
  if (!created.ok) throw new Error("expected chat creation to succeed in test setup");
  return { a, b, chatId: created.chatId };
}

describe("sendMessage", () => {
  it("denies sending to a non-participant chat", async () => {
    const { chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const result = await sendMessage(chatId, outsider, "hello");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_participant");
  });

  it("rejects empty or whitespace-only text", async () => {
    const { a, chatId } = await makeFriendChat();
    const result = await sendMessage(chatId, a, "   ");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("empty_text");
  });

  it("persists the message and updates the chat's lastMessage and the recipient's unread count", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const result = await sendMessage(chatId, a, "Hello there");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.text).toBe("Hello there");
    expect(result.message.senderId).toBe(a.toString());

    const chat = await Chat.findById(chatId);
    expect(chat?.lastMessage?.text).toBe("Hello there");

    // Chat.findById (no .lean()) returns a hydrated document — unlike the
    // .lean() case in chat.service.ts, unreadCounts here IS a real
    // Mongoose Map instance, so .get() is correct (bracket access would
    // silently return undefined and mask a real bug).
    expect(chat?.unreadCounts.get(b.toString())).toBe(1);
    expect(chat?.unreadCounts.get(a.toString()) ?? 0).toBe(0);
  });

  it("re-checks canMessage at send time — denies sending once blocked, even though the chat already exists", async () => {
    const { a, b, chatId } = await makeFriendChat();
    const first = await sendMessage(chatId, a, "before block");
    expect(first.ok).toBe(true);

    await Block.create({ blockerId: b, blockedId: a });

    const second = await sendMessage(chatId, a, "after block");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe("blocked_by_target");
  });

  it("publishes a realtime message:new event with the message payload", async () => {
    clearCapturedRealtimeEvents();
    const { a, chatId } = await makeFriendChat();
    const result = await sendMessage(chatId, a, "realtime check");
    expect(result.ok).toBe(true);

    const event = getLastCapturedRealtimeEvent();
    expect(event?.channel).toBe(`chat:${chatId}`);
    expect(event?.event).toBe("message:new");
    expect((event?.payload as { text?: string } | undefined)?.text).toBe("realtime check");
  });
});

describe("getMessages", () => {
  it("denies fetching messages for a non-participant", async () => {
    const { chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const result = await getMessages(chatId, outsider);
    expect(result.ok).toBe(false);
  });

  it("paginates history without gaps or duplicates, newest-first per page", async () => {
    const { a, chatId } = await makeFriendChat();
    for (let i = 0; i < 5; i++) {
      await sendMessage(chatId, a, `message ${i}`);
    }

    const firstPage = await getMessages(chatId, a, { limit: 2 });
    expect(firstPage.ok).toBe(true);
    if (!firstPage.ok) return;
    expect(firstPage.page.items).toHaveLength(2);
    expect(firstPage.page.items[0]?.text).toBe("message 4");
    expect(firstPage.page.items[1]?.text).toBe("message 3");
    expect(firstPage.page.nextCursor).not.toBeNull();

    const secondPage = await getMessages(chatId, a, { limit: 2, cursor: firstPage.page.nextCursor ?? undefined });
    expect(secondPage.ok).toBe(true);
    if (!secondPage.ok) return;
    expect(secondPage.page.items).toHaveLength(2);

    const thirdPage = await getMessages(chatId, a, { limit: 2, cursor: secondPage.page.nextCursor ?? undefined });
    expect(thirdPage.ok).toBe(true);
    if (!thirdPage.ok) return;
    expect(thirdPage.page.items).toHaveLength(1);
    expect(thirdPage.page.nextCursor).toBeNull();

    const allIds = [...firstPage.page.items, ...secondPage.page.items, ...thirdPage.page.items].map(
      (m) => m.messageId
    );
    expect(new Set(allIds).size).toBe(5);
  });

  it("marks fetched messages delivered to the viewer (implicit delivery)", async () => {
    const { a, b, chatId } = await makeFriendChat();
    await sendMessage(chatId, a, "delivery check");

    const before = await Message.findOne({ chatId });
    expect(before?.deliveredTo.some((id) => id.equals(b))).toBe(false);

    await getMessages(chatId, b);

    const after = await Message.findOne({ chatId });
    expect(after?.deliveredTo.some((id) => id.equals(b))).toBe(true);
  });
});

describe("markMessagesRead", () => {
  it("marks all messages read by the viewer and resets the chat's unread count", async () => {
    const { a, b, chatId } = await makeFriendChat();
    await sendMessage(chatId, a, "one");
    await sendMessage(chatId, a, "two");

    const chatBefore = await Chat.findById(chatId);
    expect(chatBefore?.unreadCounts.get(b.toString())).toBe(2);

    const result = await markMessagesRead(chatId, b);
    expect(result.ok).toBe(true);

    const messages = await Message.find({ chatId });
    expect(messages.every((m) => m.readBy.some((id) => id.equals(b)))).toBe(true);

    const chatAfter = await Chat.findById(chatId);
    expect(chatAfter?.unreadCounts.get(b.toString())).toBe(0);
  });

  it("denies marking read for a non-participant", async () => {
    const { chatId } = await makeFriendChat();
    const outsider = await makeUser();
    const result = await markMessagesRead(chatId, outsider);
    expect(result.ok).toBe(false);
  });

  it("publishes a realtime message:read event", async () => {
    clearCapturedRealtimeEvents();
    const { a, b, chatId } = await makeFriendChat();
    await sendMessage(chatId, a, "hi");
    await markMessagesRead(chatId, b);

    const event = getLastCapturedRealtimeEvent();
    expect(event?.channel).toBe(`chat:${chatId}`);
    expect(event?.event).toBe("message:read");
    expect((event?.payload as { userId?: string } | undefined)?.userId).toBe(b.toString());
  });
});
