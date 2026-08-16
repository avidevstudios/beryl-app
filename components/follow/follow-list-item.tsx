import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { FollowButton } from "@/components/follow/follow-button";
import { createFollowListCacheUpdater } from "@/hooks/use-follow-list";
import type { FollowListItem as FollowListItemType } from "@/types/api";

interface FollowListItemProps {
  item: FollowListItemType;
  /** The query key of the list this row lives in (e.g. ["followers", ownerUserId]) — needed so the row's optimistic follow update lands in the right cache entry. */
  listQueryKey: readonly unknown[];
}

/**
 * Per docs/architecture.md's identity rule: User is the canonical
 * relationship entity. If this person has activated a channel, the row
 * shows their channel identity and links to their channel profile;
 * otherwise it falls back to their personal name/avatar and links to
 * their personal profile. The server (follow-list.service.ts) already
 * decided which fields to send — this component just renders them.
 */
export function FollowListItem({ item, listQueryKey }: FollowListItemProps) {
  const href = item.hasChannel ? `/channel/${item.username}` : `/u/${item.userId}`;

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-surface-elevated">
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar src={item.avatarUrl} name={item.displayName} size="md" />
        <div className="min-w-0">
          <p className="truncate font-medium text-text">{item.displayName}</p>
          <p className="truncate text-sm text-text-muted">@{item.username}</p>
        </div>
      </Link>
      {!item.relationship.isSelf && (
        <FollowButton
          targetUserId={item.userId}
          relationship={item.relationship}
          queryKeyToUpdate={listQueryKey}
          cacheUpdater={createFollowListCacheUpdater(item.userId)}
        />
      )}
    </div>
  );
}
