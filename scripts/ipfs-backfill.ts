/**
 * Phase W-2: stores posts on IPFS that aren't there yet (posted before
 * W-2, or whose pin failed). Paid posts are skipped (theirs are encrypted).
 *
 *   npm run ipfs:backfill            (up to 50 posts of each kind)
 *   npm run ipfs:backfill -- 200
 *
 * Needs PINATA_JWT. Prints counts only.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const limit = Math.min(Math.max(Number(process.argv[2] ?? 50) || 50, 1), 1000);
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { ChannelVideo } = await import("@/models/ChannelVideo");
  const { CommunityPost } = await import("@/models/Community");
  const { pinPost } = await import("@/server/services/ipfs/ipfs.service");
  const { ipfsPinner } = await import("@/server/services/ipfs/pinner");
  const mongoose = (await import("mongoose")).default;
  if (!ipfsPinner()) {
    console.log("PINATA_JWT isn't set. Nothing to do.");
    return;
  }
  await connectToDatabase();
  const waiting = { $or: [{ ipfs: null }, { ipfs: { $exists: false } }, { "ipfs.status": { $in: ["pending", "failed"] } }], paidPostId: null };
  const counts = { channel: { pinned: 0, failed: 0 }, community: { pinned: 0, failed: 0 } };
  for (const v of await ChannelVideo.find(waiting).select("_id").limit(limit).lean()) {
    const r = await pinPost("channel_post", v._id);
    counts.channel[r?.status === "pinned" ? "pinned" : "failed"]++;
  }
  for (const p of await CommunityPost.find({ ...waiting, kind: "post", deletedAt: { $exists: false } }).select("_id").limit(limit).lean()) {
    const r = await pinPost("community_post", p._id);
    counts.community[r?.status === "pinned" ? "pinned" : "failed"]++;
  }
  console.log(JSON.stringify(counts));
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
