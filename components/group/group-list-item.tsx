import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { isMediaKind, MEDIA_KIND_LABELS } from "@/lib/media-config";
import type { GroupListItem as GroupListItemType } from "@/types/api";

interface GroupListItemProps {
  group: GroupListItemType;
}

function formatPreview(lastMessage: GroupListItemType["lastMessage"]): string {
  if (!lastMessage) return "No messages yet";
  // Phase 10: deleted for everyone.
  if (lastMessage.isDeleted) return lastMessage.isMine ? "🚫 You deleted this message" : "🚫 This message was deleted";
  const prefix = lastMessage.isMine ? "You: " : "";
  // Phase 7: a caption-less media message has no text — label it by type.
  const fallback = isMediaKind(lastMessage.type) ? MEDIA_KIND_LABELS[lastMessage.type] : "[Message]";
  return `${prefix}${lastMessage.text ?? fallback}`;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  return isToday
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function GroupListItem({ group }: GroupListItemProps) {
  return (
    <Link
      href={`/groups/${group.groupId}`}
      className="flex items-center gap-3 rounded-lg p-3 hover:bg-surface-elevated"
    >
      <Avatar src={group.avatarUrl} name={group.name} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate font-medium text-text">{group.name}</p>
          <span className="shrink-0 text-xs text-text-muted">
            {group.lastMessage ? formatTime(group.lastMessage.createdAt) : ""}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm text-text-muted">{formatPreview(group.lastMessage)}</p>
          {group.unreadCount > 0 && (
            <span
              className={cn(
                "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground"
              )}
            >
              {group.unreadCount > 99 ? "99+" : group.unreadCount}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
