/**
 * Phase DEMO: setting up the demo pool, from the owner's machine
 * (docs/demo.md). Test networks only. Every command is safe to run again.
 *
 *   npm run demo:pool -- init [visitors=20]   pool records and the demo cast; prints the bank wallet
 *   npm run demo:pool -- status               every slot: balances, name, ready, lent to
 *   npm run demo:pool -- fund                 tops every slot up from the bank wallet
 *   npm run demo:pool -- names                each visitor wallet claims demo-<n>.korra on devnet
 *   npm run demo:pool -- paid-post            Tolu's paid post on devnet, with tips from Kemi and Ada
 *   npm run demo:pool -- ready                lends out the visitor wallets that have a name and coins
 *   npm run demo:pool -- words <slot>         a slot's 12 words, to open it in MetaMask or Phantom
 *   npm run demo:pool -- cleanup              deletes expired demo accounts now (the daily job does this too)
 *
 * Needs MONGODB_URI and DEMO_WALLET_SEED (.env.local), plus the RPC
 * settings for fund, names and paid-post, and Cloudinary, Pinata and
 * IPFS_CONTENT_KEY for paid-post. The words are the only thing it prints
 * that can move coins, and only when asked for one slot.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const [command, arg] = process.argv.slice(2);
  const mongoose = (await import("mongoose")).default;
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { demoSeed } = await import("@/server/demo/keys");
  if (!demoSeed()) throw new Error("Set DEMO_WALLET_SEED in .env.local first: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
  await connectToDatabase();
  const log = (line: string) => console.log(line);
  const setup = await import("@/server/demo/pool-setup.service");
  try {
    if (command === "init") {
      await setup.initPool(arg ? Number(arg) : 20, log);
      log("Next: send test coins to the bank wallet above (Sepolia ETH, Circle's Sepolia USDC, devnet SOL), then run fund.");
    } else if (command === "status") {
      const { DemoSlot } = await import("@/models/demo/DemoSlot");
      const { poolStatus } = await import("@/server/demo/pool.service");
      for (const slot of await DemoSlot.find().sort({ index: 1 }).lean()) {
        const b = await setup.balancesOf(slot);
        log(`${String(slot.index).padStart(4)} ${slot.kind.padEnd(7)} ${slot.addresses.evm} ${slot.addresses.sol}  ETH ${b.ETH ?? "?"} USDC ${b.USDC ?? "?"} SOL ${b.SOL ?? "?"}  ${slot.name ? `${slot.name}.korra` : "no name"}  ${slot.ready ? "ready" : "not ready"}${slot.leasedTo ? `  lent to ${slot.leasedTo}` : ""}`);
      }
      log(JSON.stringify(await poolStatus()));
    } else if (command === "fund") {
      await setup.fundPool(log);
    } else if (command === "names") {
      await setup.claimSlotNames(log);
    } else if (command === "paid-post") {
      await setup.setupPaidPost(log);
    } else if (command === "ready") {
      log(`${await setup.markReady(log)} visitor wallet(s) ready.`);
    } else if (command === "words") {
      const { slotWords } = await import("@/server/demo/keys");
      if (!arg || !/^\d+$/.test(arg)) throw new Error("Usage: npm run demo:pool -- words <slot>");
      log(slotWords(Number(arg)));
    } else if (command === "cleanup") {
      const { deleteExpiredDemoAccounts } = await import("@/server/demo/cleanup.service");
      log(`${await deleteExpiredDemoAccounts()} expired demo account(s) deleted.`);
    } else {
      throw new Error("Usage: npm run demo:pool -- init|status|fund|names|paid-post|ready|words <slot>|cleanup");
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
