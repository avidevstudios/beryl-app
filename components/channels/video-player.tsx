"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Eye, Heart, Link2, MessageCircle, Pencil, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { VideoComments } from "@/components/channels/video-comments";
import { useDeleteVideo, useFollowChannel, useRecordVideoView, useUpdateVideoCaption, useVideoLike } from "@/hooks/use-videos";
import { MAX_VIDEO_CAPTION_LENGTH, VIEW_AFTER_SECONDS } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { cn } from "@/lib/utils";
import type { VideoPost } from "@/types/api";

interface VideoPlayerProps {
  videos: VideoPost[];
  startIndex: number;
  onClose: () => void;
}

/** The video's own link — opens the player for a signed-in user. */
export function videoShareUrl(videoId: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/channels/v/${videoId}`;
}

/**
 * Phase 13b — one video at a time: previous / next, muted autoplay with a
 * sound toggle, caption, the channel (linked) with Follow, like, comments,
 * copy link. A view is recorded after VIEW_AFTER_SECONDS of playback. The
 * owner sees views / likes / comments and can edit the caption or delete.
 */
export function VideoPlayer({ videos, startIndex, onClose }: VideoPlayerProps) {
  const [index, setIndex] = useState(startIndex);
  const [muted, setMuted] = useState(true);
  const [showComments, setShowComments] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // Local overrides after an action, until the lists refresh.
  const [likes, setLikes] = useState<Record<string, { liked: boolean; count: number }>>({});
  const [follows, setFollows] = useState<Record<string, boolean>>({});
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const [captions, setCaptions] = useState<Record<string, string | null>>({});
  const viewed = useRef(new Set<string>());
  const dialogRef = useFocusTrap<HTMLDivElement>();

  const like = useVideoLike();
  const recordView = useRecordVideoView();
  const follow = useFollowChannel();
  const remove = useDeleteVideo();
  const updateCaption = useUpdateVideoCaption();

  const list = videos.filter((v) => !gone.has(v.videoId));
  const video = list[Math.min(index, list.length - 1)];

  useEffect(() => {
    setNotice(null);
    setEditing(null);
  }, [video?.videoId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editing !== null) setEditing(null);
        else onClose();
        return;
      }
      if (editing !== null || (e.target as HTMLElement | null)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, list.length - 1));
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, list.length, onClose]);

  if (!video) return null;

  const liked = likes[video.videoId]?.liked ?? video.likedByMe;
  const likeCount = likes[video.videoId]?.count ?? video.likeCount;
  const following = follows[video.channel.userId] ?? video.followingChannel;
  const caption = video.videoId in captions ? captions[video.videoId] ?? null : video.caption;

  const toggleLike = () => {
    const next = !liked;
    setLikes((l) => ({ ...l, [video.videoId]: { liked: next, count: Math.max(0, likeCount + (next ? 1 : -1)) } }));
    like.mutate(
      { videoId: video.videoId, like: next },
      {
        onSuccess: (r) => setLikes((l) => ({ ...l, [video.videoId]: { liked: r.liked, count: r.likeCount } })),
        onError: () => setLikes((l) => ({ ...l, [video.videoId]: { liked: !next, count: likeCount } })),
      }
    );
  };

  const toggleFollow = () => {
    const next = !following;
    setFollows((f) => ({ ...f, [video.channel.userId]: next }));
    follow.mutate(
      { userId: video.channel.userId, follow: next },
      { onError: () => setFollows((f) => ({ ...f, [video.channel.userId]: !next })) }
    );
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(videoShareUrl(video.videoId));
      setNotice("Link copied");
    } catch {
      setNotice(videoShareUrl(video.videoId));
    }
  };

  const onTimeUpdate = (currentTime: number) => {
    if (currentTime >= VIEW_AFTER_SECONDS && !video.isMine && !viewed.current.has(video.videoId)) {
      viewed.current.add(video.videoId);
      recordView.mutate(video.videoId);
    }
  };

  const handleDelete = () =>
    remove.mutate(video.videoId, {
      onSuccess: () => {
        setGone((g) => new Set(g).add(video.videoId));
        if (list.length === 1) onClose();
      },
      onError: (err) => setNotice(err instanceof ApiError ? err.message : "Couldn't delete the video."),
    });

  const saveCaption = () =>
    updateCaption.mutate(
      { videoId: video.videoId, caption: editing ?? "" },
      {
        onSuccess: () => {
          setCaptions((c) => ({ ...c, [video.videoId]: (editing ?? "").trim() || null })); // the lists refresh too
          setEditing(null);
        },
        onError: (err) => setNotice(err instanceof ApiError ? err.message : "Couldn't save the caption."),
      }
    );

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Video by ${video.channel.displayName}`} className="overlay-dark fixed inset-0 z-50 flex bg-black text-white focus:outline-none">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 p-3">
          <Link href={`/channel/${video.channel.username}`} className="flex min-w-0 flex-1 items-center gap-2" onClick={onClose}>
            <Avatar src={video.channel.avatarUrl} name={video.channel.displayName} size="sm" />
            <span className="truncate text-sm font-medium">{video.channel.displayName}</span>
          </Link>
          {!video.isMine && (
            <Button size="sm" variant={following ? "secondary" : "primary"} onClick={toggleFollow} disabled={follow.isPending}>
              {following ? "Following" : "Follow"}
            </Button>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-2 hover:bg-white/10">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="relative flex min-h-0 flex-1 items-center justify-center">
          <video
            key={video.videoId}
            src={video.url}
            poster={video.posterUrl}
            autoPlay
            muted={muted}
            loop
            playsInline
            data-testid="channel-video"
            className="max-h-full max-w-full"
            onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
          />
          <button
            type="button"
            onClick={() => setIndex((i) => Math.max(i - 1, 0))}
            disabled={index === 0}
            aria-label="Previous video"
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20 disabled:opacity-30"
          >
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setIndex((i) => Math.min(i + 1, list.length - 1))}
            disabled={index >= list.length - 1}
            aria-label="Next video"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20 disabled:opacity-30"
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2 p-3">
          {editing !== null ? (
            <div className="flex gap-2">
              <input
                value={editing}
                onChange={(e) => setEditing(e.target.value)}
                maxLength={MAX_VIDEO_CAPTION_LENGTH}
                aria-label="Caption"
                className="min-w-0 flex-1 rounded bg-white/10 px-3 py-1.5 text-sm text-white"
              />
              <Button size="sm" onClick={saveCaption} disabled={updateCaption.isPending}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          ) : (
            caption && <p className="whitespace-pre-wrap break-words text-sm">{caption}</p>
          )}
          {notice && (
            <p role="status" className="text-xs text-white/70">
              {notice}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"} className="rounded p-2 hover:bg-white/10">
              {muted ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={toggleLike}
              aria-pressed={liked}
              aria-label={liked ? "Unlike" : "Like"}
              className="flex items-center gap-1 rounded px-2 py-1.5 hover:bg-white/10"
            >
              <Heart className={cn("h-5 w-5", liked && "fill-red-500 text-red-500")} aria-hidden="true" /> <span className="text-sm">{likeCount}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowComments((s) => !s)}
              aria-expanded={showComments}
              aria-label="Comments"
              className="flex items-center gap-1 rounded px-2 py-1.5 hover:bg-white/10"
            >
              <MessageCircle className="h-5 w-5" aria-hidden="true" /> <span className="text-sm">{video.commentCount}</span>
            </button>
            <button type="button" onClick={() => void copyLink()} aria-label="Copy link" className="rounded p-2 hover:bg-white/10">
              <Link2 className="h-5 w-5" aria-hidden="true" />
            </button>
            {video.isMine && (
              <>
                <span className="ml-2 flex items-center gap-1 text-xs text-white/70" aria-label={`${video.viewCount} views`}>
                  <Eye className="h-4 w-4" aria-hidden="true" /> {video.viewCount}
                </span>
                <button type="button" onClick={() => setEditing(caption ?? "")} aria-label="Edit caption" className="ml-auto rounded p-2 hover:bg-white/10">
                  <Pencil className="h-5 w-5" aria-hidden="true" />
                </button>
                <button type="button" onClick={handleDelete} aria-label="Delete video" className="rounded p-2 hover:bg-white/10" disabled={remove.isPending}>
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {showComments && (
        <aside className="flex w-full max-w-sm flex-col bg-surface sm:w-80">
          <VideoComments videoId={video.videoId} />
        </aside>
      )}
    </div>
  );
}
