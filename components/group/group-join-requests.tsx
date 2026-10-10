"use client";

import { Check, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useGroupJoinRequests, useReviewJoinRequest } from "@/hooks/use-group-invites";
import { ApiError } from "@/lib/api-client";

interface GroupJoinRequestsProps {
  groupId: string;
  onError: (message: string) => void;
}

/** Phase 12 — pending join requests with Approve / Decline (admins only; the server enforces it). */
export function GroupJoinRequests({ groupId, onError }: GroupJoinRequestsProps) {
  const { data } = useGroupJoinRequests(groupId);
  const review = useReviewJoinRequest(groupId);
  const requests = data?.requests ?? [];
  if (requests.length === 0) return null;

  const decide = (userId: string, decision: "approve" | "decline") =>
    review.mutate(
      { userId, decision },
      {
        onError: (err) =>
          onError(err instanceof ApiError ? err.message : decision === "approve" ? "Couldn't approve." : "Couldn't decline."),
      }
    );

  return (
    <section className="mt-6" aria-label="Join requests">
      <h2 className="mb-2 px-3 text-sm font-medium text-text-muted">Join requests ({requests.length})</h2>
      {requests.map((r) => (
        <div key={r.userId} className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface-elevated">
          <Avatar src={r.avatarUrl} name={r.name} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-text">{r.name}</p>
            <p className="truncate text-xs text-text-muted">
              @{r.username} · {r.via === "link" ? "via invite link" : `added by ${r.invitedBy?.name ?? "a member"}`}
            </p>
          </div>
          <Button size="sm" onClick={() => decide(r.userId, "approve")} disabled={review.isPending} aria-label={`Approve ${r.name}`}>
            <Check className="h-4 w-4" aria-hidden="true" /> Approve
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => decide(r.userId, "decline")}
            disabled={review.isPending}
            aria-label={`Decline ${r.name}`}
          >
            <X className="h-4 w-4" aria-hidden="true" /> Decline
          </Button>
        </div>
      ))}
    </section>
  );
}
