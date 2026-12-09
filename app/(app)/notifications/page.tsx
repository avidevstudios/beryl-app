"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useInView } from "react-intersection-observer";
import { Bell } from "lucide-react";
import { NotificationItem } from "@/components/notifications/notification-item";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { SectionLabel, TopBar } from "@/components/ui/top-bar";
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications } from "@/hooks/use-notifications";
import { BRAND } from "@/lib/brand";
import type { AppNotification } from "@/types/api";

/**
 * Phase 11: all notifications, with mark-all-read. Phase 14: the switches live in Settings, Notifications.
 * Phase UI: the Notifications designs (docs/design/new-ui/*\/Notifications.html): New and Earlier, rows in cards.
 */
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
  const fresh = items.filter((n) => !n.read);
  const earlier = items.filter((n) => n.read);

  const list = (rows: AppNotification[]) => (
    <div className="card-list">
      {rows.map((n) => (
        <NotificationItem
          key={n.notificationId}
          notification={n}
          onOpen={(item) => {
            if (!item.read) markRead.mutate(item.notificationId);
          }}
        />
      ))}
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col px-5 pb-6 pt-6">
      <TopBar
        title="Notifications"
        backHref={BRAND.homePath}
        backLabel="Back"
        actions={
          <button
            type="button"
            onClick={() => markAll.mutate()}
            disabled={unread === 0 || markAll.isPending}
            className="inline-flex min-h-tap items-center px-1 text-[13px] font-semibold text-accent-text hover:text-accent-hover disabled:text-text-muted disabled:opacity-70"
          >
            Mark all read
          </button>
        }
      />

      <p className="mt-2 text-[13px] text-text-muted">
        Choose what you&apos;re notified about and turn on desktop notifications in{" "}
        <Link href="/settings/notifications" className="font-semibold text-accent-text hover:text-accent-hover">
          Settings
        </Link>
        .
      </p>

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
        <EmptyState icon={<Bell aria-hidden="true" />} title="No notifications yet" description="Payments, tips, replies, new followers and missed calls show up here." />
      ) : (
        <>
          {fresh.length > 0 && (
            <section aria-label="New">
              <SectionLabel as="h2">New</SectionLabel>
              {list(fresh)}
            </section>
          )}
          {earlier.length > 0 && (
            <section aria-label="Earlier">
              <SectionLabel as="h2">Earlier</SectionLabel>
              {list(earlier)}
            </section>
          )}
          {hasNextPage && (
            <div ref={ref} className="flex justify-center py-4">
              {isFetchingNextPage && <Spinner className="h-5 w-5" />}
            </div>
          )}
        </>
      )}
    </div>
  );
}
