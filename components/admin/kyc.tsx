"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, inputClassName } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Mono, PageHeader, Person, QueryState, ReasonDialog, When } from "@/components/admin/parts";
import { useAdminAction, useAdminQuery } from "@/hooks/admin/use-admin";
import type { KycReviewRow } from "@/server/admin/kyc.service";
import { TIER3_REJECT_LABELS, TIER3_REJECT_MESSAGES } from "@/lib/beryva/naira/kyc-review";
import type { Tier3RejectReason } from "@/models/beryva/naira/NairaKyc";

/**
 * Phase A-1: Tier 3 proofs of address waiting for review, oldest first.
 * The check is simulated for now: Beryl never received the document, only
 * its fingerprint, so the reviewer judges the address against the legal name.
 */
export function AdminKyc() {
  const q = useAdminQuery<{ items: KycReviewRow[] }>("/api/admin/kyc");
  const [deciding, setDeciding] = useState<{ row: KycReviewRow; approve: boolean } | null>(null);
  const [why, setWhy] = useState<Tier3RejectReason>("unreadable");
  const decide = useAdminAction<{ userId: string; approve: boolean; rejectReason?: string; reason: string }>((b) => `/api/admin/kyc/${b.userId}`);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="KYC review" description="Tier 3 proofs of address, oldest first. The person is told either way." />
      <Notice tone="warning" title="Simulated check">
        Identity checks are simulated until Dojah is connected. The document stays on the person&apos;s device; BitKorra only has its fingerprint.
      </Notice>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="Nothing to review" emptyText="New Tier 3 submissions show up here.">
        <ul className="flex flex-col gap-3">
          {q.data?.items.map((r) => (
            <li key={r.user?.userId ?? r.providerRef}>
              <Card className="flex flex-col gap-2 text-sm">
                <Person person={r.user} />
                <p className="text-text">
                  Verified legal name: <span className="font-medium">{r.legalName ?? "none"}</span>
                </p>
                <p className="text-text">
                  Address: {r.address.line1}, {r.address.city}, {r.address.state}
                </p>
                <p className="text-text-muted">
                  {r.provider} reference <Mono>{r.providerRef}</Mono>, document fingerprint <Mono>{r.documentHash.slice(0, 16)}…</Mono>
                </p>
                <p className="text-text-muted">
                  Sent <When at={r.submittedAt} />
                </p>
                {r.user && (
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={() => setDeciding({ row: r, approve: true })}>
                      Approve Tier 3
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setDeciding({ row: r, approve: false })}>
                      Turn down
                    </Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {deciding?.row.user && (
        <ReasonDialog
          title={deciding.approve ? `Approve ${deciding.row.user.name}'s address?` : `Turn down ${deciding.row.user.name}'s address?`}
          description={deciding.approve ? "They become Tier 3 and get a notification." : "They get a notification and can send another document."}
          confirmLabel={deciding.approve ? "Approve" : "Turn down"}
          destructive={!deciding.approve}
          extra={
            !deciding.approve && (
              <Field label="What's wrong" hint={`They'll read: "${TIER3_REJECT_MESSAGES[why]}"`}>
                {(p) => (
                  <select {...p} className={inputClassName} value={why} onChange={(e) => setWhy(e.target.value as Tier3RejectReason)}>
                    {(Object.keys(TIER3_REJECT_LABELS) as Tier3RejectReason[]).map((k) => (
                      <option key={k} value={k}>
                        {TIER3_REJECT_LABELS[k]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )
          }
          onClose={() => setDeciding(null)}
          onConfirm={(reason) => decide.mutateAsync({ userId: deciding.row.user!.userId, approve: deciding.approve, rejectReason: deciding.approve ? undefined : why, reason })}
        />
      )}
    </div>
  );
}
