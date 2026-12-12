/**
 * Points the licence link of songs already in the database at the new GitHub
 * account ("aviwebstudios-stack" becomes "avidevstudios"). Owner only.
 *
 *   npm run songs:fix-links -- [--dry-run]
 *
 * Changes only licence.reference, only where it still holds the old account
 * name, so running it twice is harmless. --dry-run lists what would change
 * and writes nothing. Reads MONGODB_URI from the environment (or .env.local).
 * Works with a DNS preload, e.g. NODE_OPTIONS="--require ./.songs/dns-fix.cjs".
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const dryRun = process.argv.slice(2).includes("--dry-run");
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { fixSongLicenceLinks } = await import("@/server/services/song-licence-links.service");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase();

  const changes = await fixSongLicenceLinks({ dryRun });
  for (const c of changes) {
    console.log(`${dryRun ? "Would change" : "Changed"} "${c.title}" by ${c.artist}`);
    console.log(`  old: ${c.oldLink}`);
    console.log(`  new: ${c.newLink}`);
  }
  if (changes.length === 0) console.log("No song still links to the old GitHub account. Nothing to do.");
  else console.log(dryRun ? `Dry run: ${changes.length} song(s) would change. Nothing was written.` : `Done: ${changes.length} song(s) changed.`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
