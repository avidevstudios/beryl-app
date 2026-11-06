import { APP_BRAND, type AppBrand } from "@/lib/brand";

/**
 * Phase S-1: the once-a-day jobs (Vercel Cron on the free plan runs at most
 * daily, docs/DEPLOY.md). Everything that has to be fresh already catches up
 * when someone opens the page that needs it (the P2P and creator indexers,
 * send status, prices); this run is the safety net for quiet days.
 *
 * BitKorra: the naira reconciliation and a forced catch-up of both on-chain
 * indexers. Both: deleting expired demo accounts (Phase DEMO). Phase 16
 * adds status media cleanup and old-session cleanup.
 *
 * Each job runs on its own: one failing doesn't stop the others.
 */
export interface JobResult {
  job: string;
  ok: boolean;
  ms: number;
  detail?: string;
}

type Job = { name: string; run: () => Promise<string | undefined> };

async function bitkorraJobs(): Promise<Job[]> {
  const [{ reconcile }, { indexEscrowEvents }, { indexCreatorEvents }] = await Promise.all([
    import("@/server/beryva/naira/reconcile.service"),
    import("@/server/beryva/p2p/indexer"),
    import("@/server/beryva/creator/indexer"),
  ]);
  return [
    {
      name: "naira-reconcile",
      run: async () => {
        const r = await reconcile("cron");
        if (!r.ok) throw new Error(`${r.problems.length} problem(s) found; see Admin, Money`);
        return "balanced";
      },
    },
    {
      name: "p2p-escrow-index",
      run: async () => {
        const r = await indexEscrowEvents({ force: true });
        return `solana ${r.solana ?? "skipped"}, sepolia ${r.sepolia ?? "skipped"}`;
      },
    },
    {
      name: "creator-index",
      run: async () => {
        const r = await indexCreatorEvents({ force: true });
        return `solana ${r.solana ?? "skipped"}, sepolia ${r.sepolia ?? "skipped"}`;
      },
    },
  ];
}

/**
 * Phase DEMO: demo accounts older than 24 hours are deleted (both apps run
 * it; they share one database and the job is safe to run twice).
 */
function sharedJobs(): Job[] {
  return [
    {
      name: "demo-cleanup",
      run: async () => {
        const { deleteExpiredDemoAccounts } = await import("@/server/demo/cleanup.service");
        return `${await deleteExpiredDemoAccounts()} expired demo account(s) deleted`;
      },
    },
  ];
}

export async function runDailyJobs(brand: AppBrand = APP_BRAND, jobs?: Job[]): Promise<JobResult[]> {
  const list = jobs ?? [...sharedJobs(), ...(brand === "bitkorra" ? await bitkorraJobs() : [])];
  const results: JobResult[] = [];
  for (const job of list) {
    const started = Date.now();
    try {
      const detail = await job.run();
      results.push({ job: job.name, ok: true, ms: Date.now() - started, ...(detail ? { detail } : {}) });
    } catch (err) {
      console.error(`[cron] ${job.name} failed`, err instanceof Error ? err.message : err);
      results.push({ job: job.name, ok: false, ms: Date.now() - started, detail: err instanceof Error ? err.message : "failed" });
    }
  }
  return results;
}
