"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/ui/empty-state";
import { VideoGrid } from "@/components/channels/video-grid";
import { VideoPlayer } from "@/components/channels/video-player";
import { VideoComposer } from "@/components/channels/video-composer";
import { ChannelSetupForm } from "@/components/onboarding/channel-setup-form";
import { useVideoFeed } from "@/hooks/use-videos";
import { useCurrentUser } from "@/hooks/use-current-user";
import { cn } from "@/lib/utils";

type Tab = "following" | "explore";

/**
 * Phase 13b — the Channels page: Following (channels I follow) and Explore
 * (every channel), newest first, plus "Post a video" — or, without a
 * channel yet, the existing channel setup first.
 */
export function ChannelsPage() {
  const { data: me } = useCurrentUser();
  const [tab, setTab] = useState<Tab>("following");
  const [posting, setPosting] = useState(false);
  const [player, setPlayer] = useState<number | null>(null);
  const feed = useVideoFeed(tab);
  const videos = feed.data?.pages.flatMap((p) => p.items) ?? [];
  const hasChannel = me?.user.hasChannel ?? false;

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-xl font-semibold text-text">Channels</h1>
        <Button size="sm" onClick={() => setPosting((p) => !p)} disabled={!me}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Post a video
        </Button>
      </div>

      {posting && me && (
        <div className="mb-4">
          {hasChannel ? (
            <VideoComposer currentUserId={me.user.userId} onDone={() => setPosting(false)} />
          ) : (
            <div className="rounded-xl border border-border p-3">
              <p className="mb-2 text-sm text-text">Create your channel first. It's where your videos live.</p>
              <ChannelSetupForm
                defaultUsername={me.user.username}
                defaultDisplayName={me.user.name}
                avatarUrl={me.user.avatarUrl}
                onSkip={() => setPosting(false)}
                submitLabel="Create channel"
              />
            </div>
          )}
        </div>
      )}

      <div role="tablist" aria-label="Videos" className="mb-3 flex gap-2">
        {(["following", "explore"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              tab === t ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-text-muted hover:text-text"
            )}
          >
            {t === "following" ? "Following" : "Explore"}
          </button>
        ))}
      </div>

      {feed.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-6 w-6" />
        </div>
      ) : feed.isError ? (
        <EmptyState
          title="Couldn't load videos"
          description="Something went wrong. Try again."
          action={
            <Button variant="secondary" size="sm" onClick={() => feed.refetch()}>
              Retry
            </Button>
          }
        />
      ) : videos.length === 0 ? (
        <EmptyState
          title="No videos yet"
          description={tab === "following" ? "Videos from channels you follow show up here. Try Explore." : "Nobody has posted a video yet."}
        />
      ) : (
        <VideoGrid
          videos={videos}
          onOpen={setPlayer}
          showChannel
          hasMore={feed.hasNextPage}
          loadingMore={feed.isFetchingNextPage}
          onLoadMore={() => void feed.fetchNextPage()}
        />
      )}

      {player !== null && <VideoPlayer videos={videos} startIndex={player} onClose={() => setPlayer(null)} />}
    </div>
  );
}
