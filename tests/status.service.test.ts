import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";

// Cloudinary is mocked at its seam (as in media.service.test.ts): lookups and destroys are fakes.
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { Status, StatusView } from "@/models/Status";
import { Message } from "@/models/Message";
import { Notification } from "@/models/Misc";
import { Follow, Block, Friendship } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { getMessages } from "@/server/services/message.service";
import { createSignedUpload } from "@/server/services/media.service";
import {
  createStatus,
  deleteStatus,
  getStatusFeed,
  countUnseenStatusAuthors,
  recordStatusView,
  listStatusViewers,
  replyToStatus,
  defaultAudienceFor,
  STATUS_CREATE_RATE_LIMIT,
} from "@/server/services/status.service";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { MAX_ACTIVE_STATUSES, STATUS_LIFETIME_HOURS } from "@/lib/status-config";
import { STATUS_VIDEO_MAX_SECONDS } from "@/lib/media-config";
import { startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";
import type { UploadedAssetRef } from "@/types/media";

const CLOUD = "beryl-test-cloud";
const fetchResourceMock = vi.mocked(fetchResource);

beforeAll(async () => {
  await StatusView.createIndexes();
});
beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  fetchResourceMock.mockReset();
  vi.mocked(destroyResource).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

async function makeUser(name = "User", privacy: Record<string, unknown> = {}) {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name,
    phoneNumber: `+1555${id.toString().slice(-7)}`,
    ...(Object.keys(privacy).length ? { privacy } : {}),
  });
  return id;
}

async function follow(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await syncFriendship(a, b);
}

async function friends(a: Types.ObjectId, b: Types.ObjectId) {
  await follow(a, b);
  await follow(b, a);
}

async function unfollow(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.deleteOne({ followerId: a, followingId: b });
  await syncFriendship(a, b);
}

function mediaRef(owner: Types.ObjectId, kind: "image" | "video", folder = `beryl/status/${owner}`): UploadedAssetRef {
  return { publicId: `${folder}/0f8e2c1a-aaaa-bbbb-cccc-123456789abc`, resourceType: kind, kind };
}

function resourceFor(ref: UploadedAssetRef, overrides: Partial<CloudinaryResource> = {}): CloudinaryResource {
  const base: CloudinaryResource = {
    public_id: ref.publicId,
    resource_type: ref.resourceType,
    type: "upload",
    bytes: 204800,
    secure_url: `https://res.cloudinary.com/${CLOUD}/${ref.resourceType}/upload/v1/${ref.publicId}`,
  };
  if (ref.kind === "image") Object.assign(base, { format: "jpg", width: 800, height: 600 });
  if (ref.kind === "video") Object.assign(base, { format: "mp4", width: 720, height: 1280, duration: 15 });
  return { ...base, ...overrides };
}

async function postText(author: Types.ObjectId, text = "Hello", extra: Record<string, unknown> = {}) {
  const result = await createStatus(author, { type: "text", text, ...extra });
  if (!result.ok) throw new Error(`create failed: ${result.reason}`);
  return result.status.statusId;
}

const visibleIds = async (viewer: Types.ObjectId) => {
  const feed = await getStatusFeed(viewer);
  return [...feed.recent, ...feed.viewed].flatMap((g) => g.statuses.map((s) => s.statusId));
};

describe("creating a status", () => {
  it("text with a background, photo and video with captions (media verified with Cloudinary)", async () => {
    const me = await makeUser();
    const text = await createStatus(me, { type: "text", text: "Good morning", backgroundColor: "#7C3AED" });
    expect(text).toMatchObject({ ok: true, status: { type: "text", text: "Good morning", backgroundColor: "#7C3AED", audience: "friends" } });

    const photo = mediaRef(me, "image");
    fetchResourceMock.mockResolvedValueOnce(resourceFor(photo));
    const image = await createStatus(me, { type: "image", text: "Beach", media: photo });
    expect(image).toMatchObject({ ok: true, status: { type: "image", text: "Beach", media: { url: expect.stringContaining(CLOUD), width: 800 } } });

    const clip = mediaRef(me, "video");
    fetchResourceMock.mockResolvedValueOnce(resourceFor(clip));
    const video = await createStatus(me, { type: "video", media: clip });
    expect(video).toMatchObject({ ok: true, status: { type: "video", text: null, media: { durationSeconds: 15 } } });

    const stored = await Status.find({ authorId: me }).lean();
    expect(stored).toHaveLength(3);
    for (const s of stored) {
      const hours = (s.expiresAt.getTime() - s.createdAt.getTime()) / 3_600_000;
      expect(hours).toBeCloseTo(STATUS_LIFETIME_HOURS, 1);
    }
  });

  it("rejects media from another folder (another user's), a mismatched kind, and an unknown colour", async () => {
    const me = await makeUser();
    const other = await makeUser();
    expect(await createStatus(me, { type: "image", media: mediaRef(other, "image") })).toEqual({
      ok: false,
      reason: "invalid_attachment",
      attachmentReason: "invalid_context",
    });
    expect(await createStatus(me, { type: "image", media: mediaRef(me, "image", `beryl/chats/${me}/${me}`) })).toMatchObject({
      attachmentReason: "invalid_context",
    });
    expect(await createStatus(me, { type: "video", media: mediaRef(me, "image") })).toMatchObject({ attachmentReason: "type_mismatch" });
    expect(await createStatus(me, { type: "text", text: "x", backgroundColor: "#123456" })).toEqual({ ok: false, reason: "invalid_background" });
    expect(fetchResourceMock).not.toHaveBeenCalled();
  });

  it(`rejects a video longer than ${STATUS_VIDEO_MAX_SECONDS} s (when Cloudinary reports a duration)`, async () => {
    const me = await makeUser();
    const clip = mediaRef(me, "video");
    fetchResourceMock.mockResolvedValueOnce(resourceFor(clip, { duration: STATUS_VIDEO_MAX_SECONDS + 1 }));
    expect(await createStatus(me, { type: "video", media: clip })).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "too_long" });
    expect(destroyResource).toHaveBeenCalled(); // the rejected upload is removed

    fetchResourceMock.mockResolvedValueOnce(resourceFor(clip, { duration: undefined }));
    expect(await createStatus(me, { type: "video", media: clip })).toMatchObject({ ok: true });
  });

  it("signs status uploads only into your own folder", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const own = await createSignedUpload(me, { purpose: "status", targetId: me.toString(), mimeType: "video/mp4", sizeBytes: 1000 });
    expect(own.ok && own.payload.fields.public_id.startsWith(`beryl/status/${me}/`)).toBe(true);
    expect(await createSignedUpload(me, { purpose: "status", targetId: other.toString(), mimeType: "image/png", sizeBytes: 1000 })).toMatchObject({ ok: false });
    expect(await createSignedUpload(me, { purpose: "status", targetId: me.toString(), mimeType: "audio/mpeg", sizeBytes: 1000 })).toMatchObject({
      ok: false,
      reason: "kind_not_allowed",
    });
  });

  it(`at most ${MAX_ACTIVE_STATUSES} live statuses; expired ones don't count`, async () => {
    const me = await makeUser();
    const now = Date.now();
    await Status.insertMany(
      Array.from({ length: MAX_ACTIVE_STATUSES }, (_, i) => ({
        authorId: me,
        type: "text",
        text: `s${i}`,
        expiresAt: new Date(now + 3_600_000),
      }))
    );
    expect(await createStatus(me, { type: "text", text: "one more" })).toEqual({ ok: false, reason: "limit_reached" });
    await Status.updateOne({ authorId: me }, { $set: { expiresAt: new Date(now - 1000) } });
    expect(await createStatus(me, { type: "text", text: "one more" })).toMatchObject({ ok: true });
  });

  it("creation is rate limited", async () => {
    startAtFreshRateLimitWindow(STATUS_CREATE_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    for (let i = 0; i < STATUS_CREATE_RATE_LIMIT.limit; i++) {
      await createStatus(me, { type: "text", text: `${i}` });
      await Status.deleteMany({ authorId: me }); // stay under the 30-status cap
    }
    expect(await createStatus(me, { type: "text", text: "x" })).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("the owner can delete a status; nobody else can; its media is removed", async () => {
    const me = await makeUser();
    const friend = await makeUser();
    await friends(me, friend);
    const photo = mediaRef(me, "image");
    fetchResourceMock.mockResolvedValueOnce(resourceFor(photo));
    const created = await createStatus(me, { type: "image", media: photo });
    if (!created.ok) throw new Error("create failed");
    const id = created.status.statusId;
    await recordStatusView(id, friend);

    expect(await deleteStatus(id, friend)).toEqual({ ok: false, reason: "not_found" });
    expect(await deleteStatus(id, me)).toEqual({ ok: true });
    expect(await Status.countDocuments({})).toBe(0);
    expect(await StatusView.countDocuments({})).toBe(0);
    expect(destroyResource).toHaveBeenCalledWith(photo.publicId, "image");
    expect(await visibleIds(friend)).toEqual([]);
  });
});

describe("who can see it", () => {
  it("expired statuses are hidden even if the TTL reaper hasn't run", async () => {
    const me = await makeUser();
    const friend = await makeUser();
    await friends(me, friend);
    const id = await postText(me);
    await Status.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - 1000) } }); // still in the collection
    expect(await Status.countDocuments({ _id: id })).toBe(1);
    expect(await visibleIds(friend)).toEqual([]);
    expect((await getStatusFeed(me)).mine).toEqual([]);
    expect(await recordStatusView(id, friend)).toEqual({ ok: false, reason: "not_found" });
    expect(await replyToStatus(id, friend, "hi")).toEqual({ ok: false, reason: "not_found" });
    expect(await listStatusViewers(id, me)).toEqual({ ok: false, reason: "not_found" });
  });

  it("friends (default): friends only — not mere followers or strangers", async () => {
    const me = await makeUser();
    const friend = await makeUser();
    const follower = await makeUser();
    const stranger = await makeUser();
    await friends(me, friend);
    await follow(follower, me);
    const id = await postText(me);
    expect(await visibleIds(friend)).toEqual([id]);
    expect(await visibleIds(follower)).toEqual([]);
    expect(await visibleIds(stranger)).toEqual([]);
    expect(await recordStatusView(id, follower)).toEqual({ ok: false, reason: "not_found" });
  });

  it("followers: anyone following you, friends included", async () => {
    const me = await makeUser();
    const friend = await makeUser();
    const follower = await makeUser();
    const iFollowThem = await makeUser();
    await friends(me, friend);
    await follow(follower, me);
    await follow(me, iFollowThem); // they don't follow me back
    const id = await postText(me, "hi", { audience: "followers" });
    expect(await visibleIds(friend)).toEqual([id]);
    expect(await visibleIds(follower)).toEqual([id]);
    expect(await visibleIds(iFollowThem)).toEqual([]);
  });

  it("selected friends: only those chosen (and only if they're still friends)", async () => {
    const me = await makeUser();
    const chosen = await makeUser();
    const notChosen = await makeUser();
    const notAFriend = await makeUser();
    await friends(me, chosen);
    await friends(me, notChosen);
    await follow(notAFriend, me);
    const id = await postText(me, "secret", { audience: "custom", audienceIds: [chosen.toString(), notAFriend.toString()] });
    expect((await Status.findById(id).lean())?.customAudienceIds?.map(String)).toEqual([chosen.toString()]); // non-friends dropped
    expect(await visibleIds(chosen)).toEqual([id]);
    expect(await visibleIds(notChosen)).toEqual([]);
    expect(await visibleIds(notAFriend)).toEqual([]);
    expect(await createStatus(me, { type: "text", text: "x", audience: "custom", audienceIds: [notAFriend.toString()] })).toEqual({
      ok: false,
      reason: "empty_audience",
    });
  });

  it("the user's existing status privacy setting is the default audience", async () => {
    expect(defaultAudienceFor("friends")).toBe("friends");
    expect(defaultAudienceFor("everyone")).toBe("followers");
    expect(defaultAudienceFor("contacts")).toBe("friends");
    expect(defaultAudienceFor("custom")).toBe("friends");
    const open = await makeUser("Open", { whoCanSeeStatus: "everyone" });
    const created = await createStatus(open, { type: "text", text: "hi" });
    expect(created.ok && created.status.audience).toBe("followers");
  });

  it("never across a block, in either direction", async () => {
    const me = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    await friends(me, a);
    await friends(me, b);
    const id = await postText(me, "hi", { audience: "followers" });
    await Block.create({ blockerId: me, blockedId: a });
    await Block.create({ blockerId: b, blockedId: me });
    expect(await visibleIds(a)).toEqual([]);
    expect(await visibleIds(b)).toEqual([]);
    expect(await recordStatusView(id, a)).toEqual({ ok: false, reason: "not_found" });
  });

  it("unfriending or unfollowing removes access at once", async () => {
    const me = await makeUser();
    const friend = await makeUser();
    const follower = await makeUser();
    await friends(me, friend);
    await follow(follower, me);
    const friendsOnly = await postText(me, "f");
    const forFollowers = await postText(me, "g", { audience: "followers" });

    await unfollow(me, friend); // no longer mutual
    expect(await Friendship.countDocuments({})).toBe(0);
    expect(await visibleIds(friend)).toEqual([forFollowers]); // still follows me
    await unfollow(friend, me);
    expect(await visibleIds(friend)).toEqual([]);

    await unfollow(follower, me);
    expect(await visibleIds(follower)).toEqual([]);
    expect(await recordStatusView(friendsOnly, friend)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("views", () => {
  it("one view per viewer, the owner excluded; only the owner sees who viewed", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    await friends(me, ann);
    await friends(me, bob);
    const id = await postText(me);

    await recordStatusView(id, ann);
    await recordStatusView(id, ann);
    await Promise.all([recordStatusView(id, bob), recordStatusView(id, bob)]);
    await recordStatusView(id, me);

    expect(await StatusView.countDocuments({ statusId: id })).toBe(2);
    expect((await Status.findById(id).lean())?.viewCount).toBe(2);
    const viewers = await listStatusViewers(id, me);
    expect(viewers.ok && viewers.viewers.map((v) => v.name).sort()).toEqual(["Ann", "Bob"]);
    expect(viewers.ok && viewers.viewers[0]?.viewedAt).toEqual(expect.any(String));
    expect(await listStatusViewers(id, ann)).toEqual({ ok: false, reason: "not_found" });
    expect((await getStatusFeed(me)).mine[0]?.viewCount).toBe(2);
  });

  it("the feed groups by person, unseen first, each newest first; the nav count follows", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const me = await makeUser();
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    const cat = await makeUser("Cat");
    for (const u of [ann, bob, cat]) await friends(me, u);

    const a1 = await postText(ann, "a1");
    vi.setSystemTime(Date.now() + 60_000);
    await postText(bob, "b1");
    vi.setSystemTime(Date.now() + 60_000);
    const c1 = await postText(cat, "c1");
    vi.setSystemTime(Date.now() + 60_000);
    const a2 = await postText(ann, "a2");

    let feed = await getStatusFeed(me);
    expect(feed.recent.map((g) => g.author.name)).toEqual(["Ann", "Cat", "Bob"]);
    expect(feed.recent[0]?.statuses.map((s) => s.statusId)).toEqual([a1, a2]); // oldest first within a person
    expect(feed.recent[0]?.canReply).toBe(true);
    expect(await countUnseenStatusAuthors(me)).toBe(3);

    await recordStatusView(c1, me);
    await recordStatusView(a1, me); // Ann still has a2 unseen
    feed = await getStatusFeed(me);
    expect(feed.recent.map((g) => g.author.name)).toEqual(["Ann", "Bob"]);
    expect(feed.viewed.map((g) => g.author.name)).toEqual(["Cat"]);
    expect(feed.recent[0]?.statuses.map((s) => s.viewed)).toEqual([true, false]);
    expect(await countUnseenStatusAuthors(me)).toBe(2);
  });
});

describe("replies", () => {
  it("sends the owner a private message quoting the status", async () => {
    const me = await makeUser("Me");
    const ann = await makeUser("Ann");
    await friends(me, ann);
    const id = await postText(me, "Sunset at the beach");

    const reply = await replyToStatus(id, ann, "Gorgeous!");
    expect(reply).toMatchObject({
      ok: true,
      message: { text: "Gorgeous!", statusReply: { statusId: id, kind: "text", snippet: "Sunset at the beach", available: true } },
    });
    if (!reply.ok) throw new Error("reply failed");
    const page = await getMessages(reply.chatId, me);
    expect(page.ok && page.page.items[0]).toMatchObject({ text: "Gorgeous!", statusReply: { available: true, snippet: "Sunset at the beach" } });
    expect(await Notification.countDocuments({ userId: me })).toBe(0); // no status data in notifications
  });

  it("only when canMessage allows it, and never to yourself", async () => {
    const me = await makeUser("Me", { whoCanMessage: "friends" });
    const follower = await makeUser();
    await follow(follower, me);
    const id = await postText(me, "hi", { audience: "followers" });
    expect(await visibleIds(follower)).toEqual([id]); // can see it…
    expect((await getStatusFeed(follower)).recent[0]?.canReply).toBe(false);
    expect(await replyToStatus(id, follower, "hey")).toMatchObject({ ok: false, reason: "not_friends" }); // …but not message me
    expect(await replyToStatus(id, me, "me")).toEqual({ ok: false, reason: "self" });
    expect(await Message.countDocuments({})).toBe(0);
  });

  it("the quote reads as unavailable once the status expires or is deleted", async () => {
    const me = await makeUser();
    const ann = await makeUser();
    await friends(me, ann);
    const expiring = await postText(me, "temporary");
    const deleting = await postText(me, "oops");
    const r1 = await replyToStatus(expiring, ann, "one");
    const r2 = await replyToStatus(deleting, ann, "two");
    if (!r1.ok || !r2.ok) throw new Error("reply failed");

    await Status.updateOne({ _id: expiring }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await deleteStatus(deleting, me);
    const page = await getMessages(r1.chatId, me);
    if (!page.ok) throw new Error("read failed");
    for (const m of page.page.items) {
      expect(m.statusReply).toMatchObject({ available: false, snippet: null });
    }
  });
});
