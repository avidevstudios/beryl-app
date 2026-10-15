"use client";

import { useSyncExternalStore } from "react";

/**
 * Phase C-1: the feed's sound, shared by every post. Sound is on by default;
 * a mute choice lasts for this browser session (sessionStorage). `blocked`
 * means the browser refused to play with sound (no user gesture yet, e.g. a
 * shared link opened directly), so the feed plays muted and offers
 * "Tap for sound".
 */

const STORAGE_KEY = "beryl-feed-muted";

interface SoundState {
  muted: boolean;
  blocked: boolean;
}

function readMuted(): boolean {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let state: SoundState | null = null;
const listeners = new Set<() => void>();

function current(): SoundState {
  if (!state) state = { muted: typeof window === "undefined" ? false : readMuted(), blocked: false };
  return state;
}

function set(next: Partial<SoundState>) {
  state = { ...current(), ...next };
  for (const l of listeners) l();
}

const SERVER_STATE: SoundState = { muted: false, blocked: false };

export const feedSound = {
  get: current,
  /** The person's own choice: remembered for the session, and it clears `blocked`. */
  setMuted(muted: boolean) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, muted ? "1" : "0");
    } catch {
      // storage blocked: the choice lasts for this page only
    }
    set({ muted, blocked: false });
  },
  /** The browser refused sound: play muted until the person taps for sound. */
  markBlocked() {
    set({ blocked: true });
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Tests only. */
  reset() {
    state = null;
  },
};

export function useFeedSound(): SoundState {
  return useSyncExternalStore(feedSound.subscribe, feedSound.get, () => SERVER_STATE);
}

/** What a video element should do: muted when chosen or when the browser blocked sound. */
export function effectiveMuted(s: SoundState): boolean {
  return s.muted || s.blocked;
}
