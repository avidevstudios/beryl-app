import Link from "next/link";
import { Bell, BellOff, Phone, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { inboxPreview } from "@/lib/notifications";
import type { InboxItem } from "@/types/api";

function formatTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  return isToday
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

interface InboxRowProps {
  item: InboxItem;
  isTyping: boolean;
  onToggleMute: (item: InboxItem) => void;
}

/** Phase 11 — one chat or group in the unified list (mockup-1 "Chats"). */
export function InboxRow({ item, isTyping, onToggleMute }: InboxRowProps) {
  const time = item.lastMessage?.createdAt ?? null;
  return (
    <div className="group relative flex items-center rounded-lg hover:bg-surface-elevated">
      <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-3 p-3">
        <Avatar src={item.avatarUrl} name={item.name} size="lg" online={item.kind === "chat" ? item.isOnline : undefined} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 font-medium text-text">
              <span className="truncate">{item.name}</span>
              {item.activeCall && (
                // Phase 12c: a call is going on in this group.
                <span
                  className="flex shrink-0 items-center gap-0.5 rounded-full bg-success/15 px-1.5 text-xs font-normal text-success"
                  aria-label={`Ongoing ${item.activeCall.type} call, ${item.activeCall.participantCount} in call`}
                >
                  {item.activeCall.type === "video" ? <Video className="h-3 w-3" aria-hidden="true" /> : <Phone className="h-3 w-3" aria-hidden="true" />}
                  {item.activeCall.participantCount}
                </span>
              )}
              {item.isMuted && <BellOff className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-label="Muted" />}
            </p>
            <span className="shrink-0 text-xs text-text-muted">{time ? formatTime(time) : ""}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <p className={cn("truncate text-sm", isTyping ? "text-primary" : "text-text-muted")}>
              {isTyping ? "typing…" : inboxPreview(item)}
            </p>
            {item.unreadCount > 0 && (
              <span
                className={cn(
                  "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-medium",
                  item.isMuted ? "bg-text-muted/30 text-text" : "bg-primary text-primary-foreground"
                )}
                aria-label={`${item.unreadCount} unread`}
              >
                {item.unreadCount > 99 ? "99+" : item.unreadCount}
              </span>
            )}
          </div>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => onToggleMute(item)}
        aria-label={item.isMuted ? `Unmute ${item.name}` : `Mute ${item.name}`}
        title={item.isMuted ? "Unmute" : "Mute"}
        className="mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface focus:opacity-100 md:opacity-0 md:group-hover:opacity-100"
      >
        {item.isMuted ? <Bell className="h-4 w-4" aria-hidden="true" /> : <BellOff className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}
