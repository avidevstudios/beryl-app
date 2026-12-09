"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Check, CircleAlert, Clock, Copy, ExternalLink, Heart, Send } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { PersonView } from "@/types/beryva";

/**
 * Phase I-5: pieces shared by the send, confirm, history and receipt
 * screens (DESIGN_SPEC.md sections 8 and 9): status badges with a word
 * (never colour alone), the review list, and addresses in monospace with
 * a copy action.
 */
export type TxStatus = "draft" | "broadcasting" | "pending" | "confirmed" | "failed" | "cancelled";

export function TxStatusBadge({ status, confirmations }: { status: TxStatus; confirmations?: number }) {
  if (status === "confirmed") {
    return (
      <Badge tone="success" icon={<Check className="h-3.5 w-3.5" aria-hidden="true" />}>
        Confirmed{confirmations ? ` (${confirmations >= 32 ? "final" : confirmations})` : ""}
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge tone="danger" icon={<CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />}>
        Failed
      </Badge>
    );
  }
  if (status === "broadcasting") {
    return (
      <Badge tone="warning" icon={<Send className="h-3.5 w-3.5" aria-hidden="true" />}>
        Submitted
      </Badge>
    );
  }
  if (status === "cancelled") return <Badge tone="neutral">Cancelled</Badge>;
  if (status === "draft") return <Badge tone="neutral">Not sent</Badge>;
  return (
    <Badge tone="neutral" icon={<Clock className="h-3.5 w-3.5" aria-hidden="true" />}>
      Pending
    </Badge>
  );
}

export type ActivityTone = "in" | "out" | "tip";

/** Phase UI: the 40 px circle at the start of an activity row: teal for in, warm for tips, pale for out. */
export function ActivityIcon({ tone, children }: { tone: ActivityTone; children?: ReactNode }) {
  return (
    <span
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full [&_svg]:h-[18px] [&_svg]:w-[18px]",
        tone === "in" && "bg-accent/14 text-accent",
        tone === "tip" && "bg-warning/14 text-warning",
        tone === "out" && "bg-light/10 text-light"
      )}
      aria-hidden="true"
    >
      {children ?? (tone === "in" ? <ArrowDownLeft strokeWidth={2.2} /> : tone === "tip" ? <Heart strokeWidth={2.2} /> : <ArrowUpRight strokeWidth={2.2} />)}
    </span>
  );
}

export function DirectionIcon({ direction }: { direction: "in" | "out" }) {
  return <ActivityIcon tone={direction} />;
}

/**
 * Phase UI: one row of the Activity design (also the wallet home's latest
 * activity and a coin's history): icon, a 14 / 600 title over a 12 px muted
 * line, the amount (teal when it came in) over an 11 px time. A status badge
 * shows under the time until the transfer is confirmed.
 */
export function ActivityRow({
  href,
  label,
  icon,
  title,
  sub,
  amount,
  amountIn,
  time,
  status,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  title: ReactNode;
  sub: ReactNode;
  amount: ReactNode;
  amountIn: boolean;
  time: string;
  status?: ReactNode;
}) {
  return (
    <Link href={href} aria-label={label} className="flex min-h-[64px] items-center gap-3 py-3 transition-opacity duration-fast hover:opacity-90">
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold text-text">{title}</span>
        <span className="truncate text-xs text-text-muted">{sub}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
        <span className={cn("text-sm font-bold tabular-nums", amountIn ? "text-accent" : "text-text")}>{amount}</span>
        <span className="text-[11px] text-text-muted">{time}</span>
        {status}
      </span>
    </Link>
  );
}

/** The review list: a surface card of label and value rows. */
export function ReviewList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("flex flex-col divide-y divide-border-row rounded-card border border-border bg-surface px-4", className)}>{children}</dl>;
}

export function ReviewRow({ label, children, large }: { label: string; children: ReactNode; large?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-[13px]">
      <dt className="shrink-0 text-sm text-text-muted">{label}</dt>
      <dd className={cn("flex min-w-0 flex-1 justify-end text-right text-text", large ? "text-2xl font-extrabold tabular-nums" : "text-sm")}>{children}</dd>
    </div>
  );
}

/** A person on Beryl, as the recipient or the other side of a transfer. */
export function PersonLine({ person }: { person: PersonView }) {
  return (
    <span className="flex items-center gap-2">
      <Avatar src={person.avatarUrl} name={person.name} size="md" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-text">{person.name}</span>
        <span className="truncate text-xs text-text-muted">@{person.username}</span>
      </span>
    </span>
  );
}

/** A full address or hash in monospace, wrapping, with a copy button. */
export function CopyableCode({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <span className="flex items-start justify-end gap-2">
      <code className="min-w-0 break-all text-left font-mono text-[13px] text-text-2">{value}</code>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => toast({ title: `Couldn't copy the ${label.toLowerCase()}`, tone: "error" })
          )
        }
        className="-my-2.5 inline-flex min-h-tap min-w-tap shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold text-accent-text hover:text-accent-hover"
        aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
      >
        {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

export function ExplorerLink({ href, name, children }: { href: string; name: string; children?: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-tap items-center gap-1.5 text-sm font-medium text-accent-text hover:underline">
      {children ?? `View transaction on ${name}`} <ExternalLink className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export function shortAddress(a: string): string {
  return a.length > 14 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a;
}

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "This can't be undone" (DESIGN_SPEC.md section 9, rule 3). */
export const IRREVERSIBLE = "Transactions can't be reversed. Check the address.";
