"use client";

import { ActivityRow, formatWhen } from "@/components/beryva/send/parts";
import { NairaDirectionIcon, NairaStatusBadge } from "@/components/beryva/naira/parts";
import type { NairaActivityView, NairaOpView } from "@/types/beryva-naira";

/** A naira row in a list: the naira home, and the shared history. Phase UI: the Activity design's row. */
export function NairaRow({ item, timeOnly }: { item: NairaOpView | NairaActivityView; timeOnly?: boolean }) {
  const isView = "opId" in item;
  const id = isView ? item.opId : item.transferId;
  const amount = isView ? (item.direction === "out" ? item.totalFormatted : item.amountFormatted) : item.amountFormatted;
  const at = isView ? item.createdAt : item.at;
  const status: NairaOpView["status"] = isView ? item.status : item.status === "confirmed" ? "completed" : item.status === "failed" ? "failed" : "processing";
  return (
    <ActivityRow
      href={`/wallet/naira/op/${id}`}
      label={`${item.title}: ${item.direction === "in" ? "plus" : "minus"} ${amount}, ${status === "completed" ? "done" : status}`}
      icon={<NairaDirectionIcon direction={item.direction} />}
      title={item.title}
      sub="Naira"
      amount={`${item.direction === "in" ? "+" : "−"}${amount}`}
      amountIn={item.direction === "in"}
      time={timeOnly ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : formatWhen(at)}
      status={status === "completed" ? undefined : <NairaStatusBadge status={status} />}
    />
  );
}
