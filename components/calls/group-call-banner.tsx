"use client";

import { useQuery } from "@tanstack/react-query";
import { Phone, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { useCallStore } from "@/store/call-store";
import type { GroupCallSummary } from "@/types/api";

/** Phase 12c — the group's ongoing call; refreshed by group-call:state (CallManager invalidates this key). */
export function useGroupCall(groupId: string) {
  return useQuery({
    queryKey: ["group-call", groupId],
    queryFn: () => api.get<{ call: GroupCallSummary | null }>(`/api/groups/${groupId}/call`),
    enabled: groupId.length > 0,
  });
}

/** Phase 12c — "Ongoing call · 2 of 4 · Join" at the top of a group chat, for members not in it. */
export function GroupCallBanner({ groupId }: { groupId: string }) {
  const { data } = useGroupCall(groupId);
  const actions = useCallStore((s) => s.actions);
  const inThisCall = useCallStore((s) => s.call?.group?.groupId === groupId && s.call.phase !== "ended");
  const busy = useCallStore((s) => Boolean(s.call && s.call.phase !== "ended"));
  const call = data?.call;
  if (!call || inThisCall) return null;

  const count = call.participants.length;
  const full = count >= call.maxParticipants;
  const Icon = call.type === "video" ? Video : Phone;
  return (
    <div role="status" className="flex items-center gap-3 border-b-hairline border-border bg-surface px-3 py-2 text-sm">
      <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <p className="min-w-0 flex-1 truncate text-text">
        Ongoing {call.type} call · {count} of {call.maxParticipants} in call
        {count > 0 && <span className="text-text-muted"> · {call.participants.map((p) => p.name).join(", ")}</span>}
      </p>
      <Button size="sm" onClick={() => void actions?.joinGroupCall(call)} disabled={!actions || busy || full}>
        {full ? "Full" : "Join"}
      </Button>
    </div>
  );
}
