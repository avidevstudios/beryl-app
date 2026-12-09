"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Pause, Play } from "lucide-react";
import { claimAudioFocus, releaseAudioFocus } from "@/lib/audio-focus";
import { formatDuration } from "@/lib/song-config";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 1.5, 2] as const;
const FALLBACK_BARS = 40;

interface VoiceNotePlayerProps {
  url: string;
  durationSeconds: number | null;
  waveform: number[] | null;
  /** On my own (deep teal) bubble. */
  isMine?: boolean;
  label?: string;
}

/**
 * Phase C-3: a voice note in a chat: play / pause, the waveform filling in
 * as it plays (drag or arrow keys to seek), the time, and 1x / 1.5x / 2x.
 * Starting one pauses any other voice note or song preview.
 */
export function VoiceNotePlayer({ url, durationSeconds, waveform, isMine = false, label = "Voice note" }: VoiceNotePlayerProps) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(durationSeconds ?? 0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const bars = waveform && waveform.length ? waveform : Array.from({ length: FALLBACK_BARS }, (_, i) => 30 + ((i * 37) % 50));
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;

  useEffect(() => {
    const el = audio.current;
    return () => {
      if (el) releaseAudioFocus(el);
    };
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) {
      claimAudioFocus(el);
      el.playbackRate = speed;
      void el.play()?.catch?.(() => setPlaying(false));
    } else el.pause();
  };

  const seekTo = (fraction: number) => {
    const el = audio.current;
    if (!el || !duration) return;
    el.currentTime = Math.max(0, Math.min(duration, fraction * duration));
    setTime(el.currentTime);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 5 : e.key === "ArrowLeft" ? -5 : 0;
    if (!step || !duration) return;
    e.preventDefault();
    seekTo((time + step) / duration);
  };

  // Phase UI: a teal play button and waveform on both sides (Chat design).
  const fg = isMine ? "bg-light" : "bg-accent";
  const bg = isMine ? "bg-light/30" : "bg-line/25";

  return (
    <div className="flex w-64 max-w-full items-center gap-2 py-0.5" data-testid="voice-note">
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? `Pause ${label.toLowerCase()}` : `Play ${label.toLowerCase()}`}
        className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
          "bg-accent text-on-accent"
        )}
      >
        {playing ? <Pause className="h-5 w-5 fill-current" aria-hidden="true" /> : <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />}
      </button>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label={`${label} position`}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={`${formatDuration(time)} of ${formatDuration(duration)}`}
          onKeyDown={onKey}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width) seekTo((e.clientX - rect.left) / rect.width);
          }}
          className="flex h-8 cursor-pointer items-center gap-[2px] overflow-hidden"
        >
          {bars.map((level, i) => (
            <span
              key={i}
              aria-hidden="true"
              className={cn("min-w-px max-w-[3px] flex-1 rounded-full", i / bars.length < progress ? fg : bg)}
              style={{ height: `${Math.max(12, Math.min(100, level))}%` }}
            />
          ))}
        </div>
        <div className={cn("flex items-center justify-between text-xs", isMine ? "text-bubble-sent-meta" : "text-text-muted")}>
          <span aria-hidden="true">{formatDuration(playing || time > 0 ? time : duration)}</span>
          <button
            type="button"
            onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]!)}
            aria-label={`Playback speed ${speed}x. Change speed`}
            className={cn(
              "tap-target rounded-full px-2 py-0.5 font-medium",
              isMine ? "bg-bg/30 text-bubble-sent-meta" : "bg-surface-raised text-text"
            )}
          >
            {speed}x
          </button>
        </div>
      </div>
    </div>
  );
}
