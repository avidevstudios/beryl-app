/**
 * Phase C-3: add licensed songs to Beryl's song library. Owner only.
 *
 *   npm run songs:import -- <folder> [--dry-run]
 *
 * <folder> holds the audio files, the cover images and songs.json (the
 * manifest). Every song needs complete licence details or it is rejected.
 * See docs/SONGS.md. Uses the database and Cloudinary from .env.local.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const folder = args.find((a) => !a.startsWith("--"));
  if (!folder) {
    console.error("Usage: npm run songs:import -- <folder> [--dry-run]");
    process.exit(1);
  }

  const { v2: cloudinary } = await import("cloudinary");
  const { getCloudinaryCredentials } = await import("@/server/services/media/cloudinary");
  const { importSongs } = await import("@/server/services/song-import.service");
  const mongoose = (await import("mongoose")).default;

  if (!dryRun && !getCloudinaryCredentials()) {
    console.error("Cloudinary isn't configured in .env.local, so songs can't be uploaded.");
    process.exit(1);
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(folder, "songs.json"), "utf8"));
  } catch (err) {
    console.error(`Couldn't read ${join(folder, "songs.json")}: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }

  const report = await importSongs({
    folder,
    manifest,
    dryRun,
    log: (line) => console.log(line),
    uploader: {
      async upload(filePath, kind) {
        const result = await cloudinary.uploader.upload(filePath, {
          resource_type: kind === "audio" ? "video" : "image",
          folder: kind === "audio" ? "beryl/songs/audio" : "beryl/songs/covers",
          unique_filename: true,
          use_filename: false,
          overwrite: false,
        });
        return { url: result.secure_url, publicId: result.public_id, durationSeconds: typeof result.duration === "number" ? result.duration : undefined };
      },
      async remove(publicId, kind) {
        await cloudinary.uploader.destroy(publicId, { resource_type: kind === "audio" ? "video" : "image", invalidate: true });
      },
    },
  });

  await mongoose.disconnect();
  process.exit(report.rejected.length > 0 ? 2 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
