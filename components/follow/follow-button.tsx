"use client";

import { Check, UserPlus, MessageCircle, Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useFollowMutation, type FollowCacheUpdater } from "@/hooks/use-follow";
import type { ChannelProfileSummary } from "@/types/api";

interface FollowButtonProps {
  targetUserId: string;
  relationship: NonNullable<ChannelProfileSummary["relationship"]>;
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
        <Ban className="h-4 w-4" /> Blocked
      </Button>
    );
  }

  if (relationship.isFriend) {
    return (
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled>
          <Check className="h-4 w-4" /> Friends
        </Button>
        {relationship.canMessage && onMessage && (
          <Button variant="primary" size="sm" onClick={onMessage}>
            <MessageCircle className="h-4 w-4" /> Message
          </Button>
        )}
      </div>
    );
  }

  if (relationship.isFollowing) {
    return (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => mutation.mutate(false)}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? <Spinner /> : <Check className="h-4 w-4" />}
        Following
      </Button>
    );
  }

  return (
    <Button variant="primary" size="sm" onClick={() => mutation.mutate(true)} disabled={mutation.isPending}>
      {mutation.isPending ? <Spinner /> : <UserPlus className="h-4 w-4" />}
      Follow
    </Button>
  );
}
