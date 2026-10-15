"use client";

import { Eye, Heart, Images, MessageCircle, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatCompactCount } from "@/lib/channel-config";
import type { VideoPost } from "@/types/api";

interface VideoGridProps {
  videos: VideoPost[];
  onOpen: (index: number) => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Show the channel name under each post (feeds), not on a channel's own page. */
  showChannel?: boolean;
}

/**
 * Phase 13b: a grid of posts with counts; the owner's own posts also show
 * views. Phase C-1: photo posts show their first photo and a photos mark;
 * tapping a post opens the feed at it.
 */
export function VideoGrid({ videos, onOpen, hasMore, loadingMore, onLoadMore, showChannel = false }: VideoGridProps) {
  return (
    <div>
      <ul className="grid grid-cols-3 gap-1">
        {videos.map((v, i) => {
          const isPhotos = v.kind === "photos";
          const what = isPhotos ? `${v.photos.length} ${v.photos.length === 1 ? "photo" : "photos"}` : "video";
          return (
            <li key={v.videoId}>
              <button
                type="button"
                onClick={() => onOpen(i)}
                aria-label={`Open ${what}${v.caption ? `: ${v.caption}` : ""} by ${v.channel.displayName}`}
                className="group block w-full text-left"
              >
                <div className="relative aspect-[3/4] overflow-hidden rounded bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={v.posterUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-opacity duration-fast group-hover:opacity-90" />
                  <span className="absolute right-1.5 top-1.5 text-white [filter:drop-shadow(0_1px_1px_rgb(0_0_0/0.7))]" aria-hidden="true">
                    {isPhotos ? <Images className="h-4 w-4" /> : <Play className="h-4 w-4 fill-white" />}
                  </span>
                  <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/70 to-transparent p-1.5 text-xs text-white">
                    {v.isMine && (
                      <span className="flex items-center gap-0.5" aria-label={`${v.viewCount} views`}>
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompactCount(v.viewCount)}
                      </span>
                    )}
                    <span className="flex items-center gap-0.5" aria-label={`${v.likeCount} likes`}>
                      <Heart className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompactCount(v.likeCount)}
                    </span>
                    <span className="flex items-center gap-0.5" aria-label={`${v.commentCount} comments`}>
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> {formatCompactCount(v.commentCount)}
                    </span>
                  </div>
                </div>
                {showChannel && <p className="mt-1 truncate text-xs font-medium text-text">{v.channel.displayName}</p>}
              </button>
            </li>
          );
        })}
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
