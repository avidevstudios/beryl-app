"use client";

import { Check, UserPlus, MessageCircle, Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useFollowMutation, type FollowCacheUpdater } from "@/hooks/use-follow";
import type { ChannelProfileSummary } from "@/types/api";

/** Channel relationship shape, plus the optional isFollowedBy a personal profile also carries (Phase 8: "Follow back"). */
export type FollowRelationship = NonNullable<ChannelProfileSummary["relationship"]> & { isFollowedBy?: boolean };

interface FollowButtonProps {
  targetUserId: string;
  relationship: FollowRelationship;
  queryKeyToUpdate: readonly unknown[];
  onMessage?: () => void;
  /** Defaults to the single-profile cache shape (profileFollowCacheUpdater) — pass a different updater for other cache shapes, e.g. an infinite followers/following list row. */
  cacheUpdater?: FollowCacheUpdater;
}

/**
 * Renders purely from the relationship state the server already computed
 * (relationship.service.ts) — this component makes zero permission
 * decisions of its own. If the mutation is denied (e.g. the target blocked
 * the viewer moments ago), the optimistic update rolls back and the next
 * render reflects the server's real state again.
 */
export function FollowButton({
  targetUserId,
  relationship,
  queryKeyToUpdate,
  onMessage,
  cacheUpdater,
}: FollowButtonProps) {
  const mutation = useFollowMutation(targetUserId, queryKeyToUpdate, cacheUpdater);

  if (relationship.isSelf) return null;

  if (relationship.isBlocked) {
    return (
      <Button variant="secondary" size="sm" disabled>
        <Ban className="h-4 w-4" aria-hidden="true" /> Blocked
      </Button>
    );
  }

  // Phase 8: Message is offered whenever the server's canMessage allows it
  // (friends, or the target's whoCanMessage policy) — not only to friends.
  const messageButton =
    relationship.canMessage && onMessage ? (
      <Button variant="primary" size="sm" onClick={onMessage}>
        <MessageCircle className="h-4 w-4" aria-hidden="true" /> Message
      </Button>
    ) : null;

  let followControl;
  if (relationship.isFriend) {
    followControl = (
      <Button variant="secondary" size="sm" disabled>
        <Check className="h-4 w-4" aria-hidden="true" /> Friends
      </Button>
    );
  } else if (relationship.isFollowing) {
    followControl = (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => mutation.mutate(false)}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? <Spinner /> : <Check className="h-4 w-4" aria-hidden="true" />}
        Following
      </Button>
    );
  } else {
    followControl = (
      <Button variant="primary" size="sm" onClick={() => mutation.mutate(true)} disabled={mutation.isPending}>
        {mutation.isPending ? <Spinner /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}
        {relationship.isFollowedBy ? "Follow back" : "Follow"}
      </Button>
    );
  }

  if (!messageButton) return followControl;
  return (
    <div className="flex gap-2">
      {followControl}
      {messageButton}
    </div>
  );
}
