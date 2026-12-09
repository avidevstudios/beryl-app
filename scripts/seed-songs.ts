/**
 * Phase UI: add songs from a folder with a short seed.json. Owner only.
 *
 *   npm run songs:seed -- <folder> [--dry-run]
 *
 * seed.json: { "songs": [ { "title", "artist", "licenceName", "licenceLink",
 * "audio", "cover"? } ] }. A song without its licence name and link is
 * refused and nothing of it is uploaded. See docs/SONGS.md. Uses the
 * database and Cloudinary from .env.local.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import { cloudinarySongUploader } from "./song-uploader";

loadEnvConfig(process.cwd());

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const folder = args.find((a) => !a.startsWith("--"));
  if (!folder) {
    console.error("Usage: npm run songs:seed -- <folder> [--dry-run]");
    process.exit(1);
  }

  const { getCloudinaryCredentials } = await import("@/server/services/media/cloudinary");
  const { seedSongs } = await import("@/server/services/song-seed.service");
  const mongoose = (await import("mongoose")).default;

  if (!dryRun && !getCloudinaryCredentials()) {
    console.error("Cloudinary isn't configured in .env.local, so songs can't be uploaded.");
    process.exit(1);
  }

  let seed: unknown;
  try {
    seed = JSON.parse(readFileSync(join(folder, "seed.json"), "utf8"));
  } catch (err) {
    console.error(`Couldn't read ${join(folder, "seed.json")}: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }

  const report = await seedSongs({ folder, seed, dryRun, uploader: await cloudinarySongUploader(), log: (line) => console.log(line) });
  await mongoose.disconnect();
  process.exit(report.rejected.length > 0 ? 2 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
