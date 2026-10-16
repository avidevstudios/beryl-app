"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SongCover } from "@/components/songs/song-picker";
import { claimAudioFocus, releaseAudioFocus } from "@/lib/audio-focus";
import { formatDuration, SONG_CLIP_MAX_SECONDS, SONG_CLIP_MIN_SECONDS, type SongChoice } from "@/lib/song-config";
import type { SongItem } from "@/types/api";

export type SongSettings = Omit<SongChoice, "songId">;

export function defaultSongSettings(song: SongItem): SongSettings {
  const clip = Math.min(30, Math.floor(song.durationSeconds));
  return {
    startSeconds: Math.max(0, Math.min(Math.floor(song.durationSeconds / 3), Math.floor(song.durationSeconds - clip))),
    clipSeconds: Math.max(SONG_CLIP_MIN_SECONDS, clip),
    songVolume: 0.8,
    originalVolume: 0.3,
  };
}

interface SongClipEditorProps {
  song: SongItem;
  value: SongSettings;
  onChange: (value: SongSettings) => void;
  /** Videos have an original sound to balance; photos don't. */
  hasOriginalSound: boolean;
  onChangeSong: () => void;
  onRemove: () => void;
}

/**
 * Phase C-3: which part of the song plays (start and length, 15 to 60
 * seconds) and how loud the song and the video's original sound are. The
 * Play button plays the chosen part on a loop.
 */
export function SongClipEditor({ song, value, onChange, hasOriginalSound, onChangeSong, onRemove }: SongClipEditorProps) {
  const ids = {
    start: useId(),
    length: useId(),
    song: useId(),
    original: useId(),
    muted: useId(),
  };
  const maxClip = Math.max(SONG_CLIP_MIN_SECONDS, Math.min(SONG_CLIP_MAX_SECONDS, Math.floor(song.durationSeconds)));
  const maxStart = Math.max(0, Math.floor(song.durationSeconds - value.clipSeconds));
  const [lastOriginal, setLastOriginal] = useState(value.originalVolume > 0 ? value.originalVolume : 0.3);
  const muted = hasOriginalSound && value.originalVolume === 0;

  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(
    () => () => {
      if (audio.current) {
        audio.current.pause();
        releaseAudioFocus(audio.current);
      }
    },
    []
  );

  // Keep the preview inside the chosen part.
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    el.volume = value.songVolume;
    if (el.currentTime < value.startSeconds || el.currentTime > value.startSeconds + value.clipSeconds) el.currentTime = value.startSeconds;
  }, [value]);

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) {
      el.pause();
      return;
    }
    el.currentTime = value.startSeconds;
    el.volume = value.songVolume;
    claimAudioFocus(el);
    void el.play()?.catch?.(() => setPlaying(false));
  };

  const set = (patch: Partial<SongSettings>) => {
    const next = { ...value, ...patch };
    next.clipSeconds = Math.max(SONG_CLIP_MIN_SECONDS, Math.min(maxClip, next.clipSeconds));
    next.startSeconds = Math.max(0, Math.min(Math.floor(song.durationSeconds - next.clipSeconds), next.startSeconds));
    onChange(next);
  };

  const left = (value.startSeconds / song.durationSeconds) * 100;
  const width = (value.clipSeconds / song.durationSeconds) * 100;
  const label = "flex items-center justify-between text-sm font-medium text-text";
  const range = "h-11 w-full cursor-pointer accent-primary";

  return (
    <div className="flex flex-col gap-4" data-testid="song-clip-editor">
      <audio
        ref={audio}
        src={song.audioUrl}
        preload="auto"
        className="hidden"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          if (e.currentTarget.currentTime >= value.startSeconds + value.clipSeconds) e.currentTarget.currentTime = value.startSeconds;
        }}
      />
      <div className="flex items-center gap-3">
        <SongCover song={song} size={56} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-text">{song.title}</p>
          <p className="truncate text-sm text-text-muted">{song.artist}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end sm:flex-row">
          <Button size="sm" variant="ghost" onClick={onChangeSong}>
            Change
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={onRemove}>
            Remove
          </Button>
        </div>
      </div>

      {/* The chosen part, on the song's timeline. */}
      <div className="flex items-center gap-3">
        <Button
          size="icon"
          variant="secondary"
          className="shrink-0 rounded-full"
          onClick={toggle}
          aria-label={playing ? "Pause the chosen part" : "Play the chosen part"}
        >
          {playing ? <Pause className="h-5 w-5" aria-hidden="true" /> : <Play className="h-5 w-5" aria-hidden="true" />}
        </Button>
        <div className="relative h-3 flex-1 rounded-full bg-surface-raised" aria-hidden="true">
          <div className="absolute inset-y-0 rounded-full bg-accent" style={{ left: `${left}%`, width: `${width}%` }} />
        </div>
      </div>

      <div>
        <label htmlFor={ids.start} className={label}>
          Starts at{" "}
          <span className="font-normal text-text-muted">
            {formatDuration(value.startSeconds)} to {formatDuration(value.startSeconds + value.clipSeconds)}
          </span>
        </label>
        <input
          id={ids.start}
          type="range"
          min={0}
          max={maxStart}
          step={1}
          value={Math.min(value.startSeconds, maxStart)}
          disabled={maxStart === 0}
          onChange={(e) => set({ startSeconds: Number(e.target.value) })}
          aria-valuetext={`Starts at ${formatDuration(value.startSeconds)}`}
          className={range}
        />
      </div>
      <div>
        <label htmlFor={ids.length} className={label}>
          Length <span className="font-normal text-text-muted">{value.clipSeconds} seconds</span>
        </label>
        <input
          id={ids.length}
          type="range"
          min={SONG_CLIP_MIN_SECONDS}
          max={maxClip}
          step={5}
          value={value.clipSeconds}
          disabled={maxClip === SONG_CLIP_MIN_SECONDS}
          onChange={(e) => set({ clipSeconds: Number(e.target.value) })}
          aria-valuetext={`${value.clipSeconds} seconds`}
          className={range}
        />
      </div>

      <div>
        <label htmlFor={ids.song} className={label}>
          Song volume <span className="font-normal text-text-muted">{Math.round(value.songVolume * 100)}%</span>
        </label>
        <input
          id={ids.song}
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(value.songVolume * 100)}
          onChange={(e) => set({ songVolume: Number(e.target.value) / 100 })}
          aria-valuetext={`${Math.round(value.songVolume * 100)} percent`}
          className={range}
        />
      </div>
      {hasOriginalSound && (
        <>
          <div>
            <label htmlFor={ids.original} className={label}>
              Original sound volume <span className="font-normal text-text-muted">{muted ? "Muted" : `${Math.round(value.originalVolume * 100)}%`}</span>
            </label>
            <input
              id={ids.original}
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(value.originalVolume * 100)}
              onChange={(e) => {
                const v = Number(e.target.value) / 100;
                if (v > 0) setLastOriginal(v);
                set({ originalVolume: v });
              }}
              aria-valuetext={muted ? "Muted" : `${Math.round(value.originalVolume * 100)} percent`}
              className={range}
            />
          </div>
          <div className="flex min-h-tap items-center justify-between gap-3">
            <span id={ids.muted} className="text-sm font-medium text-text">
              Mute original sound
            </span>
            <Switch checked={muted} labelledBy={ids.muted} onChange={(on) => set({ originalVolume: on ? 0 : lastOriginal })} />
          </div>
        </>
      )}
    </div>
  );
}
