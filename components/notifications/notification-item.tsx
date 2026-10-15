"use client";

import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { describeNotification, formatRelativeTime } from "@/lib/notifications";
import type { AppNotification } from "@/types/api";
import { DotBadge } from "@/components/ui/badge";

interface NotificationItemProps {
  notification: AppNotification;
  onOpen: (notification: AppNotification) => void;
  compact?: boolean;
}

/** Phase 11 — one row of mockup-2 "Notifications": avatar, bold name + action, relative time, unread dot. */
export function NotificationItem({ notification, onOpen, compact }: NotificationItemProps) {
  const router = useRouter();
  const { actorName, action } = describeNotification(notification);

  return (
    <button
      type="button"
      onClick={() => {
        onOpen(notification);
        if (notification.href) router.push(notification.href);
      }}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg text-left hover:bg-surface-elevated",
        compact ? "p-2" : "p-3",
        !notification.read && "bg-primary/5"
      )}
    >
      <Avatar src={notification.actor?.avatarUrl ?? null} name={actorName} size="sm" />
      <span className="min-w-0 flex-1 text-sm text-text">
        <span className="font-medium">{actorName}</span> <span className="text-text-muted">{action}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-xs text-text-muted">{formatRelativeTime(notification.createdAt)}</span>
        {!notification.read && <DotBadge label="Unread" />}
      </span>
    </button>
  );
}
