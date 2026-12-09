"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { NotificationItem } from "@/components/notifications/notification-item";
import { DesktopNotificationsPrompt } from "@/components/notifications/desktop-notifications-toggle";
import { CountBadge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
  useUnreadNotificationCount,
} from "@/hooks/use-notifications";

const PANEL_SIZE = 8;

interface NotificationBellProps {
  /**
   * Phase UI: "icon": the 44 px round button in a page's top bar under 1024 px
   * (the panel is a bottom sheet on phones, a panel at the top right on tablets).
   * "row": the side menu row with the word "Notifications" from 1024 px (the
   * panel opens beside the menu). "rail" is kept as an alias of "icon".
   */
  variant?: "icon" | "rail" | "row";
  active?: boolean;
}

/** Phase 11 — the bell: unread badge and a panel of the latest notifications. D-1 moved it into the navigation shell. */
export function NotificationBell({ variant = "icon", active = false }: NotificationBellProps) {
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

  const label = unread > 0 ? `Notifications, ${unread} unread` : "Notifications";
  const badge = <CountBadge count={unread} />;

  return (
    <div ref={ref} className={cn("relative", variant === "row" && "w-full")}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        className={cn(
          "relative flex items-center transition-colors duration-fast",
          variant !== "row" && "h-11 w-11 justify-center rounded-full border border-line/[0.14] bg-surface text-light hover:bg-surface-raised",
          variant === "row" && "h-11 w-full gap-3 rounded-[14px] px-3 text-sm font-semibold hover:bg-surface",
          variant === "row" && (active || open ? "bg-accent/12 text-text" : "text-text-2"),
          variant !== "row" && open && "bg-surface-raised text-text"
        )}
      >
        <Bell className={cn(variant === "row" ? "h-5 w-5" : "h-5 w-5", variant === "row" && (active || open ? "text-accent" : "text-text-muted"))} aria-hidden="true" />
        {variant === "row" ? (
          <>
            <span className="flex-1 text-left">Notifications</span>
            {badge}
          </>
        ) : (
          unread > 0 && (
            <span className="absolute right-[7px] top-[7px] flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-extrabold leading-none text-on-accent">
              {unread > 99 ? "99+" : unread}
            </span>
          )
        )}
      </button>
      {open && <NotificationPanel anchor={variant === "row" ? "menu" : "bar"} onNavigate={() => setOpen(false)} />}
    </div>
  );
}

function NotificationPanel({ onNavigate, anchor }: { onNavigate: () => void; anchor: "menu" | "bar" }) {
  const query = useNotifications(PANEL_SIZE);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const items = query.data?.pages[0]?.items ?? [];
  const unread = query.data?.pages[0]?.unreadCount ?? 0;

  return (
    <>
      <div aria-hidden="true" className="fixed inset-0 z-popover bg-bg-deep/75 sm:hidden" onClick={onNavigate} />
      <div
        role="region"
        aria-label="Notifications panel"
        className={cn(
          "z-popover flex animate-slide-up flex-col border border-border bg-surface shadow-overlay",
          // Phone: a full-width sheet. Wider: a 360 px panel under the top bar, or beside the side menu.
          "fixed inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl p-2 pb-[max(8px,env(safe-area-inset-bottom))]",
          "sm:bottom-auto sm:top-4 sm:max-h-[calc(100dvh-32px)] sm:w-[360px] sm:rounded-xl sm:pb-2",
          anchor === "menu" ? "sm:left-[calc(theme(spacing.sidebar)+8px)] sm:right-auto" : "sm:left-auto sm:right-4"
        )}
      >
        <div className="mb-1 flex items-center justify-between py-1 pl-3 pr-1">
          <h2 className="text-section text-text">Notifications</h2>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => markAll.mutate()}
              className="h-11 rounded-full px-3 text-[13px] font-semibold text-accent-text hover:bg-surface-raised"
            >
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
          <p className="px-3 py-6 text-center text-sm text-text-muted">No notifications yet</p>
        ) : (
          <div className="flex min-h-0 flex-col overflow-y-auto">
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
        <Link
          href="/notifications"
          onClick={onNavigate}
          className="mt-1 flex h-11 items-center justify-center rounded text-sm font-medium text-accent-text hover:bg-surface-raised"
        >
          View all notifications
        </Link>
      </div>
    </>
  );
}
