/**
 * Phase C-3: turn a song off (or back on). Owner only.
 *
 *   npm run songs:status -- <songId> disabled
 *   npm run songs:status -- <songId> active
 *
 * A disabled song disappears from the picker and stops playing everywhere at
 * once: posts and statuses that used it play their original sound. Use it the
 * moment a licence ends or is questioned. Lists every song when run with no
 * arguments.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const [songId, status] = process.argv.slice(2);
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { Song } = await import("@/models/Song");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase();

  if (!songId) {
    const songs = await Song.find({}).select("title artist status useCount licence.type licence.source").sort({ titleLower: 1 }).lean();
    for (const s of songs) console.log(`${s._id}  ${s.status.padEnd(8)}  ${s.useCount} uses  "${s.title}" by ${s.artist}  (${s.licence.type}, ${s.licence.source})`);
    if (songs.length === 0) console.log("The song library is empty.");
  } else if (status !== "active" && status !== "disabled") {
    console.error("Usage: npm run songs:status -- <songId> active|disabled");
    process.exitCode = 1;
  } else if (!mongoose.isValidObjectId(songId)) {
    console.error(`${songId} isn't a song id. Run "npm run songs:status" to list them.`);
    process.exitCode = 1;
  } else {
    const updated = await Song.findByIdAndUpdate(songId, { $set: { status } }, { new: true }).lean();
    if (!updated) {
      console.error(`No song with id ${songId}.`);
      process.exitCode = 1;
    } else console.log(`"${updated.title}" by ${updated.artist} is now ${updated.status}.`);
  }
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
