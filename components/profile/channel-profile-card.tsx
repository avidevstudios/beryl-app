import Link from "next/link";
import { VerifiedNameBadge } from "@/components/profile/verified-name-badge";
import { Avatar } from "@/components/ui/avatar";
import { FollowButton } from "@/components/follow/follow-button";
import type { ChannelProfileSummary } from "@/types/api";

interface ChannelProfileCardProps {
  channel: ChannelProfileSummary;
  queryKeyToUpdate: readonly unknown[];
  onMessage?: () => void;
  /** "compact" for search-result rows, "full" for the standalone profile page. */
  variant?: "compact" | "full";
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function ChannelProfileCard({
  channel,
  queryKeyToUpdate,
  onMessage,
  variant = "compact",
}: ChannelProfileCardProps) {
  const href = `/channel/${channel.username}`;

  if (variant === "compact") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg p-3 hover:bg-surface-elevated">
        <Link href={href} className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar src={channel.avatarUrl} name={channel.displayName} size="md" />
          <div className="min-w-0">
            <p className="truncate font-medium text-text">{channel.displayName}</p>
            <p className="truncate text-sm text-text-muted">
              @{channel.username} · {formatCount(channel.followerCount)} followers
            </p>
          </div>
        </Link>
        {channel.relationship && (
          <FollowButton
            targetUserId={channel.userId}
            relationship={channel.relationship}
            queryKeyToUpdate={queryKeyToUpdate}
            onMessage={onMessage}
          />
        )}
      </div>
    );
  }

  return (
    <div className="relative flex flex-col items-center gap-3 px-6 py-8 text-center">
      {channel.coverUrl && (
        <div
          className="absolute inset-x-0 top-0 h-32 bg-cover bg-center opacity-90"
          style={{ backgroundImage: `url(${channel.coverUrl})` }}
        />
      )}
      <Avatar src={channel.avatarUrl} name={channel.displayName} size="xl" className="z-10 ring-4 ring-background" />
      <div className="z-10">
        <h1 className="text-xl font-semibold text-text">{channel.displayName}</h1>
        <p className="text-text-muted">@{channel.username}</p>
        {channel.verifiedName && <VerifiedNameBadge name={channel.verifiedName} />}
      </div>
      {channel.bio && <p className="z-10 max-w-sm text-sm text-text">{channel.bio}</p>}
      <div className="z-10 flex gap-6 text-sm">
        <Link href={`/u/${channel.userId}/following`} className="text-center hover:underline">
          <p className="font-semibold text-text">{formatCount(channel.followingCount)}</p>
          <p className="text-text-muted">Following</p>
        </Link>
        <Link href={`/u/${channel.userId}/followers`} className="text-center hover:underline">
          <p className="font-semibold text-text">{formatCount(channel.followerCount)}</p>
          <p className="text-text-muted">Followers</p>
        </Link>
        <div>
          <p className="font-semibold text-text">{formatCount(channel.videoCount)}</p>
          <p className="text-text-muted">Posts</p>
        </div>
      </div>
      {channel.relationship && (
        <div className="z-10">
          <FollowButton
            targetUserId={channel.userId}
            relationship={channel.relationship}
            queryKeyToUpdate={queryKeyToUpdate}
            onMessage={onMessage}
          />
        </div>
      )}
    </div>
  );
}
