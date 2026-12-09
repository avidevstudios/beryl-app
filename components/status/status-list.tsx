"use client";

import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EyeOff, Image as ImageIcon, Music2, Plus, Type } from "lucide-react";
import Link from "next/link";
import { MainTopBar } from "@/components/nav/main-top-bar";
import { SectionLabel, backButtonClass } from "@/components/ui/top-bar";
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
import type { StatusGroup, StatusKind } from "@/types/api";

/** Where to start in a person's statuses: the first one you haven't opened (or the first). */
export function firstUnseenIndex(group: Pick<StatusGroup, "statuses">): number {
  const i = group.statuses.findIndex((s) => !s.viewed);
  return i === -1 ? 0 : i;
}

function PersonRow({ group, onOpen }: { group: StatusGroup; onOpen: () => void }) {
  const song = group.statuses[group.statuses.length - 1]?.song ?? null;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-status-author={group.author.userId}
      className="flex min-h-[72px] w-full items-center gap-3 py-3 text-left hover:opacity-90"
    >
      <Avatar src={group.author.avatarUrl} name={group.author.name} size="lg" ring={!group.allViewed} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-text">{group.author.name}</span>
        <span className="block text-xs text-text-muted">
          {formatRelativeTime(group.latestAt)}
          {group.statuses.length > 1 ? ` · ${group.statuses.length} updates` : ""}
        </span>
        {song && (
          <span className="flex items-center gap-1 truncate text-[11px] text-accent-text">
            <Music2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            {song.title}
          </span>
        )}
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
  const [composing, setComposing] = useState<{ kind: StatusKind; song?: boolean } | null>(null);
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

  const TILES: { kind: StatusKind; song?: boolean; label: string; icon: ReactNode }[] = [
    { kind: "image", label: "Photo", icon: <ImageIcon className="h-5 w-5 text-accent" aria-hidden="true" /> },
    { kind: "text", label: "Text", icon: <Type className="h-5 w-5 text-accent" aria-hidden="true" /> },
    { kind: "image", song: true, label: "Song", icon: <Music2 className="h-5 w-5 text-accent" aria-hidden="true" /> },
  ];

  // Phase UI: the Status design: My status card, Photo / Text / Song tiles, Recent and Viewed in cards.
  return (
    <div className="mx-auto max-w-lg px-gutter pb-6 pt-6">
      <MainTopBar
        title="Status"
        actions={
          <Link href="/settings/privacy" aria-label="Status privacy" className={backButtonClass}>
            <EyeOff className="h-5 w-5" aria-hidden="true" />
          </Link>
        }
      />

      <div className="mt-[18px] flex items-center gap-3.5 rounded-card border border-border bg-surface px-4 py-3.5">
        <button
          type="button"
          onClick={data.mine.length ? openMine : () => setComposing({ kind: "text" })}
          data-status-author={self.userId}
          className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
        >
          <span className="relative shrink-0">
            <Avatar src={self.avatarUrl} name={self.name} size="lg" className="h-[54px] w-[54px]" ring={data.mine.length > 0} />
            {data.mine.length === 0 && (
              <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border-[3px] border-surface bg-accent text-on-accent">
                <Plus className="h-3 w-3" strokeWidth={3} />
              </span>
            )}
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-text">My status</span>
            <span className="block text-xs text-text-muted">
              {data.mine.length > 0
                ? `${data.mine.length} ${data.mine.length === 1 ? "update" : "updates"} · ${formatRelativeTime(data.mine[data.mine.length - 1]!.createdAt)}`
                : "Tap to add a status update"}
            </span>
          </span>
        </button>
        <button type="button" aria-label="Add status" onClick={() => setComposing((v) => (v ? null : { kind: "text" }))} className={backButtonClass}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2.5">
        {TILES.map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={() => setComposing({ kind: t.kind, song: t.song })}
            className="flex h-16 flex-col items-center justify-center gap-1.5 rounded-[16px] border border-border bg-surface text-xs font-semibold text-text hover:bg-surface-raised"
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {composing && (
        <div className="my-3">
          <StatusComposer
            key={`${composing.kind}-${composing.song ? "song" : ""}`}
            currentUserId={me.user.userId}
            initialKind={composing.kind}
            pickSong={composing.song}
            onDone={() => setComposing(null)}
          />
        </div>
      )}

      {data.recent.length > 0 && (
        <section aria-label="Recent updates">
          <SectionLabel as="h2">Recent</SectionLabel>
          <div className="card-list">
            {data.recent.map((g, i) => (
              <PersonRow key={g.author.userId} group={g} onOpen={() => openSection(data.recent, i)} />
            ))}
          </div>
        </section>
      )}
      {data.viewed.length > 0 && (
        <section aria-label="Viewed updates">
          <SectionLabel as="h2">Viewed</SectionLabel>
          <div className="card-list">
            {data.viewed.map((g, i) => (
              <PersonRow key={g.author.userId} group={g} onOpen={() => openSection(data.viewed, i)} />
            ))}
          </div>
        </section>
      )}
      {data.recent.length === 0 && data.viewed.length === 0 && (
        <EmptyState title="No updates yet" description="Status updates from people you follow show up here for 24 hours." />
      )}

      {viewer && <StatusViewer groups={viewer.groups} startGroup={viewer.group} startIndex={viewer.index} onClose={closeViewer} />}
    </div>
  );
}
