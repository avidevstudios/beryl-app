"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useInView } from "react-intersection-observer";
import { Bell } from "lucide-react";
import { NotificationItem } from "@/components/notifications/notification-item";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications } from "@/hooks/use-notifications";

/** Phase 11 — all notifications (mockup-2), with mark-all-read. Phase 14: the switches live in Settings → Notifications. */
export default function NotificationsPage() {
  const query = useNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const { ref, inView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = query.data?.pages[0]?.unreadCount ?? 0;

  return (
    <div className="mx-auto max-w-lg">
      <div className="flex items-center justify-between px-4 pt-4">
        <h1 className="text-lg font-semibold text-text">Notifications</h1>
        <Button variant="ghost" size="sm" onClick={() => markAll.mutate()} disabled={unread === 0 || markAll.isPending}>
          Mark all read
        </Button>
      </div>

      <p className="mx-4 mt-1 text-sm text-text-muted">
        Choose what you&apos;re notified about and turn on desktop notifications in{" "}
        <Link href="/settings/notifications" className="text-primary hover:underline">
          Settings
        </Link>
        .
      </p>

      <div className="mt-2 px-2">
        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="h-6 w-6" />
          </div>
        ) : query.isError ? (
          <EmptyState
            title="Couldn't load notifications"
            description="Something went wrong. Try again."
            action={
              <Button variant="secondary" size="sm" onClick={() => query.refetch()}>
                Retry
              </Button>
            }
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-8 w-8" aria-hidden="true" />}
            title="No notifications yet"
            description="New followers, group invites and reactions to your messages show up here."
          />
        ) : (
          <div className="flex flex-col">
            {items.map((n) => (
              <NotificationItem
                key={n.notificationId}
                notification={n}
                onOpen={(item) => {
                  if (!item.read) markRead.mutate(item.notificationId);
                }}
              />
            ))}
            {hasNextPage && (
              <div ref={ref} className="flex justify-center py-4">
                {isFetchingNextPage && <Spinner className="h-5 w-5" />}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
