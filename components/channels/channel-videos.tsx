"use client";

import { useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { VideoGrid } from "@/components/channels/video-grid";
import { FeedOverlay } from "@/components/channels/feed/feed-overlay";
import { useChannelVideos } from "@/hooks/use-videos";

/** Phase 13b: a channel page's posts, newest first, with "Load more". Phase C-1: tap one to open the feed at it. */
export function ChannelVideos({ username, displayName }: { username: string; displayName: string }) {
  const query = useChannelVideos(username);
  const [open, setOpen] = useState<number | null>(null);
  const posts = query.data?.pages.flatMap((p) => p.items) ?? [];

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-4 py-6 text-center text-sm text-text-muted">
        Couldn&apos;t load posts.
        <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (posts.length === 0) return <p className="px-4 py-6 text-center text-sm text-text-muted">No posts yet.</p>;

  return (
    <section aria-label="Posts" className="px-1 pb-6 sm:px-4">
      <VideoGrid
        videos={posts}
        onOpen={setOpen}
        hasMore={query.hasNextPage}
        loadingMore={query.isFetchingNextPage}
        onLoadMore={() => void query.fetchNextPage()}
      />
      {open !== null && (
        <FeedOverlay
          title={`Posts by ${displayName}`}
          posts={posts}
          startIndex={open}
          hasMore={query.hasNextPage}
          onLoadMore={() => {
            if (!query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
