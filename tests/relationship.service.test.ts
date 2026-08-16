import { describe, it, expect, beforeEach } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { Follow, Block } from "@/models/Relationship";
import { Chat } from "@/models/Chat";
import {
  canMessage,
  canFollow,
  canCall,
  canViewStatus,
  canDiscoverByPhone,
  syncFriendship,
  getRelationshipState,
  getRelationshipStates,
} from "@/server/services/relationship.service";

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

describe("canFollow", () => {
  it("denies following yourself", async () => {
    const a = await makeUser();
    expect((await canFollow(a, a)).allowed).toBe(false);
  });

  it("allows following a stranger", async () => {
    const a = await makeUser();
    const b = await makeUser();
    expect((await canFollow(a, b)).allowed).toBe(true);
  });

  it("denies following someone you blocked", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Block.create({ blockerId: a, blockedId: b });
    const result = await canFollow(a, b);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("blocked");
  });

  it("denies following someone who blocked you", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Block.create({ blockerId: b, blockedId: a });
    const result = await canFollow(a, b);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("blocked_by_target");
  });
});

describe("mutual follow -> friendship", () => {
  it("becomes friends only once both sides follow each other", async () => {
    const a = await makeUser();
    const b = await makeUser();

    await Follow.create({ followerId: a, followingId: b });
    await syncFriendship(a, b);
    expect((await getRelationshipState(a, b)).isFriend).toBe(false);

    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    expect((await getRelationshipState(a, b)).isFriend).toBe(true);
    // Order-independent
    expect((await getRelationshipState(b, a)).isFriend).toBe(true);
  });

  it("un-friends when either side unfollows", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    expect((await getRelationshipState(a, b)).isFriend).toBe(true);

    await Follow.deleteOne({ followerId: a, followingId: b });
    await syncFriendship(a, b);
    expect((await getRelationshipState(a, b)).isFriend).toBe(false);
  });
});

describe("canMessage — the core username-vs-phone rule", () => {
  it("denies messaging a username-discovered stranger (not yet friends)", async () => {
    const a = await makeUser();
    const b = await makeUser({ "privacy.whoCanMessage": "friends" });
    const result = await canMessage(a, b);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("not_friends");
  });

  it("allows messaging once mutual follow makes them friends", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    expect((await canMessage(a, b)).allowed).toBe(true);
  });

  it("allows messaging immediately if target's policy is 'everyone' (no friendship needed)", async () => {
    const a = await makeUser();
    const b = await makeUser({ privacy: { whoCanMessage: "everyone" } });
    expect((await canMessage(a, b)).allowed).toBe(true);
  });

  it("honors an existing (phone-discovered) chat under a 'contacts' policy even without formal friendship", async () => {
    const a = await makeUser();
    const b = await makeUser({ privacy: { whoCanMessage: "contacts" } });
    await Chat.create({ participantIds: [a, b] });
    expect((await canMessage(a, b)).allowed).toBe(true);
  });

  it("still denies messaging if blocked, even between friends", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    await Block.create({ blockerId: b, blockedId: a });
    const result = await canMessage(a, b);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("blocked_by_target");
  });
});

describe("canCall mirrors canMessage", () => {
  it("denies calling a non-friend username-discovered stranger", async () => {
    const a = await makeUser();
    const b = await makeUser();
    expect((await canCall(a, b)).allowed).toBe(false);
  });

  it("allows calling once friends", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    expect((await canCall(a, b)).allowed).toBe(true);
  });
});

describe("canViewStatus", () => {
  it("allows the author to view their own status regardless of audience", async () => {
    const a = await makeUser();
    const result = await canViewStatus(a, { authorId: a as any, privacy: "friends", customAudienceIds: [] });
    expect(result.allowed).toBe(true);
  });

  it("denies a stranger from viewing a friends-only status", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const result = await canViewStatus(a, { authorId: b as any, privacy: "friends", customAudienceIds: [] });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("private_status");
  });

  it("allows a friend to view a friends-only status", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    const result = await canViewStatus(a, { authorId: b as any, privacy: "friends", customAudienceIds: [] });
    expect(result.allowed).toBe(true);
  });

  it("respects a custom audience list even for a friend not on it", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await Follow.create({ followerId: a, followingId: b });
    await Follow.create({ followerId: b, followingId: a });
    await syncFriendship(a, b);
    // b posts a custom-audience status that only includes c, not a
    const result = await canViewStatus(a, { authorId: b as any, privacy: "custom", customAudienceIds: [c as any] });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("not_in_audience");
  });
});

describe("canDiscoverByPhone", () => {
  it("denies discovery when the target disabled phone discovery", async () => {
    const a = await makeUser();
    const b = await makeUser({ privacy: { findByPhone: "nobody" } });
    const result = await canDiscoverByPhone(a, b);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("phone_discovery_disabled");
  });

  it("allows discovery by default (everyone)", async () => {
    const a = await makeUser();
    const b = await makeUser();
    expect((await canDiscoverByPhone(a, b)).allowed).toBe(true);
  });
});

describe("getRelationshipStates (batch)", () => {
  it("matches getRelationshipState called individually, for a mix of relationship types", async () => {
    const viewer = await makeUser();
    const stranger = await makeUser();
    const friend = await makeUser();
    const blocked = await makeUser();

    await Follow.create({ followerId: viewer, followingId: friend });
    await Follow.create({ followerId: friend, followingId: viewer });
    await syncFriendship(viewer, friend);
    await Block.create({ blockerId: viewer, blockedId: blocked });

    const batch = await getRelationshipStates(viewer, [stranger, friend, blocked]);

    const individualStranger = await getRelationshipState(viewer, stranger);
    const individualFriend = await getRelationshipState(viewer, friend);
    const individualBlocked = await getRelationshipState(viewer, blocked);

    expect(batch.get(stranger.toString())).toEqual(individualStranger);
    expect(batch.get(friend.toString())).toEqual(individualFriend);
    expect(batch.get(blocked.toString())).toEqual(individualBlocked);
  });

  it("returns an isSelf entry when the viewer's own id is included in the target list", async () => {
    const viewer = await makeUser();
    const batch = await getRelationshipStates(viewer, [viewer]);
    expect(batch.get(viewer.toString())?.isSelf).toBe(true);
  });

  it("returns an empty map for an empty target list without querying anything", async () => {
    const viewer = await makeUser();
    const batch = await getRelationshipStates(viewer, []);
    expect(batch.size).toBe(0);
  });

  it("de-duplicates repeated target ids into a single map entry", async () => {
    const viewer = await makeUser();
    const target = await makeUser();
    const batch = await getRelationshipStates(viewer, [target, target, target]);
    expect(batch.size).toBe(1);
  });

  it("correctly reflects hasExistingChat for some targets but not others in the same batch", async () => {
    const viewer = await makeUser();
    const withChat = await makeUser();
    const withoutChat = await makeUser();
    await Chat.create({ participantIds: [viewer, withChat] });

    const batch = await getRelationshipStates(viewer, [withChat, withoutChat]);
    expect(batch.get(withChat.toString())?.hasExistingChat).toBe(true);
    expect(batch.get(withoutChat.toString())?.hasExistingChat).toBe(false);
  });
});
