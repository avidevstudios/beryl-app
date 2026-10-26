import { connectToDatabase } from "@/lib/mongodb";
import { Song } from "@/models/Song";
import { audit, adminFail, need, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { escapeRegex } from "@/server/admin/views";

/**
 * Phase A-1: the song library with each song's licence record. Songs are
 * still only added by `npm run songs:import`; the console turns them on or
 * off (a disabled song stops playing everywhere, docs/SONGS.md).
 */
export interface AdminSongRow {
  songId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  status: "active" | "disabled";
  useCount: number;
  licence: { type: string; source: string; reference: string; grantedBy: string; grantedAt: string; limits: string };
  createdAt: string;
}

export async function listSongs(actor: AdminActor, input: { q?: string; status?: string }): Promise<{ ok: true; items: AdminSongRow[] } | AdminFailure> {
  const denied = await need(actor, "songs.manage", "view_songs");
  if (denied) return denied;
  await connectToDatabase();
  const filter: Record<string, unknown> = {};
  if (input.status === "active" || input.status === "disabled") filter.status = input.status;
  const q = input.q?.trim().toLowerCase().slice(0, 80);
  if (q) filter.$or = [{ titleLower: { $regex: escapeRegex(q) } }, { artistLower: { $regex: escapeRegex(q) } }];
  const rows = await Song.find(filter).sort({ titleLower: 1 }).limit(500).lean();
  return {
    ok: true,
    items: rows.map((s) => ({
      songId: s._id.toString(),
      title: s.title,
      artist: s.artist,
      durationSeconds: s.durationSeconds,
      status: s.status,
      useCount: s.useCount,
      licence: { type: s.licence.type, source: s.licence.source, reference: s.licence.reference, grantedBy: s.licence.grantedBy, grantedAt: s.licence.grantedAt.toISOString(), limits: s.licence.limits },
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

export async function setSongStatus(actor: AdminActor, songId: string, input: { status: unknown; reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "songs.manage", "set_song_status", { type: "song", id: songId });
  if (denied) return denied;
  if (input.status !== "active" && input.status !== "disabled") return adminFail("bad_input", "Pick on or off.");
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(songId)) return adminFail("not_found", "That song doesn't exist.");
  await connectToDatabase();
  const res = await Song.updateOne({ _id: songId, status: { $ne: input.status } }, { $set: { status: input.status } });
  if (res.matchedCount === 0) {
    if (!(await Song.exists({ _id: songId }))) return adminFail("not_found", "That song doesn't exist.");
    return adminFail("conflict", input.status === "active" ? "That song is already on." : "That song is already off.");
  }
  await audit(actor, { action: input.status === "active" ? "enable_song" : "disable_song", targetType: "song", targetId: songId, reason });
  return { ok: true };
}
