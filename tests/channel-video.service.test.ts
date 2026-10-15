import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";
import { NextRequest } from "next/server";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { ChannelVideo, VideoComment, VideoLike, VideoView } from "@/models/ChannelVideo";
import { Notification } from "@/models/Misc";
import { Follow, Block } from "@/models/Relationship";
import { createSignedUpload } from "@/server/services/media.service";
import {
  postVideo,
  updateVideoCaption,
  deleteVideo,
  listChannelVideos,
  getVideoFeed,
  getVideo,
  setVideoLike,
  addVideoComment,
  listVideoComments,
  deleteVideoComment,
  recordVideoView,
  VIDEO_POST_RATE_LIMIT,
  VIDEO_LIKE_RATE_LIMIT,
  VIDEO_COMMENT_RATE_LIMIT,
  VIDEO_VIEW_RATE_LIMIT,
} from "@/server/services/channel-video.service";
import { getCurrentUserId } from "@/server/lib/session";
import { GET as feedRoute } from "@/app/api/videos/route";
import * as videoRoute from "@/app/api/videos/[videoId]/route";
import * as commentsRoute from "@/app/api/videos/[videoId]/comments/route";
import { listNotifications } from "@/server/services/notification.service";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { CHANNEL_VIDEO_MAX_SECONDS } from "@/lib/media-config";
import { startAtFreshRateLimitWindow, seedRateLimit } from "./helpers/rate-limit-window";
import type { UploadedAssetRef } from "@/types/media";

const CLOUD = "beryl-test-cloud";
const fetchResourceMock = vi.mocked(fetchResource);
let counter = 0;

beforeAll(async () => {
  await Promise.all([VideoLike.createIndexes(), VideoView.createIndexes(), Notification.createIndexes()]);
});
beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  fetchResourceMock.mockReset();
  fetchResourceMock.mockImplementation(async (publicId: string) => resourceFor(publicId));
  vi.mocked(destroyResource).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

function resourceFor(publicId: string, overrides: Partial<CloudinaryResource> = {}): CloudinaryResource {
  return {
    public_id: publicId,
    resource_type: "video",
    type: "upload",
    bytes: 5_000_000,
    format: "mp4",
    width: 720,
    height: 1280,
    duration: 30,
    secure_url: `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${publicId}.mp4`,
    ...overrides,
  };
}

async function makeUser(name = "User", withChannel = true) {
  const id = new Types.ObjectId();
  const username = `user_${id.toString().slice(-6)}`;
  await User.create({ _id: id, email: `${id}@test.dev`, username, name, phoneNumber: `+1555${id.toString().slice(-7)}`, hasChannel: withChannel });
  if (withChannel) await ChannelProfile.create({ userId: id, username, displayName: `${name} TV` });
  return id;
}

const usernameOf = async (id: Types.ObjectId) => (await ChannelProfile.findOne({ userId: id }).lean())!.username;

function ref(owner: Types.ObjectId, folder = `beryl/channels/${owner}/videos`): UploadedAssetRef {
  counter++;
  return { publicId: `${folder}/0f8e2c1a-aaaa-bbbb-cccc-${String(counter).padStart(12, "0")}`, resourceType: "video", kind: "video" };
}

async function post(owner: Types.ObjectId, caption?: string) {
  const result = await postVideo(owner, { media: ref(owner), ...(caption ? { caption } : {}) });
  if (!result.ok) throw new Error(`post failed: ${result.reason}`);
  return result.video.videoId;
}

describe("posting", () => {
  it("posts a verified video with a caption and bumps the channel's video count", async () => {
    const me = await makeUser("Ann");
    const result = await postVideo(me, { media: ref(me), caption: "First upload" });
    expect(result).toMatchObject({
      ok: true,
      video: { caption: "First upload", durationSeconds: 30, isMine: true, likeCount: 0, channel: { displayName: "Ann TV" } },
    });
    if (!result.ok) throw new Error();
    expect(result.video.url).toContain(CLOUD);
    expect(result.video.posterUrl).toContain("/so_0/");
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.videoCount).toBe(1);
  });

  it("needs a channel; rejects another user's folder and over-length videos", async () => {
    const noChannel = await makeUser("Nobody", false);
    expect(await postVideo(noChannel, { media: ref(noChannel) })).toEqual({ ok: false, reason: "no_channel" });
    expect(await createSignedUpload(noChannel, { purpose: "channel_video", targetId: noChannel.toString(), mimeType: "video/mp4", sizeBytes: 1000 })).toMatchObject({ ok: false });

    const me = await makeUser();
    const other = await makeUser();
    expect(await postVideo(me, { media: ref(other) })).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "invalid_context" });
    expect(await postVideo(me, { media: ref(me, `beryl/status/${me}`) })).toMatchObject({ attachmentReason: "invalid_context" });

    fetchResourceMock.mockImplementationOnce(async (id: string) => resourceFor(id, { duration: CHANNEL_VIDEO_MAX_SECONDS + 1 }));
    expect(await postVideo(me, { media: ref(me) })).toEqual({ ok: false, reason: "invalid_attachment", attachmentReason: "too_long" });
    expect(await ChannelVideo.countDocuments({})).toBe(0);
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.videoCount).toBe(0);

    const signed = await createSignedUpload(me, { purpose: "channel_video", targetId: me.toString(), mimeType: "video/mp4", sizeBytes: 1000 });
    expect(signed.ok && signed.payload.fields.public_id.startsWith(`beryl/channels/${me}/videos/`)).toBe(true);
    expect(await createSignedUpload(me, { purpose: "channel_video", targetId: me.toString(), mimeType: "image/png", sizeBytes: 1000 })).toMatchObject({
      reason: "kind_not_allowed",
    });
  });

  it("posting is rate limited", async () => {
    startAtFreshRateLimitWindow(VIDEO_POST_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    for (let i = 0; i < VIDEO_POST_RATE_LIMIT.limit; i++) await post(me);
    expect(await postVideo(me, { media: ref(me) })).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("the owner edits the caption; nobody else can", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const id = await post(me, "old");
    expect(await updateVideoCaption(id, other, "hacked")).toEqual({ ok: false, reason: "not_found" });
    expect(await updateVideoCaption(id, me, "new")).toEqual({ ok: true });
    expect((await getVideo(id, me))?.caption).toBe("new");
  });

  it("deleting removes comments, likes, views, notifications and the file, and fixes the count", async () => {
    const me = await makeUser();
    const fan = await makeUser();
    const id = await post(me);
    await setVideoLike(id, fan, true);
    await addVideoComment(id, fan, "great");
    await recordVideoView(id, fan);
    expect(await Notification.countDocuments({ userId: me })).toBe(2);

    expect(await deleteVideo(id, fan)).toEqual({ ok: false, reason: "not_found" });
    expect(await deleteVideo(id, me)).toEqual({ ok: true });
    for (const model of [ChannelVideo, VideoLike, VideoComment, VideoView, Notification]) {
      expect(await (model as typeof ChannelVideo).countDocuments({})).toBe(0);
    }
    expect(destroyResource).toHaveBeenCalledWith(expect.stringContaining(`beryl/channels/${me}/videos/`), "video");
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.videoCount).toBe(0);
  });
});

describe("feeds", () => {
  it("a channel's videos, Following and Explore — newest first, with cursor pagination", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const me = await makeUser();
    const followed = await makeUser();
    const stranger = await makeUser();
    await Follow.create({ followerId: me, followingId: followed });

    const ids: Record<string, string[]> = { followed: [], stranger: [] };
    for (let i = 0; i < 3; i++) {
      ids.followed!.push(await post(followed, `f${i}`));
      vi.setSystemTime(Date.now() + 1000);
      ids.stranger!.push(await post(stranger, `s${i}`));
      vi.setSystemTime(Date.now() + 1000);
    }

    const channel = await listChannelVideos(await usernameOf(followed), me, { limit: 2 });
    expect(channel.ok && channel.page.items.map((v) => v.caption)).toEqual(["f2", "f1"]);
    const rest = await listChannelVideos(await usernameOf(followed), me, { limit: 2, cursor: channel.ok ? channel.page.nextCursor : null });
    expect(rest.ok && rest.page.items.map((v) => v.caption)).toEqual(["f0"]);
    expect(rest.ok && rest.page.nextCursor).toBeNull();

    const following = await getVideoFeed(me, "following", { limit: 5 });
    expect(following.items.map((v) => v.caption)).toEqual(["f2", "f1", "f0"]);
    expect(following.items[0]?.followingChannel).toBe(true);

    const explore1 = await getVideoFeed(me, "explore", { limit: 4 });
    expect(explore1.items.map((v) => v.caption)).toEqual(["s2", "f2", "s1", "f1"]);
    const explore2 = await getVideoFeed(me, "explore", { limit: 4, cursor: explore1.nextCursor });
    expect(explore2.items.map((v) => v.caption)).toEqual(["s0", "f0"]);
  });

  it("blocks hide videos, channels, comments and counts — both ways", async () => {
    const me = await makeUser();
    const blocked = await makeUser();
    const blocker = await makeUser();
    const friendlyAuthor = await makeUser();
    const v1 = await post(blocked);
    await post(blocker);
    const shared = await post(friendlyAuthor);
    await Block.create({ blockerId: me, blockedId: blocked });
    await Block.create({ blockerId: blocker, blockedId: me });

    // blocked people engage with a video I can see
    await setVideoLike(shared, me, true);
    await setVideoLike(shared, blocked, true);
    await addVideoComment(shared, blocked, "from blocked");
    await addVideoComment(shared, me, "mine");
    await recordVideoView(shared, blocked);

    expect((await getVideoFeed(me, "explore")).items.map((v) => v.videoId)).toEqual([shared]);
    expect(await listChannelVideos(await usernameOf(blocked), me)).toEqual({ ok: false, reason: "not_found" });
    expect(await listChannelVideos(await usernameOf(blocker), me)).toEqual({ ok: false, reason: "not_found" });
    expect(await getVideo(v1, me)).toBeNull();
    expect(await setVideoLike(v1, me, true)).toEqual({ ok: false, reason: "not_found" });
    expect(await addVideoComment(v1, me, "x")).toEqual({ ok: false, reason: "not_found" });
    expect(await recordVideoView(v1, me)).toEqual({ ok: false, reason: "not_found" });

    const seen = await getVideo(shared, me);
    expect(seen).toMatchObject({ likeCount: 1, commentCount: 1, viewCount: 0 });
    const comments = await listVideoComments(shared, me);
    expect(comments.ok && comments.items.map((c) => c.text)).toEqual(["mine"]);
    expect((await getVideo(shared, friendlyAuthor))).toMatchObject({ likeCount: 2, commentCount: 2, viewCount: 1 }); // the owner sees everything
  });
});

describe("likes", () => {
  it("toggles once per person; repeats and concurrent likes don't inflate the count; one notification per liker", async () => {
    const owner = await makeUser();
    const fan = await makeUser("Fan");
    const id = await post(owner);

    await Promise.all(Array.from({ length: 5 }, () => setVideoLike(id, fan, true)));
    expect(await setVideoLike(id, fan, true)).toEqual({ ok: true, liked: true, likeCount: 1 });
    expect(await VideoLike.countDocuments({})).toBe(1);
    expect((await listNotifications(owner)).items).toMatchObject([{ type: "video_like", actor: { name: "Fan" }, href: `/channels/v/${id}` }]);

    expect(await setVideoLike(id, fan, false)).toEqual({ ok: true, liked: false, likeCount: 0 });
    expect(await setVideoLike(id, fan, false)).toEqual({ ok: true, liked: false, likeCount: 0 });
    expect(await Notification.countDocuments({ type: "video_like" })).toBe(0);

    await setVideoLike(id, owner, true); // your own like: counted, no notification
    expect((await getVideo(id, owner))?.likeCount).toBe(1);
    expect(await Notification.countDocuments({})).toBe(0);
  });
});

describe("comments", () => {
  it("newest first with a cursor; deleted by their author or the video's owner only; notifications cleaned up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const owner = await makeUser();
    const ann = await makeUser("Ann");
    const bob = await makeUser("Bob");
    const id = await post(owner);
    const a1 = await addVideoComment(id, ann, "first");
    vi.setSystemTime(Date.now() + 1000);
    const a2 = await addVideoComment(id, ann, "second");
    vi.setSystemTime(Date.now() + 1000);
    const b1 = await addVideoComment(id, bob, "third");
    if (!a1.ok || !a2.ok || !b1.ok) throw new Error("comment failed");

    const page1 = await listVideoComments(id, bob, { limit: 2 });
    expect(page1.ok && page1.items.map((c) => [c.text, c.canDelete])).toEqual([["third", true], ["second", false]]);
    const page2 = await listVideoComments(id, bob, { limit: 2, cursor: page1.ok ? page1.nextCursor : null });
    expect(page2.ok && page2.items.map((c) => c.text)).toEqual(["first"]);
    expect((await getVideo(id, owner))?.commentCount).toBe(3);
    expect(await Notification.countDocuments({ userId: owner, type: "video_comment" })).toBe(2); // one per commenter

    expect(await deleteVideoComment(id, a1.comment.commentId, bob)).toEqual({ ok: false, reason: "forbidden" });
    expect(await deleteVideoComment(id, a1.comment.commentId, ann)).toEqual({ ok: true });
    expect(await Notification.countDocuments({ type: "video_comment", actorId: ann })).toBe(1); // Ann still has a comment
    expect(await deleteVideoComment(id, a2.comment.commentId, owner)).toEqual({ ok: true }); // the owner moderates
    expect(await Notification.countDocuments({ type: "video_comment", actorId: ann })).toBe(0);
    expect(await deleteVideoComment(id, a2.comment.commentId, owner)).toEqual({ ok: false, reason: "not_found" });
    expect((await getVideo(id, owner))?.commentCount).toBe(1);
  });
});

describe("views", () => {
  it("once per viewer; the owner's own views don't count", async () => {
    const owner = await makeUser();
    const fan = await makeUser();
    const id = await post(owner);
    await Promise.all([recordVideoView(id, fan), recordVideoView(id, fan)]);
    await recordVideoView(id, fan);
    await recordVideoView(id, owner);
    expect((await getVideo(id, owner))?.viewCount).toBe(1);
    expect(await VideoView.countDocuments({})).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Coverage additions (Phase 13b review)
// ---------------------------------------------------------------------------

describe("posting — more upload checks", () => {
  it("rejects a sub-folder of your own folder and a non-video kind; accepts exactly the cap or no reported duration", async () => {
    const me = await makeUser();
    expect(await postVideo(me, { media: ref(me, `beryl/channels/${me}/videos/nested`) })).toMatchObject({ attachmentReason: "invalid_context" });
    expect(await postVideo(me, { media: { ...ref(me), kind: "image", resourceType: "image" } })).toMatchObject({
      ok: false,
      reason: "invalid_attachment",
    });
    expect(fetchResourceMock).not.toHaveBeenCalled();

    fetchResourceMock.mockImplementationOnce(async (id: string) => resourceFor(id, { duration: CHANNEL_VIDEO_MAX_SECONDS }));
    expect(await postVideo(me, { media: ref(me) })).toMatchObject({ ok: true });
    fetchResourceMock.mockImplementationOnce(async (id: string) => resourceFor(id, { duration: undefined }));
    expect(await postVideo(me, { media: ref(me) })).toMatchObject({ ok: true });
    expect(vi.mocked(destroyResource)).not.toHaveBeenCalled();
  });
});

describe("deleting — isolation and races", () => {
  it("cleans up only that video; a double delete counts once", async () => {
    const me = await makeUser();
    const fan = await makeUser();
    const keep = await post(me, "keep");
    const drop = await post(me, "drop");
    for (const id of [keep, drop]) {
      await setVideoLike(id, fan, true);
      await addVideoComment(id, fan, "hi");
      await recordVideoView(id, fan);
    }
    const results = await Promise.all([deleteVideo(drop, me), deleteVideo(drop, me)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await ChannelProfile.findOne({ userId: me }).lean())?.videoCount).toBe(1);
    expect(await VideoLike.countDocuments({ videoId: keep })).toBe(1);
    expect(await VideoComment.countDocuments({ videoId: keep })).toBe(1);
    expect(await VideoView.countDocuments({ videoId: keep })).toBe(1);
    expect(await Notification.countDocuments({ userId: me })).toBe(2); // keep's like + comment
    expect(await getVideo(keep, me)).toMatchObject({ likeCount: 1, commentCount: 1, viewCount: 1 });
  });
});

describe("feeds — Following pagination and blocks the other way", () => {
  it("Following pages with a cursor, and drops a followed channel that blocks me (or that I unfollow)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const me = await makeUser();
    const a = await makeUser();
    const blocksMe = await makeUser();
    await Follow.create({ followerId: me, followingId: a });
    await Follow.create({ followerId: me, followingId: blocksMe });
    for (let i = 0; i < 3; i++) {
      await post(a, `a${i}`);
      vi.setSystemTime(Date.now() + 1000);
    }
    await post(blocksMe, "hidden");
    await Block.create({ blockerId: blocksMe, blockedId: me });

    const page1 = await getVideoFeed(me, "following", { limit: 2 });
    expect(page1.items.map((v) => v.caption)).toEqual(["a2", "a1"]);
    const page2 = await getVideoFeed(me, "following", { limit: 2, cursor: page1.nextCursor });
    expect(page2.items.map((v) => v.caption)).toEqual(["a0"]);
    expect(page2.nextCursor).toBeNull();

    await Follow.deleteOne({ followerId: me, followingId: a });
    expect((await getVideoFeed(me, "following")).items).toEqual([]);
  });

  it("when the channel blocks me: no video, no comments of theirs, and their likes/views are not in my counts", async () => {
    const me = await makeUser();
    const blocker = await makeUser();
    const author = await makeUser();
    const theirs = await post(blocker);
    const shared = await post(author);
    await setVideoLike(shared, blocker, true);
    await addVideoComment(shared, blocker, "blocker says hi");
    await recordVideoView(shared, blocker);
    await Block.create({ blockerId: blocker, blockedId: me });

    expect(await getVideo(theirs, me)).toBeNull();
    expect(await listVideoComments(theirs, me)).toEqual({ ok: false, reason: "not_found" });
    const comments = await listVideoComments(shared, me);
    expect(comments.ok && comments.items).toEqual([]);
    expect(await getVideo(shared, me)).toMatchObject({ likeCount: 0, commentCount: 0, viewCount: 0 });
    expect((await getVideoFeed(me, "explore")).items.map((v) => v.videoId)).toEqual([shared]);
  });

  it("notifications from someone I later block are hidden", async () => {
    const me = await makeUser();
    const fan = await makeUser();
    const id = await post(me);
    await setVideoLike(id, fan, true);
    await addVideoComment(id, fan, "hi");
    expect((await listNotifications(me)).items).toHaveLength(2);
    await Block.create({ blockerId: me, blockedId: fan });
    expect((await listNotifications(me)).items).toHaveLength(0);
  });
});

describe("likes — many people at once", () => {
  it("concurrent likes and unlikes keep the count equal to the like rows", async () => {
    const owner = await makeUser();
    const id = await post(owner);
    const fans = await Promise.all(Array.from({ length: 6 }, (_, i) => makeUser(`Fan ${i}`)));
    await Promise.all(fans.flatMap((f) => [setVideoLike(id, f, true), setVideoLike(id, f, true)]));
    expect((await getVideo(id, owner))?.likeCount).toBe(6);
    await Promise.all(fans.slice(0, 3).flatMap((f) => [setVideoLike(id, f, false), setVideoLike(id, f, false)]));
    const rows = await VideoLike.countDocuments({ videoId: id });
    expect(rows).toBe(3);
    expect((await getVideo(id, owner))?.likeCount).toBe(rows);
    expect(await Notification.countDocuments({ type: "video_like" })).toBe(3);
  });
});

describe("comments — permissions and races", () => {
  it("a comment id must belong to that video; concurrent deletes count once; your own comment does not notify you", async () => {
    const owner = await makeUser();
    const fan = await makeUser();
    const v1 = await post(owner);
    const v2 = await post(owner);
    const c = await addVideoComment(v1, fan, "on v1");
    if (!c.ok) throw new Error("comment failed");
    expect(await deleteVideoComment(v2, c.comment.commentId, owner)).toEqual({ ok: false, reason: "not_found" });

    const results = await Promise.all([deleteVideoComment(v1, c.comment.commentId, fan), deleteVideoComment(v1, c.comment.commentId, owner)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await getVideo(v1, owner))?.commentCount).toBe(0);
    expect(await Notification.countDocuments({ type: "video_comment" })).toBe(0);

    await addVideoComment(v1, owner, "my own");
    expect(await Notification.countDocuments({})).toBe(0);
    const list = await listVideoComments(v1, fan);
    expect(list.ok && list.items.map((x) => [x.text, x.canDelete])).toEqual([["my own", false]]);
  });
});

describe("views — many at once", () => {
  it("concurrent views count once per viewer; the owner never", async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const id = await post(owner);
    await Promise.all([
      ...Array.from({ length: 4 }, () => recordVideoView(id, a)),
      ...Array.from({ length: 4 }, () => recordVideoView(id, b)),
      recordVideoView(id, owner),
    ]);
    expect(await VideoView.countDocuments({ videoId: id })).toBe(2);
    expect((await getVideo(id, owner))?.viewCount).toBe(2);
  });
});

describe("rate limits on like, comment and view", () => {
  it("each is limited", async () => {
    startAtFreshRateLimitWindow(60);
    const owner = await makeUser();
    const fan = await makeUser();
    const id = await post(owner);
    // Each limiter starts one short of its limit: the next call is the last allowed, the one after is refused.
    await seedRateLimit(`video-like:${fan}`, VIDEO_LIKE_RATE_LIMIT.windowSeconds, VIDEO_LIKE_RATE_LIMIT.limit - 1);
    await seedRateLimit(`video-comment:${fan}`, VIDEO_COMMENT_RATE_LIMIT.windowSeconds, VIDEO_COMMENT_RATE_LIMIT.limit - 1);
    await seedRateLimit(`video-view:${fan}`, VIDEO_VIEW_RATE_LIMIT.windowSeconds, VIDEO_VIEW_RATE_LIMIT.limit - 1);

    expect(await setVideoLike(id, fan, true)).toMatchObject({ ok: true, liked: true });
    expect(await setVideoLike(id, fan, false)).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await addVideoComment(id, fan, "last one")).toMatchObject({ ok: true });
    expect(await addVideoComment(id, fan, "one more")).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await recordVideoView(id, fan)).toEqual({ ok: true });
    expect(await recordVideoView(id, fan)).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await getVideo(id, owner)).toMatchObject({ likeCount: 1, commentCount: 1, viewCount: 1 });
  });
});

describe("routes", () => {
  it("require sign-in and validate input", async () => {
    const me = await makeUser();
    const id = await post(me);
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await feedRoute(new NextRequest("http://localhost/api/videos"))).status).toBe(401);

    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    const patch = (caption: string) =>
      videoRoute.PATCH(new NextRequest(`http://localhost/api/videos/${id}`, { method: "PATCH", body: JSON.stringify({ caption }) }), {
        params: Promise.resolve({ videoId: id }),
      });
    expect((await patch("x".repeat(501))).status).toBe(400);
    expect((await patch("ok")).status).toBe(200);
    const comment = (text: string) =>
      commentsRoute.POST(new NextRequest(`http://localhost/api/videos/${id}/comments`, { method: "POST", body: JSON.stringify({ text }) }), {
        params: Promise.resolve({ videoId: id }),
      });
    expect((await comment("   ")).status).toBe(400);
    expect((await comment("x".repeat(501))).status).toBe(400);
    expect((await comment("fine")).status).toBe(200);
    expect((await videoRoute.GET(new NextRequest("http://localhost/api/videos/nope"), { params: Promise.resolve({ videoId: "nope" }) })).status).toBe(400);
    expect((await feedRoute(new NextRequest("http://localhost/api/videos?tab=weird"))).status).toBe(400);
  });
});
