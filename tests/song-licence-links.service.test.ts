import { describe, it, expect, beforeAll } from "vitest";
import { Song } from "@/models/Song";
import { fixSongLicenceLinks } from "@/server/services/song-licence-links.service";

const OLD = "https://github.com/aviwebstudios-stack/beryl-app/blob/main/docs/licenses/beryl-original-loops.md";
const NEW = "https://github.com/avidevstudios/beryl-app/blob/main/docs/licenses/beryl-original-loops.md";

beforeAll(async () => {
  await Song.createIndexes();
});

async function makeSong(title: string, reference: string, source = "Original, owned by Avidevstudios") {
  return Song.create({
    title,
    artist: "Avidevstudios",
    titleLower: title.toLowerCase(),
    artistLower: "avidevstudios",
    audio: { url: `https://res.cloudinary.com/demo/video/upload/${title}.wav`, publicId: `beryl/songs/audio/${title}` },
    durationSeconds: 30,
    licence: { type: "owned", source, reference, grantedBy: "Avidevstudios", grantedAt: new Date("2026-12-09"), limits: "none" },
  });
}

describe("songs:fix-links", () => {
  it("dry run lists old and new links and writes nothing", async () => {
    const a = await makeSong("Dry Lagoon", OLD);
    const changes = await fixSongLicenceLinks({ dryRun: true });
    expect(changes).toContainEqual(expect.objectContaining({ id: String(a._id), title: "Dry Lagoon", oldLink: OLD, newLink: NEW }));
    expect((await Song.findById(a._id).lean())!.licence.reference).toBe(OLD);
    await Song.deleteMany({});
  });

  it("changes only the licence link of songs on the old account, and only once", async () => {
    const old1 = await makeSong("Harmattan Morning", OLD);
    const old2 = await makeSong("Still Water", OLD);
    const other = await makeSong("Bought Song", "Invoice 42, oldlabel account", "CC BY 4.0");
    const done = await makeSong("Night Market", NEW);
    const before = await Song.find({}).lean();

    const changes = await fixSongLicenceLinks();
    expect(changes.map((c) => c.title).sort()).toEqual(["Harmattan Morning", "Still Water"]);

    const after = await Song.find({}).lean();
    for (const b of before) {
      const a = after.find((x) => String(x._id) === String(b._id))!;
      const changed = [String(old1._id), String(old2._id)].includes(String(b._id));
      expect(a.licence.reference).toBe(changed ? NEW : b.licence.reference);
      // Nothing else moves, not even updatedAt.
      expect({ ...a, licence: { ...a.licence, reference: "" } }).toEqual({ ...b, licence: { ...b.licence, reference: "" } });
    }
    expect((await Song.findById(other._id).lean())!.licence.reference).toBe("Invoice 42, oldlabel account");
    expect((await Song.findById(done._id).lean())!.licence.reference).toBe(NEW);

    // Safe to run twice.
    expect(await fixSongLicenceLinks()).toEqual([]);
    expect(await fixSongLicenceLinks({ dryRun: true })).toEqual([]);
    await Song.deleteMany({});
  });
});
