"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { FeedScroller } from "@/components/channels/feed/feed-scroller";
import { isTopmostTrap, useFocusTrap } from "@/hooks/use-focus-trap";
import type { VideoPost } from "@/types/api";

interface FeedOverlayProps {
  posts: VideoPost[];
  startIndex: number;
  title: string;
  hasMore?: boolean;
  onLoadMore?: () => void;
  onClose: () => void;
}

/** Phase C-1: a channel's posts as the full-screen feed, opened at the tapped post. Escape or Close returns to the grid. */
export function FeedOverlay({ posts, startIndex, title, hasMore, onLoadMore, onClose }: FeedOverlayProps) {
  const ref = useFocusTrap<HTMLDivElement>({ focusContainer: true });
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const list = posts.filter((p) => !removed.has(p.videoId));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTopmostTrap(ref.current)) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, ref]);

  useEffect(() => {
    if (list.length === 0) onClose();
  }, [list.length, onClose]);

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="dark overlay-dark fixed inset-0 z-overlay bg-bg-deep text-text focus:outline-none">
      <FeedScroller
        label={title}
        posts={list}
        startIndex={Math.min(startIndex, Math.max(0, list.length - 1))}
        hasMore={hasMore}
        onLoadMore={onLoadMore}
        onRemoved={(id) => setRemoved((r) => new Set(r).add(id))}
      />
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="absolute left-2 top-[max(8px,env(safe-area-inset-top))] flex h-11 w-11 items-center justify-center rounded-full bg-surface/80 text-white hover:bg-surface"
      >
        <X className="h-6 w-6" aria-hidden="true" />
      </button>
    </div>
  );
}
