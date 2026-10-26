"use client";

import { useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, inputClassName } from "@/components/ui/input";
import { Mono, PageHeader, Pager, Person, QueryState, StatusWord, Table, Td, When } from "@/components/admin/parts";
import { useAdminQuery } from "@/hooks/admin/use-admin";
import { qs } from "@/lib/admin/api";
import type { AuditRow } from "@/server/admin/audit-log.service";

/** Phase A-1: the admin audit log. Append-only; filters; CSV export (the export is logged too). */
export function AdminAudit() {
  const [draft, setDraft] = useState({ action: "", targetId: "", outcome: "", from: "", to: "" });
  const [filter, setFilter] = useState(draft);
  const [cursor, setCursor] = useState<string | null>(null);
  const q = useAdminQuery<{ items: AuditRow[]; nextCursor: string | null }>(`/api/admin/audit${qs({ ...filter, cursor })}`);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setCursor(null);
    setFilter(draft);
  };
  const set = (k: keyof typeof draft) => (e: { target: { value: string } }) => setDraft({ ...draft, [k]: e.target.value });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audit log"
        description="Every admin action, including refused ones. Nothing here can be edited or deleted."
        actions={
          <a href={`/api/admin/audit/export${qs(filter)}`} className={buttonVariants({ variant: "secondary", size: "sm" })} download>
            Export CSV
          </a>
        }
      />
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Field label="Action starts with">{(p) => <Input {...p} value={draft.action} onChange={set("action")} placeholder="freeze_money" />}</Field>
        <Field label="Target id">{(p) => <Input {...p} value={draft.targetId} onChange={set("targetId")} mono />}</Field>
        <Field label="Outcome">
          {(p) => (
            <select {...p} className={inputClassName} value={draft.outcome} onChange={set("outcome")}>
              <option value="">All</option>
              <option value="ok">Done</option>
              <option value="requested">Asked (four-eyes)</option>
              <option value="denied">Refused</option>
              <option value="failed">Failed</option>
            </select>
          )}
        </Field>
        <Field label="From">{(p) => <Input {...p} type="date" value={draft.from} onChange={set("from")} />}</Field>
        <Field label="To">{(p) => <Input {...p} type="date" value={draft.to} onChange={set("to")} />}</Field>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
      </form>
      <QueryState isLoading={q.isLoading} error={q.error} empty={(q.data?.items.length ?? 0) === 0} emptyTitle="Nothing matches">
        <Table label="Audit log" head={["When", "Admin", "Action", "Target", "Reason and detail", "Outcome", "From"]}>
          {q.data?.items.map((r) => (
            <tr key={r.id}>
              <Td>
                <When at={r.at} />
              </Td>
              <Td>
                {r.admin ? <Person person={r.admin} /> : <span className="text-text-muted">Command line</span>}
                {r.role && <span className="block text-xs text-text-muted">{r.role}</span>}
              </Td>
              <Td>
                <Mono>{r.action}</Mono>
              </Td>
              <Td>
                {r.targetType && <span className="block text-xs text-text-muted">{r.targetType}</span>}
                {r.targetId && <Mono>{r.targetId}</Mono>}
              </Td>
              <Td className="max-w-[320px] text-xs">
                {r.reason && <span className="block text-text">&ldquo;{r.reason}&rdquo;</span>}
                {r.detail && <span className="block text-text-muted">{r.detail}</span>}
              </Td>
              <Td>
                <StatusWord status={r.outcome} />
              </Td>
              <Td className="text-xs text-text-muted">
                {r.device}
                {r.ip && <Mono className="block">{r.ip}</Mono>}
              </Td>
            </tr>
          ))}
        </Table>
        <Pager nextCursor={q.data?.nextCursor ?? null} atFirst={!cursor} onFirst={() => setCursor(null)} onNext={setCursor} />
      </QueryState>
    </div>
  );
}
