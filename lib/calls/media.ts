// Phase 12b — microphone/camera for a call. Only ever called from a click
// (call or accept), never on page load.

import type { CallType } from "@/types/api";

export type CallMediaErrorKind = "denied" | "in_use" | "not_found" | "unsupported" | "unknown";

export class CallMediaError extends Error {
  kind: CallMediaErrorKind;
  constructor(kind: CallMediaErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

function defaultGetUserMedia(): GetUserMedia | null {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return null;
  return (c) => navigator.mediaDevices.getUserMedia(c);
}

const VIDEO_CONSTRAINTS: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" };

function errorName(err: unknown): string {
  return err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
}

function toMediaError(err: unknown, wantedVideo: boolean): CallMediaError {
  switch (errorName(err)) {
    case "NotAllowedError":
    case "SecurityError":
      return new CallMediaError(
        "denied",
        wantedVideo
          ? "Beryl needs your microphone and camera for video calls. Allow them in your browser's site settings, then try again."
          : "Beryl needs your microphone for calls. Allow it in your browser's site settings, then try again."
      );
    case "NotReadableError":
    case "AbortError":
      return new CallMediaError("in_use", "Your microphone is being used by another app or tab. Close it and try again.");
    case "NotFoundError":
    case "OverconstrainedError":
      return new CallMediaError("not_found", "No microphone was found. Connect one and try again.");
    default:
      return new CallMediaError("unknown", "Couldn't start your microphone. Try again.");
  }
}

/**
 * Mic (and camera for video). If the camera can't be used — another app
 * has it, or there isn't one — a video call continues audio-only with a
 * notice instead of failing. A permission denial always fails.
 */
export async function getCallMedia(
  type: CallType,
  getUserMedia: GetUserMedia | null = defaultGetUserMedia()
): Promise<{ stream: MediaStream; notice: string | null }> {
  if (!getUserMedia) {
    throw new CallMediaError("unsupported", "This browser can't make calls. Try a recent Chrome, Edge, Firefox or Safari.");
  }
  try {
    const stream = await getUserMedia({ audio: true, video: type === "video" ? VIDEO_CONSTRAINTS : false });
    return { stream, notice: null };
  } catch (err) {
    const name = errorName(err);
    const cameraProblem = ["NotReadableError", "AbortError", "NotFoundError", "OverconstrainedError"].includes(name);
    if (type !== "video" || !cameraProblem) throw toMediaError(err, type === "video");
    try {
      const stream = await getUserMedia({ audio: true, video: false });
      return {
        stream,
        notice:
          name === "NotFoundError"
            ? "No camera found — continuing with audio only."
            : "Your camera is in use by another app or tab — continuing with audio only.",
      };
    } catch (audioErr) {
      throw toMediaError(audioErr, false);
    }
  }
}

/** Releases the mic/camera (the browser's "in use" indicator goes off). */
export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}
