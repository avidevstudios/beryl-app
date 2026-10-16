// Phase C-3: songs on Channels posts and statuses. Shared by the server and the client. No server-only imports.

/** A post or status plays a clip of the song: 15 to 60 seconds. */
export const SONG_CLIP_MIN_SECONDS = 15;
export const SONG_CLIP_MAX_SECONDS = 60;
export const SONG_CLIP_DEFAULT_SECONDS = 30;
/** Songs shorter than the shortest clip can't be imported. */
export const SONG_MIN_DURATION_SECONDS = SONG_CLIP_MIN_SECONDS;
/** The picker's preview plays this much of a song. */
export const SONG_PREVIEW_SECONDS = 15;
/** A photo status with a song stays on screen this long (photos without a song: 5 seconds). */
export const STATUS_PHOTO_WITH_SONG_SECONDS = 15;

/** How a song came to be in the library. Every song needs one, plus the proof (docs/SONGS.md). */
export const SONG_LICENCE_TYPES = [
  "owned", // the owner made it or bought the full rights
  "licensed", // a licence or agreement from the rights holder
  "commissioned", // made for Beryl under a contract that grants the rights
  "creative_commons", // a CC licence that allows this use (attribution goes in "limits")
  "public_domain", // no rights left (recording and composition both)
] as const;
export type SongLicenceType = (typeof SONG_LICENCE_TYPES)[number];

/** What a post or status stores about its song: which one, which part, how loud. */
export interface SongChoice {
  songId: string;
  /** Where the clip starts in the song, in seconds. */
  startSeconds: number;
  /** How long the clip is (15 to 60 s); it loops. */
  clipSeconds: number;
  /** 0 to 1. */
  songVolume: number;
  /** 0 to 1; 0 means the original sound is muted. Ignored for photos. */
  originalVolume: number;
}

/** A song choice is valid for a song of this length. */
export function isValidClip(choice: Pick<SongChoice, "startSeconds" | "clipSeconds">, durationSeconds: number): boolean {
  const { startSeconds, clipSeconds } = choice;
  return (
    Number.isFinite(startSeconds) &&
    Number.isFinite(clipSeconds) &&
    startSeconds >= 0 &&
    clipSeconds >= SONG_CLIP_MIN_SECONDS &&
    clipSeconds <= SONG_CLIP_MAX_SECONDS &&
    startSeconds + clipSeconds <= durationSeconds + 0.5
  );
}

/** Where the song should be for a point in the video: it follows the video, and restarts its clip when the video loops. */
export function songPositionFor(mediaSeconds: number, choice: Pick<SongChoice, "startSeconds" | "clipSeconds">): number {
  const within = ((mediaSeconds % choice.clipSeconds) + choice.clipSeconds) % choice.clipSeconds;
  return choice.startSeconds + within;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
