"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { NotificationItem } from "@/components/notifications/notification-item";
import { DesktopNotificationsPrompt } from "@/components/notifications/desktop-notifications-toggle";
import { Spinner } from "@/components/ui/spinner";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadNotificationCount,
} from "@/hooks/use-notifications";

const PANEL_SIZE = 8;

/** Phase 11 — the top-nav bell: unread badge and a dropdown of the latest notifications (mockup-2). */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const { data: count } = useUnreadNotificationCount();
  const unread = count?.unreadCount ?? 0;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        className="relative rounded p-2 hover:bg-surface-elevated"
      >
        <Bell className="h-5 w-5 text-text" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-error px-1 text-[10px] font-medium text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && <NotificationPanel onNavigate={() => setOpen(false)} />}
    </div>
  );
}

function NotificationPanel({ onNavigate }: { onNavigate: () => void }) {
  const query = useNotifications(PANEL_SIZE);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const items = query.data?.pages[0]?.items ?? [];
  const unread = query.data?.pages[0]?.unreadCount ?? 0;

  return (
    // Fixed below sm: the nav scrolls sideways there and would clip an absolutely positioned panel.
    <div className="fixed inset-x-4 top-14 z-40 mt-2 rounded-lg border border-border bg-surface p-2 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-80 sm:max-w-[calc(100vw-2rem)]">
      <div className="mb-1 flex items-center justify-between px-2 py-1">
        <h2 className="font-medium text-text">Notifications</h2>
        {unread > 0 && (
          <button type="button" onClick={() => markAll.mutate()} className="text-xs font-medium text-primary hover:underline">
            Mark all read
          </button>
        )}
      </div>
      <DesktopNotificationsPrompt />
      {query.isLoading ? (
        <div className="flex justify-center py-6">
          <Spinner className="h-5 w-5" />
        </div>
      ) : items.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-text-muted">No notifications yet</p>
      ) : (
        <div className="flex max-h-96 flex-col overflow-y-auto">
          {items.map((n) => (
            <NotificationItem
              key={n.notificationId}
              notification={n}
              compact
              onOpen={(item) => {
                if (!item.read) markRead.mutate(item.notificationId);
                onNavigate();
              }}
            />
          ))}
        </div>
      )}
      <Link href="/notifications" onClick={onNavigate} className="mt-1 block rounded p-2 text-center text-sm font-medium text-primary hover:bg-surface-elevated">
        View all notifications
      </Link>
    </div>
  );
}
