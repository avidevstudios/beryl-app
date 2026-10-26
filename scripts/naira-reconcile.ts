/**
 * Phase I-7: the daily naira reconciliation, run by hand or by a scheduler.
 *
 *   npm run naira:reconcile
 *
 * Checks the ledger against itself (debits equal credits, nothing owed is
 * below zero, money in flight matches the operations), catches up on
 * deposits a webhook missed, settles payouts and trades still moving, and
 * stores the run (NairaReconciliation). Prints the result; exits 1 when it
 * found a problem. Never prints personal data or keys.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const { connectToDatabase } = await import("@/lib/mongodb");
  const { reconcile } = await import("@/server/beryva/naira/reconcile.service");
  const mongoose = (await import("mongoose")).default;
  await connectToDatabase();
  const run = await reconcile("script");
  const l = run.ledger;
  const p = run.provider;
  console.log(`Naira reconciliation ${run.ok ? "passed" : "found problems"} (${run.finishedAt.getTime() - run.startedAt.getTime()} ms)`);
  console.log(`Ledger: ${l.journals} journals, debits ${l.debits} = credits ${l.credits} kobo; payouts in flight ${l.payoutsInFlight.ledger}/${l.payoutsInFlight.operations}; trades in flight ${l.tradesInFlight.ledger}/${l.tradesInFlight.operations}`);
  console.log(`Provider ${p.name}: ${p.accountsChecked} accounts, ${p.depositsCredited} deposits credited now, ${p.payoutsChecked} payouts checked (${p.payoutsSettled} settled), ${p.ordersChecked} trades checked, wallet balance ${p.walletBalance ?? "not reported"}`);
  for (const problem of run.problems) console.log(`  problem: ${problem}`);
  if (!run.ok) process.exitCode = 1;
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
