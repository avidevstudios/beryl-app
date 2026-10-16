"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Music, Pause, Play } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonList } from "@/components/ui/skeleton";
import { VideoGrid } from "@/components/channels/video-grid";
import { FeedOverlay } from "@/components/channels/feed/feed-overlay";
import { PostComposer } from "@/components/channels/post-composer";
import { SongCover, previewStart } from "@/components/songs/song-picker";
import { useSongPage } from "@/hooks/use-songs";
import { useSongPreview } from "@/hooks/use-song-preview";
import { formatCompactCount } from "@/lib/channel-config";
import { formatDuration } from "@/lib/song-config";

/**
 * Phase C-3: a song's page, opened from the song name on a post or status.
 * The song, a short preview, "Use this song" (the post composer with the
 * song already chosen) and the posts that use it.
 */
export function SongPageView({ songId }: { songId: string }) {
  const query = useSongPage(songId);
  const [open, setOpen] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);
  const preview = useSongPreview();
  const song = query.data?.pages[0]?.song;
  const posts = query.data?.pages.flatMap((p) => p.posts.items) ?? [];

  const back = (
    <Link href="/channels" aria-label="Back to Channels" className="flex h-11 w-11 items-center justify-center rounded-full text-text hover:bg-surface-raised">
      <ArrowLeft className="h-5 w-5" aria-hidden="true" />
    </Link>
  );

  if (query.isLoading) return <SkeletonList rows={4} label="Loading the song" />;
  if (!song)
    return (
      <EmptyState
        titleAs="h1"
        icon={<Music aria-hidden="true" />}
        title="This song isn't available"
        description="It may have been taken out of the library."
        action={
          <Link href="/channels" className={buttonVariants({ variant: "secondary" })}>
            Go to Channels
          </Link>
        }
      />
    );

  const playing = preview.playingId === song.songId;
  return (
    <div className="mx-auto w-full max-w-3xl">
      <header className="flex h-14 items-center gap-2 px-2">
        {back}
        <p className="min-w-0 flex-1 truncate font-medium text-text">Song</p>
      </header>
      <section aria-labelledby="song-title" className="flex items-center gap-4 px-4 pb-4">
        <div className="relative">
          <SongCover song={song} size={96} />
          <button
            type="button"
            onClick={() => preview.toggle(song.songId, song.audioUrl, previewStart(song))}
            aria-label={playing ? `Stop preview of ${song.title}` : `Preview ${song.title}`}
            aria-pressed={playing}
            className="absolute inset-0 flex items-center justify-center rounded bg-black/30 text-white hover:bg-black/40"
          >
            {playing ? <Pause className="h-8 w-8 fill-white" aria-hidden="true" /> : <Play className="h-8 w-8 fill-white" aria-hidden="true" />}
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <h1 id="song-title" className="truncate font-display text-xl font-semibold text-text">
            {song.title}
          </h1>
          <p className="truncate text-text-muted">{song.artist}</p>
          <p className="text-sm text-text-muted">
            {formatDuration(song.durationSeconds)} · {formatCompactCount(song.useCount)} {song.useCount === 1 ? "post" : "posts"}
          </p>
        </div>
      </section>
      <div className="px-4 pb-4">
        <Button className="w-full sm:w-auto" onClick={() => setComposing(true)}>
          <Music className="h-5 w-5" aria-hidden="true" /> Use this song
        </Button>
      </div>

      <section aria-label="Posts with this song" className="px-1 pb-6 sm:px-4">
        {posts.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-text-muted">No posts with this song yet. Be the first.</p>
        ) : (
          <VideoGrid
            videos={posts}
            onOpen={setOpen}
            showChannel
            hasMore={query.hasNextPage}
            loadingMore={query.isFetchingNextPage}
            onLoadMore={() => void query.fetchNextPage()}
          />
        )}
      </section>

      {open !== null && (
        <FeedOverlay
          title={`Posts with ${song.title}`}
          posts={posts}
          startIndex={open}
          hasMore={query.hasNextPage}
          onLoadMore={() => {
            if (!query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {composing && <PostComposer initialSong={song} onClose={() => setComposing(false)} />}
    </div>
  );
}
