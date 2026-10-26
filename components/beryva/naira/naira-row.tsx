"use client";

import Link from "next/link";
import { formatWhen } from "@/components/beryva/send/parts";
import { NairaDirectionIcon, NairaStatusBadge } from "@/components/beryva/naira/parts";
import { cn } from "@/lib/utils";
import type { NairaActivityView, NairaOpView } from "@/types/beryva-naira";

/** A naira row in a list: the naira home, and the shared history. */
export function NairaRow({ item }: { item: NairaOpView | NairaActivityView }) {
  const isView = "opId" in item;
  const id = isView ? item.opId : item.transferId;
  const amount = isView ? (item.direction === "out" ? item.totalFormatted : item.amountFormatted) : item.amountFormatted;
  const at = isView ? item.createdAt : item.at;
  const status: NairaOpView["status"] = isView ? item.status : item.status === "confirmed" ? "completed" : item.status === "failed" ? "failed" : "processing";
  return (
    <Link
      href={`/wallet/naira/op/${id}`}
      className="flex min-h-[72px] items-center gap-3 border-b-hairline border-border px-1 py-3 hover:bg-surface/60"
      aria-label={`${item.title}: ${item.direction === "in" ? "plus" : "minus"} ${amount}, ${status === "completed" ? "done" : status}`}
    >
      <NairaDirectionIcon direction={item.direction} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-base font-medium text-text">{item.title}</span>
          <span className={cn("shrink-0 font-medium tabular-nums", item.direction === "in" ? "text-success" : "text-text")}>
            {item.direction === "in" ? "+" : "−"}
            {amount}
          </span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm text-text-muted">{formatWhen(at)} · Naira</span>
          <NairaStatusBadge status={status} />
        </span>
      </span>
    </Link>
  );
}
