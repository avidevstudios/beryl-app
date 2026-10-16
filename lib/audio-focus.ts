/**
 * Phase C-3: only one voice note or song preview plays at a time. Whatever
 * starts playing claims the focus, and the one that had it pauses.
 */

let current: HTMLMediaElement | null = null;

export function claimAudioFocus(element: HTMLMediaElement) {
  if (current && current !== element) {
    try {
      current.pause();
    } catch {
      // already gone
    }
  }
  current = element;
}

export function releaseAudioFocus(element: HTMLMediaElement) {
  if (current === element) current = null;
}
