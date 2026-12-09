"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, SquarePlay } from "lucide-react";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { FeedScroller } from "@/components/channels/feed/feed-scroller";
import { PostComposer } from "@/components/channels/post-composer";
import { useVideoFeed } from "@/hooks/use-videos";
import type { VideoPost } from "@/types/api";

export type FeedTab = "following" | "explore";

// Phase C-2: Community is a third tab; it opens the Community screens (/channels/community).
const TABS: { value: FeedTab | "community"; label: string }[] = [
  // Phase UI: the Explore design's order.
  { value: "community", label: "Community" },
  { value: "explore", label: "Explore" },
  { value: "following", label: "Following" },
];

interface ChannelsFeedProps {
  /** A shared link (/channels/v/<id>): this post first, then Explore. */
  firstPost?: VideoPost | null;
  initialTab?: FeedTab;
}

/**
 * Phase C-1: Channels as a full-screen TikTok-style feed. Explore opens by
 * default and plays the first post straight away. Dark in both themes, like
 * every full-screen media view (DESIGN_SPEC.md section 2).
 */
export function ChannelsFeed({
  firstPost = null,
  initialTab = "explore",
}: ChannelsFeedProps) {
  const router = useRouter();
  const [tab, setTab] = useState<FeedTab>(initialTab);
  const [composing, setComposing] = useState(false);
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const feed = useVideoFeed(tab);

  const posts = useMemo(() => {
    const loaded = feed.data?.pages.flatMap((p) => p.items) ?? [];
    const list =
      firstPost && tab === "explore"
        ? [firstPost, ...loaded.filter((p) => p.videoId !== firstPost.videoId)]
        : loaded;
    // A post can come back on a later page after a refresh: keep the first copy.
    const seen = new Set<string>();
    return list.filter((p) => {
      if (removed.has(p.videoId) || seen.has(p.videoId)) return false;
      seen.add(p.videoId);
      return true;
    });
  }, [feed.data, firstPost, tab, removed]);

  return (
    <div className="dark overlay-dark relative h-dvh bg-bg-deep text-text">
      <h1 className="sr-only">Channels</h1>

      {feed.isLoading && !firstPost ? (
        <div className="flex h-dvh items-center justify-center">
          <Spinner className="h-6 w-6" label="Loading posts" />
        </div>
      ) : feed.isError && posts.length === 0 ? (
        <div className="flex h-dvh items-center justify-center">
          <EmptyState
            title="Couldn't load posts"
            description="Check your connection and try again."
            action={
              <Button variant="secondary" onClick={() => void feed.refetch()}>
                Try again
              </Button>
            }
          />
        </div>
      ) : posts.length === 0 ? (
        <div className="flex h-dvh items-center justify-center">
          <EmptyState
            icon={<SquarePlay aria-hidden="true" />}
            title={
              tab === "following"
                ? "Nothing from people you follow yet"
                : "No posts yet"
            }
            description={
              tab === "following"
                ? "Posts from channels you follow show up here. Try Explore."
                : "Be the first to post a video or photos."
            }
            action={
              tab === "following" ? (
                <Button variant="secondary" onClick={() => setTab("explore")}>
                  Go to Explore
                </Button>
              ) : (
                <Button onClick={() => setComposing(true)}>Post</Button>
              )
            }
          />
        </div>
      ) : (
        <FeedScroller
          key={tab}
          label={
            tab === "following"
              ? "Posts from channels you follow"
              : "Explore posts"
          }
          posts={posts}
          hasMore={feed.hasNextPage}
          onLoadMore={() => {
            if (!feed.isFetchingNextPage) void feed.fetchNextPage();
          }}
          onRemoved={(id) => setRemoved((r) => new Set(r).add(id))}
        />
      )}

      {/* Over the feed: the tabs, and Post. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-center bg-gradient-to-b from-bg/70 to-transparent px-2 pb-6 pt-[max(8px,env(safe-area-inset-top))]">
        <Tabs
          label="Channels feed"
          items={TABS}
          value={tab}
          onChange={(next) =>
            next === "community"
              ? router.push("/channels/community")
              : setTab(next)
          }
          variant="underline"
          className="pointer-events-auto border-b-0 [&_[role=tab]]:text-base [&_[role=tab]]:[text-shadow:0_1px_2px_rgb(0_0_0/0.6)]"
        />
        <div className="pointer-events-auto absolute right-2 top-[max(8px,env(safe-area-inset-top))] sm:right-4">
          <Button
            size="sm"
            onClick={() => setComposing(true)}
            aria-label="Post a video or photos"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />{" "}
            <span className="hidden sm:inline">Post</span>
          </Button>
        </div>
      </div>

      {composing && <PostComposer onClose={() => setComposing(false)} />}
    </div>
  );
}
