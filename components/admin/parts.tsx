"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, inputClassName } from "@/components/ui/input";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { errorText } from "@/lib/admin/api";
import { REASON } from "@/lib/admin/config";
import { cn } from "@/lib/utils";

/**
 * Phase A-1: pieces every console screen shares. Desktop first (wide
 * tables scroll inside their card on a phone), solid surfaces only, status
 * always as a word, one primary action per screen.
 */
export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="font-display text-2xl font-medium text-text sm:text-3xl">{title}</h1>
        {description && <p className="max-w-2xl text-sm text-text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function Section({ title, children, actions, className }: { title: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-medium text-text">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Loading, error and empty in one, so every screen says the same thing the same way. */
export function QueryState({ isLoading, error, empty, emptyTitle, emptyText, children }: { isLoading: boolean; error: unknown; empty?: boolean; emptyTitle?: string; emptyText?: string; children: ReactNode }) {
  if (isLoading) return <SkeletonList rows={4} label="Loading" />;
  if (error)
    return (
      <p role="alert" className="text-sm text-danger">
        {errorText(error, "Couldn't load this. Reload the page.")}
      </p>
    );
  if (empty) return <EmptyState title={emptyTitle ?? "Nothing here"} description={emptyText} />;
  return <>{children}</>;
}

const STATUS_TONE: Record<string, BadgeTone> = {
  completed: "success",
  confirmed: "success",
  approved: "success",
  actioned: "success",
  ok: "success",
  resolved_buyer: "success",
  resolved_seller: "success",
  failed: "danger",
  rejected: "danger",
  denied: "danger",
  banned: "danger",
  cancelled: "neutral",
  expired: "neutral",
  dismissed: "neutral",
  pending: "warning",
  processing: "warning",
  confirming: "warning",
  broadcasting: "warning",
  requested: "warning",
  suspended: "warning",
  open: "warning",
  under_review: "warning",
  waiting_buyer: "warning",
  waiting_seller: "warning",
  paused: "danger",
};

/** A status as a word in an outlined pill (never colour alone). */
export function StatusWord({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{label ?? status.replace(/_/g, " ")}</Badge>;
}

export function Stat({ label, value, href, tone }: { label: string; value: ReactNode; href?: string; tone?: "warning" | "danger" }) {
  const body = (
    <>
      <span className="text-sm text-text-muted">{label}</span>
      <span className={cn("font-display text-2xl font-medium", tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-text")}>{value}</span>
    </>
  );
  return href ? (
    <Link href={href} className="flex flex-col gap-1 rounded-card border-hairline border-border bg-surface p-4 hover:bg-surface-raised">
      {body}
    </Link>
  ) : (
    <Card padding="sm" className="flex flex-col gap-1 p-4">
      {body}
    </Card>
  );
}

export function Person({ person }: { person: { userId: string; name: string; username: string } | null }) {
  if (!person) return <span className="text-text-muted">Unknown</span>;
  return (
    <Link href={`/admin/users/${person.userId}`} className="text-accent-text hover:underline">
      {person.name} <span className="text-text-muted">@{person.username}</span>
    </Link>
  );
}

export function When({ at }: { at: string | null | undefined }) {
  if (!at) return <span className="text-text-muted">Never</span>;
  const d = new Date(at);
  return (
    <time dateTime={at} title={d.toISOString()}>
      {d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}
    </time>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("break-all font-mono text-xs", className)}>{children}</span>;
}

/** A table that scrolls sideways inside its card on small screens instead of the whole page. */
export function Table({ head, children, label }: { head: string[]; children: ReactNode; label: string }) {
  return (
    <div className="overflow-x-auto rounded-card border-hairline border-border bg-surface">
      <table className="w-full min-w-[640px] text-left text-sm" aria-label={label}>
        <thead className="border-b-hairline border-border text-xs text-text-muted">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className }: { children: ReactNode; className?: string }) {
  return <td className={cn("px-3 py-2 align-top text-text", className)}>{children}</td>;
}

/**
 * Every action that changes something asks for a written reason first. It
 * goes in the admin audit log. `extra` holds any other fields the action
 * needs; `confirmLabel` names the action ("Suspend for 7 days").
 */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  extra,
  canConfirm = true,
  onConfirm,
  onClose,
}: {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  extra?: ReactNode;
  canConfirm?: boolean;
  onConfirm: (reason: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (reason.trim().length < REASON.min) return setError(`Write a reason of at least ${REASON.min} characters. It goes in the audit log.`);
    setBusy(true);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      description={description}
      onClose={onClose}
      role="alertdialog"
      footer={
        <>
          <Button variant={destructive ? "destructive" : "primary"} onClick={() => void submit()} loading={busy} loadingText="Working…" disabled={!canConfirm}>
            {confirmLabel}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        {extra}
        <Field label="Reason" hint="Required. Saved in the audit log with your name." error={error ?? undefined}>
          {(p) => <textarea {...p} className={cn(inputClassName, "h-24 py-2")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON.max} />}
        </Field>
      </form>
    </Dialog>
  );
}

export function Pager({ nextCursor, onNext, onFirst, atFirst }: { nextCursor: string | null; onNext: (c: string) => void; onFirst: () => void; atFirst: boolean }) {
  if (!nextCursor && atFirst) return null;
  return (
    <div className="flex gap-2">
      {!atFirst && (
        <Button size="sm" variant="secondary" onClick={onFirst}>
          Back to newest
        </Button>
      )}
      {nextCursor && (
        <Button size="sm" variant="secondary" onClick={() => onNext(nextCursor)}>
          Older
        </Button>
      )}
    </div>
  );
}
