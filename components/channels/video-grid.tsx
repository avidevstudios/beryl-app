"use client";

import { Eye, Heart, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { VideoPost } from "@/types/api";

interface VideoGridProps {
  videos: VideoPost[];
  onOpen: (index: number) => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Show the channel name under each video (feeds) — not on a channel's own page. */
  showChannel?: boolean;
}

/** Phase 13b — a simple grid of video posters with counts; the owner's own videos show views, likes and comments. */
export function VideoGrid({ videos, onOpen, hasMore, loadingMore, onLoadMore, showChannel = false }: VideoGridProps) {
  return (
    <div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {videos.map((v, i) => (
          <li key={v.videoId}>
            <button
              type="button"
              onClick={() => onOpen(i)}
              aria-label={`Play video${v.caption ? `: ${v.caption}` : ""} by ${v.channel.displayName}`}
              className="group block w-full text-left"
            >
              <div className="relative aspect-[9/16] overflow-hidden rounded-lg bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={v.posterUrl} alt="" className="h-full w-full object-cover opacity-90 group-hover:opacity-100" />
                <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/70 to-transparent p-2 text-xs text-white">
                  {v.isMine && (
                    <span className="flex items-center gap-0.5" aria-label={`${v.viewCount} views`}>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {v.viewCount}
                    </span>
                  )}
                  <span className="flex items-center gap-0.5" aria-label={`${v.likeCount} likes`}>
                    <Heart className="h-3.5 w-3.5" aria-hidden="true" /> {v.likeCount}
                  </span>
                  <span className="flex items-center gap-0.5" aria-label={`${v.commentCount} comments`}>
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> {v.commentCount}
                  </span>
                </div>
              </div>
              {showChannel && <p className="mt-1 truncate text-xs font-medium text-text">{v.channel.displayName}</p>}
              {v.caption && <p className="truncate text-xs text-text-muted">{v.caption}</p>}
            </button>
          </li>
        ))}
      </ul>
      {hasMore && (
        <div className="mt-3 flex justify-center">
          <Button variant="ghost" size="sm" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore && <Spinner />}
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}
