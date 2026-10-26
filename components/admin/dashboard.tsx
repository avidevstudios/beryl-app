"use client";

import Link from "next/link";
import { Notice } from "@/components/ui/notice";
import { Card } from "@/components/ui/card";
import { Mono, PageHeader, QueryState, Section, Stat, When } from "@/components/admin/parts";
import { useAdminQuery } from "@/hooks/admin/use-admin";
import type { DashboardView } from "@/server/admin/dashboard.service";
import { KILL_SWITCH_LABELS } from "@/lib/admin/config";

/** Phase A-1: counts and alerts. Each block appears only for roles that can act on it. */
export function AdminDashboard() {
  const q = useAdminQuery<{ dashboard: DashboardView }>("/api/admin/dashboard", { refetchInterval: 60_000 });
  const d = q.data?.dashboard;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Dashboard" description="Test networks and sandboxes only. Nothing here is real money yet." />
      <QueryState isLoading={q.isLoading} error={q.error}>
        {d && (
          <>
            {d.pauses.length > 0 && (
              <Notice tone="warning" title="Paused right now">
                {d.pauses.map((p) => KILL_SWITCH_LABELS[p.key]).join(", ")}.{" "}
                <Link href="/admin/switches" className="font-medium text-accent-text hover:underline">
                  Kill switches
                </Link>
              </Notice>
            )}
            {d.approvalsWaiting > 0 && (
              <Notice tone="warning" title={`${d.approvalsWaiting} ${d.approvalsWaiting === 1 ? "request waits" : "requests wait"} for a second admin`}>
                <Link href="/admin/approvals" className="font-medium text-accent-text hover:underline">
                  Review them
                </Link>
              </Notice>
            )}
            <Section title="People">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="New in 24 hours" value={d.people.new24h} />
                <Stat label="New in 7 days" value={d.people.new7d} />
                <Stat label="Suspended or banned" value={d.people.restricted} />
              </div>
            </Section>
            {(d.moderation || d.kyc || d.disputes) && (
              <Section title="Queues">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {d.moderation && <Stat label="Reported posts" value={d.moderation.openReports} href="/admin/moderation" tone={d.moderation.escalated ? "warning" : undefined} />}
                  {d.moderation && <Stat label="Sent on by communities" value={d.moderation.escalated} href="/admin/moderation" tone={d.moderation.escalated ? "warning" : undefined} />}
                  {d.moderation && <Stat label="Open takedowns" value={d.moderation.openTakedowns} href="/admin/moderation?tab=takedowns" tone={d.moderation.openTakedowns ? "warning" : undefined} />}
                  {d.kyc && <Stat label="Waiting KYC" value={d.kyc.pending} href="/admin/kyc" tone={d.kyc.pending ? "warning" : undefined} />}
                  {d.disputes && <Stat label="Open disputes" value={d.disputes.open} href="/admin/disputes" />}
                  {d.disputes && <Stat label="Disputes with no one on them" value={d.disputes.unassigned} href="/admin/disputes" tone={d.disputes.unassigned ? "warning" : undefined} />}
                </div>
              </Section>
            )}
            {d.money && (
              <Section title="Money">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Stat label="Failed sends (24 hours)" value={d.money.failed24h.sends} href="/admin/money?tab=crypto" tone={d.money.failed24h.sends ? "danger" : undefined} />
                  <Stat label="Failed swaps (24 hours)" value={d.money.failed24h.swaps} href="/admin/money?tab=crypto" tone={d.money.failed24h.swaps ? "danger" : undefined} />
                  <Stat label="Failed naira (24 hours)" value={d.money.failed24h.naira} href="/admin/money" tone={d.money.failed24h.naira ? "danger" : undefined} />
                  <Stat label="Stuck sends and naira" value={d.money.stuck.sends + d.money.stuck.naira} href="/admin/money?stuck=1" tone={d.money.stuck.sends + d.money.stuck.naira ? "warning" : undefined} />
                  {d.money.webhooks && <Stat label="Unverified webhooks (24 hours)" value={d.money.webhooks.unverified24h} href="/admin/money?tab=webhooks" tone={d.money.webhooks.unverified24h ? "danger" : undefined} />}
                  {d.money.webhooks && <Stat label="Webhooks not processed" value={d.money.webhooks.unprocessed} href="/admin/money?tab=webhooks" tone={d.money.webhooks.unprocessed ? "warning" : undefined} />}
                </div>
                <Card className="flex flex-col gap-1">
                  <h3 className="text-sm font-medium text-text">Last reconciliation</h3>
                  {d.money.lastReconciliation ? (
                    <p className={d.money.lastReconciliation.ok ? "text-sm text-success" : "text-sm text-danger"}>
                      {d.money.lastReconciliation.ok ? "Passed" : `Found ${d.money.lastReconciliation.problems} problems`}, <When at={d.money.lastReconciliation.at} />
                    </p>
                  ) : (
                    <p className="text-sm text-text-muted">Not run yet, or your role can&apos;t see it.</p>
                  )}
                </Card>
                {d.money.treasury ? (
                  <Card className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium text-text">Test-network treasury</h3>
                    <ul className="flex flex-col gap-2">
                      {d.money.treasury.map((t) => (
                        <li key={`${t.network}-${t.asset}`} className="flex flex-col gap-0.5 text-sm sm:flex-row sm:items-baseline sm:justify-between">
                          <span className="text-text">
                            {t.asset} on {t.network}: <span className="font-medium">{t.balance ?? "network didn't answer"}</span>
                          </span>
                          <Mono className="text-text-muted">{t.address}</Mono>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : (
                  <p className="text-sm text-text-muted">No treasury is set up on this server (BERYVA_TREASURY_MNEMONIC).</p>
                )}
              </Section>
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}
