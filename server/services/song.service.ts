import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Song, type ISong, type ISongChoice } from "@/models/Song";
import { rateLimiter } from "@/server/lib/rate-limit";
import { isValidClip, type SongChoice } from "@/lib/song-config";

/**
 * Phase C-3: reading the song library (search, trending, one song) and
 * attaching songs to posts and statuses. Only active songs are ever shown
 * or played; licence records never leave the server.
 */

export const SONG_SEARCH_RATE_LIMIT = { limit: 60, windowSeconds: 60 };

export interface SongView {
  songId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  audioUrl: string;
  durationSeconds: number;
  useCount: number;
}

/** A song on a post or status, with the part that plays and the volumes. */
export interface PostSongView extends SongView {
  startSeconds: number;
  clipSeconds: number;
  songVolume: number;
  originalVolume: number;
}

type LeanSong = Pick<ISong, "_id" | "title" | "artist" | "audio" | "cover" | "durationSeconds" | "useCount" | "status">;

export function toSongView(s: LeanSong): SongView {
  return {
    songId: s._id.toString(),
    title: s.title,
    artist: s.artist,
    coverUrl: s.cover?.url ?? null,
    audioUrl: s.audio.url,
    durationSeconds: s.durationSeconds,
    useCount: s.useCount,
  };
}

const SONG_FIELDS = "title artist audio cover durationSeconds useCount status";

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type SongSearchResult =
  | { ok: true; items: SongView[]; nextCursor: string | null }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

/** Search active songs by title or artist; the most used first. An empty search lists every active song that way. */
export async function searchSongs(userId: string | Types.ObjectId, q: string, options: { cursor?: string | null; limit?: number } = {}): Promise<SongSearchResult> {
  await connectToDatabase();
  const limit = await rateLimiter.consume(`song-search:${userId}`, SONG_SEARCH_RATE_LIMIT.limit, SONG_SEARCH_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const take = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const offset = options.cursor ? Number.parseInt(Buffer.from(options.cursor, "base64url").toString("utf8"), 10) || 0 : 0;
  const needle = q.trim().toLowerCase();
  const filter = needle
    ? { status: "active", $or: [{ titleLower: { $regex: escapeRegex(needle) } }, { artistLower: { $regex: escapeRegex(needle) } }] }
    : { status: "active" };
  const rows = await Song.find(filter).select(SONG_FIELDS).sort({ useCount: -1, _id: -1 }).skip(offset).limit(take + 1).lean<LeanSong[]>();
  const hasMore = rows.length > take;
  return {
    ok: true,
    items: rows.slice(0, take).map(toSongView),
    nextCursor: hasMore ? Buffer.from(String(offset + take)).toString("base64url") : null,
  };
}

/** The most used active songs. */
export async function trendingSongs(limit = 20): Promise<SongView[]> {
  await connectToDatabase();
  const rows = await Song.find({ status: "active", useCount: { $gt: 0 } }).select(SONG_FIELDS).sort({ useCount: -1, _id: -1 }).limit(limit).lean<LeanSong[]>();
  return rows.map(toSongView);
}

export async function getSong(songId: string): Promise<SongView | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(songId)) return null;
  const song = await Song.findOne({ _id: new Types.ObjectId(songId), status: "active" }).select(SONG_FIELDS).lean<LeanSong>();
  return song ? toSongView(song) : null;
}

export type SongChoiceCheck = { ok: true; choice: ISongChoice } | { ok: false; reason: "song_unavailable" | "invalid_song_clip" };

/** Checks a post's or status's song choice against the library: an active song, a clip inside it, volumes 0 to 1. */
export async function checkSongChoice(choice: SongChoice): Promise<SongChoiceCheck> {
  if (!Types.ObjectId.isValid(choice.songId)) return { ok: false, reason: "song_unavailable" };
  const song = await Song.findOne({ _id: new Types.ObjectId(choice.songId), status: "active" }).select("durationSeconds").lean();
  if (!song) return { ok: false, reason: "song_unavailable" };
  if (!isValidClip(choice, song.durationSeconds)) return { ok: false, reason: "invalid_song_clip" };
  const vol = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
  return {
    ok: true,
    choice: {
      songId: song._id,
      startSeconds: Math.round(choice.startSeconds * 10) / 10,
      clipSeconds: Math.round(choice.clipSeconds),
      songVolume: vol(choice.songVolume),
      originalVolume: vol(choice.originalVolume),
    },
  };
}

/** A post or status using a song was created (+1) or deleted (-1). */
export async function countSongUse(songId: Types.ObjectId | undefined, delta: 1 | -1): Promise<void> {
  if (!songId) return;
  await Song.updateOne({ _id: songId, ...(delta < 0 ? { useCount: { $gt: 0 } } : {}) }, { $inc: { useCount: delta } });
}

/** Song views for posts or statuses, by their choices. Disabled or missing songs come back as null (original sound). */
export async function songsForChoices(choices: (ISongChoice | undefined | null)[]): Promise<(PostSongView | null)[]> {
  const ids = Array.from(new Set(choices.filter(Boolean).map((c) => c!.songId.toString()))).map((id) => new Types.ObjectId(id));
  const songs = ids.length ? await Song.find({ _id: { $in: ids }, status: "active" }).select(SONG_FIELDS).lean<LeanSong[]>() : [];
  const byId = new Map(songs.map((s) => [s._id.toString(), toSongView(s)]));
  return choices.map((c) => {
    if (!c) return null;
    const song = byId.get(c.songId.toString());
    return song ? { ...song, startSeconds: c.startSeconds, clipSeconds: c.clipSeconds, songVolume: c.songVolume, originalVolume: c.originalVolume } : null;
  });
}
