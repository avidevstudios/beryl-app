import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { Follow, Block } from "@/models/Relationship";
import { Chat } from "@/models/Chat";
import { syncFriendship } from "@/server/services/relationship.service";
import {
  getPersonalProfileView,
  updatePersonalProfile,
  getChannelProfileView,
  updateChannelProfile,
} from "@/server/services/profile.service";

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

describe("getPersonalProfileView", () => {
  it("lets a user view their own profile, including isOnline/lastSeenAt", async () => {
    const a = await makeUser({ isOnline: true, lastSeenAt: new Date() });
    const result = await getPersonalProfileView(a, a);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.profile.relationship.isSelf).toBe(true);
      expect(result.profile.isOnline).toBe(true);
    }
  });

  it("denies viewing a profile that blocked the viewer, returning a generic reason", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Block.create({ blockerId: b, blockedId: a });
    const result = await getPersonalProfileView(a, b);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("blocked");
  });

  it("hides lastSeenAt/isOnline when the target's privacy is 'nobody'", async () => {
    const a = await makeUser();
    const b = await makeUser({
      isOnline: true,
      lastSeenAt: new Date(),
      privacy: { whoCanSeeLastSeen: "nobody" },
    });
    const result = await getPersonalProfileView(a, b);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.profile.isOnline).toBeNull();
      expect(result.profile.lastSeenAt).toBeNull();
    }
  });

  it("shows lastSeenAt/isOnline under 'contacts' once an existing chat exists, even without friendship", async () => {
    const a = await makeUser();
    const b = await makeUser({
      isOnline: true,
      lastSeenAt: new Date(),
      privacy: { whoCanSeeLastSeen: "contacts" },
    });
    await Chat.create({ participantIds: [a, b] });
    const result = await getPersonalProfileView(a, b);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.profile.isOnline).toBe(true);
  });

  it("never exposes a phone number field regardless of relationship", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const result = await getPersonalProfileView(a, b);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(JSON.stringify(result.profile)).not.toMatch(/\+1555/);
    }
  });

  it("reflects canMessage based on friendship, matching relationship.service rules", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const before = await getPersonalProfileView(a, b);
    if (before.ok) expect(before.profile.relationship.canMessage).toBe(false);

    await makeFriends(a, b);
    const after = await getPersonalProfileView(a, b);
    if (after.ok) expect(after.profile.relationship.canMessage).toBe(true);
  });
});

describe("updatePersonalProfile", () => {
  it("updates name, bio, avatarUrl and nested privacy fields", async () => {
    const a = await makeUser();
    await updatePersonalProfile(a, {
      name: "New Name",
      bio: "New bio",
      avatarUrl: "https://cdn.example.com/a.jpg",
      privacy: { whoCanMessage: "everyone" },
    });

    const updated = await User.findById(a);
    expect(updated?.name).toBe("New Name");
    expect(updated?.bio).toBe("New bio");
    expect(updated?.avatarUrl).toBe("https://cdn.example.com/a.jpg");
    expect(updated?.privacy.whoCanMessage).toBe("everyone");
  });

  it("leaves fields untouched when not supplied (partial update)", async () => {
    const a = await makeUser({ name: "Original Name" });
    await updatePersonalProfile(a, { bio: "Just a bio update" });
    const updated = await User.findById(a);
    expect(updated?.name).toBe("Original Name");
    expect(updated?.bio).toBe("Just a bio update");
  });
});

describe("getChannelProfileView", () => {
  it("returns not_found when the user has no channel", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const result = await getChannelProfileView(a, { userId: b });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_found");
  });

  it("resolves by username and reflects follow/friend state", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await ChannelProfile.create({ userId: b, username: "creator_b", displayName: "Creator B" });

    const before = await getChannelProfileView(a, { username: "creator_b" });
    expect(before.ok).toBe(true);
    if (before.ok) {
      expect(before.profile.relationship.isFollowing).toBe(false);
      expect(before.profile.relationship.canMessage).toBe(false);
    }

    await Follow.create({ followerId: a, followingId: b });
    const afterFollow = await getChannelProfileView(a, { username: "creator_b" });
    if (afterFollow.ok) expect(afterFollow.profile.relationship.isFollowing).toBe(true);
  });

  it("hides a channel profile from someone who blocked the owner", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await ChannelProfile.create({ userId: b, username: "creator_c", displayName: "Creator C" });
    await Block.create({ blockerId: a, blockedId: b });

    const result = await getChannelProfileView(a, { username: "creator_c" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("blocked");
  });
});

describe("updateChannelProfile", () => {
  it("updates displayName, bio, avatarUrl and coverUrl", async () => {
    const a = await makeUser();
    await ChannelProfile.create({ userId: a, username: "creator_a", displayName: "Old Name" });

    const success = await updateChannelProfile(a, {
      displayName: "New Display Name",
      coverUrl: "https://cdn.example.com/cover.jpg",
    });
    expect(success).toBe(true);

    const updated = await ChannelProfile.findOne({ userId: a });
    expect(updated?.displayName).toBe("New Display Name");
    expect(updated?.coverUrl).toBe("https://cdn.example.com/cover.jpg");
  });

  it("returns false when the user has no channel to update", async () => {
    const a = await makeUser();
    const success = await updateChannelProfile(a, { displayName: "Doesn't matter" });
    expect(success).toBe(false);
  });
});

describe("Phase 8 — profile canMessage uses the real messaging rule", () => {
  it("allows Message to a non-friend whose whoCanMessage is 'everyone' (personal and channel views)", async () => {
    const a = await makeUser();
    const b = await makeUser({ privacy: { whoCanMessage: "everyone" } });
    await ChannelProfile.create({ userId: b, username: "open_b", displayName: "Open B" });

    const personal = await getPersonalProfileView(a, b);
    if (personal.ok) {
      expect(personal.profile.relationship.isFriend).toBe(false);
      expect(personal.profile.relationship.canMessage).toBe(true);
    }
    const channel = await getChannelProfileView(a, { username: "open_b" });
    if (channel.ok) expect(channel.profile.relationship.canMessage).toBe(true);
  });

  it("keeps the friends-only default — following one way doesn't unlock Message", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    const view = await getPersonalProfileView(a, b);
    if (view.ok) {
      expect(view.profile.relationship.isFollowing).toBe(true);
      expect(view.profile.relationship.canMessage).toBe(false);
    }
  });

  it("never offers Message on your own profile", async () => {
    const a = await makeUser({ privacy: { whoCanMessage: "everyone" } });
    const view = await getPersonalProfileView(a, a);
    if (view.ok) expect(view.profile.relationship.canMessage).toBe(false);
  });
});
