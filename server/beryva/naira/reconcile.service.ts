import { connectToDatabase } from "@/lib/mongodb";
import { NairaAccount } from "@/models/beryva/naira/NairaAccount";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaReconciliation, type INairaReconciliation } from "@/models/beryva/naira/NairaReconciliation";
import { accountsProvider } from "@/server/beryva/naira/providers";
import { isUserAccount, LEDGER, trialBalance } from "@/server/beryva/naira/ledger";
import { pullAccount } from "@/server/beryva/naira/account.service";
import { refreshPayout } from "@/server/beryva/naira/transfer.service";
import { refreshTradeOp } from "@/server/beryva/naira/trade.service";

/**
 * Phase I-7: the daily reconciliation (`npm run naira:reconcile`, or the
 * admin-protected POST /api/beryva/naira/reconcile; the real schedule,
 * such as Vercel Cron, is set at launch). It never edits a journal: it
 * reports, and catches up on what a lost webhook missed.
 *
 * The ledger against itself:
 * - all debit entries equal all credit entries, and what Beryva holds
 *   (asset accounts) equals what it owes plus its fees;
 * - no person's balance is below zero;
 * - "payouts in flight" equals the payouts still processing, and "trades
 *   in flight" the buys still processing.
 *
 * The ledger against the provider:
 * - every naira account's deposits of the last RECONCILE_LOOKBACK_HOURS
 *   are read and any not yet credited are credited (same idempotent path
 *   as the webhook);
 * - every processing payout is asked for its status and settled;
 * - every moving buy or sell is checked on its network;
 * - the provider wallet's balance is recorded (the sandbox wallet is
 *   preloaded, so it isn't expected to equal the ledger).
 */
export async function reconcile(trigger: INairaReconciliation["trigger"]): Promise<INairaReconciliation> {
  await connectToDatabase();
  const startedAt = new Date();
  const problems: string[] = [];
  const provider = accountsProvider();
  const report = { name: provider.info.name, accountsChecked: 0, depositsSeen: 0, depositsCredited: 0, payoutsChecked: 0, payoutsSettled: 0, ordersChecked: 0, walletBalance: null as number | null, errors: [] as string[] };

  // 1. Catch up with the provider first, so the ledger checks see the result.
  const accounts = NairaAccount.find({ provider: provider.info.name }).select("accountReference").lean().cursor();
  for await (const account of accounts) {
    report.accountsChecked++;
    try {
      const credited = await pullAccount(provider, account);
      report.depositsCredited += credited;
    } catch (err) {
      report.errors.push(`deposits of ${account.accountReference}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
    }
  }
  report.depositsSeen = await NairaOperation.countDocuments({ kind: "deposit", provider: provider.info.name, createdAt: { $gte: new Date(startedAt.getTime() - 48 * 60 * 60 * 1000) } });

  const payouts = await NairaOperation.find({ kind: "payout", status: "processing" }).limit(500);
  for (const op of payouts) {
    report.payoutsChecked++;
    try {
      const after = await refreshPayout(op, { force: true });
      if (after.status !== "processing") report.payoutsSettled++;
    } catch (err) {
      report.errors.push(`payout ${op._id}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
    }
  }
  const trades = await NairaOperation.find({ kind: { $in: ["buy", "sell"] }, status: { $in: ["draft", "processing"] }, "trade.sendId": { $ne: null } }).limit(500);
  for (const op of trades) {
    report.ordersChecked++;
    try {
      await refreshTradeOp(op);
    } catch (err) {
      report.errors.push(`trade ${op._id}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
    }
  }
  try {
    report.walletBalance = await provider.walletBalance();
  } catch (err) {
    report.errors.push(`wallet balance: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
  }

  // 2. The ledger against itself.
  const tb = await trialBalance();
  if (tb.debits !== tb.credits) problems.push(`Debits (${tb.debits}) and credits (${tb.credits}) differ.`);
  if (tb.assets !== tb.owed) problems.push(`Assets (${tb.assets}) don't equal what's owed plus fees (${tb.owed}).`);
  const negativeBalances = [...tb.accounts.entries()].filter(([account, balance]) => isUserAccount(account) && balance < 0).map(([account, balance]) => ({ account, balance }));
  for (const n of negativeBalances) problems.push(`${n.account} is below zero (${n.balance} kobo).`);

  const sum = async (match: Record<string, unknown>) => (await NairaOperation.aggregate<{ s: number }>([{ $match: match }, { $group: { _id: null, s: { $sum: "$amount" } } }]))[0]?.s ?? 0;
  const payoutsInFlight = { ledger: tb.accounts.get(LEDGER.payoutsInFlight) ?? 0, operations: await sum({ kind: "payout", status: "processing" }) };
  const tradesInFlight = { ledger: tb.accounts.get(LEDGER.tradesInFlight) ?? 0, operations: await sum({ kind: "buy", status: "processing" }) };
  if (payoutsInFlight.ledger !== payoutsInFlight.operations) problems.push(`Payouts in flight: ledger ${payoutsInFlight.ledger}, operations ${payoutsInFlight.operations}.`);
  if (tradesInFlight.ledger !== tradesInFlight.operations) problems.push(`Trades in flight: ledger ${tradesInFlight.ledger}, operations ${tradesInFlight.operations}.`);
  problems.push(...report.errors.map((e) => `Provider: ${e}`));

  return NairaReconciliation.create({
    trigger,
    startedAt,
    finishedAt: new Date(),
    ok: problems.length === 0,
    ledger: { journals: tb.journals, debits: tb.debits, credits: tb.credits, negativeBalances, payoutsInFlight, tradesInFlight },
    provider: report,
    problems: problems.map((p) => p.slice(0, 300)),
  });
}
