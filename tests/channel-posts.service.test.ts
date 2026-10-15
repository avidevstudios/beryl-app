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
import { ChannelVideo, VideoHide, VideoShare, VideoView } from "@/models/ChannelVideo";
import { Report } from "@/models/Misc";
import { Block, Follow } from "@/models/Relationship";
import {
  postVideo,
  deleteVideo,
  getVideo,
  getVideoFeed,
  setVideoLike,
  recordVideoView,
  recordVideoShare,
  hideVideo,
  reportVideo,
  VIDEO_SHARE_RATE_LIMIT,
  VIDEO_REPORT_RATE_LIMIT,
} from "@/server/services/channel-video.service";
import { createSignedUpload } from "@/server/services/media.service";
import { getCurrentUserId } from "@/server/lib/session";
import { POST as postRoute } from "@/app/api/videos/route";
import { POST as shareRoute } from "@/app/api/videos/[videoId]/share/route";
import { POST as hideRoute } from "@/app/api/videos/[videoId]/hide/route";
import { POST as reportRoute } from "@/app/api/videos/[videoId]/report/route";
import { fetchResource, destroyResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { MAX_PHOTOS_PER_POST } from "@/lib/channel-config";
import { seedRateLimit, startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";
import type { UploadedAssetRef } from "@/types/media";

// Phase C-1: photo posts, shares, "Not interested", reports and the Explore ranking.

const CLOUD = "beryl-test-cloud";
const fetchResourceMock = vi.mocked(fetchResource);
let counter = 0;

beforeAll(async () => {
  await Promise.all([VideoShare.createIndexes(), VideoHide.createIndexes(), VideoView.createIndexes()]);
});
beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  fetchResourceMock.mockReset();
  fetchResourceMock.mockImplementation(async (publicId: string, resourceType?: string) => resourceFor(publicId, resourceType === "image" ? "image" : "video"));
  vi.mocked(destroyResource).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

function resourceFor(publicId: string, type: "image" | "video", overrides: Partial<CloudinaryResource> = {}): CloudinaryResource {
  return type === "image"
    ? {
        public_id: publicId,
        resource_type: "image",
        type: "upload",
        bytes: 400_000,
        format: "jpg",
        width: 1080,
        height: 1350,
        secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.jpg`,
        ...overrides,
      }
    : {
        public_id: publicId,
        resource_type: "video",
        type: "upload",
        bytes: 5_000_000,
        format: "mp4",
        width: 720,
        height: 1280,
        duration: 20,
        secure_url: `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${publicId}.mp4`,
        ...overrides,
      };
}

async function makeUser(name = "User") {
  const id = new Types.ObjectId();
  const username = `user_${id.toString().slice(-6)}`;
  await User.create({ _id: id, email: `${id}@test.dev`, username, name, hasChannel: true });
  await ChannelProfile.create({ userId: id, username, displayName: `${name} TV` });
  return id;
}

function videoRef(owner: Types.ObjectId): UploadedAssetRef {
  counter++;
  return { publicId: `beryl/channels/${owner}/videos/0f8e2c1a-aaaa-bbbb-cccc-${String(counter).padStart(12, "0")}`, resourceType: "video", kind: "video" };
}

function photoRef(owner: Types.ObjectId, folder = `beryl/channels/${owner}/photos`): UploadedAssetRef {
  counter++;
  return { publicId: `${folder}/1a2b3c4d-aaaa-bbbb-cccc-${String(counter).padStart(12, "0")}`, resourceType: "image", kind: "image" };
}

async function postClip(owner: Types.ObjectId, caption?: string) {
  const r = await postVideo(owner, { media: videoRef(owner), ...(caption ? { caption } : {}) });
  if (!r.ok) throw new Error(`post failed: ${r.reason}`);
  return r.video.videoId;
}

const explore = async (viewer: Types.ObjectId, limit = 20) => (await getVideoFeed(viewer, "explore", { limit })).items.map((v) => v.caption);

describe("photo posts", () => {
  it("posts 1 to 10 verified photos in order; the view says kind photos with the first photo as poster", async () => {
    const me = await makeUser();
    const refs = [photoRef(me), photoRef(me), photoRef(me)];
    const result = await postVideo(me, { photos: refs, caption: "trip" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.video).toMatchObject({ kind: "photos", caption: "trip", durationSeconds: null, width: 1080, height: 1350, shareCount: 0 });
    expect(result.video.photos.map((p) => p.url)).toEqual(refs.map((r) => `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${r.publicId}.jpg`));
    expect(result.video.url).toBe(result.video.photos[0]!.url);
    expect(result.video.posterUrl).toBe(result.video.photos[0]!.url);
    expect((await ChannelProfile.findOne({ userId: me }).lean())!.videoCount).toBe(1);

    const stored = await ChannelVideo.findById(result.video.videoId).lean();
    expect(stored).toMatchObject({ kind: "photos" });
    expect(stored!.media).toBeUndefined();

    // A video post is still a video.
    const clip = await postVideo(me, { media: videoRef(me) });
    expect(clip.ok && clip.video).toMatchObject({ kind: "video", photos: [] });
  });

  it("refuses more than 10, videos among photos, duplicates, and photos from another folder", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const tooMany = Array.from({ length: MAX_PHOTOS_PER_POST + 1 }, () => photoRef(me));
    expect(await postVideo(me, { photos: tooMany })).toMatchObject({ ok: false, attachmentReason: "too_many_attachments" });
    expect(await postVideo(me, { photos: [photoRef(me), videoRef(me)] })).toMatchObject({ ok: false, attachmentReason: "kind_not_allowed" });
    const one = photoRef(me);
    expect(await postVideo(me, { photos: [one, one] })).toMatchObject({ ok: false, reason: "invalid_attachment" });
    expect(await postVideo(me, { photos: [photoRef(me, `beryl/channels/${other}/photos`)] })).toMatchObject({ attachmentReason: "invalid_context" });
    expect(await postVideo(me, { photos: [photoRef(me, `beryl/channels/${me}/videos`)] })).toMatchObject({ attachmentReason: "invalid_context" });
    expect(await ChannelVideo.countDocuments({})).toBe(0);

    const ten = Array.from({ length: MAX_PHOTOS_PER_POST }, () => photoRef(me));
    expect(await postVideo(me, { photos: ten })).toMatchObject({ ok: true });
  });

  it("is all or nothing: one failed photo posts nothing", async () => {
    const me = await makeUser();
    const refs = [photoRef(me), photoRef(me)];
    fetchResourceMock.mockImplementation(async (id: string) => resourceFor(id, "image", id === refs[1]!.publicId ? { bytes: 50 * 1024 * 1024 } : {}));
    expect(await postVideo(me, { photos: refs })).toMatchObject({ ok: false, attachmentReason: "too_large" });
    expect(await ChannelVideo.countDocuments({})).toBe(0);
    expect((await ChannelProfile.findOne({ userId: me }).lean())!.videoCount).toBe(0);
  });

  it("deleting a photo post removes every photo file and its shares and hides", async () => {
    const me = await makeUser();
    const fan = await makeUser();
    const refs = [photoRef(me), photoRef(me)];
    const r = await postVideo(me, { photos: refs });
    if (!r.ok) throw new Error("post failed");
    await recordVideoShare(r.video.videoId, fan);
    await hideVideo(r.video.videoId, fan);
    expect(await deleteVideo(r.video.videoId, me)).toEqual({ ok: true });
    expect(vi.mocked(destroyResource).mock.calls.map((c) => [c[0], c[1]])).toEqual(refs.map((ref) => [ref.publicId, "image"]));
    expect(await VideoShare.countDocuments({})).toBe(0);
    expect(await VideoHide.countDocuments({})).toBe(0);
  });

  it("uploads for photo posts are signed into your own photos folder, images only, channel owners only", async () => {
    const me = await makeUser();
    const signed = await createSignedUpload(me, { purpose: "channel_post_photo", targetId: me.toString(), mimeType: "image/jpeg", sizeBytes: 1000 });
    expect(signed.ok && signed.payload.fields.public_id.startsWith(`beryl/channels/${me}/photos/`)).toBe(true);
    expect(await createSignedUpload(me, { purpose: "channel_post_photo", targetId: me.toString(), mimeType: "video/mp4", sizeBytes: 1000 })).toMatchObject({
      ok: false,
      reason: "kind_not_allowed",
    });
    const noChannel = new Types.ObjectId();
    await User.create({ _id: noChannel, email: `${noChannel}@test.dev`, username: `nc_${noChannel.toString().slice(-6)}`, name: "No channel" });
    expect(await createSignedUpload(noChannel, { purpose: "channel_post_photo", targetId: noChannel.toString(), mimeType: "image/png", sizeBytes: 1000 })).toMatchObject({
      ok: false,
      category: "forbidden",
    });
  });
});

describe("shares", () => {
  it("count once per person, even when repeated or concurrent; not across a block", async () => {
    const owner = await makeUser();
    const a = await makeUser();
    const b = await makeUser();
    const blocked = await makeUser();
    const id = await postClip(owner);
    await Block.create({ blockerId: owner, blockedId: blocked });

    await Promise.all([recordVideoShare(id, a), recordVideoShare(id, a)]);
    expect(await recordVideoShare(id, a)).toEqual({ ok: true, shareCount: 1 });
    expect(await recordVideoShare(id, b)).toEqual({ ok: true, shareCount: 2 });
    expect(await recordVideoShare(id, blocked)).toEqual({ ok: false, reason: "not_found" });
    expect((await getVideo(id, a))?.shareCount).toBe(2);
    expect(await VideoShare.countDocuments({})).toBe(2);
  });

  it("are rate limited", async () => {
    startAtFreshRateLimitWindow(VIDEO_SHARE_RATE_LIMIT.windowSeconds);
    const owner = await makeUser();
    const fan = await makeUser();
    const id = await postClip(owner);
    await seedRateLimit(`video-share:${fan}`, VIDEO_SHARE_RATE_LIMIT.windowSeconds, VIDEO_SHARE_RATE_LIMIT.limit);
    expect(await recordVideoShare(id, fan)).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("Not interested", () => {
  it("removes the post from my Explore only; Following and other people are unaffected; not for my own posts", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const author = await makeUser();
    await Follow.create({ followerId: me, followingId: author });
    const id = await postClip(author, "boring");
    await postClip(author, "fine");

    expect(await hideVideo(id, me)).toEqual({ ok: true });
    expect(await hideVideo(id, me)).toEqual({ ok: true }); // repeating is harmless
    expect(await VideoHide.countDocuments({})).toBe(1);
    expect(await explore(me)).toEqual(["fine"]);
    expect((await explore(other)).sort()).toEqual(["boring", "fine"]);
    expect((await getVideoFeed(me, "following")).items.map((v) => v.caption)).toEqual(["fine", "boring"]);

    const mine = await postClip(me, "mine");
    expect(await hideVideo(mine, me)).toEqual({ ok: false, reason: "own_post" });
  });
});

describe("reports", () => {
  it("stores one open report per person per post for review, and hides it from the reporter's Explore", async () => {
    const me = await makeUser();
    const author = await makeUser();
    const id = await postClip(author, "bad");

    expect(await reportVideo(id, me, { reason: "spam", details: "  links everywhere  " })).toEqual({ ok: true });
    expect(await reportVideo(id, me, { reason: "harassment" })).toEqual({ ok: true });
    const rows = await Report.find({}).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reporterId: me, targetType: "video", targetId: new Types.ObjectId(id), reason: "harassment", status: "open" });
    expect(rows[0]!.details).toBeUndefined();
    expect(await explore(me)).toEqual([]);

    expect(await reportVideo(id, author, { reason: "spam" })).toEqual({ ok: false, reason: "own_post" });
    expect(await reportVideo(new Types.ObjectId().toString(), me, { reason: "spam" })).toEqual({ ok: false, reason: "not_found" });

    // The report outlives the post, for the record.
    await deleteVideo(id, author);
    expect(await Report.countDocuments({})).toBe(1);
  });

  it("are rate limited", async () => {
    startAtFreshRateLimitWindow(VIDEO_REPORT_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    const author = await makeUser();
    const id = await postClip(author);
    await seedRateLimit(`video-report:${me}`, VIDEO_REPORT_RATE_LIMIT.windowSeconds, VIDEO_REPORT_RATE_LIMIT.limit);
    expect(await reportVideo(id, me, { reason: "spam" })).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("Explore order", () => {
  it("newer first at equal likes; more liked first at equal age; older posts need more likes to stay up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const me = await makeUser();
    const author = await makeUser();
    const fans = await Promise.all([1, 2, 3, 4].map(() => makeUser()));

    const old = await postClip(author, "old");
    vi.setSystemTime(start + 60 * 60 * 1000);
    const quiet = await postClip(author, "quiet");
    const liked = await postClip(author, "liked");
    vi.setSystemTime(start + 2 * 60 * 60 * 1000);
    await postClip(author, "newest");

    for (const fan of fans.slice(0, 2)) await setVideoLike(liked, fan, true);
    expect(await explore(me)).toEqual(["liked", "newest", "quiet", "old"]);

    // Enough likes lift an older post over a newer one.
    for (const fan of fans) await setVideoLike(old, fan, true);
    expect((await explore(me)).indexOf("old")).toBeLessThan((await explore(me)).indexOf("quiet"));
    void quiet;
  });

  it("posts I've watched (and my own) come after the ones I haven't; blocked people never show", async () => {
    const me = await makeUser();
    const author = await makeUser();
    const blocked = await makeUser();
    await postClip(author, "unseen");
    const watched = await postClip(author, "watched");
    await postClip(me, "mine");
    await postClip(blocked, "hidden");
    await Block.create({ blockerId: blocked, blockedId: me });

    await recordVideoView(watched, me);
    const order = await explore(me);
    expect(order[0]).toBe("unseen");
    expect(order.slice(1).sort()).toEqual(["mine", "watched"]);
    expect(order).not.toContain("hidden");
  });

  it("pages from one snapshot: views recorded and posts added while scrolling don't skip or repeat posts", async () => {
    const me = await makeUser();
    const author = await makeUser();
    for (let i = 0; i < 5; i++) await postClip(author, `p${i}`);

    const first = await getVideoFeed(me, "explore", { limit: 2 });
    for (const item of first.items) await recordVideoView(item.videoId, me);
    await postClip(author, "late");
    const second = await getVideoFeed(me, "explore", { limit: 2, cursor: first.nextCursor });
    const third = await getVideoFeed(me, "explore", { limit: 2, cursor: second.nextCursor });
    const all = [...first.items, ...second.items, ...third.items].map((v) => v.caption);
    expect(all).toHaveLength(5);
    expect(new Set(all).size).toBe(5);
    expect(all).not.toContain("late");
    expect(third.nextCursor).toBeNull();

    // A fresh first page sees the new post and puts the watched ones last.
    const fresh = (await getVideoFeed(me, "explore", { limit: 10 })).items.map((v) => v.caption);
    expect(fresh[0]).toBe("late");
    expect(fresh.slice(-2).sort()).toEqual(first.items.map((v) => v.caption).sort());

    // A broken cursor starts over instead of failing.
    expect((await getVideoFeed(me, "explore", { limit: 2, cursor: "not-a-cursor" })).items).toHaveLength(2);
  });
});

describe("routes", () => {
  const params = (videoId: string) => ({ params: Promise.resolve({ videoId }) });
  const json = (url: string, body: unknown) => new NextRequest(url, { method: "POST", body: JSON.stringify(body) });

  it("need sign-in, validate input and map refusals", async () => {
    const me = await makeUser();
    const author = await makeUser();
    const id = await postClip(author);

    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await shareRoute(json(`http://localhost/api/videos/${id}/share`, {}), params(id))).status).toBe(401);
    expect((await hideRoute(json(`http://localhost/api/videos/${id}/hide`, {}), params(id))).status).toBe(401);
    expect((await reportRoute(json(`http://localhost/api/videos/${id}/report`, { reason: "spam" }), params(id))).status).toBe(401);

    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    const share = await shareRoute(json(`http://localhost/api/videos/${id}/share`, {}), params(id));
    expect(share.status).toBe(200);
    expect(await share.json()).toEqual({ shareCount: 1 });
    expect((await shareRoute(json("http://localhost/api/videos/x/share", {}), params("x"))).status).toBe(400);
    expect((await hideRoute(json(`http://localhost/api/videos/${id}/hide`, {}), params(id))).status).toBe(200);
    expect((await reportRoute(json(`http://localhost/api/videos/${id}/report`, { reason: "made-up" }), params(id))).status).toBe(400);
    expect((await reportRoute(json(`http://localhost/api/videos/${id}/report`, { reason: "spam", details: "x".repeat(501) }), params(id))).status).toBe(400);
    expect((await reportRoute(json(`http://localhost/api/videos/${id}/report`, { reason: "spam" }), params(id))).status).toBe(200);

    vi.mocked(getCurrentUserId).mockResolvedValue(author.toString());
    const own = await hideRoute(json(`http://localhost/api/videos/${id}/hide`, {}), params(id));
    expect(own.status).toBe(400);
    expect(await own.json()).toMatchObject({ error: { code: "own_post" } });

    // Posting: a video or photos, never both or neither.
    const post = (body: unknown) => postRoute(json("http://localhost/api/videos", body));
    expect((await post({ caption: "nothing" })).status).toBe(400);
    expect((await post({ media: videoRef(author), photos: [photoRef(author)] })).status).toBe(400);
    expect((await post({ photos: [] })).status).toBe(400);
    expect((await post({ photos: Array.from({ length: 11 }, () => photoRef(author)) })).status).toBe(400);
    const ok = await post({ photos: [photoRef(author)], caption: "one photo" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).video).toMatchObject({ kind: "photos", caption: "one photo" });
  });
});
