"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Phone, Users, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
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

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <h1 className="mb-3 text-xl font-semibold text-text">Calls</h1>
      <div role="tablist" aria-label="Filter calls" className="mb-3 flex gap-2">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            role="tab"
            type="button"
            aria-selected={filter === tab.value}
            onClick={() => setFilter(tab.value)}
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              filter === tab.value ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-text-muted hover:text-text"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {history.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-6 w-6" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState title="No calls yet" description="Calls you make and receive show up here." />
      ) : (
        <ul>
          {items.map((call) => {
            const missed = isMissedFor(call);
            const Icon = call.type === "video" ? Video : Phone;
            // Phase 12c: group calls show the group, who started it and how many joined.
            const group = call.group ?? null;
            const title = group ? group.name : call.peer.name;
            return (
              <li key={call.callId} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-surface-elevated">
                <Avatar src={group ? group.avatarUrl : call.peer.avatarUrl} name={title} size="md" />
                <div className="min-w-0 flex-1">
                  <p className={cn("flex items-center gap-1 truncate font-medium", missed ? "text-error" : "text-text")}>
                    {group && <Users className="h-3.5 w-3.5 shrink-0" aria-label="Group call" />}
                    <span className="truncate">{title}</span>
                  </p>
                  <p className="flex items-center gap-1 text-xs text-text-muted">
                    {call.direction === "outgoing" ? (
                      <ArrowUpRight className="h-3.5 w-3.5" aria-label="Outgoing" />
                    ) : (
                      <ArrowDownLeft className={cn("h-3.5 w-3.5", missed && "text-error")} aria-label="Incoming" />
                    )}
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
                <span className={cn("text-xs", missed ? "text-error" : "text-text-muted")}>{describeCallOutcome(call)}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={group ? `Call ${group.name} again (${call.type})` : `Call ${call.peer.name} back (${call.type})`}
                  disabled={!actions || inCall}
                  onClick={() =>
                    void (group ? actions?.startGroupCall(group, call.type) : actions?.startCall(call.peer, call.type))
                  }
                >
                  <Icon className={cn("h-5 w-5", missed ? "text-error" : "text-primary")} aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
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
