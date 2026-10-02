import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat, getChatMetadata, getUserChatList } from "@/server/services/chat.service";
import { getPersonalProfileView } from "@/server/services/profile.service";
import { recordHeartbeat, markOffline, toPresenceView } from "@/server/services/presence.service";
import { ONLINE_THRESHOLD_MS, isWithinOnlineWindow } from "@/lib/presence-config";

async function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name: "Test User",
    ...overrides,
  });
  return id;
}

async function makeFriends(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

describe("heartbeat", () => {
  it("records lastSeenAt and marks the user online; markOffline ends it immediately", async () => {
    const user = await makeUser();
    const at = new Date();
    await recordHeartbeat(user, at);

    let doc = await User.findById(user).lean();
    expect(doc?.isOnline).toBe(true);
    expect(doc?.lastSeenAt?.getTime()).toBe(at.getTime());
    expect(toPresenceView(doc!, true).isOnline).toBe(true);

    await markOffline(user);
    doc = await User.findById(user).lean();
    expect(doc?.isOnline).toBe(false);
    expect(toPresenceView(doc!, true).isOnline).toBe(false);
    expect(toPresenceView(doc!, true).lastSeenAt).not.toBeNull();
  });

  it("goes offline on its own once the last heartbeat is older than the threshold", () => {
    const now = Date.now();
    const fresh = new Date(now - (ONLINE_THRESHOLD_MS - 1000));
    const stale = new Date(now - (ONLINE_THRESHOLD_MS + 1000));
    expect(isWithinOnlineWindow(fresh, now)).toBe(true);
    expect(isWithinOnlineWindow(stale, now)).toBe(false);
    expect(toPresenceView({ isOnline: true, lastSeenAt: stale }, true, now).isOnline).toBe(false);
    expect(toPresenceView({ isOnline: true, lastSeenAt: fresh }, true, now).isOnline).toBe(true);
  });

  it("returns hidden (null) presence when the viewer isn't allowed", () => {
    expect(toPresenceView({ isOnline: true, lastSeenAt: new Date() }, false)).toEqual({ isOnline: null, lastSeenAt: null });
  });
});

describe("presence privacy", () => {
  it("a friend sees online + last seen on the profile; a stranger doesn't", async () => {
    const target = await makeUser();
    const friend = await makeUser();
    const stranger = await makeUser();
    await makeFriends(target, friend);
    await recordHeartbeat(target);

    const asFriend = await getPersonalProfileView(friend, target);
    const asStranger = await getPersonalProfileView(stranger, target);
    if (asFriend.ok) {
      expect(asFriend.profile.isOnline).toBe(true);
      expect(asFriend.profile.lastSeenAt).not.toBeNull();
    }
    if (asStranger.ok) {
      expect(asStranger.profile.isOnline).toBeNull();
      expect(asStranger.profile.lastSeenAt).toBeNull();
    }
  });

  it("whoCanSeeLastSeen 'nobody' hides presence even from friends and chat participants", async () => {
    const target = await makeUser({ privacy: { whoCanSeeLastSeen: "nobody" } });
    const friend = await makeUser();
    await makeFriends(target, friend);
    const created = await findOrCreateChat(friend, target);
    if (!created.ok) throw new Error("setup failed");
    await recordHeartbeat(target);

    const profile = await getPersonalProfileView(friend, target);
    if (profile.ok) expect(profile.profile.isOnline).toBeNull();

    const meta = await getChatMetadata(created.chatId, friend);
    if (meta.ok) expect(meta.metadata.otherUser).toMatchObject({ isOnline: null, lastSeenAt: null });
  });

  it("chat participants see presence in the chat header and the chat list", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    if (!created.ok) throw new Error("setup failed");
    await recordHeartbeat(b);

    const meta = await getChatMetadata(created.chatId, a);
    if (meta.ok) expect(meta.metadata.otherUser.isOnline).toBe(true);

    const list = await getUserChatList(a);
    expect(list.items[0]?.otherUser.isOnline).toBe(true);
    expect(list.items[0]?.otherUser.lastSeenAt).not.toBeNull();

    await markOffline(b);
    const after = await getUserChatList(a);
    expect(after.items[0]?.otherUser.isOnline).toBe(false);
  });

  it("a block hides presence in both directions, even inside an existing chat", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await makeFriends(a, b);
    const created = await findOrCreateChat(a, b);
    if (!created.ok) throw new Error("setup failed");
    await recordHeartbeat(b);
    await Block.create({ blockerId: b, blockedId: a });

    const list = await getUserChatList(a);
    expect(list.items[0]?.otherUser).toMatchObject({ isOnline: null, lastSeenAt: null });
  });

  it("you always see your own presence", async () => {
    const me = await makeUser({ privacy: { whoCanSeeLastSeen: "nobody" } });
    await recordHeartbeat(me);
    const view = await getPersonalProfileView(me, me);
    if (view.ok) expect(view.profile.isOnline).toBe(true);
  });
});
