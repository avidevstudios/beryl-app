/**
 * Phase C-1: turning a pointer down/up pair on a post into a gesture.
 * Vertical movement is left to native snap scrolling (touch-action: pan-y).
 */

export type Gesture = "tap" | "swipe-left" | "swipe-right" | "none";

/** How far a finger must travel sideways for a swipe, in CSS pixels. */
export const SWIPE_MIN_PX = 50;
/** Further than this and it isn't a tap. */
export const TAP_MAX_PX = 10;
/** Two taps closer together than this are a double tap (like). */
export const DOUBLE_TAP_MS = 280;

export function classifyGesture(dx: number, dy: number): Gesture {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax <= TAP_MAX_PX && ay <= TAP_MAX_PX) return "tap";
  // Mostly sideways: a swipe. "swipe-left" = the finger moved right to left.
  if (ax >= SWIPE_MIN_PX && ax > ay * 1.5) return dx < 0 ? "swipe-left" : "swipe-right";
  return "none";
}
