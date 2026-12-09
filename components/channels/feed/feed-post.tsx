"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Heart, Images, MessageCircle, MoreHorizontal, Play, Plus, Share2, Volume2, VolumeX } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { formatCompactCount, VIEW_AFTER_SECONDS } from "@/lib/channel-config";
import { classifyGesture, DOUBLE_TAP_MS } from "@/components/channels/feed/gestures";
import { effectiveMuted, feedSound, useFeedSound } from "@/components/channels/feed/feed-sound";
import { SongLabel } from "@/components/songs/song-label";
import { useSongPlayback } from "@/hooks/use-song-playback";
import type { VideoPost } from "@/types/api";
import { TipButton } from "@/components/beryva/creator/tip-button";
import { LockedOverlay, OwnPaidBadge } from "@/components/beryva/creator/locked-overlay";
import { IpfsLine } from "@/components/ipfs-line";

export interface FeedPostState {
  liked: boolean;
  likeCount: number;
  following: boolean;
  shareCount: number;
  commentCount: number;
  caption: string | null;
}

interface FeedPostProps {
  post: VideoPost;
  state: FeedPostState;
  /** The post on screen: it plays; every other post is paused. */
  active: boolean;
  /** The next post: its video loads ahead but doesn't play. */
  preload: boolean;
  onLike: (like: boolean) => void;
  onFollow: () => void;
  onComments: () => void;
  onShare: () => void;
  onMore: () => void;
  /** Swipe right to left (past the last photo on a photo post): the poster's channel. */
  onOpenChannel: () => void;
  /** Called once the post has been on screen for VIEW_AFTER_SECONDS. */
  onViewed: () => void;
  /** Phase C-3: the composer's preview: no action rail, links and view counting. */
  preview?: boolean;
}

/** Phase C-3: photo posts with a song move to the next photo every few seconds. */
export const PHOTO_SLIDE_MS = 3000;

/**
 * Phase C-1: one full-screen post in the Channels feed (TikTok style).
 * Tap: pause or play. Double tap: like, with a heart. Swipe right to left:
 * the poster's channel (photo posts move between photos first). Video plays
 * with sound unless the person muted, or the browser refused sound, in which
 * case it plays muted with "Tap for sound".
 */
export function FeedPost({ post, state, active, preload, onLike, onFollow, onComments, onShare, onMore, onOpenChannel, onViewed, preview = false }: FeedPostProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const setVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoEl(el);
  }, []);
  const sound = useFeedSound();
  const muted = effectiveMuted(sound);
  const song = post.song ?? null;
  // "Mute original sound": the video plays silent under its song.
  const videoMuted = muted || (song !== null && song.originalVolume === 0);
  // Phase W-2: a locked paid post shows only its blurred preview (an image), never the media.
  const locked = Boolean(post.paid && !post.paid.unlocked);
  const hasSound = (post.kind === "video" && !locked) || song !== null;
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef(0);
  const tapTimer = useRef<number | null>(null);
  const isVideo = post.kind === "video" && !locked;
  const photos = locked && post.photos.length === 0 ? [{ url: post.posterUrl, width: post.width, height: post.height }] : post.photos;
  const name = post.channel.displayName;

  // Leaving the screen resets the post: paused state, photo, caption.
  useEffect(() => {
    if (!active) {
      setPaused(false);
      setExpanded(false);
    }
  }, [active]);

  // Phase C-3: the song plays with the post, in step with the video (no re-encoding).
  useSongPlayback({
    song,
    media: videoEl,
    playing: active && !paused,
    muted,
    onBlocked: feedSound.markBlocked,
  });

  // Photo posts with a song play as a slideshow, round and round.
  useEffect(() => {
    if (!song || post.kind !== "photos" || photos.length < 2 || !active || paused) return;
    const timer = window.setInterval(() => setPhotoIndex((i) => (i + 1) % photos.length), PHOTO_SLIDE_MS);
    return () => window.clearInterval(timer);
  }, [song, post.kind, photos.length, active, paused]);

  // Only the visible video plays.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!active || paused) {
      video.pause?.();
      if (!active) {
        try {
          video.currentTime = 0;
        } catch {
          // not loaded yet
        }
      }
      return;
    }
    video.muted = videoMuted;
    let attempt: Promise<void> | undefined;
    try {
      attempt = video.play();
    } catch {
      return;
    }
    attempt?.catch?.((err: unknown) => {
      // No user gesture yet: the browser allows muted autoplay only.
      if (err instanceof DOMException && err.name === "NotAllowedError" && !video.muted) {
        feedSound.markBlocked();
        video.muted = true;
        video.play()?.catch?.(() => {});
      }
    });
  }, [active, paused, videoMuted]);

  // A view counts after VIEW_AFTER_SECONDS on screen.
  useEffect(() => {
    if (!active || post.isMine || preview) return;
    const timer = window.setTimeout(onViewed, VIEW_AFTER_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [active, post.isMine, preview, onViewed]);

  useEffect(
    () => () => {
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
    },
    []
  );

  const like = useCallback(
    (x: number, y: number) => {
      const id = Date.now() + Math.random();
      setHearts((h) => [...h, { id, x, y }]);
      window.setTimeout(() => setHearts((h) => h.filter((heart) => heart.id !== id)), 800);
      if (!state.liked) onLike(true);
    },
    [state.liked, onLike]
  );

  const togglePlay = () => setPaused((p) => !p);

  const nextPhoto = () => {
    if (photoIndex < photos.length - 1) setPhotoIndex((i) => i + 1);
    else onOpenChannel();
  };
  const previousPhoto = () => setPhotoIndex((i) => Math.max(0, i - 1));

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointer.current = { x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointer.current;
    pointer.current = null;
    if (!start) return;
    const gesture = classifyGesture(e.clientX - start.x, e.clientY - start.y);
    if (gesture === "swipe-left") {
      if (isVideo) onOpenChannel();
      else nextPhoto();
      return;
    }
    if (gesture === "swipe-right") {
      if (!isVideo) previousPhoto();
      return;
    }
    if (gesture !== "tap") return;

    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
      const rect = e.currentTarget.getBoundingClientRect();
      like(e.clientX - rect.left, e.clientY - rect.top);
      return;
    }
    lastTap.current = now;
    // Wait to see whether a second tap follows; a single tap pauses or plays (videos only).
    if (tapTimer.current) window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null;
      if (hasSound) togglePlay();
    }, DOUBLE_TAP_MS);
  };

  const captionLong = (state.caption?.length ?? 0) > 90 || (state.caption?.includes("\n") ?? false);

  return (
    <article aria-label={`Post by ${name}`} aria-roledescription="post" className="relative h-full w-full" data-testid={`post-${post.videoId}`}>
      {/* The media frame. touch-action: pan-y leaves vertical swipes to the feed's snap scrolling. */}
      <div
        className="absolute inset-0 select-none overflow-hidden bg-bg-deep [touch-action:pan-y] sm:rounded-xl"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (pointer.current = null)}
        data-testid="post-media"
      >
        {isVideo ? (
          <video
            ref={setVideoRef}
            src={post.url}
            poster={post.posterUrl}
            loop
            playsInline
            muted={videoMuted}
            preload={active || preload ? "auto" : "metadata"}
            className="h-full w-full object-contain"
            data-testid="feed-video"
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              setProgress(v.duration ? v.currentTime / v.duration : 0);
            }}
          />
        ) : (
          <div className="flex h-full transition-transform duration-base ease-out" style={{ transform: `translateX(-${photoIndex * 100}%)` }}>
            {photos.map((photo, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={photo.url}
                src={photo.url}
                alt={i === photoIndex ? `Photo ${i + 1} of ${photos.length} by ${name}` : ""}
                aria-hidden={i === photoIndex ? undefined : true}
                draggable={false}
                loading={active || preload || i === 0 ? "eager" : "lazy"}
                className="h-full w-full shrink-0 object-contain"
              />
            ))}
          </div>
        )}

        {/* Paused: a play mark in the middle (decorative; the media itself is the control). */}
        {hasSound && paused && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-surface/80">
              <Play className="h-8 w-8 fill-white text-white" />
            </span>
          </span>
        )}

        {hearts.map((h) => (
          <Heart
            key={h.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-24 w-24 -translate-x-1/2 -translate-y-1/2 animate-heart-burst fill-accent text-accent motion-reduce:animate-none"
            style={{ left: h.x, top: h.y }}
          />
        ))}

        {/* Thin progress bar (videos) or dots (photos). */}
        {isVideo ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/25" aria-hidden="true">
            <div className="h-full bg-white" style={{ width: `${Math.round(progress * 1000) / 10}%` }} />
          </div>
        ) : (
          photos.length > 1 && (
            <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center gap-1.5 sm:bottom-3 sm:top-auto" aria-hidden="true">
              {photos.map((p, i) => (
                <span key={p.url} className={cn("h-1.5 w-1.5 rounded-full", i === photoIndex ? "bg-white" : "bg-white/40")} />
              ))}
            </div>
          )
        )}
      </div>

      {/* Phase W-2: "Unlock for X" over a paid post's preview. */}
      {locked && post.paid && !preview && <LockedOverlay paid={post.paid} target={{ type: "channel_post", id: post.videoId }} className="sm:rounded-xl" />}

      {/* Desktop and keyboard: buttons to move between photos (swiping does the same on touch). */}
      {!isVideo && photos.length > 1 && (
        <>
          {photoIndex > 0 && (
            <button
              type="button"
              onClick={previousPhoto}
              aria-label="Previous photo"
              className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface/80 text-white hover:bg-surface"
            >
              <ChevronLeft className="h-6 w-6" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={nextPhoto}
            aria-label={photoIndex < photos.length - 1 ? "Next photo" : `Open ${name}'s channel`}
            className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface/80 text-white hover:bg-surface max-sm:right-16"
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </button>
          <p className="sr-only" aria-live="polite">
            {active ? `Photo ${photoIndex + 1} of ${photos.length}` : ""}
          </p>
        </>
      )}

      {/* Sound: the browser refused sound, so offer it clearly; otherwise a small mute toggle. */}
      {hasSound && sound.blocked && !sound.muted ? (
        <button
          type="button"
          onClick={() => feedSound.setMuted(false)}
          className="absolute left-1/2 top-20 flex h-11 -translate-x-1/2 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium text-black shadow-overlay"
        >
          <VolumeX className="h-5 w-5" aria-hidden="true" /> Tap for sound
        </button>
      ) : (
        hasSound && (
          <button
            type="button"
            onClick={() => feedSound.setMuted(!sound.muted)}
            aria-label={sound.muted ? "Turn sound on" : "Turn sound off"}
            className="absolute right-2 top-16 flex h-11 w-11 items-center justify-center rounded-full bg-surface/80 text-white hover:bg-surface sm:top-3"
          >
            {sound.muted ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
          </button>
        )
      )}

      {/* Bottom left: @username and caption. Sits above the phone tab bar. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-bg/90 via-bg/40 to-transparent pb-[calc(100px+env(safe-area-inset-bottom))] pl-4 pr-20 pt-16 text-white sm:rounded-b-xl sm:pb-6 sm:pr-4">
        <Link
          href={`/channel/${post.channel.username}`}
          tabIndex={preview ? -1 : undefined}
          className={cn("inline-flex items-center gap-1.5 font-medium", preview ? "pointer-events-none" : "pointer-events-auto")}
        >
          @{post.channel.username}
          {!isVideo && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-xs font-normal">
              <Images className="h-3.5 w-3.5" aria-hidden="true" /> {photos.length} {photos.length === 1 ? "photo" : "photos"}
            </span>
          )}
        </Link>
        {state.caption && (
          <div className="pointer-events-auto mt-1 text-sm">
            <p className={cn("whitespace-pre-wrap break-words", !expanded && "line-clamp-2")}>{state.caption}</p>
            {captionLong && (
              <button type="button" onClick={() => setExpanded((x) => !x)} className="mt-0.5 font-medium text-white" aria-expanded={expanded}>
                {expanded ? "Less" : "More"}
              </button>
            )}
          </div>
        )}
        {/* Phase W-2: the creator's own paid post, and "Stored on IPFS". */}
        {post.paid && <OwnPaidBadge paid={post.paid} className="mt-1 text-white/85" />}
        {!preview && (
          <div className="pointer-events-auto">
            <IpfsLine ipfs={post.ipfs} paid={post.paid} tone="overlay" />
          </div>
        )}
        {/* Phase C-3: the song (its page) or "Original sound". Photo posts without a song have no sound to name. */}
        {(isVideo || song) && (
          <div className="mt-2">
            <SongLabel song={song} linked={!preview} />
          </div>
        )}
      </div>

      {/* The action rail: on the post on phones, beside it on wider screens. */}
      {!preview && (
        <div className="absolute bottom-[calc(108px+env(safe-area-inset-bottom))] right-2 flex flex-col items-center gap-3 text-white sm:bottom-4 sm:left-full sm:right-auto sm:ml-4">
          <div className="relative mb-2">
            <Link href={`/channel/${post.channel.username}`} aria-label={`${name}'s channel`} className="block rounded-full ring-2 ring-white">
              <Avatar src={post.channel.avatarUrl} name={name} size="lg" />
            </Link>
            {!post.isMine && !state.following && (
              <button
                type="button"
                onClick={onFollow}
                aria-label={`Follow ${name}`}
                className="tap-target absolute -bottom-2.5 left-1/2 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-accent text-on-accent"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <RailButton
            label={state.liked ? `Unlike, ${state.likeCount} likes` : `Like, ${state.likeCount} likes`}
            pressed={state.liked}
            count={state.likeCount}
            onClick={() => onLike(!state.liked)}
            icon={<Heart className={cn("h-7 w-7", state.liked && "fill-accent text-accent")} aria-hidden="true" />}
          />
          <RailButton
            label={`Comments, ${state.commentCount}`}
            count={state.commentCount}
            onClick={onComments}
            icon={<MessageCircle className="h-7 w-7" aria-hidden="true" />}
          />
          <RailButton label={`Share, ${state.shareCount} shares`} count={state.shareCount} onClick={onShare} icon={<Share2 className="h-7 w-7" aria-hidden="true" />} />
          {/* Phase W-2: tip the creator, straight to their wallet. */}
          {!post.isMine && <TipButton variant="rail" target={{ type: "channel_post", id: post.videoId }} name={name} />}
          <button
            type="button"
            aria-label="More options"
            aria-haspopup="dialog"
            onClick={onMore}
            className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"
          >
            <MoreHorizontal className="h-7 w-7" aria-hidden="true" />
          </button>
        </div>
      )}
    </article>
  );
}

function RailButton({ label, count, onClick, icon, pressed }: { label: string; count: number; onClick: () => void; icon: ReactNode; pressed?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className="flex min-h-tap min-w-tap flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium [text-shadow:0_1px_2px_rgb(0_0_0/0.6)] hover:bg-white/10"
    >
      {icon}
      <span aria-hidden="true">{formatCompactCount(count)}</span>
    </button>
  );
}
