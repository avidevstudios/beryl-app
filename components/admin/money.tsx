"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";
import { Field, inputClassName } from "@/components/ui/input";
import { Mono, PageHeader, Pager, Person, QueryState, ReasonDialog, StatusWord, Table, Td, When } from "@/components/admin/parts";
import { useAdminAction, useAdminMe, useAdminQuery } from "@/hooks/admin/use-admin";
import { qs } from "@/lib/admin/api";
import type { AdminNairaOpRow, AdminSendRow } from "@/server/admin/views";
import type { ReconciliationView, WebhookView } from "@/server/admin/money.service";
import { can } from "@/lib/admin/config";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: money operations. Naira operations and crypto sends and swaps
 * with filters; "Check again" on anything stuck asks its provider or
 * network now. Reconciliation runs and webhook events (with replay) are
 * for compliance. Ledger adjustments start from the person's page.
 */
type Tab = "naira" | "crypto" | "reconcile" | "webhooks";

export function AdminMoney() {
  const params = useSearchParams();
  const router = useRouter();
  const me = useAdminMe();
  const tab = (["naira", "crypto", "reconcile", "webhooks"].includes(params.get("tab") ?? "") ? params.get("tab") : "naira") as Tab;
  const tabs = [
    { value: "naira" as Tab, label: "Naira" },
    { value: "crypto" as Tab, label: "Sends and swaps" },
    ...(can(me.data?.role, "money.reconcile") ? [{ value: "reconcile" as Tab, label: "Reconciliation" }] : []),
    ...(can(me.data?.role, "money.webhooks") ? [{ value: "webhooks" as Tab, label: "Webhooks" }] : []),
  ];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Money" description="Sandbox and test networks only. Ledger adjustments start from the person's page and need a second admin." />
      <Tabs label="Money" value={tab} onChange={(v) => router.replace(`/admin/money?tab=${v}`)} items={tabs} />
      {tab === "naira" && <NairaOps stuckFirst={params.get("stuck") === "1"} />}
      {tab === "crypto" && <Sends stuckFirst={params.get("stuck") === "1"} />}
      {tab === "reconcile" && <Reconcile />}
      {tab === "webhooks" && <Webhooks />}
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <Field label={label} className="min-w-[160px]">
      {(p) => (
        <select {...p} className={inputClassName} value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function Recheck({ type, id }: { type: "naira_op" | "send"; id: string }) {
  const me = useAdminMe();
  const [open, setOpen] = useState(false);
  const recheck = useAdminAction<{ type: string; id: string; reason: string }>("/api/admin/money/recheck");
  if (!can(me.data?.role, "money.recheck")) return null;
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        Check again
      </Button>
      {open && (
        <ReasonDialog
          title="Check this again now?"
          description="BitKorra asks the provider or the network for its status, the same way the tracker does. If it settled, the ledger and the person's history update."
          confirmLabel="Check again"
          onClose={() => setOpen(false)}
          onConfirm={(reason) => recheck.mutateAsync({ type, id, reason })}
        />
      )}
    </>
  );
}

function NairaOps({ stuckFirst }: { stuckFirst: boolean }) {
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState(stuckFirst ? "stuck" : "");
  const [cursor, setCursor] = useState<string | null>(null);
  const q = useAdminQuery<{ items: AdminNairaOpRow[]; nextCursor: string | null }>(
    `/api/admin/money/naira${qs({ kind, status: status === "stuck" ? "" : status, stuck: status === "stuck", cursor })}`
  );
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Select label="Kind" value={kind} onChange={(v) => (setKind(v), setCursor(null))} options={[["", "All"], ["deposit", "Deposits"], ["transfer", "BitKorra transfers"], ["payout", "Bank payouts"], ["buy", "Buys"], ["sell", "Sells"]]} />
        <Select label="Status" value={status} onChange={(v) => (setStatus(v), setCursor(null))} options={[["", "All"], ["stuck", "Stuck"], ["processing", "Processing"], ["completed", "Done"], ["failed", "Failed"], ["cancelled", "Cancelled"]]} />
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="Nothing matches">
        <Table label="Naira operations" head={["When", "Person", "Kind", "Amount", "Details", "Status", ""]}>
          {q.data?.items.map((o) => (
            <tr key={o.opId}>
              <Td>
                <When at={o.createdAt} />
              </Td>
              <Td>
                <Person person={o.user} />
              </Td>
              <Td>{o.kind}</Td>
              <Td>
                {o.amount}
                {o.fee && <span className="block text-xs text-text-muted">fee {o.fee}</span>}
              </Td>
              <Td className="max-w-[260px] text-xs">
                {o.counterparty && (
                  <>
                    to <Person person={o.counterparty} />
                  </>
                )}
                {o.bank}
                {o.trade}
                {o.providerRef && <Mono className="block text-text-muted">{o.providerRef}</Mono>}
                {o.failureReason && <span className="block text-danger">{o.failureReason}</span>}
              </Td>
              <Td>
                <StatusWord status={o.status} />
                {o.stuck && <StatusWord status="pending" label="stuck" />}
              </Td>
              <Td>{["confirming", "processing"].includes(o.status) && <Recheck type="naira_op" id={o.opId} />}</Td>
            </tr>
          ))}
        </Table>
        <Pager nextCursor={q.data?.nextCursor ?? null} atFirst={!cursor} onFirst={() => setCursor(null)} onNext={setCursor} />
      </QueryState>
    </>
  );
}

function Sends({ stuckFirst }: { stuckFirst: boolean }) {
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState(stuckFirst ? "stuck" : "");
  const [cursor, setCursor] = useState<string | null>(null);
  const q = useAdminQuery<{ items: AdminSendRow[]; nextCursor: string | null }>(`/api/admin/money/sends${qs({ kind, status: status === "stuck" ? "" : status, stuck: status === "stuck", cursor })}`);
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Select label="Kind" value={kind} onChange={(v) => (setKind(v), setCursor(null))} options={[["", "All"], ["transfer", "Sends"], ["swap", "Swaps"], ["trade", "Naira trades"]]} />
        <Select label="Status" value={status} onChange={(v) => (setStatus(v), setCursor(null))} options={[["", "All"], ["stuck", "Stuck"], ["pending", "Pending"], ["confirmed", "Confirmed"], ["failed", "Failed"], ["cancelled", "Cancelled"]]} />
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="Nothing matches">
        <Table label="Sends and swaps" head={["When", "Person", "Kind", "Amount", "To and hash", "Status", ""]}>
          {q.data?.items.map((s) => (
            <tr key={s.sendId}>
              <Td>
                <When at={s.createdAt} />
              </Td>
              <Td>
                <Person person={s.user} />
              </Td>
              <Td>
                {s.nairaRole ? `${s.nairaRole} (naira)` : s.kind}
                <span className="block text-xs text-text-muted">{s.network}</span>
              </Td>
              <Td>{s.amount}</Td>
              <Td className="max-w-[260px]">
                <Mono>{s.toAddress}</Mono>
                {s.hash && <Mono className="block text-text-muted">{s.hash}</Mono>}
                {s.failureReason && <span className="block text-xs text-danger">{s.failureReason}</span>}
              </Td>
              <Td>
                <StatusWord status={s.status} />
                {s.stuck && <StatusWord status="pending" label="stuck" />}
              </Td>
              <Td>{["broadcasting", "pending"].includes(s.status) && <Recheck type="send" id={s.sendId} />}</Td>
            </tr>
          ))}
        </Table>
        <Pager nextCursor={q.data?.nextCursor ?? null} atFirst={!cursor} onFirst={() => setCursor(null)} onNext={setCursor} />
      </QueryState>
    </>
  );
}

function Reconcile() {
  const q = useAdminQuery<{ items: ReconciliationView[] }>("/api/admin/money/reconcile");
  const run = useAdminAction<{ reason: string }>("/api/admin/money/reconcile");
  const [open, setOpen] = useState(false);
  return (
    <>
      <div>
        <Button onClick={() => setOpen(true)}>Run reconciliation now</Button>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No runs yet" emptyText="Runs from here, the reconcile route and npm run naira:reconcile all show up here.">
        <ul className="flex flex-col gap-3">
          {q.data?.items.map((r) => (
            <li key={r.id}>
              <Card className="flex flex-col gap-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusWord status={r.ok ? "ok" : "failed"} label={r.ok ? "Passed" : "Problems"} />
                  <When at={r.startedAt} />
                  <span className="text-text-muted">from {r.trigger}</span>
                </div>
                <p className="text-text">
                  {r.journals} journals, debits {r.debits} = credits {r.credits} kobo. {r.provider.name}: {r.provider.accountsChecked} accounts, {r.provider.depositsCredited} deposits caught up, {r.provider.payoutsChecked} payouts checked ({r.provider.payoutsSettled} settled), {r.provider.ordersChecked} trades checked.
                </p>
                {r.problems.length > 0 && (
                  <ul className="list-disc pl-5 text-danger">
                    {r.problems.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {open && (
        <ReasonDialog
          title="Run reconciliation now?"
          description="It catches up on deposits and payouts from the provider, then checks the ledger against itself. It never edits a journal."
          confirmLabel="Run it"
          onClose={() => setOpen(false)}
          onConfirm={(reason) => run.mutateAsync({ reason })}
        />
      )}
    </>
  );
}

function Webhooks() {
  const [show, setShow] = useState("");
  const q = useAdminQuery<{ items: WebhookView[] }>(`/api/admin/money/webhooks${qs({ show })}`);
  const replay = useAdminAction<{ id: string; reason: string }>((b) => `/api/admin/money/webhooks/${b.id}/replay`);
  const [replaying, setReplaying] = useState<WebhookView | null>(null);
  const [openBody, setOpenBody] = useState<string | null>(null);
  return (
    <>
      <Select label="Show" value={show} onChange={setShow} options={[["", "All"], ["failed", "Not processed"], ["unverified", "Bad signature"]]} />
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="No events">
        <ul className="flex flex-col gap-2">
          {q.data?.items.map((w) => (
            <li key={w.id}>
              <Card padding="sm" className="flex flex-col gap-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {w.signatureValid ? <StatusWord status="ok" label="Signature verified" /> : <StatusWord status="denied" label="Bad signature" />}
                  <StatusWord status={w.processedAt ? "completed" : w.signatureValid ? "pending" : "rejected"} label={w.processedAt ? `Processed: ${w.result}` : w.result ? `Not processed: ${w.result}` : "Not processed"} />
                  <span className="text-text">
                    {w.provider} {w.eventType}
                  </span>
                  <When at={w.receivedAt} />
                  <span className="text-text-muted">
                    {w.deliveries} {w.deliveries === 1 ? "delivery" : "deliveries"}
                  </span>
                </div>
                {w.error && <p className="text-xs text-danger">{w.error}</p>}
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setOpenBody(openBody === w.id ? null : w.id)} aria-expanded={openBody === w.id}>
                    {openBody === w.id ? "Hide body" : "Show body"}
                  </Button>
                  {w.replayable && (
                    <Button size="sm" variant="secondary" onClick={() => setReplaying(w)}>
                      Replay
                    </Button>
                  )}
                </div>
                {openBody === w.id && <pre className={cn("max-h-72 overflow-auto rounded bg-surface-raised p-3 font-mono text-xs text-text")}>{w.body}</pre>}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {replaying && (
        <ReasonDialog
          title="Replay this event?"
          description="It runs through the same path as when it arrived. A replay can't move money twice: the ledger's idempotency keys and the event's own claim stop that."
          confirmLabel="Replay"
          onClose={() => setReplaying(null)}
          onConfirm={(reason) => replay.mutateAsync({ id: replaying.id, reason })}
        />
      )}
    </>
  );
}
