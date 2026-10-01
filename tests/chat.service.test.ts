import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import {
  findOrCreateChat,
  getChatIfParticipant,
  getUserChatList,
  getChatMetadata,
  markChatRead,
} from "@/server/services/chat.service";
import { sendMessage } from "@/server/services/message.service";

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

async function makeFriends(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

describe("findOrCreateChat", () => {
  it("denies creating a chat between non-friends with default privacy", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const result = await findOrCreateChat(a, b);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_friends");
  });

  it("creates a chat between friends", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const result = await findOrCreateChat(a, b);
    expect(result.ok).toBe(true);
  });

  it("denies creating a chat when either side has blocked the other", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    await Block.create({ blockerId: b, blockedId: a });
    const result = await findOrCreateChat(a, b);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("blocked_by_target");
  });

  it("returns the SAME chat on a second call instead of creating a duplicate", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const first = await findOrCreateChat(a, b);
    const second = await findOrCreateChat(b, a); // reversed argument order
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.chatId).toBe(second.chatId);
    }
    const count = await Chat.countDocuments({});
    expect(count).toBe(1);
  });

  it("resolves near-simultaneous concurrent calls to a single chat (race safety)", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);

    const results = await Promise.all([
      findOrCreateChat(a, b),
      findOrCreateChat(a, b),
      findOrCreateChat(b, a),
      findOrCreateChat(a, b),
    ]);

    expect(results.every((r) => r.ok)).toBe(true);
    const chatIds = new Set(results.map((r) => (r.ok ? r.chatId : "")));
    expect(chatIds.size).toBe(1);

    const count = await Chat.countDocuments({});
    expect(count).toBe(1);
  });
});

describe("getChatIfParticipant", () => {
  it("returns null for a user who isn't a participant", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const outsider = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getChatIfParticipant(created.chatId, outsider);
    expect(result).toBeNull();
  });

  it("returns the chat for an actual participant", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getChatIfParticipant(created.chatId, a);
    expect(result).not.toBeNull();
  });

  it("returns null for a malformed chat id instead of throwing", async () => {
    const a = await makeUser();
    const result = await getChatIfParticipant("not-a-valid-id", a);
    expect(result).toBeNull();
  });
});

describe("getUserChatList", () => {
  it("shows the other participant's PERSONAL identity, not a channel", async () => {
    const a = await makeUser();
    const b = await makeUser({ name: "Personal Name" });
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);

    const list = await getUserChatList(a);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.otherUser.name).toBe("Personal Name");
  });

  it("reflects canMessage true for friends and false once blocked", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);

    const before = await getUserChatList(a);
    expect(before.items[0]?.canMessage).toBe(true);

    await Block.create({ blockerId: b, blockedId: a });
    const after = await getUserChatList(a);
    expect(after.items[0]?.canMessage).toBe(false);
  });

  it("still shows a chat after a block — history isn't hidden, only messaging/presence", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    await Block.create({ blockerId: a, blockedId: b });

    const list = await getUserChatList(a);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.otherUser.isOnline).toBeNull();
  });

  it("returns the VIEWER's own unread count — the recipient sees 1, the sender sees 0", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const sent = await sendMessage(created.chatId, a, "are you there?");
    expect(sent.ok).toBe(true);

    const recipientList = await getUserChatList(b);
    expect(recipientList.items[0]?.unreadCount).toBe(1);

    const senderList = await getUserChatList(a);
    expect(senderList.items[0]?.unreadCount).toBe(0);
  });
});

describe("getChatMetadata", () => {
  it("denies metadata for a non-participant", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const outsider = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getChatMetadata(created.chatId, outsider);
    expect(result.ok).toBe(false);
  });

  it("returns the other participant's identity and current canMessage state", async () => {
    const a = await makeUser();
    const b = await makeUser({ name: "Chat Partner" });
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await getChatMetadata(created.chatId, a);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.metadata.otherUser.name).toBe("Chat Partner");
      expect(result.metadata.canMessage).toBe(true);
    }
  });
});

describe("markChatRead", () => {
  it("resets the unread count without bumping updatedAt (shouldn't reorder the chat list)", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const chatBefore = await Chat.findById(created.chatId);
    const updatedAtBefore = chatBefore?.updatedAt.getTime();

    await new Promise((resolve) => setTimeout(resolve, 10));
    await markChatRead(created.chatId, a);

    const chatAfter = await Chat.findById(created.chatId);
    expect(chatAfter?.updatedAt.getTime()).toBe(updatedAtBefore);
  });
});
