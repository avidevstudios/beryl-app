import { z } from "zod";
import { SONG_LICENCE_TYPES, type SongLicenceType } from "@/lib/song-config";
import { importSongs, type ImportReport, type SongManifestEntry, type SongUploader } from "@/server/services/song-import.service";

/**
 * Phase UI: `npm run songs:seed -- <folder>`, the short way to add songs
 * (docs/SONGS.md). The folder holds the audio, optional covers and a
 * seed.json with, per song: title, artist, audio, optional cover, and the
 * licence as a name and a link. A song without both is refused before
 * anything is uploaded. Accepted songs go through the same import as
 * `npm run songs:import` (same file checks, same duplicate check, same
 * licence record), so the two ways never disagree.
 */

const text = (what: string, min = 1) => z.string({ required_error: `${what} is missing` }).trim().min(min, `${what} is missing`);

export const songSeedEntrySchema = z.object({
  title: text("title").pipe(z.string().max(120)),
  artist: text("artist").pipe(z.string().max(120)),
  /** The licence's name, e.g. "Original, owned by Avidevstudios", "CC BY 4.0", or the library's licence title. */
  licenceName: text("licenceName (the licence's name)", 2),
  /** Where the licence can be read: its web page, or the contract or invoice reference. */
  licenceLink: text("licenceLink (where the licence can be read)", 2),
  /** File names inside the folder. */
  audio: text("audio"),
  cover: z.string().trim().min(1).optional(),
  /** Optional: worked out from licenceName when left out (see licenceTypeFor). */
  licenceType: z.enum(SONG_LICENCE_TYPES).optional(),
  /** Optional: who granted the rights. Defaults to the owner named in "owned by …", else the artist. */
  grantedBy: z.string().trim().min(2).optional(),
  /** Optional: the licence date, like 2026-12-09. Defaults to the day of the seed. */
  grantedAt: z
    .string()
    .trim()
    .refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)), "grantedAt must be a date like 2026-12-09")
    .optional(),
  /** Optional: limits or the attribution a licence asks for. Defaults to "none". */
  limits: z.string().trim().min(1).optional(),
});
export type SongSeedEntry = z.infer<typeof songSeedEntrySchema>;

/** The licence type a licence name points to, when seed.json doesn't say. */
export function licenceTypeFor(licenceName: string): SongLicenceType {
  const n = licenceName.toLowerCase();
  if (/\bpublic domain\b|\bcc0\b/.test(n)) return "public_domain";
  if (/creative commons|\bcc[- ]by\b/.test(n)) return "creative_commons";
  if (/\bcommissioned\b/.test(n)) return "commissioned";
  if (/^original\b|\bowned by\b/.test(n)) return "owned";
  return "licensed";
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** One seed.json entry as an import manifest entry (docs/SONGS.md, "Licence fields"). */
export function toManifestEntry(entry: SongSeedEntry, now: string = today()): SongManifestEntry {
  const owner = /owned by\s+(.+)$/i.exec(entry.licenceName)?.[1]?.trim();
  return {
    title: entry.title,
    artist: entry.artist,
    audio: entry.audio,
    ...(entry.cover ? { cover: entry.cover } : {}),
    licence: {
      type: entry.licenceType ?? licenceTypeFor(entry.licenceName),
      source: entry.licenceName,
      reference: entry.licenceLink,
      grantedBy: entry.grantedBy ?? owner ?? entry.artist,
      grantedAt: entry.grantedAt ?? now,
      limits: entry.limits ?? "none",
    },
  };
}

/** Checks every entry: the ones with a full licence become a manifest, the rest are refused with the reason. */
export function prepareSeed(seed: unknown, now?: string): { manifest: { songs: SongManifestEntry[] }; refused: { index: number; title: string; reason: string }[] } {
  const list = (seed as { songs?: unknown })?.songs;
  if (!Array.isArray(list)) return { manifest: { songs: [] }, refused: [{ index: -1, title: "(seed.json)", reason: 'it needs a "songs" list' }] };
  const songs: SongManifestEntry[] = [];
  const refused: { index: number; title: string; reason: string }[] = [];
  list.forEach((raw, index) => {
    const title = typeof (raw as { title?: unknown })?.title === "string" ? String((raw as { title: string }).title) : `entry ${index + 1}`;
    const parsed = songSeedEntrySchema.safeParse(raw);
    if (!parsed.success) refused.push({ index, title, reason: parsed.error.errors.map((e) => e.message).join("; ") });
    else songs.push(toManifestEntry(parsed.data, now));
  });
  return { manifest: { songs }, refused };
}

/** Refuses what has no licence, then imports the rest (dry run: checks only, uploads nothing). */
export async function seedSongs(options: {
  folder: string;
  seed: unknown;
  uploader: SongUploader;
  dryRun?: boolean;
  log?: (line: string) => void;
}): Promise<ImportReport> {
  const log = options.log ?? (() => {});
  const { manifest, refused } = prepareSeed(options.seed);
  for (const r of refused) log(`REFUSED "${r.title}": ${r.reason}`);
  const report: ImportReport =
    manifest.songs.length > 0
      ? await importSongs({ folder: options.folder, manifest, uploader: options.uploader, dryRun: options.dryRun, log })
      : { imported: [], rejected: [], skipped: [] };
  report.rejected.unshift(...refused);
  if (manifest.songs.length === 0) log(`Done: 0 imported, 0 skipped, ${refused.length} refused.`);
  return report;
}
