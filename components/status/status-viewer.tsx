"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Eye, Send, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatRelativeTime } from "@/lib/notifications";
import { STATUS_DISPLAY_MS, MAX_STATUS_REPLY_LENGTH } from "@/lib/status-config";
import { useDeleteStatus, useRecordStatusView, useReplyToStatus, useStatusViewers } from "@/hooks/use-status";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { StatusAuthor, StatusItem } from "@/types/api";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { useSongPlayback } from "@/hooks/use-song-playback";
import { SongLabel } from "@/components/songs/song-label";
import { STATUS_PHOTO_WITH_SONG_SECONDS } from "@/lib/song-config";

export interface ViewerGroup {
  author: StatusAuthor;
  statuses: StatusItem[];
  canReply: boolean;
  isMine: boolean;
}

interface StatusViewerProps {
  groups: ViewerGroup[];
  startGroup: number;
  startIndex: number;
  onClose: () => void;
  /**
   * Phase C-3: the composer's preview. Nothing is recorded, there are no
   * replies, viewers or delete; these actions (Back to edit, Post) show
   * instead, and the status plays round until the person decides.
   */
  previewActions?: ReactNode;
}

const TICK_MS = 100;
/** Fallback length for a video whose duration isn't known yet. */
const VIDEO_FALLBACK_MS = 15_000;

/**
 * Phase 13a — the full-screen status viewer: a progress bar per status,
 * auto-advance (text/photo after STATUS_DISPLAY_MS, videos at their end),
 * previous / next, pause while held, close. Opening someone else's status
 * records a view; on your own you see who viewed it and can delete it.
 */
export function StatusViewer({ groups, startGroup, startIndex, onClose, previewActions }: StatusViewerProps) {
  const preview = previewActions !== undefined;
  const [groupIndex, setGroupIndex] = useState(startGroup);
  const [index, setIndex] = useState(startIndex);
  // The clock belongs to one status: switching statuses can never reuse (and re-trigger) the last one's time.
  const [clock, setClock] = useState<{ id: string | null; ms: number }>({ id: null, ms: 0 });
  const [videoMs, setVideoMs] = useState<number | null>(null);
  const [held, setHeld] = useState(false);
  const [typing, setTyping] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [reply, setReply] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  /** Statuses deleted while the viewer is open (the feed refreshes on close). */
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const setVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoEl(el);
  }, []);
  const dialogRef = useFocusTrap<HTMLDivElement>();
  const recorded = useRef(new Set<string>());

  const recordView = useRecordStatusView();
  const sendReply = useReplyToStatus();
  const deleteStatus = useDeleteStatus();

  const sourceGroup = groups[groupIndex];
  const group = sourceGroup ? { ...sourceGroup, statuses: sourceGroup.statuses.filter((s) => !removed.has(s.statusId)) } : undefined;
  const status = group?.statuses[index];
  const viewers = useStatusViewers(viewersOpen && group?.isMine && status ? status.statusId : null);
  const paused = held || typing || viewersOpen;
  const statusId = status?.statusId ?? null;
  const elapsed = clock.id === statusId ? clock.ms : 0;
  const setElapsed = useCallback((ms: number) => setClock({ id: statusId, ms }), [statusId]);
  const song = status && status.type !== "text" ? (status.song ?? null) : null;
  // Phase C-3: a photo with a song stays up longer, so the song can be heard.
  const duration =
    status?.type === "video"
      ? (videoMs ?? (status.media?.durationSeconds ? status.media.durationSeconds * 1000 : VIDEO_FALLBACK_MS))
      : song
        ? STATUS_PHOTO_WITH_SONG_SECONDS * 1000
        : STATUS_DISPLAY_MS;

  // Phase C-3: the song plays with the photo or video, in step with the video.
  useSongPlayback({ song, media: status?.type === "video" ? videoEl : null, playing: !paused, muted });

  const next = useCallback(() => {
    if (!group) return onClose();
    if (preview) {
      // The preview plays round until the person posts or goes back.
      setClock({ id: statusId, ms: 0 });
      const video = videoRef.current;
      if (video) {
        video.currentTime = 0;
        void video.play?.()?.catch(() => {});
      }
      return;
    }
    if (index + 1 < group.statuses.length) setIndex(index + 1);
    else if (groupIndex + 1 < groups.length) {
      setGroupIndex(groupIndex + 1);
      setIndex(0);
    } else onClose();
  }, [group, groupIndex, groups.length, index, onClose, preview, statusId]);

  const prev = useCallback(() => {
    if (index > 0) setIndex(index - 1);
    else if (groupIndex > 0) {
      const previous = groups[groupIndex - 1]!;
      setGroupIndex(groupIndex - 1);
      setIndex(Math.max(0, previous.statuses.filter((s) => !removed.has(s.statusId)).length - 1));
    } else setElapsed(0);
  }, [groupIndex, groups, index, removed, setElapsed]);

  // A new status: record the view (someone else's, once). Its clock starts at 0 by construction.
  useEffect(() => {
    setVideoMs(null);
    setNotice(null);
    setViewersOpen(false);
    if (status && group && !preview && !group.isMine && !recorded.current.has(status.statusId)) {
      recorded.current.add(status.statusId);
      recordView.mutate(status.statusId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.statusId]);

  // Text and photos run on a clock; videos report their own progress.
  useEffect(() => {
    if (!status || status.type === "video" || paused) return;
    const id = status.statusId;
    const timer = setInterval(() => setClock((c) => ({ id, ms: (c.id === id ? c.ms : 0) + TICK_MS })), TICK_MS);
    return () => clearInterval(timer);
  }, [status, paused]);

  useEffect(() => {
    if (status && status.type !== "video" && elapsed >= duration) next();
  }, [elapsed, duration, next, status]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (paused) video.pause();
    else void video.play?.()?.catch(() => {});
  }, [paused, status?.statusId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (typing) return;
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, onClose, typing]);

  if (!group || !status) return null;

  const handleReply = (e: FormEvent) => {
    e.preventDefault();
    const text = reply.trim();
    if (!text) return;
    sendReply.mutate(
      { statusId: status.statusId, text },
      {
        onSuccess: () => {
          setReply("");
          setNotice("Reply sent");
        },
        onError: (err) => setNotice(err instanceof ApiError ? err.message : "Couldn't send your reply."),
      }
    );
  };

  const handleDelete = () => {
    deleteStatus.mutate(status.statusId, {
      onSuccess: () => {
        // Drop it locally and move on.
        const remaining = group.statuses.length - 1;
        setRemoved((prev) => new Set(prev).add(status.statusId));
        if (remaining === 0) onClose();
        else if (index >= remaining) setIndex(remaining - 1);
        else setElapsed(0);
      },
      onError: (err) => setNotice(err instanceof ApiError ? err.message : "Couldn't delete the status."),
    });
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`${group.author.name}'s status`}
      className="overlay-dark fixed inset-0 z-50 flex flex-col bg-black text-white focus:outline-none"
    >
      {/* Progress: one bar per status of this person. */}
      <div className="flex gap-1 px-3 pt-3" aria-hidden="true">
        {group.statuses.map((s, i) => (
          <div key={s.statusId} className="h-1 flex-1 overflow-hidden rounded bg-white/30">
            <div
              data-testid="status-progress"
              className="h-full bg-white"
              style={{ width: `${i < index ? 100 : i > index ? 0 : Math.min(100, (elapsed / duration) * 100)}%` }}
            />
          </div>
        ))}
      </div>

      <header className="flex items-center gap-3 px-3 py-2">
        <Avatar src={group.author.avatarUrl} name={group.author.name} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{group.isMine ? "My status" : group.author.name}</p>
          <p className="text-xs text-white/60">{formatRelativeTime(status.createdAt)}</p>
        </div>
        {(status.type === "video" || song) && (
          <button type="button" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"} className="rounded p-2 hover:bg-white/10">
            {muted ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
          </button>
        )}
        {group.isMine && !preview && (
          <>
            <button
              type="button"
              onClick={() => setViewersOpen((v) => !v)}
              aria-label={`Seen by ${status.viewCount ?? 0}`}
              className="flex items-center gap-1 rounded px-2 py-1 text-sm hover:bg-white/10"
            >
              <Eye className="h-4 w-4" aria-hidden="true" /> {status.viewCount ?? 0}
            </button>
            <button type="button" onClick={handleDelete} aria-label="Delete status" className="rounded p-2 hover:bg-white/10" disabled={deleteStatus.isPending}>
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        )}
        {!preview && (
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-2 hover:bg-white/10">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </header>
      {/* Phase C-3: the song (its page), or "Original sound" on a video without one. */}
      {(song || status.type === "video") && (
        <div className="px-3 pb-2">
          <SongLabel song={song} linked={!preview} />
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <div
          data-testid="status-stage"
          className="flex h-full w-full max-w-lg select-none items-center justify-center"
          onPointerDown={() => setHeld(true)}
          onPointerUp={() => setHeld(false)}
          onPointerLeave={() => setHeld(false)}
        >
          {status.type === "text" && (
            <div
              className="flex h-full w-full items-center justify-center p-8 text-center text-2xl font-medium"
              style={{ backgroundColor: status.backgroundColor ?? undefined }}
            >
              <p className="whitespace-pre-wrap break-words">{status.text}</p>
            </div>
          )}
          {status.type === "image" && status.media && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={status.media.url} alt={status.text ?? `${group.author.name}'s photo`} className="max-h-full max-w-full object-contain" />
          )}
          {status.type === "video" && status.media && (
            <video
              ref={setVideoRef}
              key={status.statusId}
              src={status.media.url}
              autoPlay
              playsInline
              muted={muted || (song !== null && song.originalVolume === 0)}
              data-testid="status-video"
              className="max-h-full max-w-full"
              onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setVideoMs(e.currentTarget.duration * 1000)}
              onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime * 1000)}
              onEnded={next}
            />
          )}
        </div>
        {status.type !== "text" && status.text && (
          <p className="absolute bottom-4 left-1/2 max-w-md -translate-x-1/2 rounded bg-black/60 px-3 py-1.5 text-center text-sm">{status.text}</p>
        )}
        <button type="button" onClick={prev} aria-label="Previous" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20">
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
        <button type="button" onClick={next} aria-label="Next" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20">
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>

        {viewersOpen && (
          <div className="absolute inset-x-0 bottom-0 max-h-[60%] overflow-y-auto rounded-t-xl bg-surface p-3 text-text" aria-label="Viewers">
            <p className="mb-2 text-sm font-medium">Viewed by {status.viewCount ?? 0}</p>
            {viewers.isLoading && <Spinner className="h-5 w-5" />}
            {viewers.data?.viewers.length === 0 && <p className="text-sm text-text-muted">No views yet.</p>}
            {viewers.data?.viewers.map((v) => (
              <div key={v.userId} className="flex items-center gap-3 py-1.5">
                <Avatar src={v.avatarUrl} name={v.name} size="sm" />
                <span className="flex-1 text-sm">{v.name}</span>
                <span className="text-xs text-text-muted">{formatRelativeTime(v.viewedAt)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {notice && (
        <p role="status" className="px-3 text-center text-sm text-white/80">
          {notice}
        </p>
      )}
      {previewActions && <div className="flex items-center justify-between gap-2 p-3">{previewActions}</div>}
      {!preview && !group.isMine && group.canReply && (
        <form onSubmit={handleReply} className="flex items-center gap-2 p-3">
          <input
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            maxLength={MAX_STATUS_REPLY_LENGTH}
            placeholder={`Reply to ${group.author.name}…`}
            aria-label="Reply"
            className="min-w-0 flex-1 rounded-full bg-white/10 px-4 py-2 text-sm text-white placeholder:text-white/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          />
          <Button type="submit" size="icon" aria-label="Send reply" disabled={!reply.trim() || sendReply.isPending} className={cn("rounded-full")}>
            <Send className="h-4 w-4" aria-hidden="true" />
          </Button>
        </form>
      )}
    </div>
  );
}
