import { describe, it, expect, vi, afterEach } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Chat } from "@/models/Chat";
import { Message } from "@/models/Message";
import { Follow } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { sendMessage, markMessagesRead, publishTyping } from "@/server/services/message.service";
import { createGroup } from "@/server/services/group.service";
import { sendGroupMessage } from "@/server/services/group-message.service";
import {
  __setRealtimeTransportForTests,
  SupabaseRealtimeProvider,
} from "@/server/services/realtime/realtime-provider";

async function makeUser() {
  const id = new Types.ObjectId();
  await User.create({ _id: id, email: `${id}@test.dev`, username: `user_${id.toString().slice(-6)}`, name: "T" });
  return id;
}

async function makeFriendChat() {
  const a = await makeUser();
  const b = await makeUser();
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
  const created = await findOrCreateChat(a, b);
  if (!created.ok) throw new Error("setup failed");
  return { a, b, chatId: created.chatId };
}

const failingTransport = { publish: vi.fn().mockRejectedValue(new Error("Supabase is down")) };

describe("a realtime publish failure never fails an already-saved write (Phase 9, Part C)", () => {
  afterEach(() => {
    __setRealtimeTransportForTests(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sendMessage still succeeds and the message + lastMessage + unread are saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    __setRealtimeTransportForTests(failingTransport);
    const { a, b, chatId } = await makeFriendChat();

    const result = await sendMessage(chatId, a, "saved even though realtime failed");
    expect(result.ok).toBe(true);
    expect(failingTransport.publish).toHaveBeenCalled();
    expect(await Message.countDocuments({ chatId })).toBe(1);
    const chat = await Chat.findById(chatId);
    expect(chat?.lastMessage?.text).toBe("saved even though realtime failed");
    expect(chat?.unreadCounts.get(b.toString())).toBe(1);
    expect(console.error).toHaveBeenCalled();
  });

  it("read receipts, typing and group messages also succeed when publishing throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    __setRealtimeTransportForTests(failingTransport);
    const { a, b, chatId } = await makeFriendChat();
    await sendMessage(chatId, a, "hi");

    expect(await markMessagesRead(chatId, b)).toEqual({ ok: true });
    await expect(publishTyping(chatId, a, true)).resolves.toBeUndefined();

    const created = await createGroup(a, { name: "G", memberIds: [b] });
    if (!created.ok) throw new Error("setup failed");
    const groupResult = await sendGroupMessage(created.groupId, a, "group hi");
    expect(groupResult.ok).toBe(true);
  });
});

describe("SupabaseRealtimeProvider (server publish contract)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it("POSTs to the REST broadcast endpoint as a PRIVATE broadcast with the server key", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co/";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "eyJ.fake.service-role";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal("fetch", fetchMock);

    await new SupabaseRealtimeProvider().publish("chat:abc", "message:new", { text: "x" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.supabase.co/realtime/v1/api/broadcast");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ apikey: "eyJ.fake.service-role", Authorization: "Bearer eyJ.fake.service-role" });
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [{ topic: "chat:abc", event: "message:new", payload: { text: "x" }, private: true }],
    });
  });

  it("sends new-style secret keys only as apikey, and throws on a non-2xx response", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_fake";
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    vi.stubGlobal("fetch", fetchMock);

    await expect(new SupabaseRealtimeProvider().publish("group:g", "typing", {})).rejects.toThrow(/HTTP 401/);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({ apikey: "sb_secret_fake", "Content-Type": "application/json" });
  });
});
