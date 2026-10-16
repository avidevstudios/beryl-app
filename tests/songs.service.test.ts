import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Types } from "mongoose";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));
vi.mock("@/server/services/media/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/media/cloudinary")>();
  return { ...actual, fetchResource: vi.fn(), destroyResource: vi.fn().mockResolvedValue(undefined) };
});

import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { ChannelVideo } from "@/models/ChannelVideo";
import { Status } from "@/models/Status";
import { Song } from "@/models/Song";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { importSongs, type SongUploader } from "@/server/services/song-import.service";
import { searchSongs, trendingSongs, getSong, checkSongChoice, SONG_SEARCH_RATE_LIMIT } from "@/server/services/song.service";
import { postVideo, deleteVideo, getVideoFeed, listPostsWithSong } from "@/server/services/channel-video.service";
import { createStatus, deleteStatus, getStatusFeed } from "@/server/services/status.service";
import { getCurrentUserId } from "@/server/lib/session";
import { GET as searchRoute } from "@/app/api/songs/route";
import { GET as songRoute } from "@/app/api/songs/[songId]/route";
import { POST as postRoute } from "@/app/api/videos/route";
import { fetchResource, type CloudinaryResource } from "@/server/services/media/cloudinary";
import { isValidClip, songPositionFor } from "@/lib/song-config";
import { seedRateLimit, startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";

const CLOUD = "beryl-test-cloud";

beforeAll(async () => {
  await Song.createIndexes();
});
beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD;
  process.env.CLOUDINARY_API_KEY = "123456789012345";
  process.env.CLOUDINARY_API_SECRET = "test-secret";
  vi.mocked(fetchResource).mockReset();
  vi.mocked(fetchResource).mockImplementation(async (publicId: string, resourceType: string): Promise<CloudinaryResource> =>
    resourceType === "video"
      ? { public_id: publicId, resource_type: "video", type: "upload", bytes: 3_000_000, format: "mp4", width: 720, height: 1280, duration: 20, secure_url: `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${publicId}.mp4` }
      : { public_id: publicId, resource_type: "image", type: "upload", bytes: 300_000, format: "jpg", width: 1080, height: 1350, secure_url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${publicId}.jpg` }
  );
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
});

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const licence = { type: "commissioned", source: "Kemi Lawal", reference: "Agreement BRL-2026-014", grantedBy: "Kemi Lawal", grantedAt: "2026-10-01", limits: "none" };

function folderWith(files: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "beryl-songs-"));
  for (const f of files) writeFileSync(join(dir, f), "x".repeat(100));
  return dir;
}

function fakeUploader(durations: Record<string, number> = {}) {
  const uploaded: string[] = [];
  const removed: string[] = [];
  const uploader: SongUploader = {
    async upload(filePath, kind) {
      const name = filePath.split(/[\\/]/).pop()!;
      uploaded.push(name);
      return { url: `https://res.cloudinary.com/${CLOUD}/${kind === "audio" ? "video" : "image"}/upload/v1/beryl/songs/${name}`, publicId: `beryl/songs/${name}`, durationSeconds: kind === "audio" ? (durations[name] ?? 95) : undefined };
    },
    async remove(publicId) {
      removed.push(publicId);
    },
  };
  return { uploader, uploaded, removed };
}

describe("song import", () => {
  it("imports songs with complete licence details and rejects every song that's missing one", async () => {
    const dir = folderWith(["a.mp3", "a.jpg", "b.mp3", "c.mp3", "d.mp3", "e.mp3"]);
    const { uploader, uploaded } = fakeUploader();
    const lines: string[] = [];
    const report = await importSongs({
      folder: dir,
      log: (l) => lines.push(l),
      uploader,
      manifest: {
        songs: [
          { title: "Harbour Lights", artist: "Kemi Lawal", audio: "a.mp3", cover: "a.jpg", licence },
          { title: "No licence", artist: "X", audio: "b.mp3" },
          { title: "No reference", artist: "X", audio: "c.mp3", licence: { ...licence, reference: "" } },
          { title: "Bad type", artist: "X", audio: "d.mp3", licence: { ...licence, type: "found it online" } },
          { title: "No limits", artist: "X", audio: "e.mp3", licence: { type: licence.type, source: licence.source, reference: licence.reference, grantedBy: licence.grantedBy, grantedAt: licence.grantedAt } },
          { title: "Bad date", artist: "X", audio: "e.mp3", licence: { ...licence, grantedAt: "last week" } },
        ],
      },
    });
    rmSync(dir, { recursive: true, force: true });

    expect(report.imported.map((s) => s.title)).toEqual(["Harbour Lights"]);
    expect(report.rejected.map((r) => [r.title, r.reason])).toEqual([
      ["No licence", "licence is missing"],
      ["No reference", "licence.reference is missing"],
      ["Bad type", expect.stringContaining("licence.type must be one of")],
      ["No limits", expect.stringContaining("licence.limits is missing")],
      ["Bad date", expect.stringContaining("licence.grantedAt")],
    ]);
    // Rejected songs are never uploaded.
    expect(uploaded).toEqual(["a.mp3", "a.jpg"]);
    const song = (await Song.findOne({}).lean())!;
    expect(song).toMatchObject({ title: "Harbour Lights", titleLower: "harbour lights", status: "active", durationSeconds: 95, useCount: 0 });
    expect(song.licence).toMatchObject({ type: "commissioned", reference: "Agreement BRL-2026-014", limits: "none" });
    expect(song.cover?.url).toContain("a.jpg");
    expect(lines.some((l) => l.startsWith('IMPORTED "Harbour Lights"'))).toBe(true);
    expect(lines.filter((l) => l.startsWith("REJECTED"))).toHaveLength(5);
    expect(lines.at(-1)).toBe("Done: 1 imported, 0 skipped, 5 rejected.");
  });

  it("rejects missing files, files outside the folder, wrong types and songs under 15 seconds (removing what it uploaded); skips duplicates; dry run changes nothing", async () => {
    const dir = folderWith(["short.mp3", "ok.mp3", "song.txt"]);
    const { uploader, removed } = fakeUploader({ "short.mp3": 9 });
    const report = await importSongs({
      folder: dir,
      uploader,
      manifest: {
        songs: [
          { title: "Missing", artist: "X", audio: "missing.mp3", licence },
          { title: "Escape", artist: "X", audio: "../outside.mp3", licence },
          { title: "Text", artist: "X", audio: "song.txt", licence },
          { title: "Short", artist: "X", audio: "short.mp3", licence },
          { title: "Fine", artist: "Y", audio: "ok.mp3", licence },
        ],
      },
    });
    expect(report.rejected.map((r) => r.title)).toEqual(["Missing", "Escape", "Text", "Short"]);
    expect(report.rejected[3]!.reason).toContain("at least 15 s");
    expect(removed).toEqual(["beryl/songs/short.mp3"]);
    expect(report.imported.map((s) => s.title)).toEqual(["Fine"]);

    const again = await importSongs({ folder: dir, uploader, manifest: { songs: [{ title: "fine", artist: "y", audio: "ok.mp3", licence }] } });
    expect(again.skipped).toHaveLength(1);
    const dry = await importSongs({ folder: dir, uploader, dryRun: true, manifest: { songs: [{ title: "New", artist: "Z", audio: "ok.mp3", licence }] } });
    expect(dry.imported).toEqual([{ title: "New", artist: "Z", songId: null, durationSeconds: null }]);
    expect(await Song.countDocuments({})).toBe(1);
    expect((await importSongs({ folder: dir, uploader, manifest: { nope: true } })).rejected[0]!.title).toBe("(manifest)");
    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// Library, posts and statuses
// ---------------------------------------------------------------------------

async function makeSong(title: string, artist: string, overrides: Partial<{ status: "active" | "disabled"; useCount: number; durationSeconds: number }> = {}) {
  const song = await Song.create({
    title,
    artist,
    titleLower: title.toLowerCase(),
    artistLower: artist.toLowerCase(),
    audio: { url: `https://res.cloudinary.com/${CLOUD}/video/upload/v1/beryl/songs/${title}.mp3`, publicId: `beryl/songs/${title}` },
    durationSeconds: 120,
    licence: { ...licence, grantedAt: new Date(licence.grantedAt) },
    ...overrides,
  });
  return song._id.toString();
}

let n = 0;
async function makeUser(withChannel = true) {
  const id = new Types.ObjectId();
  n++;
  const username = `u${n}_${id.toString().slice(-4)}`;
  await User.create({ _id: id, email: `${id}@test.dev`, username, name: `User ${n}`, hasChannel: withChannel });
  if (withChannel) await ChannelProfile.create({ userId: id, username, displayName: `Channel ${n}` });
  return id;
}
const videoRef = (owner: Types.ObjectId) => ({ publicId: `beryl/channels/${owner}/videos/aaaa-${++n}`, resourceType: "video" as const, kind: "video" as const });
const photoRef = (owner: Types.ObjectId) => ({ publicId: `beryl/channels/${owner}/photos/bbbb-${++n}`, resourceType: "image" as const, kind: "image" as const });
const statusRef = (owner: Types.ObjectId, kind: "image" | "video") => ({ publicId: `beryl/status/${owner}/cccc-${++n}`, resourceType: kind, kind });
const choice = (songId: string, over: Partial<{ startSeconds: number; clipSeconds: number; songVolume: number; originalVolume: number }> = {}) => ({
  songId,
  startSeconds: 30,
  clipSeconds: 30,
  songVolume: 0.8,
  originalVolume: 0.25,
  ...over,
});

describe("song library", () => {
  it("search by title or artist, active songs only, most used first; trending; licences never leave the server", async () => {
    const me = await makeUser(false);
    await makeSong("Harbour Lights", "Kemi Lawal", { useCount: 2 });
    await makeSong("Lagos Nights", "Tunde", { useCount: 9 });
    await makeSong("Gone", "Kemi Lawal", { status: "disabled", useCount: 50 });
    await makeSong("Quiet", "Ada");

    const byArtist = await searchSongs(me, "kemi");
    expect(byArtist.ok && byArtist.items.map((s) => s.title)).toEqual(["Harbour Lights"]);
    const all = await searchSongs(me, "");
    expect(all.ok && all.items.map((s) => s.title)).toEqual(["Lagos Nights", "Harbour Lights", "Quiet"]);
    expect((await trendingSongs()).map((s) => s.title)).toEqual(["Lagos Nights", "Harbour Lights"]);
    expect(JSON.stringify(all)).not.toContain("BRL-2026-014");
    const disabledId = (await Song.findOne({ title: "Gone" }).lean())!._id.toString();
    expect(await getSong(disabledId)).toBeNull();
  });

  it("search is rate limited", async () => {
    startAtFreshRateLimitWindow(SONG_SEARCH_RATE_LIMIT.windowSeconds);
    const me = await makeUser(false);
    await seedRateLimit(`song-search:${me}`, SONG_SEARCH_RATE_LIMIT.windowSeconds, SONG_SEARCH_RATE_LIMIT.limit);
    expect(await searchSongs(me, "x")).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("checks a song choice: an active song, a 15 to 60 second clip inside it, volumes rounded to 0..1", async () => {
    const id = await makeSong("Harbour Lights", "Kemi Lawal");
    const off = await makeSong("Gone", "X", { status: "disabled" });
    expect(await checkSongChoice(choice(id, { startSeconds: 12.345, songVolume: 0.333 }))).toMatchObject({ ok: true, choice: { startSeconds: 12.3, clipSeconds: 30, songVolume: 0.33 } });
    expect(await checkSongChoice(choice(off))).toEqual({ ok: false, reason: "song_unavailable" });
    expect(await checkSongChoice(choice(new Types.ObjectId().toString()))).toEqual({ ok: false, reason: "song_unavailable" });
    expect(await checkSongChoice(choice(id, { clipSeconds: 10 }))).toEqual({ ok: false, reason: "invalid_song_clip" });
    expect(await checkSongChoice(choice(id, { clipSeconds: 61 }))).toEqual({ ok: false, reason: "invalid_song_clip" });
    expect(await checkSongChoice(choice(id, { startSeconds: 100, clipSeconds: 30 }))).toEqual({ ok: false, reason: "invalid_song_clip" });
    expect(isValidClip({ startSeconds: 90, clipSeconds: 30 }, 120)).toBe(true);
    // The song follows the video and restarts its clip when the video loops.
    expect(songPositionFor(5, { startSeconds: 30, clipSeconds: 15 })).toBe(35);
    expect(songPositionFor(20, { startSeconds: 30, clipSeconds: 15 })).toBe(35);
  });
});

describe("songs on posts", () => {
  it("a video or photo post stores its song; the feed shows it, counts the use, and falls back to the original sound when the song is turned off", async () => {
    const me = await makeUser();
    const fan = await makeUser();
    const songId = await makeSong("Harbour Lights", "Kemi Lawal");
    const video = await postVideo(me, { media: videoRef(me), song: choice(songId) });
    const photos = await postVideo(me, { photos: [photoRef(me), photoRef(me)], song: choice(songId, { clipSeconds: 15 }) });
    const plain = await postVideo(me, { media: videoRef(me) });
    expect(video.ok && video.video.song).toMatchObject({ songId, title: "Harbour Lights", artist: "Kemi Lawal", startSeconds: 30, clipSeconds: 30, songVolume: 0.8, originalVolume: 0.25 });
    expect(photos.ok && photos.video.song?.clipSeconds).toBe(15);
    expect(plain.ok && plain.video.song).toBeNull();
    expect((await Song.findById(songId).lean())!.useCount).toBe(2);
    // The stored post never holds a URL for the song: it's looked up, so a disabled song stops everywhere.
    expect((await ChannelVideo.findById(video.ok ? video.video.videoId : null).lean())!.song).toEqual(
      expect.objectContaining({ songId: new Types.ObjectId(songId), startSeconds: 30 })
    );

    const page = await listPostsWithSong(songId, fan);
    expect(page.items).toHaveLength(2);
    await Block.create({ blockerId: me, blockedId: fan });
    expect((await listPostsWithSong(songId, fan)).items).toHaveLength(0);
    await Block.deleteMany({});

    await Song.updateOne({ _id: songId }, { $set: { status: "disabled" } });
    expect((await getVideoFeed(fan, "explore")).items.every((p) => p.song === null)).toBe(true);
    expect(await postVideo(me, { media: videoRef(me), song: choice(songId) })).toEqual({ ok: false, reason: "song_unavailable" });

    await Song.updateOne({ _id: songId }, { $set: { status: "active" } });
    if (video.ok) await deleteVideo(video.video.videoId, me);
    expect((await Song.findById(songId).lean())!.useCount).toBe(1);
  });

  it("the post route validates the song", async () => {
    const me = await makeUser();
    const songId = await makeSong("Harbour Lights", "Kemi Lawal");
    vi.mocked(getCurrentUserId).mockResolvedValue(me.toString());
    const post = (body: unknown) => postRoute(new NextRequest("http://localhost/api/videos", { method: "POST", body: JSON.stringify(body) }));
    expect((await post({ media: videoRef(me), song: { ...choice(songId), clipSeconds: 5 } })).status).toBe(400);
    expect((await post({ media: videoRef(me), song: { ...choice(songId), songVolume: 2 } })).status).toBe(400);
    expect((await post({ media: videoRef(me), song: { ...choice(songId), startSeconds: 100 } })).status).toBe(400);
    const ok = await post({ media: videoRef(me), song: choice(songId) });
    expect(ok.status).toBe(200);
    expect((await ok.json()).video.song.title).toBe("Harbour Lights");

    const search = await searchRoute(new NextRequest("http://localhost/api/songs?q=harbour"));
    expect((await search.json()).items.map((s: { title: string }) => s.title)).toEqual(["Harbour Lights"]);
    const page = await songRoute(new NextRequest(`http://localhost/api/songs/${songId}`), { params: Promise.resolve({ songId }) });
    expect((await page.json()).posts.items).toHaveLength(1);
    expect((await songRoute(new NextRequest("http://localhost/x"), { params: Promise.resolve({ songId: new Types.ObjectId().toString() }) })).status).toBe(404);
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await searchRoute(new NextRequest("http://localhost/api/songs"))).status).toBe(401);
  });
});

describe("songs on statuses", () => {
  it("photo and video statuses can have a song (not text ones); friends see it; deleting gives the use back", async () => {
    const me = await makeUser(false);
    const friend = await makeUser(false);
    await Follow.create({ followerId: me, followingId: friend });
    await Follow.create({ followerId: friend, followingId: me });
    await syncFriendship(me, friend);
    const songId = await makeSong("Harbour Lights", "Kemi Lawal");

    expect(await createStatus(me, { type: "text", text: "hi", song: choice(songId) })).toEqual({ ok: false, reason: "song_not_allowed" });
    const photo = await createStatus(me, { type: "image", media: statusRef(me, "image"), song: choice(songId, { clipSeconds: 15 }) });
    expect(photo.ok && photo.status.song).toMatchObject({ title: "Harbour Lights", clipSeconds: 15 });
    const video = await createStatus(me, { type: "video", media: statusRef(me, "video"), song: choice(songId, { originalVolume: 0 }) });
    expect(video.ok && video.status.song?.originalVolume).toBe(0);
    expect(await createStatus(me, { type: "image", media: statusRef(me, "image"), song: choice(songId, { clipSeconds: 90 }) })).toEqual({ ok: false, reason: "invalid_song_clip" });

    const feed = await getStatusFeed(friend);
    expect(feed.recent[0]!.statuses.map((s) => s.song?.title)).toEqual(["Harbour Lights", "Harbour Lights"]);
    expect((await getStatusFeed(me)).mine.map((s) => s.song?.clipSeconds)).toEqual([15, 30]);
    expect((await Song.findById(songId).lean())!.useCount).toBe(2);
    if (photo.ok) await deleteStatus(photo.status.statusId, me);
    expect((await Song.findById(songId).lean())!.useCount).toBe(1);
    expect(await Status.countDocuments({ "song.songId": new Types.ObjectId(songId) })).toBe(1);
  });
});
