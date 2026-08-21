import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Group, GroupMember } from "@/models/Group";
import { createGroup, updateGroupInfo } from "@/server/services/group.service";
import { sendGroupMessage, getGroupMessages, markGroupMessagesRead } from "@/server/services/group-message.service";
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

async function makeGroup(creator: Types.ObjectId, members: Types.ObjectId[] = []) {
  const created = await createGroup(creator, { name: "Test Group", memberIds: members });
  if (!created.ok) throw new Error("expected group creation to succeed in test setup");
  return created.groupId;
}

describe("sendGroupMessage", () => {
  it("denies sending from a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(creator);

    const result = await sendGroupMessage(groupId, outsider, "hello");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_member");
  });

  it("rejects empty or whitespace-only text", async () => {
    const creator = await makeUser();
    const groupId = await makeGroup(creator);

    const result = await sendGroupMessage(groupId, creator, "   ");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("empty_text");
  });

  it("enforces the whoCanSendMessages policy — denies a plain member under 'admins'", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    await updateGroupInfo(groupId, creator, { permissions: { whoCanSendMessages: "admins" } });

    const result = await sendGroupMessage(groupId, member, "hello");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("insufficient_role");
  });

  it("persists the message and updates the group's lastMessage", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);

    const result = await sendGroupMessage(groupId, creator, "Hello group");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.text).toBe("Hello group");
    expect(result.message.senderId).toBe(creator.toString());

    const group = await Group.findById(groupId);
    expect(group?.lastMessage?.text).toBe("Hello group");
  });

  it("increments unreadCount for every OTHER member, not the sender", async () => {
    const creator = await makeUser();
    const memberA = await makeUser();
    const memberB = await makeUser();
    const groupId = await makeGroup(creator, [memberA, memberB]);

    await sendGroupMessage(groupId, creator, "hi everyone");

    const senderRow = await GroupMember.findOne({ groupId, userId: creator });
    const memberARow = await GroupMember.findOne({ groupId, userId: memberA });
    const memberBRow = await GroupMember.findOne({ groupId, userId: memberB });

    expect(senderRow?.unreadCount).toBe(0);
    expect(memberARow?.unreadCount).toBe(1);
    expect(memberBRow?.unreadCount).toBe(1);
  });

  it("publishes a realtime message:new event on group:{groupId}", async () => {
    clearCapturedRealtimeEvents();
    const creator = await makeUser();
    const groupId = await makeGroup(creator);

    const result = await sendGroupMessage(groupId, creator, "realtime check");
    expect(result.ok).toBe(true);

    const event = getLastCapturedRealtimeEvent();
    expect(event?.channel).toBe(`group:${groupId}`);
    expect(event?.event).toBe("message:new");
    expect((event?.payload as { text?: string } | undefined)?.text).toBe("realtime check");
  });
});

describe("getGroupMessages", () => {
  it("denies fetching for a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(creator);

    const result = await getGroupMessages(groupId, outsider);
    expect(result.ok).toBe(false);
  });

  it("paginates history without gaps or duplicates, newest-first per page", async () => {
    const creator = await makeUser();
    const groupId = await makeGroup(creator);
    for (let i = 0; i < 5; i++) {
      await sendGroupMessage(groupId, creator, `message ${i}`);
    }

    const firstPage = await getGroupMessages(groupId, creator, { limit: 2 });
    expect(firstPage.ok).toBe(true);
    if (!firstPage.ok) return;
    expect(firstPage.page.items).toHaveLength(2);
    expect(firstPage.page.items[0]?.text).toBe("message 4");

    const secondPage = await getGroupMessages(groupId, creator, { limit: 2, cursor: firstPage.page.nextCursor ?? undefined });
    expect(secondPage.ok).toBe(true);
    if (!secondPage.ok) return;
    expect(secondPage.page.items).toHaveLength(2);

    const thirdPage = await getGroupMessages(groupId, creator, { limit: 2, cursor: secondPage.page.nextCursor ?? undefined });
    expect(thirdPage.ok).toBe(true);
    if (!thirdPage.ok) return;
    expect(thirdPage.page.items).toHaveLength(1);
    expect(thirdPage.page.nextCursor).toBeNull();

    const allIds = [...firstPage.page.items, ...secondPage.page.items, ...thirdPage.page.items].map(
      (m) => m.messageId
    );
    expect(new Set(allIds).size).toBe(5);
  });

  it("marks fetched messages delivered to the viewer", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    await sendGroupMessage(groupId, creator, "delivery check");

    await getGroupMessages(groupId, member);

    const result = await getGroupMessages(groupId, creator);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.page.items[0]?.deliveredTo).toContain(member.toString());
    }
  });
});

describe("markGroupMessagesRead", () => {
  it("resets the viewer's unreadCount and marks messages read", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const groupId = await makeGroup(creator, [member]);
    await sendGroupMessage(groupId, creator, "one");
    await sendGroupMessage(groupId, creator, "two");

    const before = await GroupMember.findOne({ groupId, userId: member });
    expect(before?.unreadCount).toBe(2);

    const result = await markGroupMessagesRead(groupId, member);
    expect(result.ok).toBe(true);

    const after = await GroupMember.findOne({ groupId, userId: member });
    expect(after?.unreadCount).toBe(0);
    expect(after?.lastReadAt).toBeInstanceOf(Date);
  });

  it("denies marking read for a non-member", async () => {
    const creator = await makeUser();
    const outsider = await makeUser();
    const groupId = await makeGroup(creator);

    const result = await markGroupMessagesRead(groupId, outsider);
    expect(result.ok).toBe(false);
  });
});
