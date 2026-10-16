"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { claimAudioFocus, releaseAudioFocus } from "@/lib/audio-focus";
import { SONG_PREVIEW_SECONDS } from "@/lib/song-config";

/** Phase C-3: a short song preview (SONG_PREVIEW_SECONDS), one at a time across the app. */
export function useSongPreview() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<number | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const stop = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    audio.current?.pause();
    setPlayingId(null);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
      if (audio.current) {
        audio.current.pause();
        releaseAudioFocus(audio.current);
      }
    },
    []
  );

  const toggle = useCallback(
    (id: string, url: string, start: number) => {
      if (playingId === id) return stop();
      if (typeof Audio === "undefined") return;
      if (!audio.current) {
        audio.current = new Audio();
        audio.current.addEventListener("pause", () => setPlayingId(null));
      }
      const el = audio.current;
      if (timer.current) window.clearTimeout(timer.current);
      el.src = url;
      try {
        el.currentTime = start;
      } catch {
        // not loaded yet
      }
      claimAudioFocus(el);
      setPlayingId(id);
      el.play()?.catch?.(() => setPlayingId(null));
      timer.current = window.setTimeout(stop, SONG_PREVIEW_SECONDS * 1000);
    },
    [playingId, stop]
  );

  return { playingId, toggle, stop };
}
