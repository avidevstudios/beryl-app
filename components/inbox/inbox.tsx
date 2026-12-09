"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useInView } from "react-intersection-observer";
import { MessageCircle, Plus, Search, UserRoundPlus, UsersRound } from "lucide-react";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { Menu } from "@/components/ui/menu";
import { InboxRow } from "@/components/inbox/inbox-row";
import { useInboxTyping } from "@/components/realtime/user-realtime";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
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
 * Phase 11 — the home screen: private chats and groups in one list, with
 * All / Unread / Groups filters and a name search. Live via user:{id}
 * (components/realtime/user-realtime.tsx).
 * Phase UI: the Chats design (docs/design/new-ui/beryl/Main.html). `pane` is
 * the list beside an open chat from 1024 px (components/inbox/chats-split.tsx).
 */
export function Inbox({ initialFilter = "all", pane = false }: { initialFilter?: InboxFilter; pane?: boolean }) {
  const pathname = usePathname() ?? "";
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
    <div className={cn("px-gutter pt-6", !pane && "mx-auto max-w-2xl lg:max-w-none")}>
      <MainTopBar
        title="Chats"
        account={!pane}
        bell={!pane}
        actions={
          <Menu
            label="Start a chat"
            align="end"
            sheetOnMobile
            entries={[
              { label: "New chat", href: "/search", icon: <UserRoundPlus className="h-5 w-5" aria-hidden="true" /> },
              { label: "New group", href: "/groups/new", icon: <UsersRound className="h-5 w-5" aria-hidden="true" /> },
            ]}
            trigger={(props) => (
              <button
                {...props}
                type="button"
                aria-label="New chat or group"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-line/[0.14] bg-surface text-accent hover:bg-surface-raised"
              >
                <Plus className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            )}
          />
        }
      />

      <SearchField
        label="Search chats or groups"
        placeholder="Search chats or groups"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        maxLength={60}
        className="mt-4"
      />
      <Tabs label="Filter chats" items={TABS} value={filter} onChange={setFilter} className="mt-3.5" />

      <div className="mt-2">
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
                selected={pathname === item.href || pathname.startsWith(`${item.href}/`)}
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
