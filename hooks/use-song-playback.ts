"use client";

import { useEffect, useRef } from "react";
import { songPositionFor } from "@/lib/song-config";

/** How far the song may drift from the video before it's put back, in seconds. */
const DRIFT_LIMIT = 0.25;

export interface SongPlaybackOptions {
  /** The song and how it plays; null: no song (the original sound plays as it is). */
  song: {
    audioUrl: string;
    startSeconds: number;
    clipSeconds: number;
    songVolume: number;
    originalVolume: number;
  } | null;
  /** The video it follows; null for photos (the clip just loops). */
  media: HTMLVideoElement | null;
  /** On screen and not paused: the song plays. */
  playing: boolean;
  /** Everything muted (the feed's sound switch, or the browser refused sound). */
  muted: boolean;
  /** The browser refused to play with sound (no tap yet). */
  onBlocked?: () => void;
}

/**
 * Phase C-3: plays a post's or status's song next to its video, without
 * re-encoding anything. The song follows the video: it plays and pauses
 * with it, jumps when it's seeked, restarts its clip when the video loops,
 * and is put back in step if it drifts. Photos play the clip on a loop.
 * The volumes come from the post (song, and the video's original sound).
 *
 * Phones note: iOS Safari ignores element volume, so there the mix plays at
 * full volume; "Mute original sound" still works, as it uses `muted`.
 */
export function useSongPlayback({ song, media, playing, muted, onBlocked }: SongPlaybackOptions) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const blocked = useRef(onBlocked);
  blocked.current = onBlocked;

  // One audio element per song.
  useEffect(() => {
    if (!song || typeof Audio === "undefined") return;
    const el = new Audio();
    el.preload = "auto";
    el.src = song.audioUrl;
    audio.current = el;
    return () => {
      el.pause();
      el.removeAttribute("src");
      el.load?.();
      audio.current = null;
    };
  }, [song?.audioUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Volumes and mute.
  useEffect(() => {
    const el = audio.current;
    if (el && song) {
      el.volume = song.songVolume;
      el.muted = muted || song.songVolume === 0;
    }
    if (media) {
      const original = song ? song.originalVolume : 1;
      media.volume = Math.max(0, Math.min(1, original));
      media.muted = muted || original === 0;
    }
  }, [song, media, muted]);

  // Play, pause and keep in step.
  useEffect(() => {
    const el = audio.current;
    if (!el || !song) return;
    const clipEnd = song.startSeconds + song.clipSeconds;
    const target = () => (media ? songPositionFor(media.currentTime, song) : null);

    const align = () => {
      const want = target();
      if (want === null) {
        if (el.currentTime < song.startSeconds || el.currentTime >= clipEnd) el.currentTime = song.startSeconds;
        return;
      }
      if (Math.abs(el.currentTime - want) > DRIFT_LIMIT) el.currentTime = want;
    };

    const play = () => {
      align();
      el.play()?.catch?.((err: unknown) => {
        // Sound blocked until a tap: the post's own fallback ("Tap for sound") handles it.
        if (err instanceof DOMException && err.name === "NotAllowedError" && !el.muted) blocked.current?.();
      });
    };

    if (!playing || (media && media.paused)) {
      el.pause();
    } else play();

    const onTime = () => {
      if (!media && el.currentTime >= clipEnd) el.currentTime = song.startSeconds; // photos: loop the clip
    };
    el.addEventListener("timeupdate", onTime);

    if (!media) return () => el.removeEventListener("timeupdate", onTime);

    const onPlay = () => playing && play();
    const onPause = () => el.pause();
    const onSeek = () => align();
    const onMediaTime = () => {
      if (!media.paused) align();
    };
    media.addEventListener("play", onPlay);
    media.addEventListener("playing", onPlay);
    media.addEventListener("pause", onPause);
    media.addEventListener("waiting", onPause);
    media.addEventListener("seeked", onSeek);
    media.addEventListener("timeupdate", onMediaTime);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      media.removeEventListener("play", onPlay);
      media.removeEventListener("playing", onPlay);
      media.removeEventListener("pause", onPause);
      media.removeEventListener("waiting", onPause);
      media.removeEventListener("seeked", onSeek);
      media.removeEventListener("timeupdate", onMediaTime);
    };
  }, [song, media, playing, muted]);

  // Leaving the screen: stop and go back to the start of the clip.
  useEffect(() => {
    const el = audio.current;
    if (!el || !song || playing) return;
    el.pause();
    try {
      el.currentTime = song.startSeconds;
    } catch {
      // not loaded yet
    }
  }, [playing, song]);

  return audio;
}
