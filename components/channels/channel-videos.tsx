"use client";

import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { VideoGrid } from "@/components/channels/video-grid";
import { VideoPlayer } from "@/components/channels/video-player";
import { useChannelVideos } from "@/hooks/use-videos";

/** Phase 13b — a channel page's videos, newest first, with "Load more" and the player. */
export function ChannelVideos({ username }: { username: string }) {
  const query = useChannelVideos(username);
  const [player, setPlayer] = useState<number | null>(null);
  const videos = query.data?.pages.flatMap((p) => p.items) ?? [];

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <p role="alert" className="px-4 py-6 text-center text-sm text-text-muted">
        Couldn&apos;t load videos.{" "}
        <button type="button" onClick={() => void query.refetch()} className="text-primary hover:underline">
          Retry
        </button>
      </p>
    );
  }
  if (videos.length === 0) return <p className="px-4 py-6 text-center text-sm text-text-muted">No videos yet.</p>;

  return (
    <section aria-label="Videos" className="px-4 pb-6">
      <VideoGrid
        videos={videos}
        onOpen={setPlayer}
        hasMore={query.hasNextPage}
        loadingMore={query.isFetchingNextPage}
        onLoadMore={() => void query.fetchNextPage()}
      />
      {player !== null && <VideoPlayer videos={videos} startIndex={player} onClose={() => setPlayer(null)} />}
    </section>
  );
}
