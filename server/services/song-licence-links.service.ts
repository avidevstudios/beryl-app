import { Song } from "@/models/Song";

/**
 * Phase UI follow-up: the GitHub account moved from "aviwebstudios-stack" to
 * "avidevstudios", so songs seeded before the move still point their licence
 * link (licence.reference) at the old account. This rewrites only that field,
 * only on songs that still hold the old name, and leaves updatedAt alone.
 * Running it again finds nothing to change.
 */
export const OLD_GITHUB_ACCOUNT = "aviwebstudios-stack";
export const NEW_GITHUB_ACCOUNT = "avidevstudios";

export interface SongLinkChange {
  id: string;
  title: string;
  artist: string;
  oldLink: string;
  newLink: string;
}

export async function fixSongLicenceLinks(options: { dryRun?: boolean } = {}): Promise<SongLinkChange[]> {
  const songs = await Song.find({ "licence.reference": { $regex: OLD_GITHUB_ACCOUNT } })
    .select("title artist licence.reference")
    .sort({ titleLower: 1 })
    .lean();

  const changes: SongLinkChange[] = songs.map((s) => ({
    id: String(s._id),
    title: s.title,
    artist: s.artist,
    oldLink: s.licence.reference,
    newLink: s.licence.reference.split(OLD_GITHUB_ACCOUNT).join(NEW_GITHUB_ACCOUNT),
  }));
  if (options.dryRun) return changes;

  for (const c of changes) {
    // Matching on the old link too means a song changed in between is left alone.
    await Song.updateOne(
      { _id: c.id, "licence.reference": c.oldLink },
      { $set: { "licence.reference": c.newLink } },
      { timestamps: false }
    );
  }
  return changes;
}
