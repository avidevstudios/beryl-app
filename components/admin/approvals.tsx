"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { PageHeader, QueryState, ReasonDialog, StatusWord, When } from "@/components/admin/parts";
import { useAdminAction, useAdminQuery } from "@/hooks/admin/use-admin";
import type { ApprovalView } from "@/server/admin/approvals.service";

/**
 * Phase A-1: the four-eyes queue. High-risk actions wait here until a
 * second admin approves them. Your own requests show "Waiting for another
 * admin" and can only be cancelled.
 */
export function AdminApprovals() {
  const [tab, setTab] = useState<"pending" | "decided">("pending");
  const q = useAdminQuery<{ items: ApprovalView[] }>(`/api/admin/approvals?status=${tab}`);
  const [deciding, setDeciding] = useState<{ a: ApprovalView; approve: boolean } | null>(null);
  const cancel = useAdminAction<{ id: string }>((b) => `/api/admin/approvals/${b.id}`, "delete");
  const decide = useAdminAction<{ id: string; approve: boolean; reason: string }>((b) => `/api/admin/approvals/${b.id}`);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Approvals" description="Ledger adjustments, unfreezing money, raising limits and turning money features back on need a second admin. Nobody can approve their own request." />
      <Tabs label="Requests" value={tab} onChange={setTab} items={[{ value: "pending", label: "Waiting" }, { value: "decided", label: "Decided" }]} />
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle={tab === "pending" ? "Nothing waiting" : "Nothing decided yet"}>
        <ul className="flex flex-col gap-3">
          {q.data?.items.map((a) => (
            <li key={a.approvalId}>
              <Card className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusWord status={a.status} />
                  <span className="text-sm text-text-muted">{a.kindLabel}</span>
                </div>
                <p className="font-medium text-text">{a.summary}</p>
                <p className="text-sm text-text">&ldquo;{a.reason}&rdquo;</p>
                <p className="text-xs text-text-muted">
                  Asked by {a.requestedBy.name}, <When at={a.requestedAt} />. {a.status === "pending" && <>Expires <When at={a.expiresAt} />.</>}
                </p>
                {a.decidedBy && (
                  <p className="text-xs text-text-muted">
                    {a.status === "rejected" ? "Turned down" : "Decided"} by {a.decidedBy.name}, <When at={a.decidedAt} />
                    {a.decisionReason ? `: "${a.decisionReason}"` : ""}
                  </p>
                )}
                {a.result && <p className="text-sm text-text">Result: {a.result}</p>}
                {a.status === "pending" && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {a.mine ? (
                      <>
                        <span className="self-center text-sm text-text-muted">Waiting for another admin.</span>
                        <Button size="sm" variant="ghost" loading={cancel.isPending} loadingText="Cancelling…" onClick={() => cancel.mutate({ id: a.approvalId })}>
                          Cancel request
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" onClick={() => setDeciding({ a, approve: true })}>
                          Approve
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => setDeciding({ a, approve: false })}>
                          Turn down
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {deciding && (
        <ReasonDialog
          title={deciding.approve ? "Approve this request?" : "Turn this request down?"}
          description={deciding.approve ? `${deciding.a.summary}. It takes effect as soon as you approve.` : deciding.a.summary}
          confirmLabel={deciding.approve ? "Approve and run it" : "Turn it down"}
          destructive={!deciding.approve}
          onClose={() => setDeciding(null)}
          onConfirm={(reason) => decide.mutateAsync({ id: deciding.a.approvalId, approve: deciding.approve, reason })}
        />
      )}
    </div>
  );
}

