"use client";

import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { FollowButton } from "@/components/follow/follow-button";
import { personalProfileFollowCacheUpdater } from "@/hooks/use-follow";
import { cn } from "@/lib/utils";
import type { PersonalProfileSummary } from "@/types/api";

interface PersonalProfileActionsProps {
  profile: PersonalProfileSummary;
  /** The query holding { profile } — updated optimistically on follow/unfollow. */
  queryKeyToUpdate: readonly unknown[];
  /** "full" (profile page) shows a relationship caption under the buttons, as in docs/design mockup-3 "Profile states". */
  variant?: "full" | "compact";
}

function captionFor(rel: PersonalProfileSummary["relationship"]): string {
  if (rel.isBlocked) return "You have blocked this user";
  if (rel.isFriend) return "Friends (mutual follow)";
  if (rel.isFollowing) return "Following";
  if (rel.isFollowedBy) return "Follows you";
  return "Not following";
}

/**
 * Phase 8 — Follow / Following / Friends / Blocked state plus a Message
 * action. Renders only from the relationship the server computed
 * (profile.service.ts): Message appears exactly when the server's
 * canMessage allows it (friends, or the target's whoCanMessage policy);
 * the chat route re-checks it regardless.
 */
export function PersonalProfileActions({ profile, queryKeyToUpdate, variant = "full" }: PersonalProfileActionsProps) {
  const rel = profile.relationship;
  if (rel.isSelf) return null;

  return (
    <div className={cn("flex flex-col gap-1", variant === "full" ? "items-center" : "items-end")}>
      <div className="flex items-center gap-2">
        <FollowButton
          targetUserId={profile.userId}
          relationship={rel}
          queryKeyToUpdate={queryKeyToUpdate}
          cacheUpdater={personalProfileFollowCacheUpdater}
        />
        {rel.canMessage && !rel.isBlocked && (
          <Link
            href={`/chat/new?userId=${profile.userId}`}
            className={buttonVariants({ variant: "primary", size: "sm" })}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> Message
          </Link>
        )}
      </div>
      {variant === "full" && <p className="text-xs text-text-muted">{captionFor(rel)}</p>}
    </div>
  );
}
