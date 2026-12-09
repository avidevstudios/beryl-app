"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Phone, PhoneCall, Users, Video } from "lucide-react";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { SectionLabel, backButtonClass } from "@/components/ui/top-bar";
import { Avatar } from "@/components/ui/avatar";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { formatCallDuration } from "@/components/calls/call-screen";
import { useCallHistory, type CallHistoryFilter } from "@/hooks/use-calls";
import { useCallStore } from "@/store/call-store";
import { cn } from "@/lib/utils";
import type { CallView } from "@/types/api";

const TABS: { value: CallHistoryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "missed", label: "Missed" },
  { value: "incoming", label: "Incoming" },
  { value: "outgoing", label: "Outgoing" },
];

/** What the callee missed (no answer, the caller hung up while ringing, or they were busy). */
export function isMissedFor(call: Pick<CallView, "direction" | "status">): boolean {
  return call.direction === "incoming" && (call.status === "missed" || call.status === "cancelled" || call.status === "busy");
}

export function describeCallOutcome(call: Pick<CallView, "direction" | "status" | "durationSeconds">): string {
  if (call.status === "ended") return formatCallDuration(call.durationSeconds ?? 0);
  if (isMissedFor(call)) return "Missed";
  switch (call.status) {
    case "declined":
      return "Declined";
    case "cancelled":
      return "Cancelled";
    case "missed":
      return "No answer";
    case "busy":
      return "Busy";
    default:
      return "";
  }
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** Phase 12b — the Calls panel (docs/design mockup-1): All / Missed / Incoming / Outgoing, with call back. */
export function CallHistory() {
  const [filter, setFilter] = useState<CallHistoryFilter>("all");
  const history = useCallHistory(filter);
  const actions = useCallStore((s) => s.actions);
  const inCall = useCallStore((s) => Boolean(s.call && s.call.phase !== "ended"));
  const items = history.data?.pages.flatMap((p) => p.items) ?? [];

  // Phase UI: the Calls design: Recent in a card, red name and line for a missed call, a round call-back button.
  return (
    <div className="mx-auto max-w-lg px-gutter pb-6 pt-6">
      <MainTopBar
        title="Calls"
        actions={
          <Link href="/search" aria-label="New call" className={backButtonClass}>
            <PhoneCall className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
      />
      <Tabs label="Filter calls" items={TABS} value={filter} onChange={setFilter} className="mt-[18px]" />

      {history.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-6 w-6" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<Phone aria-hidden="true" />} title="No calls yet" description="Calls you make and receive show up here. Start one from a chat." />
      ) : (
        <>
          <SectionLabel as="h2">Recent</SectionLabel>
          <ul className="card-list">
            {items.map((call) => {
              const missed = isMissedFor(call);
              const Icon = call.type === "video" ? Video : Phone;
              // Phase 12c: group calls show the group, who started it and how many joined.
              const group = call.group ?? null;
              const title = group ? group.name : call.peer.name;
              return (
                <li key={call.callId} className="flex min-h-[70px] items-center gap-3 py-3">
                  <Avatar src={group ? group.avatarUrl : call.peer.avatarUrl} name={title} size="lg" className="h-[46px] w-[46px]" />
                  <div className="min-w-0 flex-1">
                    <p className={cn("flex items-center gap-1 truncate text-[15px] font-semibold", missed ? "text-danger" : "text-text")}>
                      {group && <Users className="h-3.5 w-3.5 shrink-0" aria-label="Group call" />}
                      <span className="truncate">{title}</span>
                    </p>
                    <p className={cn("flex flex-wrap items-center gap-x-1 text-xs", missed ? "text-danger" : "text-text-muted")}>
                      {call.direction === "outgoing" ? (
                        <ArrowUpRight className="h-3.5 w-3.5" aria-label="Outgoing" />
                      ) : (
                        <ArrowDownLeft className="h-3.5 w-3.5" aria-label="Incoming" />
                      )}
                      <span>{describeCallOutcome(call) || (call.direction === "outgoing" ? "Outgoing" : "Incoming")}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatWhen(call.startedAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{call.type === "video" ? "Video" : "Voice"}</span>
                      {group && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {call.direction === "incoming" ? `${call.peer.name}, ` : ""}
                            {call.participantCount ?? 0} {call.participantCount === 1 ? "person" : "people"}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={cn(backButtonClass, "disabled:opacity-40", missed ? "text-danger" : "text-accent")}
                    aria-label={group ? `Call ${group.name} again (${call.type})` : `Call ${call.peer.name} back (${call.type})`}
                    disabled={!actions || inCall}
                    onClick={() =>
                      void (group ? actions?.startGroupCall(group, call.type) : actions?.startCall(call.peer, call.type))
                    }
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {history.hasNextPage && (
        <div className="mt-3 flex justify-center">
          <Button variant="ghost" size="sm" onClick={() => void history.fetchNextPage()} disabled={history.isFetchingNextPage}>
            {history.isFetchingNextPage && <Spinner />}
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}
