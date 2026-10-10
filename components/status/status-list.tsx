"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusComposer } from "@/components/status/status-composer";
import { StatusViewer, type ViewerGroup } from "@/components/status/status-viewer";
import { useStatusFeed } from "@/hooks/use-status";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatRelativeTime } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import type { StatusGroup } from "@/types/api";

/** Where to start in a person's statuses: the first one you haven't opened (or the first). */
export function firstUnseenIndex(group: Pick<StatusGroup, "statuses">): number {
  const i = group.statuses.findIndex((s) => !s.viewed);
  return i === -1 ? 0 : i;
}

function PersonRow({ group, onOpen }: { group: StatusGroup; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-status-author={group.author.userId}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface-elevated"
    >
      <span className={cn("rounded-full p-0.5 ring-2", group.allViewed ? "ring-border" : "ring-primary")}>
        <Avatar src={group.author.avatarUrl} name={group.author.name} size="md" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-text">{group.author.name}</span>
        <span className="block text-xs text-text-muted">
          {formatRelativeTime(group.latestAt)}
          {group.statuses.length > 1 ? ` · ${group.statuses.length} updates` : ""}
        </span>
      </span>
    </button>
  );
}

/**
 * Phase 13a — the Status page: my status (with Add), then recent updates
 * (people with something unseen) and viewed updates, each newest first.
 * Refreshed when the page opens, on a slow interval, and after the viewer closes.
 */
export function StatusList() {
  const queryClient = useQueryClient();
  const { data: me } = useCurrentUser();
  const feed = useStatusFeed();
  const [composing, setComposing] = useState(false);
  const [viewer, setViewer] = useState<{ groups: ViewerGroup[]; group: number; index: number } | null>(null);

  if (feed.isLoading || !me) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (feed.isError) {
    return (
      <EmptyState
        title="Couldn't load status updates"
        description="Something went wrong. Try again."
        action={
          <Button variant="secondary" size="sm" onClick={() => feed.refetch()}>
            Retry
          </Button>
        }
      />
    );
  }
  const data = feed.data ?? { mine: [], recent: [], viewed: [] };
  const self = { userId: me.user.userId, name: me.user.name, username: me.user.username, avatarUrl: me.user.avatarUrl ?? null };

  const openSection = (section: StatusGroup[], at: number) =>
    setViewer({
      groups: section.map((g) => ({ author: g.author, statuses: g.statuses, canReply: g.canReply, isMine: false })),
      group: at,
      index: firstUnseenIndex(section[at]!),
    });
  const openMine = () => setViewer({ groups: [{ author: self, statuses: data.mine, canReply: false, isMine: true }], group: 0, index: 0 });
  const closeViewer = () => {
    const openedId = viewer?.groups[viewer.group]?.author.userId;
    setViewer(null);
    // The refresh can move the person's row (Recent → Viewed), so focus it again once the list has settled.
    void queryClient.invalidateQueries({ queryKey: ["status"] }).then(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      document.querySelector<HTMLElement>(`[data-status-author="${openedId}"]`)?.focus();
    });
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <h1 className="mb-3 text-xl font-semibold text-text">Status</h1>

      <div className="flex items-center gap-3 rounded-lg px-2 py-2">
        <button
          type="button"
          onClick={data.mine.length ? openMine : () => setComposing(true)}
          data-status-author={self.userId}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span className={cn("rounded-full p-0.5", data.mine.length > 0 && "ring-2 ring-primary")}>
            <Avatar src={self.avatarUrl} name={self.name} size="md" />
          </span>
          <span className="min-w-0">
            <span className="block font-medium text-text">My status</span>
            <span className="block text-xs text-text-muted">
              {data.mine.length > 0
                ? `${data.mine.length} ${data.mine.length === 1 ? "update" : "updates"} · ${formatRelativeTime(data.mine[data.mine.length - 1]!.createdAt)}`
                : "Tap to add a status update"}
            </span>
          </span>
        </button>
        <Button size="icon" variant="ghost" aria-label="Add status" onClick={() => setComposing((v) => !v)}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      {composing && (
        <div className="my-3">
          <StatusComposer currentUserId={me.user.userId} onDone={() => setComposing(false)} />
        </div>
      )}

      {data.recent.length > 0 && (
        <section className="mt-4" aria-label="Recent updates">
          <h2 className="mb-1 px-2 text-sm font-medium text-text-muted">Recent updates</h2>
          {data.recent.map((g, i) => (
            <PersonRow key={g.author.userId} group={g} onOpen={() => openSection(data.recent, i)} />
          ))}
        </section>
      )}
      {data.viewed.length > 0 && (
        <section className="mt-4" aria-label="Viewed updates">
          <h2 className="mb-1 px-2 text-sm font-medium text-text-muted">Viewed updates</h2>
          {data.viewed.map((g, i) => (
            <PersonRow key={g.author.userId} group={g} onOpen={() => openSection(data.viewed, i)} />
          ))}
        </section>
      )}
      {data.recent.length === 0 && data.viewed.length === 0 && (
        <EmptyState title="No updates yet" description="Status updates from people you follow show up here for 24 hours." />
      )}

      {viewer && <StatusViewer groups={viewer.groups} startGroup={viewer.group} startIndex={viewer.index} onClose={closeViewer} />}
    </div>
  );
}
