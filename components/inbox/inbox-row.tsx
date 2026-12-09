import Link from "next/link";
import { Bell, BellOff, Phone, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { inboxPreview } from "@/lib/notifications";
import type { InboxItem } from "@/types/api";
import { CountBadge } from "@/components/ui/badge";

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
  /** The chat open beside the list (laptop two-pane). */
  selected?: boolean;
}

/**
 * Phase 11 — one chat or group in the unified list.
 * Phase UI: the Chats design row: 48 px avatar (teal ring when someone is
 * online), name 15 / 600, last message 13 muted, time in teal while unread,
 * a teal count badge; a 1 px row line.
 */
export function InboxRow({ item, isTyping, onToggleMute, selected = false }: InboxRowProps) {
  const time = item.lastMessage?.createdAt ?? null;
  const unread = item.unreadCount > 0 && !item.isMuted;
  return (
    <div className={cn("group relative flex items-center border-b border-line/[0.08] transition-colors duration-fast", selected ? "-mx-2 rounded-[14px] bg-surface px-2" : "hover:bg-surface/50")}>
      <Link href={item.href} aria-current={selected ? "page" : undefined} className="flex min-w-0 flex-1 items-center gap-3 px-0.5 py-[11px]">
        <Avatar src={item.avatarUrl} name={item.name} size="lg" ring={item.kind === "chat" && item.isOnline === true} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold text-text">
              <span className="truncate">{item.name}</span>
              {item.activeCall && (
                // Phase 12c: a call is going on in this group.
                <span
                  className="flex h-6 shrink-0 items-center gap-1 rounded-full bg-accent/12 px-2 text-xs font-semibold text-accent-text"
                  aria-label={`Ongoing ${item.activeCall.type} call, ${item.activeCall.participantCount} in call`}
                >
                  {item.activeCall.type === "video" ? <Video className="h-3.5 w-3.5" aria-hidden="true" /> : <Phone className="h-3.5 w-3.5" aria-hidden="true" />}
                  {item.activeCall.participantCount}
                </span>
              )}
              {item.isMuted && <BellOff className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-label="Muted" />}
            </p>
            <span className={cn("shrink-0 text-xs", unread ? "text-accent-text" : "text-text-muted")}>{time ? formatTime(time) : ""}</span>
          </div>
          <div className="mt-[3px] flex items-center justify-between gap-2">
            <p className={cn("truncate text-[13px]", isTyping ? "text-accent-text" : "text-text-muted")}>{isTyping ? "typing…" : inboxPreview(item)}</p>
            <CountBadge count={item.unreadCount} muted={item.isMuted} label={`${item.unreadCount} unread`} />
          </div>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => onToggleMute(item)}
        aria-label={item.isMuted ? `Unmute ${item.name}` : `Mute ${item.name}`}
        title={item.isMuted ? "Unmute" : "Mute"}
        className="ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-surface hover:text-text focus-visible:opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
      >
        {item.isMuted ? <Bell className="h-4 w-4" aria-hidden="true" /> : <BellOff className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}
