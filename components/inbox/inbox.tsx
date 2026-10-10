"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useInView } from "react-intersection-observer";
import { MessageCircle, Search, UsersRound } from "lucide-react";
import { InboxRow } from "@/components/inbox/inbox-row";
import { useInboxTyping } from "@/components/realtime/user-realtime";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useInbox, useMuteConversation } from "@/hooks/use-inbox";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";
import type { InboxFilter } from "@/types/api";

const TABS: { value: InboxFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "groups", label: "Groups" },
];

const EMPTY: Record<InboxFilter, { title: string; description: string }> = {
  all: { title: "No chats yet", description: "Search for someone by phone number or username to start a conversation." },
  unread: { title: "You're all caught up", description: "Chats and groups with unread messages show up here." },
  groups: { title: "No groups yet", description: "Create a group to chat with several people at once." },
};

/**
 * Phase 11 — the home screen: private chats and groups in one list
 * (mockup-1 "Chats"), with All / Unread / Groups tabs and a name search.
 * Live via user:{id} (components/realtime/user-realtime.tsx).
 */
export function Inbox({ initialFilter = "all" }: { initialFilter?: InboxFilter }) {
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 250);
  const query = useInbox(filter, q);
  const mute = useMuteConversation();
  const typing = useInboxTyping();
  const { ref, inView } = useInView();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const now = Date.now();

  return (
    <div className="mx-auto max-w-lg">
      <div className="flex items-center justify-between px-4 pt-4">
        <h1 className="text-lg font-semibold text-text">Chats</h1>
        <Link href="/groups/new" className="rounded p-2 hover:bg-surface-elevated" aria-label="New group" title="New group">
          <UsersRound className="h-5 w-5 text-primary" aria-hidden="true" />
        </Link>
      </div>

      <div className="px-4 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats or groups"
            aria-label="Search chats or groups"
            className="rounded-full pl-9"
            maxLength={60}
          />
        </div>
        <div role="tablist" aria-label="Filter chats" className="mt-3 flex gap-2">
          {TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filter === tab.value}
              onClick={() => setFilter(tab.value)}
              className={cn(
                "rounded-full px-3 py-1 text-sm font-medium transition-colors",
                filter === tab.value ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-text-muted hover:text-text"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2 px-1">
        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="h-6 w-6" />
          </div>
        ) : query.isError ? (
          <EmptyState
            title="Couldn't load your chats"
            description="Something went wrong. Try again."
            action={
              <Button variant="secondary" size="sm" onClick={() => query.refetch()}>
                Retry
              </Button>
            }
          />
        ) : items.length === 0 ? (
          q ? (
            <EmptyState icon={<Search className="h-8 w-8" aria-hidden="true" />} title="No matches" description={`Nothing called "${q}" in your chats.`} />
          ) : (
            <EmptyState icon={<MessageCircle className="h-8 w-8" aria-hidden="true" />} title={EMPTY[filter].title} description={EMPTY[filter].description} />
          )
        ) : (
          <div>
            {items.map((item) => (
              <InboxRow
                key={`${item.kind}:${item.id}`}
                item={item}
                isTyping={item.kind === "chat" && (typing[item.id] ?? 0) > now}
                onToggleMute={(i) => mute.mutate({ kind: i.kind, id: i.id, muted: !i.isMuted })}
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
