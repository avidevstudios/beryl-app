import { describe, it, expect, vi, beforeAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Song } from "@/models/Song";
import { licenceTypeFor, prepareSeed, seedSongs, toManifestEntry } from "@/server/services/song-seed.service";
import type { SongUploader } from "@/server/services/song-import.service";

beforeAll(async () => {
  await Song.createIndexes();
});

const original = {
  title: "Lagoon Drift",
  artist: "Avidevstudios",
  licenceName: "Original, owned by Avidevstudios",
  licenceLink: "https://github.com/avidevstudios/beryl-app/blob/main/docs/licenses/beryl-original-loops.md",
  audio: "lagoon-drift.wav",
  cover: "lagoon-drift.png",
};

describe("songs:seed rules", () => {
  it("refuses a song without its licence name or link", () => {
    const { manifest, refused } = prepareSeed({
      songs: [
        original,
        { ...original, title: "No licence name", licenceName: "" },
        { ...original, title: "No licence link", licenceLink: "   " },
        { title: "Nothing", artist: "X", audio: "x.wav" },
      ],
    });
    expect(manifest.songs.map((s) => s.title)).toEqual(["Lagoon Drift"]);
    expect(refused.map((r) => [r.title, r.reason])).toEqual([
      ["No licence name", expect.stringContaining("licenceName")],
      ["No licence link", expect.stringContaining("licenceLink")],
      ["Nothing", expect.stringMatching(/licenceName.*licenceLink|licenceLink.*licenceName/)],
    ]);
  });

  it("refuses a seed.json without a songs list", () => {
    expect(prepareSeed({ tracks: [] }).refused).toEqual([{ index: -1, title: "(seed.json)", reason: 'it needs a "songs" list' }]);
  });

  it("turns the licence name and link into the full licence record", () => {
    expect(toManifestEntry(original, "2026-12-09")).toEqual({
      title: "Lagoon Drift",
      artist: "Avidevstudios",
      audio: "lagoon-drift.wav",
      cover: "lagoon-drift.png",
      licence: {
        type: "owned",
        source: "Original, owned by Avidevstudios",
        reference: original.licenceLink,
        grantedBy: "Avidevstudios",
        grantedAt: "2026-12-09",
        limits: "none",
      },
    });
  });

  it("works out the licence type from its name, unless seed.json says", () => {
    expect(licenceTypeFor("Original, owned by Avidevstudios")).toBe("owned");
    expect(licenceTypeFor("CC BY 4.0")).toBe("creative_commons");
    expect(licenceTypeFor("Creative Commons Attribution 4.0")).toBe("creative_commons");
    expect(licenceTypeFor("Public domain (CC0)")).toBe("public_domain");
    expect(licenceTypeFor("Commissioned, agreement BRL-14")).toBe("commissioned");
    expect(licenceTypeFor("Pixabay Content License")).toBe("licensed");
    expect(toManifestEntry({ ...original, licenceType: "licensed", grantedBy: "Studio X", limits: "Credit: Studio X" }, "2026-12-09").licence).toMatchObject({
      type: "licensed",
      grantedBy: "Studio X",
      limits: "Credit: Studio X",
    });
  });

  it("uploads only the songs with a licence, and records it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "beryl-seed-"));
    writeFileSync(join(dir, "lagoon-drift.wav"), Buffer.alloc(2048));
    writeFileSync(join(dir, "lagoon-drift.png"), Buffer.alloc(512));
    writeFileSync(join(dir, "other.wav"), Buffer.alloc(2048));
    const uploader: SongUploader = {
      upload: vi.fn(async (path: string, kind: "audio" | "image") => ({
        url: `https://res.cloudinary.com/test/${kind}/${path.split(/[\\/]/).pop()}`,
        publicId: `beryl/songs/${kind}/${path.split(/[\\/]/).pop()}`,
        durationSeconds: kind === "audio" ? 30 : undefined,
      })),
      remove: vi.fn(async () => {}),
    };
    const lines: string[] = [];
    const report = await seedSongs({
      folder: dir,
      uploader,
      log: (l) => lines.push(l),
      seed: { songs: [original, { title: "Unlicensed", artist: "X", audio: "other.wav", licenceName: "", licenceLink: "" }] },
    });
    rmSync(dir, { recursive: true, force: true });

    expect(report.imported.map((s) => s.title)).toEqual(["Lagoon Drift"]);
    expect(report.rejected.map((r) => r.title)).toEqual(["Unlicensed"]);
    expect(lines.some((l) => l.startsWith('REFUSED "Unlicensed"'))).toBe(true);
    // The refused song is never uploaded.
    expect(vi.mocked(uploader.upload).mock.calls.map((c) => c[0]).some((p) => p.endsWith("other.wav"))).toBe(false);
    const saved = await Song.findOne({ titleLower: "lagoon drift" }).lean();
    expect(saved?.licence).toMatchObject({ type: "owned", source: "Original, owned by Avidevstudios", reference: original.licenceLink, grantedBy: "Avidevstudios", limits: "none" });
    expect(saved?.status).toBe("active");

    // Seeding again skips it: no duplicates.
    const dir2 = mkdtempSync(join(tmpdir(), "beryl-seed-"));
    writeFileSync(join(dir2, "lagoon-drift.wav"), Buffer.alloc(2048));
    writeFileSync(join(dir2, "lagoon-drift.png"), Buffer.alloc(512));
    const again = await seedSongs({ folder: dir2, uploader, seed: { songs: [original] } });
    rmSync(dir2, { recursive: true, force: true });
    expect(again.skipped.map((s) => s.title)).toEqual(["Lagoon Drift"]);
    expect(await Song.countDocuments({ titleLower: "lagoon drift" })).toBe(1);
  });
});

describe("the original loops", () => {
  it("are made in code: stereo WAVs and PNG covers", async () => {
    const { toWav, cover } = await import("../scripts/make-original-loops");
    const png = cover(172, 1);
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(512);
    expect(typeof toWav).toBe("function");
  });
});
