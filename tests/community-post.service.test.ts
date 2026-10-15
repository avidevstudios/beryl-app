import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";
import { NextRequest } from "next/server";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { Notification, Report } from "@/models/Misc";
import { Community, CommunityBookmark, CommunityMember, CommunityPost, CommunityPostLike } from "@/models/Community";
import { createCommunity, joinCommunity, banMember, setModerator } from "@/server/services/community.service";
import {
  createPost,
  getPostThread,
  communityFeed,
  homeFeed,
  listBookmarks,
  setPostLike,
  setRepost,
  setBookmark,
  deletePost,
  removePost,
  setPinned,
  reportPost,
  listReports,
  dismissReports,
  COMMUNITY_POST_RATE_LIMIT,
  COMMUNITY_REPLY_RATE_LIMIT,
  COMMUNITY_LIKE_RATE_LIMIT,
  COMMUNITY_REPOST_RATE_LIMIT,
  COMMUNITY_REPORT_RATE_LIMIT,
} from "@/server/services/community-post.service";
import { listNotifications } from "@/server/services/notification.service";
import { getCurrentUserId } from "@/server/lib/session";
import * as postsRoute from "@/app/api/communities/[communityId]/posts/route";
import * as postRoute from "@/app/api/community-posts/[postId]/route";
import * as likeRoute from "@/app/api/community-posts/[postId]/like/route";
import * as removeRoute from "@/app/api/community-posts/[postId]/remove/route";
import * as reportRoute from "@/app/api/community-posts/[postId]/report/route";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { seedRateLimit, startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";
import type { UploadedAssetRef } from "@/types/media";

const CLOUD = "beryl-test-cloud";

beforeAll(async () => {
  await Promise.all([CommunityMember.createIndexes(), CommunityPost.createIndexes(), CommunityPostLike.createIndexes(), CommunityBookmark.createIndexes(), Notification.createIndexes()]);
});
beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  vi.mocked(fetchResource).mockReset();
  vi.mocked(fetchResource).mockImplementation(async (publicId: string, resourceType: string): Promise<CloudinaryResource> =>
    resourceType === "video"
      ? { public_id: publicId, resource_type: "video", type: "upload", bytes: 4_000_000, format: "mp4", width: 720, height: 1280, duration: 30, secure_url: `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${publicId}.mp4` }
      : { public_id: publicId, resource_type: "image", type: "upload", bytes: 300_000, format: "jpg", width: 1200, height: 900, secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.jpg` }
  );
  vi.mocked(destroyResource).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

let n = 0;
async function makeUser(name = "Person") {
  const id = new Types.ObjectId();
  n++;
  await User.create({ _id: id, email: `${id}@test.dev`, username: `p${n}_${id.toString().slice(-4)}`, name });
  return id;
}
const usernameOf = async (id: Types.ObjectId) => (await User.findById(id).lean())!.username;

async function setup(joinType: "open" | "request" = "open") {
  const owner = await makeUser("Owner");
  const mod = await makeUser("Mod");
  const ann = await makeUser("Ann");
  const bo = await makeUser("Bo");
  n++;
  const r = await createCommunity(owner, { name: `Club ${n}`, topic: "music", rules: [], joinType });
  if (!r.ok) throw new Error("create failed");
  const c = r.community;
  for (const u of [mod, ann, bo]) {
    await joinCommunity(c.communityId, u, true);
    if (joinType === "request") await CommunityMember.updateOne({ userId: u, communityId: new Types.ObjectId(c.communityId) }, { $set: { status: "active" } });
  }
  await setModerator(c.communityId, owner, mod.toString(), true);
  return { owner, mod, ann, bo, c };
}

async function post(communityId: string, user: Types.ObjectId, text: string, parentId?: string) {
  const r = await createPost(communityId, user, { text, ...(parentId ? { parentId } : {}) });
  if (!r.ok) throw new Error(`post failed: ${r.reason}`);
  return r.post.postId;
}

const typesFor = async (user: Types.ObjectId) => (await listNotifications(user)).items.map((i) => i.type).sort();
const feedTexts = async (communityId: string, viewer: Types.ObjectId, sort: "latest" | "top" | "media" = "latest") => {
  const r = await communityFeed(communityId, viewer, sort);
  return r.ok ? r.page.items.map((p) => (p.repostedBy ? `${p.text} (reposted by ${p.repostedBy.name})` : p.text)) : null;
};

function mediaRef(communityId: string, user: Types.ObjectId, kind: "image" | "video"): UploadedAssetRef {
  n++;
  return { publicId: `beryl/communities/${communityId}/posts/${user}/f00d-${n}`, resourceType: kind, kind };
}

describe("posting", () => {
  it("members post text up to 1000 characters; outsiders and empty posts are refused", async () => {
    const { ann, c } = await setup();
    const stranger = await makeUser();
    expect(await createPost(c.communityId, stranger, { text: "hi" })).toEqual({ ok: false, reason: "not_member" });
    expect(await createPost(c.communityId, ann, { text: "   " })).toEqual({ ok: false, reason: "empty" });
    expect(await createPost(c.communityId, ann, { text: "x".repeat(1001) })).toEqual({ ok: false, reason: "too_long" });
    const ok = await createPost(c.communityId, ann, { text: "x".repeat(1000) });
    expect(ok.ok && ok.post).toMatchObject({ author: { name: "Ann" }, isMine: true, canInteract: true, replyCount: 0 });
    expect((await Community.findById(c.communityId).lean())!.postCount).toBe(1);
    expect(await createPost(new Types.ObjectId().toString(), ann, { text: "x" })).toEqual({ ok: false, reason: "not_found" });
  });

  it("up to 4 photos or 1 video, verified in this member's folder for this community", async () => {
    const { ann, bo, c } = await setup();
    const photos = [1, 2, 3, 4].map(() => mediaRef(c.communityId, ann, "image"));
    const r = await createPost(c.communityId, ann, { text: "album", media: photos });
    expect(r.ok && r.post.media).toMatchObject({ kind: "photos", items: [{ width: 1200 }, {}, {}, {}] });
    const video = await createPost(c.communityId, ann, { media: [mediaRef(c.communityId, ann, "video")] });
    expect(video.ok && video.post.media?.kind).toBe("video");
    expect(await createPost(c.communityId, ann, { media: [...photos, mediaRef(c.communityId, ann, "image")] })).toMatchObject({ attachmentReason: "too_many_attachments" });
    expect(await createPost(c.communityId, ann, { media: [mediaRef(c.communityId, ann, "video"), mediaRef(c.communityId, ann, "video")] })).toMatchObject({ attachmentReason: "too_many_attachments" });
    expect(await createPost(c.communityId, ann, { media: [mediaRef(c.communityId, ann, "image"), mediaRef(c.communityId, ann, "video")] })).toMatchObject({ attachmentReason: "mixed_kinds" });
    expect(await createPost(c.communityId, ann, { media: [mediaRef(c.communityId, bo, "image")] })).toMatchObject({ attachmentReason: "invalid_context" });
    const feed = await communityFeed(c.communityId, bo, "media");
    expect(feed.ok && feed.page.items.map((p) => p.media?.kind)).toEqual(["video", "photos"]);
  });

  it("@mentions are stored and notify people who can read the community (not outsiders of a request-to-join one)", async () => {
    const { ann, bo, c } = await setup("request");
    const outsider = await makeUser();
    const id = await post(c.communityId, ann, `hey @${await usernameOf(bo)} and @${await usernameOf(outsider)} and @nobody_here`);
    const stored = (await CommunityPost.findById(id).lean())!;
    expect(stored.mentions.map((m) => m.username).sort()).toEqual([await usernameOf(bo), await usernameOf(outsider)].sort());
    expect(await typesFor(bo)).toEqual(["community_mention"]);
    expect(await typesFor(outsider)).toEqual([]);
  });

  it("posting and replying are rate limited separately", async () => {
    startAtFreshRateLimitWindow(COMMUNITY_POST_RATE_LIMIT.windowSeconds);
    const { ann, c } = await setup();
    const root = await post(c.communityId, ann, "root");
    await seedRateLimit(`community-post:${ann}`, COMMUNITY_POST_RATE_LIMIT.windowSeconds, COMMUNITY_POST_RATE_LIMIT.limit);
    expect(await createPost(c.communityId, ann, { text: "more" })).toMatchObject({ ok: false, reason: "rate_limited" });
    expect((await createPost(c.communityId, ann, { text: "a reply", parentId: root })).ok).toBe(true);
    await seedRateLimit(`community-reply:${ann}`, COMMUNITY_REPLY_RATE_LIMIT.windowSeconds, COMMUNITY_REPLY_RATE_LIMIT.limit);
    expect(await createPost(c.communityId, ann, { text: "another", parentId: root })).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("reply threads", () => {
  it("replies can have replies; the post page shows the thread in order with depths, and counts follow", async () => {
    const { owner, ann, bo, c } = await setup();
    const root = await post(c.communityId, ann, "root");
    const r1 = await post(c.communityId, bo, "reply 1", root);
    const r11 = await post(c.communityId, ann, "reply 1.1", r1);
    const r2 = await post(c.communityId, owner, "reply 2", root);
    await post(c.communityId, bo, "reply 1.1.1", r11);

    const t = await getPostThread(root, owner);
    expect(t.ok && t.thread.replies.map((r) => [r.text, r.depth])).toEqual([
      ["reply 1", 1],
      ["reply 1.1", 2],
      ["reply 1.1.1", 3],
      ["reply 2", 1],
    ]);
    expect(t.ok && t.thread.post.replyCount).toBe(2);
    expect(t.ok && t.thread.replies[1]!.replyingTo?.username).toBe(await usernameOf(bo));

    const sub = await getPostThread(r11, owner);
    expect(sub.ok && sub.thread.ancestors.map((a) => a.text)).toEqual(["root", "reply 1"]);
    expect(sub.ok && sub.thread.replies.map((r) => r.text)).toEqual(["reply 1.1.1"]);
    // Replies stay out of the feeds.
    expect(await feedTexts(c.communityId, owner)).toEqual(["root"]);
    // The authors are told about replies (not about their own).
    // Ann: Bo's and the owner's replies to her post, and Bo's reply to her nested reply.
    expect(await typesFor(ann)).toEqual(["community_reply", "community_reply", "community_reply"]);
    expect(await typesFor(bo)).toEqual(["community_reply"]);
    void r2;
    // A reply must be to a live post in the same community.
    const other = await setup();
    expect(await createPost(other.c.communityId, other.ann, { text: "x", parentId: root })).toEqual({ ok: false, reason: "invalid_parent" });
  });

  it("deleting keeps a placeholder only where replies hang below it", async () => {
    const { ann, bo, c } = await setup();
    const root = await post(c.communityId, ann, "root");
    const middle = await post(c.communityId, bo, "middle", root);
    await post(c.communityId, ann, "leaf", middle);
    const lonely = await post(c.communityId, bo, "lonely", root);
    expect(await deletePost(middle, bo)).toEqual({ ok: true });
    expect(await deletePost(lonely, bo)).toEqual({ ok: true });
    const t = await getPostThread(root, ann);
    expect(t.ok && t.thread.replies.map((r) => [r.text, r.deleted])).toEqual([
      [null, "author"],
      ["leaf", null],
    ]);
    expect(t.ok && t.thread.post.replyCount).toBe(0);
  });
});

describe("likes, reposts, bookmarks", () => {
  it("like and repost once per person (members only), with notifications that go when undone", async () => {
    const { ann, bo, owner, c } = await setup();
    const id = await post(c.communityId, ann, "hello");
    const stranger = await makeUser();
    expect(await setPostLike(id, stranger, true)).toEqual({ ok: false, reason: "not_member" });
    await Promise.all([setPostLike(id, bo, true), setPostLike(id, bo, true)]);
    expect(await setPostLike(id, owner, true)).toMatchObject({ ok: true, likeCount: 2 });
    expect(await CommunityPostLike.countDocuments({})).toBe(2);
    expect(await setRepost(id, bo, true)).toMatchObject({ ok: true, repostCount: 1 });
    expect(await setRepost(id, bo, true)).toMatchObject({ ok: true, repostCount: 1 });
    expect(await typesFor(ann)).toEqual(["community_like", "community_like", "community_repost"]);

    // A repost shows in the feed as the original, with who reposted it.
    expect(await feedTexts(c.communityId, owner)).toEqual(["hello (reposted by Bo)", "hello"]);
    const view = await communityFeed(c.communityId, bo, "latest");
    expect(view.ok && view.page.items[0]).toMatchObject({ postId: id, repostedByMe: true, likedByMe: true, likeCount: 2, repostCount: 1 });

    expect(await setPostLike(id, bo, false)).toMatchObject({ likeCount: 1 });
    expect(await setRepost(id, bo, false)).toMatchObject({ repostCount: 0 });
    expect(await typesFor(ann)).toEqual(["community_like"]);
    expect(await feedTexts(c.communityId, owner)).toEqual(["hello"]);
  });

  it("bookmarks are private, listed newest first, and drop posts I can no longer see", async () => {
    const { ann, bo, c } = await setup();
    const a = await post(c.communityId, ann, "first");
    const b = await post(c.communityId, ann, "second");
    const stranger = await makeUser();
    expect(await setBookmark(a, stranger, true)).toEqual({ ok: true, on: true }); // open community: readers may save
    await setBookmark(a, bo, true);
    await setBookmark(b, bo, true);
    expect((await listBookmarks(bo)).items.map((p) => p.text)).toEqual(["second", "first"]);
    await deletePost(b, ann);
    expect((await listBookmarks(bo)).items.map((p) => p.text)).toEqual(["first"]);
    await Block.create({ blockerId: ann, blockedId: bo });
    expect((await listBookmarks(bo)).items).toEqual([]);
  });

  it("likes and reposts are rate limited", async () => {
    startAtFreshRateLimitWindow(60);
    const { ann, bo, c } = await setup();
    const id = await post(c.communityId, ann, "x");
    await seedRateLimit(`community-like:${bo}`, COMMUNITY_LIKE_RATE_LIMIT.windowSeconds, COMMUNITY_LIKE_RATE_LIMIT.limit);
    await seedRateLimit(`community-repost:${bo}`, COMMUNITY_REPOST_RATE_LIMIT.windowSeconds, COMMUNITY_REPOST_RATE_LIMIT.limit);
    expect(await setPostLike(id, bo, true)).toMatchObject({ reason: "rate_limited" });
    expect(await setRepost(id, bo, true)).toMatchObject({ reason: "rate_limited" });
  });
});

describe("deleting and moderating posts", () => {
  it("only the author deletes; deletion clears likes, bookmarks, reposts, files and notifications", async () => {
    const { ann, bo, c } = await setup();
    const r = await createPost(c.communityId, ann, { text: "pic", media: [mediaRef(c.communityId, ann, "image")] });
    if (!r.ok) throw new Error();
    const id = r.post.postId;
    await setPostLike(id, bo, true);
    await setRepost(id, bo, true);
    await setBookmark(id, bo, true);
    expect(await deletePost(id, bo)).toEqual({ ok: false, reason: "forbidden" });
    expect(await deletePost(id, ann)).toEqual({ ok: true });
    expect(await deletePost(id, ann)).toEqual({ ok: false, reason: "not_found" });
    expect(await CommunityPostLike.countDocuments({})).toBe(0);
    expect(await CommunityBookmark.countDocuments({})).toBe(0);
    expect(await CommunityPost.countDocuments({ kind: "repost" })).toBe(0);
    expect(await Notification.countDocuments({ entityType: "community_post" })).toBe(0);
    expect(vi.mocked(destroyResource)).toHaveBeenCalledWith(expect.stringContaining("/posts/"), "image");
    expect(await feedTexts(c.communityId, bo)).toEqual([]);
    expect((await Community.findById(c.communityId).lean())!.postCount).toBe(0);
  });

  it("moderators remove posts (not the owner's, unless the owner does it); members can't", async () => {
    const { owner, mod, ann, bo, c } = await setup();
    const annPost = await post(c.communityId, ann, "rude");
    const ownerPost = await post(c.communityId, owner, "owner says");
    const modPost = await post(c.communityId, mod, "mod says");
    expect(await removePost(annPost, bo)).toEqual({ ok: false, reason: "forbidden" });
    expect(await removePost(ownerPost, mod)).toEqual({ ok: false, reason: "forbidden" });
    expect(await removePost(annPost, mod)).toEqual({ ok: true });
    expect(await removePost(modPost, owner)).toEqual({ ok: true });
    expect((await CommunityPost.findById(annPost).lean())!).toMatchObject({ deletedBy: "moderator" });
    expect(await feedTexts(c.communityId, bo)).toEqual(["owner says"]);
  });

  it("moderators pin one post to the top of Latest and Top; members can't; deleting it unpins", async () => {
    const { mod, ann, bo, c } = await setup();
    const old = await post(c.communityId, ann, "rules recap");
    await post(c.communityId, bo, "newer");
    expect(await setPinned(c.communityId, bo, old)).toEqual({ ok: false, reason: "forbidden" });
    expect(await setPinned(c.communityId, mod, old)).toEqual({ ok: true });
    expect(await feedTexts(c.communityId, bo)).toEqual(["rules recap", "newer"]);
    const top = await communityFeed(c.communityId, bo, "top");
    expect(top.ok && top.page.items[0]).toMatchObject({ text: "rules recap", isPinned: true });
    const reply = await post(c.communityId, bo, "a reply", old);
    expect(await setPinned(c.communityId, mod, reply)).toEqual({ ok: false, reason: "not_found" });
    await deletePost(old, ann);
    expect((await Community.findById(c.communityId).lean())!.pinnedPostId).toBeUndefined();
    expect(await setPinned(c.communityId, mod, null)).toEqual({ ok: true });
  });

  it("members report (once per person per post); moderators see reports without reporters, dismiss or remove", async () => {
    const { owner, mod, ann, bo, c } = await setup();
    const id = await post(c.communityId, ann, "spammy");
    const stranger = await makeUser();
    expect(await reportPost(id, stranger, { reason: "spam" })).toEqual({ ok: false, reason: "not_member" });
    expect(await reportPost(id, ann, { reason: "spam" })).toEqual({ ok: false, reason: "own_post" });
    expect(await reportPost(id, bo, { reason: "spam", details: "links" })).toEqual({ ok: true });
    expect(await reportPost(id, bo, { reason: "harassment" })).toEqual({ ok: true });
    expect(await reportPost(id, owner, { reason: "spam" })).toEqual({ ok: true });
    expect(await Report.countDocuments({})).toBe(2);
    expect(await typesFor(mod)).toEqual(["community_report"]);
    const notification = (await listNotifications(mod)).items[0]!;
    expect(notification.actor).toBeNull(); // never names the reporter
    expect(notification.href).toBe(`/channels/c/${c.slug}/manage?tab=reports`);

    expect(await listReports(c.communityId, bo)).toEqual({ ok: false, reason: "forbidden" });
    const reports = await listReports(c.communityId, mod);
    expect(reports.ok && reports.items[0]).toMatchObject({ reports: 2, post: { text: "spammy" } });
    expect(JSON.stringify(reports)).not.toContain(bo.toString());

    expect(await dismissReports(c.communityId, mod, id)).toEqual({ ok: true });
    expect((await listReports(c.communityId, mod)).ok && (await listReports(c.communityId, mod) as { items: unknown[] }).items).toEqual([]);
    expect(await typesFor(mod)).toEqual([]);

    await reportPost(id, bo, { reason: "spam" });
    await removePost(id, mod);
    expect(await Report.countDocuments({ status: "open" })).toBe(0);
  });

  it("reporting is rate limited", async () => {
    startAtFreshRateLimitWindow(COMMUNITY_REPORT_RATE_LIMIT.windowSeconds);
    const { ann, bo, c } = await setup();
    const id = await post(c.communityId, ann, "x");
    await seedRateLimit(`community-report:${bo}`, COMMUNITY_REPORT_RATE_LIMIT.windowSeconds, COMMUNITY_REPORT_RATE_LIMIT.limit);
    expect(await reportPost(id, bo, { reason: "spam" })).toMatchObject({ reason: "rate_limited" });
  });
});

describe("hidden everywhere: blocks and bans", () => {
  it("blocked people's posts, reposts and replies are hidden in feeds, threads and post links", async () => {
    const { owner, ann, bo, c } = await setup();
    const annPost = await post(c.communityId, ann, "from ann");
    const boPost = await post(c.communityId, bo, "from bo");
    const reply = await post(c.communityId, ann, "ann replies", boPost);
    await post(c.communityId, owner, "owner under ann", reply);
    await setRepost(boPost, ann, true);
    await Block.create({ blockerId: bo, blockedId: ann });

    expect(await feedTexts(c.communityId, bo)).toEqual(["from bo"]);
    expect((await homeFeed(bo, "latest")).items.map((p) => p.text)).toEqual(["from bo"]);
    expect(await getPostThread(annPost, bo)).toEqual({ ok: false, reason: "not_found" });
    expect(await setPostLike(annPost, bo, true)).toEqual({ ok: false, reason: "not_found" });
    // Ann's reply becomes a placeholder because someone else's reply hangs under it.
    const t = await getPostThread(boPost, bo);
    expect(t.ok && t.thread.replies.map((r) => [r.text, r.author.name])).toEqual([
      [null, "Hidden"],
      ["owner under ann", "Owner"],
    ]);
    // It works the other way too.
    expect(await feedTexts(c.communityId, ann)).not.toContain("from bo");
  });

  it("a banned member's posts are hidden from everyone, and the community from them", async () => {
    const { mod, ann, bo, c } = await setup();
    const annPost = await post(c.communityId, ann, "from ann");
    await banMember(c.communityId, mod, ann.toString());
    expect(await feedTexts(c.communityId, bo)).toEqual([]);
    expect(await getPostThread(annPost, bo)).toEqual({ ok: false, reason: "not_found" });
    expect(await getPostThread(annPost, ann)).toEqual({ ok: false, reason: "not_found" });
    expect(await communityFeed(c.communityId, ann, "latest")).toEqual({ ok: false, reason: "not_found" });
    expect(await createPost(c.communityId, ann, { text: "back?" })).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("feeds", () => {
  it("home: my communities, newest first or Top; Top ranks liked posts higher", async () => {
    const { ann, bo, owner, c } = await setup();
    const other = await setup();
    await post(c.communityId, ann, "older but loved");
    const loved = (await CommunityPost.findOne({ text: "older but loved" }).lean())!._id.toString();
    await post(c.communityId, bo, "newest");
    await post(other.c.communityId, other.ann, "not mine");
    for (const u of [owner, bo]) await setPostLike(loved, u, true);
    expect((await homeFeed(ann, "latest")).items.map((p) => p.text)).toEqual(["newest", "older but loved"]);
    expect((await homeFeed(ann, "top")).items.map((p) => p.text)).toEqual(["older but loved", "newest"]);
    expect((await homeFeed(await makeUser(), "latest")).items).toEqual([]);
  });

  it("pages Latest with a cursor", async () => {
    const { ann, c } = await setup();
    for (let i = 0; i < 5; i++) await post(c.communityId, ann, `p${i}`);
    const first = await communityFeed(c.communityId, ann, "latest", { limit: 2 });
    if (!first.ok) throw new Error();
    const second = await communityFeed(c.communityId, ann, "latest", { limit: 2, cursor: first.page.nextCursor });
    const third = await communityFeed(c.communityId, ann, "latest", { limit: 2, cursor: second.ok ? second.page.nextCursor : null });
    const all = [first, second, third].flatMap((r) => (r.ok ? r.page.items.map((p) => p.text) : []));
    expect(all).toEqual(["p4", "p3", "p2", "p1", "p0"]);
  });
});

describe("routes", () => {
  const req = (url: string, method: string, body?: unknown) => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

  it("need sign-in, validate input and enforce membership and moderator rights", async () => {
    const { mod, ann, bo, c } = await setup();
    const cParams = { params: Promise.resolve({ communityId: c.communityId }) };
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await postsRoute.GET(req("http://localhost/x", "GET"), cParams)).status).toBe(401);

    vi.mocked(getCurrentUserId).mockResolvedValue(ann.toString());
    expect((await postsRoute.POST(req("http://localhost/x", "POST", { text: "" }), cParams)).status).toBe(400);
    expect((await postsRoute.POST(req("http://localhost/x", "POST", { text: "x".repeat(1001) }), cParams)).status).toBe(400);
    expect((await postsRoute.GET(req("http://localhost/x?sort=weird", "GET"), cParams)).status).toBe(400);
    const created = await postsRoute.POST(req("http://localhost/x", "POST", { text: "via route" }), cParams);
    expect(created.status).toBe(200);
    const { post: p } = await created.json();
    const pParams = { params: Promise.resolve({ postId: p.postId }) };
    expect((await postRoute.GET(req("http://localhost/x", "GET"), pParams)).status).toBe(200);

    vi.mocked(getCurrentUserId).mockResolvedValue(bo.toString());
    expect((await likeRoute.POST(req("http://localhost/x", "POST"), pParams)).status).toBe(200);
    expect((await removeRoute.POST(req("http://localhost/x", "POST"), pParams)).status).toBe(403);
    expect((await postRoute.DELETE(req("http://localhost/x", "DELETE"), pParams)).status).toBe(403);
    expect((await reportRoute.POST(req("http://localhost/x", "POST", { reason: "bad" }), pParams)).status).toBe(400);
    expect((await reportRoute.POST(req("http://localhost/x", "POST", { reason: "spam" }), pParams)).status).toBe(200);

    const outsider = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(outsider.toString());
    const refused = await likeRoute.POST(req("http://localhost/x", "POST"), pParams);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "not_member" } });

    vi.mocked(getCurrentUserId).mockResolvedValue(mod.toString());
    expect((await removeRoute.POST(req("http://localhost/x", "POST"), pParams)).status).toBe(200);
    expect((await postRoute.GET(req("http://localhost/x", "GET"), { params: Promise.resolve({ postId: "bad" }) })).status).toBe(400);
  });
});
