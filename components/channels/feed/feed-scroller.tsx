"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronUp } from "lucide-react";
import { FeedPost, type FeedPostState } from "@/components/channels/feed/feed-post";
import { CommentsSheet } from "@/components/channels/feed/comments-sheet";
import { ShareSheet } from "@/components/channels/feed/share-sheet";
import { PostMenu } from "@/components/channels/feed/post-menu";
import { useFollowChannel, useRecordVideoView, useVideoLike } from "@/hooks/use-videos";
import { cn } from "@/lib/utils";
import type { VideoPost } from "@/types/api";

/** Posts this far from the one on screen keep a mounted player; the rest are empty slots. */
const MOUNT_RADIUS = 1;
/** Ask for the next page when this close to the end. */
const LOAD_MORE_WITHIN = 3;

interface FeedScrollerProps {
  posts: VideoPost[];
  startIndex?: number;
  hasMore?: boolean;
  onLoadMore?: () => void;
  /** A post left this list (deleted, "Not interested", reported). */
  onRemoved: (postId: string) => void;
  /** Accessible name of the feed. */
  label: string;
}

function initialState(post: VideoPost): FeedPostState {
  return {
    liked: post.likedByMe,
    likeCount: post.likeCount,
    following: post.followingChannel,
    shareCount: post.shareCount,
    commentCount: post.commentCount,
    caption: post.caption,
  };
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Phase C-1: the full-screen, one-post-per-screen feed. Snap scrolling moves
 * between posts; the post on screen is the active one (it plays, the rest
 * pause). Only the active post and its neighbours keep a player mounted.
 * Up and down arrow keys move between posts on desktop.
 */
export function FeedScroller({ posts, startIndex = 0, hasMore, onLoadMore, onRemoved, label }: FeedScrollerProps) {
  const router = useRouter();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(startIndex);
  const [overrides, setOverrides] = useState<Record<string, Partial<FeedPostState>>>({});
  const [comments, setComments] = useState<VideoPost | null>(null);
  const [sharing, setSharing] = useState<VideoPost | null>(null);
  const [menu, setMenu] = useState<VideoPost | null>(null);
  const viewed = useRef(new Set<string>());

  const like = useVideoLike();
  const follow = useFollowChannel();
  const recordView = useRecordVideoView();

  const stateOf = (post: VideoPost): FeedPostState => ({ ...initialState(post), ...overrides[post.videoId] });
  const patch = useCallback((postId: string, next: Partial<FeedPostState>) => setOverrides((o) => ({ ...o, [postId]: { ...o[postId], ...next } })), []);

  // Start at the requested post.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && startIndex > 0) el.scrollTop = startIndex * (el.clientHeight || 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on mount
  }, []);

  // Keep the active index inside the list when posts leave it.
  useEffect(() => {
    if (active > posts.length - 1) setActive(Math.max(0, posts.length - 1));
  }, [posts.length, active]);

  useEffect(() => {
    if (hasMore && onLoadMore && active >= posts.length - LOAD_MORE_WITHIN) onLoadMore();
  }, [active, posts.length, hasMore, onLoadMore]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const index = Math.round(el.scrollTop / (el.clientHeight || 1));
    if (index !== active && index >= 0 && index < posts.length) setActive(index);
  };

  const goTo = useCallback(
    (index: number) => {
      const el = scrollRef.current;
      if (!el || index < 0 || index >= posts.length) return;
      el.scrollTo?.({ top: index * (el.clientHeight || 1), behavior: prefersReducedMotion() ? "auto" : "smooth" });
      setActive(index);
    },
    [posts.length]
  );

  // Desktop: up and down arrows move between posts (not while typing or with a sheet open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const target = e.target;
      if (target instanceof Element && target.closest("input, textarea, select, [role=menu], [role=tablist], [role=dialog], [role=alertdialog]")) return;
      if (comments || sharing || menu) return;
      e.preventDefault();
      goTo(active + (e.key === "ArrowDown" ? 1 : -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, goTo, comments, sharing, menu]);

  const toggleLike = (post: VideoPost, next: boolean) => {
    const before = stateOf(post);
    if (before.liked === next) return;
    patch(post.videoId, { liked: next, likeCount: Math.max(0, before.likeCount + (next ? 1 : -1)) });
    like.mutate(
      { videoId: post.videoId, like: next },
      {
        onSuccess: (r) => patch(post.videoId, { liked: r.liked, likeCount: r.likeCount }),
        onError: () => patch(post.videoId, { liked: before.liked, likeCount: before.likeCount }),
      }
    );
  };

  const followChannel = (post: VideoPost) => {
    // Every post by this channel shows the new state.
    const update = (following: boolean) =>
      setOverrides((o) => {
        const next = { ...o };
        for (const p of posts) if (p.channel.userId === post.channel.userId) next[p.videoId] = { ...next[p.videoId], following };
        return next;
      });
    update(true);
    follow.mutate({ userId: post.channel.userId, follow: true }, { onError: () => update(false) });
  };

  const markViewed = (post: VideoPost) => {
    if (viewed.current.has(post.videoId)) return;
    viewed.current.add(post.videoId);
    recordView.mutate(post.videoId);
  };

  return (
    <div className="relative h-dvh w-full">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="feed"
        aria-label={label}
        data-testid="feed-scroller"
        className="h-dvh snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {posts.map((post, i) => {
          const near = Math.abs(i - active) <= MOUNT_RADIUS;
          return (
            <div key={post.videoId} className="flex h-dvh snap-start snap-always items-center justify-center sm:py-4">
              <div className="relative h-full w-full sm:aspect-[9/16] sm:h-[calc(100dvh-32px)] sm:w-auto">
                {near ? (
                  <FeedPost
                    post={post}
                    state={stateOf(post)}
                    active={i === active}
                    preload={i === active + 1}
                    onLike={(next) => toggleLike(post, next)}
                    onFollow={() => followChannel(post)}
                    onComments={() => setComments(post)}
                    onShare={() => setSharing(post)}
                    onMore={() => setMenu(post)}
                    onOpenChannel={() => router.push(`/channel/${post.channel.username}`)}
                    onViewed={() => markViewed(post)}
                  />
                ) : (
                  <div aria-hidden="true" className="h-full w-full bg-bg-deep sm:rounded-xl" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop: previous and next buttons beside the feed. */}
      <div className="absolute right-4 top-1/2 hidden -translate-y-1/2 flex-col gap-3 sm:flex">
        <button
          type="button"
          onClick={() => goTo(active - 1)}
          disabled={active === 0}
          aria-label="Previous post"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30"
        >
          <ChevronUp className="h-6 w-6" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => goTo(active + 1)}
          disabled={active >= posts.length - 1}
          aria-label="Next post"
          className={cn("flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30")}
        >
          <ChevronDown className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>

      {comments && (
        <CommentsSheet
          post={comments}
          onClose={() => setComments(null)}
          onCountChange={(delta) => patch(comments.videoId, { commentCount: Math.max(0, stateOf(comments).commentCount + delta) })}
        />
      )}
      {sharing && (
        <ShareSheet post={sharing} onClose={() => setSharing(null)} onShared={(shareCount) => patch(sharing.videoId, { shareCount })} />
      )}
      {menu && (
        <PostMenu
          post={menu}
          caption={stateOf(menu).caption}
          onClose={() => setMenu(null)}
          onCaptionSaved={(caption) => patch(menu.videoId, { caption })}
          onRemoved={() => {
            onRemoved(menu.videoId);
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}
