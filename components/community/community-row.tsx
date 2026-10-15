import Link from "next/link";
import { Lock, Users } from "lucide-react";
import { JoinButton } from "@/components/community/join-button";
import { CommunityAvatar } from "@/components/community/community-avatar";
import { formatCompactCount } from "@/lib/channel-config";
import type { CommunityItem } from "@/types/api";

/** Phase C-2: a community in discovery and lists: avatar, name, topic, members, and Join. */
export function CommunityRow({ community }: { community: CommunityItem }) {
  return (
    <li className="flex items-center gap-3 border-b-hairline border-border px-gutter py-3">
      <Link
        href={`/channels/c/${community.slug}`}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <CommunityAvatar community={community} size={48} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate font-medium text-text">
            {community.name}
            {community.joinType === "request" && (
              <Lock
                className="h-3.5 w-3.5 shrink-0 text-text-muted"
                role="img"
                aria-label="Ask to join"
              />
            )}
          </span>
          <span className="flex items-center gap-1 text-sm text-text-muted">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            {formatCompactCount(community.memberCount)}{" "}
            {community.memberCount === 1 ? "member" : "members"} ·{" "}
            {community.topicLabel}
          </span>
          {community.description && (
            <span className="mt-0.5 line-clamp-1 text-sm text-text-muted">
              {community.description}
            </span>
          )}
        </span>
      </Link>
      <JoinButton community={community} size="sm" quiet />
    </li>
  );
}
