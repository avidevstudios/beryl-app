import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { getFollowersList, getFollowingList } from "@/server/services/follow-list.service";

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

/** Creates a Follow row with an explicit createdAt so ordering is deterministic in tests.
 *  Passing createdAt directly into .create() is deliberate: Mongoose's timestamps
 *  plugin only auto-fills a timestamp field when it's absent from the document
 *  being created, so this reliably sets the exact value — no dependency on
 *  update-path timestamp behavior. */
async function follow(followerId: Types.ObjectId, followingId: Types.ObjectId, createdAt: Date) {
  await Follow.create({ followerId, followingId, createdAt });
}

describe("getFollowersList", () => {
  it("returns not_found for a nonexistent user", async () => {
    const viewer = await makeUser();
    const result = await getFollowersList(new Types.ObjectId(), viewer);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_found");
  });

  it("denies the list when the viewer is blocked by the list owner", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    await Block.create({ blockerId: owner, blockedId: viewer });
    const result = await getFollowersList(owner, viewer);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("blocked");
  });

  it("lists followers most-recent-first", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const first = await makeUser({ name: "First Follower" });
    const second = await makeUser({ name: "Second Follower" });
    const base = Date.now();
    await follow(first, owner, new Date(base - 2 * 60_000));
    await follow(second, owner, new Date(base - 1 * 60_000));

    const result = await getFollowersList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.page.items.map((i) => i.userId)).toEqual([second.toString(), first.toString()]);
    }
  });

  it("excludes a follower the viewer has blocked, and one who blocked the viewer", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const blockedByViewer = await makeUser();
    const blocksViewer = await makeUser();
    const visible = await makeUser();
    const base = Date.now();
    await follow(blockedByViewer, owner, new Date(base - 3 * 60_000));
    await follow(blocksViewer, owner, new Date(base - 2 * 60_000));
    await follow(visible, owner, new Date(base - 1 * 60_000));
    await Block.create({ blockerId: viewer, blockedId: blockedByViewer });
    await Block.create({ blockerId: blocksViewer, blockedId: viewer });

    const result = await getFollowersList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.page.items.map((i) => i.userId)).toEqual([visible.toString()]);
    }
  });

  it("falls back to personal name/username/avatar when the follower has no channel", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const follower = await makeUser({ name: "Plain Person", avatarUrl: "https://cdn.example.com/p.jpg" });
    await follow(follower, owner, new Date());

    const result = await getFollowersList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const item = result.page.items[0];
      expect(item?.hasChannel).toBe(false);
      expect(item?.displayName).toBe("Plain Person");
      expect(item?.avatarUrl).toBe("https://cdn.example.com/p.jpg");
    }
  });

  it("uses channel identity fields when the follower has activated a channel", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const follower = await makeUser({ name: "Real Name", hasChannel: true });
    await ChannelProfile.create({
      userId: follower,
      username: "creator_handle",
      displayName: "Creator Display Name",
      avatarUrl: "https://cdn.example.com/c.jpg",
    });
    await follow(follower, owner, new Date());

    const result = await getFollowersList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const item = result.page.items[0];
      expect(item?.hasChannel).toBe(true);
      expect(item?.displayName).toBe("Creator Display Name");
      expect(item?.username).toBe("creator_handle");
    }
  });

  it("correctly flags isFriend for a mutual follow and isFollowing otherwise", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const mutualFriend = await makeUser({ name: "Mutual" });
    const oneWay = await makeUser({ name: "OneWay" });
    const base = Date.now();
    await follow(mutualFriend, owner, new Date(base - 2 * 60_000));
    await follow(oneWay, owner, new Date(base - 1 * 60_000));

    // viewer <-> mutualFriend: mutual follow
    await Follow.create({ followerId: viewer, followingId: mutualFriend });
    await Follow.create({ followerId: mutualFriend, followingId: viewer });
    await syncFriendship(viewer, mutualFriend);
    // viewer -> oneWay only
    await Follow.create({ followerId: viewer, followingId: oneWay });

    const result = await getFollowersList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const mutualItem = result.page.items.find((i) => i.userId === mutualFriend.toString());
      const oneWayItem = result.page.items.find((i) => i.userId === oneWay.toString());
      expect(mutualItem?.relationship.isFriend).toBe(true);
      expect(mutualItem?.relationship.canMessage).toBe(true);
      expect(oneWayItem?.relationship.isFriend).toBe(false);
      expect(oneWayItem?.relationship.isFollowing).toBe(true);
    }
  });

  it("paginates without gaps or duplicates across pages", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const base = Date.now();
    const followerIds: Types.ObjectId[] = [];
    for (let i = 0; i < 5; i++) {
      const f = await makeUser({ name: `Follower ${i}` });
      followerIds.push(f);
      await follow(f, owner, new Date(base - i * 60_000));
    }

    const firstPage = await getFollowersList(owner, viewer, { limit: 2 });
    expect(firstPage.ok).toBe(true);
    if (!firstPage.ok) return;
    expect(firstPage.page.items).toHaveLength(2);
    expect(firstPage.page.nextCursor).not.toBeNull();

    const secondPage = await getFollowersList(owner, viewer, {
      limit: 2,
      cursor: firstPage.page.nextCursor ?? undefined,
    });
    expect(secondPage.ok).toBe(true);
    if (!secondPage.ok) return;
    expect(secondPage.page.items).toHaveLength(2);

    const thirdPage = await getFollowersList(owner, viewer, {
      limit: 2,
      cursor: secondPage.page.nextCursor ?? undefined,
    });
    expect(thirdPage.ok).toBe(true);
    if (!thirdPage.ok) return;
    expect(thirdPage.page.items).toHaveLength(1);
    expect(thirdPage.page.nextCursor).toBeNull();

    const allIds = [...firstPage.page.items, ...secondPage.page.items, ...thirdPage.page.items].map(
      (i) => i.userId
    );
    // No duplicates
    expect(new Set(allIds).size).toBe(allIds.length);
    // Covers exactly the 5 followers created, most-recent-first
    expect(allIds).toEqual(followerIds.map((id) => id.toString()));
  });
});

describe("getFollowingList", () => {
  it("lists who the owner follows, most-recent-first, from the viewer's perspective", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const followed1 = await makeUser({ name: "Followed One" });
    const followed2 = await makeUser({ name: "Followed Two" });
    const base = Date.now();
    await follow(owner, followed1, new Date(base - 2 * 60_000));
    await follow(owner, followed2, new Date(base - 1 * 60_000));

    const result = await getFollowingList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.page.items.map((i) => i.userId)).toEqual([followed2.toString(), followed1.toString()]);
    }
  });

  it("marks a row isSelf when the viewer appears in the owner's following list", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    await follow(owner, viewer, new Date());

    const result = await getFollowingList(owner, viewer);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.page.items[0]?.relationship.isSelf).toBe(true);
    }
  });
});
