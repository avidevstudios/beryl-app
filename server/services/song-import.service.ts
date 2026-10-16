import { existsSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { z } from "zod";
import { connectToDatabase } from "@/lib/mongodb";
import { Song } from "@/models/Song";
import { SONG_LICENCE_TYPES, SONG_MIN_DURATION_SECONDS } from "@/lib/song-config";

/**
 * Phase C-3: adds songs to the library from a folder and a manifest
 * (docs/SONGS.md). Run by the owner only, through scripts/import-songs.ts.
 * Any entry without complete licence details is rejected, and so is
 * anything else wrong with it; every decision is logged.
 */

const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".aac", ".wav", ".ogg"];
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const required = (what: string) => z.string({ required_error: `licence.${what} is missing` }).trim().min(2, `licence.${what} is missing`);

export const songManifestEntrySchema = z.object({
  title: z.string({ required_error: "title is missing" }).trim().min(1, "title is missing").max(120),
  artist: z.string({ required_error: "artist is missing" }).trim().min(1, "artist is missing").max(120),
  /** File name inside the folder. */
  audio: z.string({ required_error: "audio is missing" }).trim().min(1, "audio is missing"),
  cover: z.string().trim().min(1).optional(),
  licence: z.object(
    {
      type: z.enum(SONG_LICENCE_TYPES, { errorMap: () => ({ message: `licence.type must be one of: ${SONG_LICENCE_TYPES.join(", ")}` }) }),
      source: required("source"),
      reference: required("reference"),
      grantedBy: required("grantedBy"),
      grantedAt: z
        .string({ required_error: "licence.grantedAt is missing" })
        .trim()
        .refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)), "licence.grantedAt must be a date like 2026-10-01"),
      limits: z.string({ required_error: 'licence.limits is missing (write "none" if there are none)' }).trim().min(1, 'licence.limits is missing (write "none" if there are none)'),
    },
    { required_error: "licence is missing" }
  ),
});
export type SongManifestEntry = z.infer<typeof songManifestEntrySchema>;

export interface SongUploader {
  /** Uploads one file and returns its delivery URL, Cloudinary id and (audio) duration. */
  upload(filePath: string, kind: "audio" | "image"): Promise<{ url: string; publicId: string; durationSeconds?: number }>;
  /** Removes an uploaded file again (an entry failed after its upload). */
  remove(publicId: string, kind: "audio" | "image"): Promise<void>;
}

export interface ImportReport {
  imported: { title: string; artist: string; songId: string | null; durationSeconds: number | null }[];
  rejected: { index: number; title: string; reason: string }[];
  skipped: { index: number; title: string; reason: string }[];
}

/** A path from the manifest, kept inside the folder (no "../" escapes). */
function fileIn(folder: string, name: string): string | null {
  const root = resolve(folder);
  const path = resolve(join(root, name));
  return path.startsWith(root + sep) ? path : null;
}

function checkFile(folder: string, name: string, extensions: string[], maxBytes: number): { path: string } | { error: string } {
  const path = fileIn(folder, name);
  if (!path) return { error: `${name} is outside the import folder` };
  if (!existsSync(path)) return { error: `${name} wasn't found in the folder` };
  if (!extensions.includes(extname(path).toLowerCase())) return { error: `${name} isn't one of ${extensions.join(", ")}` };
  if (statSync(path).size > maxBytes) return { error: `${name} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB` };
  return { path };
}

export async function importSongs(options: {
  folder: string;
  manifest: unknown;
  uploader: SongUploader;
  dryRun?: boolean;
  log?: (line: string) => void;
}): Promise<ImportReport> {
  const log = options.log ?? (() => {});
  const report: ImportReport = { imported: [], rejected: [], skipped: [] };
  const list = (options.manifest as { songs?: unknown })?.songs;
  if (!Array.isArray(list)) {
    log('REJECTED the manifest: it needs a "songs" list (see docs/SONGS.md).');
    report.rejected.push({ index: -1, title: "(manifest)", reason: 'no "songs" list' });
    return report;
  }
  await connectToDatabase();

  for (const [index, raw] of list.entries()) {
    const label = typeof (raw as { title?: unknown })?.title === "string" ? String((raw as { title: string }).title) : `entry ${index + 1}`;
    const parsed = songManifestEntrySchema.safeParse(raw);
    if (!parsed.success) {
      const reason = parsed.error.errors.map((e) => e.message).join("; ");
      report.rejected.push({ index, title: label, reason });
      log(`REJECTED "${label}": ${reason}`);
      continue;
    }
    const entry = parsed.data;
    const audio = checkFile(options.folder, entry.audio, AUDIO_EXTENSIONS, MAX_AUDIO_BYTES);
    const cover = entry.cover ? checkFile(options.folder, entry.cover, IMAGE_EXTENSIONS, MAX_IMAGE_BYTES) : null;
    const fileError = "error" in audio ? audio.error : cover && "error" in cover ? cover.error : null;
    if (fileError) {
      report.rejected.push({ index, title: entry.title, reason: fileError });
      log(`REJECTED "${entry.title}": ${fileError}`);
      continue;
    }
    if (await Song.exists({ titleLower: entry.title.toLowerCase(), artistLower: entry.artist.toLowerCase() })) {
      report.skipped.push({ index, title: entry.title, reason: "already in the library" });
      log(`SKIPPED "${entry.title}" by ${entry.artist}: already in the library`);
      continue;
    }
    if (options.dryRun) {
      report.imported.push({ title: entry.title, artist: entry.artist, songId: null, durationSeconds: null });
      log(`OK (dry run) "${entry.title}" by ${entry.artist}, ${entry.licence.type} from ${entry.licence.source}`);
      continue;
    }

    const uploaded: { publicId: string; kind: "audio" | "image" }[] = [];
    try {
      const audioFile = await options.uploader.upload((audio as { path: string }).path, "audio");
      uploaded.push({ publicId: audioFile.publicId, kind: "audio" });
      const duration = audioFile.durationSeconds ?? 0;
      if (duration < SONG_MIN_DURATION_SECONDS) throw new Error(`the audio is ${Math.round(duration)} s long; songs need at least ${SONG_MIN_DURATION_SECONDS} s`);
      const coverFile = cover && "path" in cover ? await options.uploader.upload(cover.path, "image") : null;
      if (coverFile) uploaded.push({ publicId: coverFile.publicId, kind: "image" });
      const song = await Song.create({
        title: entry.title,
        artist: entry.artist,
        titleLower: entry.title.toLowerCase(),
        artistLower: entry.artist.toLowerCase(),
        audio: { url: audioFile.url, publicId: audioFile.publicId },
        ...(coverFile ? { cover: { url: coverFile.url, publicId: coverFile.publicId } } : {}),
        durationSeconds: Math.round(duration * 10) / 10,
        licence: { ...entry.licence, grantedAt: new Date(entry.licence.grantedAt) },
        status: "active",
      });
      report.imported.push({ title: entry.title, artist: entry.artist, songId: song._id.toString(), durationSeconds: song.durationSeconds });
      log(`IMPORTED "${entry.title}" by ${entry.artist} (${song._id}), ${Math.round(song.durationSeconds)} s, ${entry.licence.type} from ${entry.licence.source}, ref ${entry.licence.reference}`);
    } catch (err) {
      for (const file of uploaded) await options.uploader.remove(file.publicId, file.kind).catch(() => {});
      const reason = err instanceof Error ? err.message : String(err);
      report.rejected.push({ index, title: entry.title, reason });
      log(`REJECTED "${entry.title}": ${reason}`);
    }
  }
  log(`Done: ${report.imported.length} imported, ${report.skipped.length} skipped, ${report.rejected.length} rejected.`);
  return report;
}
