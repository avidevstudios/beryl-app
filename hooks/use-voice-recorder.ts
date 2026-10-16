"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { VOICE_NOTE_MAX_SECONDS, VOICE_NOTE_WAVEFORM_POINTS } from "@/lib/media-config";

/**
 * Phase C-3: records a voice note in the browser (MediaRecorder). The
 * microphone permission is asked for only when recording starts. Records
 * up to 5 minutes, then stops by itself. While recording it measures the
 * level 10 times a second, for the live meter and the note's waveform.
 */

export type RecorderPhase = "idle" | "requesting" | "recording" | "recorded" | "error";

export interface RecordedNote {
  file: File;
  url: string;
  durationSeconds: number;
  waveform: number[];
}

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
const LEVEL_EVERY_MS = 100;
const LIVE_LEVELS = 32;

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return undefined;
  return MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t));
}

/** Squeezes the measured levels into `points` bars (peak of each slice). */
export function downsampleLevels(levels: number[], points = VOICE_NOTE_WAVEFORM_POINTS): number[] {
  if (levels.length === 0) return [];
  if (levels.length <= points) return levels.map((l) => Math.round(l));
  const out: number[] = [];
  for (let i = 0; i < points; i++) {
    const from = Math.floor((i * levels.length) / points);
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / points));
    out.push(Math.round(Math.max(...levels.slice(from, to))));
  }
  return out;
}

export function recorderErrorMessage(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone access is blocked. Allow it for this site in your browser settings, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found. Connect one and try again.";
  if (name === "NotReadableError") return "Your microphone is being used by another app. Close it and try again.";
  return "Couldn't start recording. Try again.";
}

export function useVoiceRecorder() {
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState<number[]>([]);
  const [note, setNote] = useState<RecordedNote | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const chunks = useRef<Blob[]>([]);
  const levels = useRef<number[]>([]);
  const startedAt = useRef(0);
  const ticker = useRef<number | null>(null);
  const keep = useRef(true);

  const teardown = useCallback(() => {
    if (ticker.current) window.clearInterval(ticker.current);
    ticker.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    void audioContext.current?.close().catch(() => {});
    audioContext.current = null;
  }, []);

  useEffect(
    () => () => {
      keep.current = false;
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      teardown();
    },
    [teardown]
  );

  const stop = useCallback(() => {
    keep.current = true;
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setPhase("error");
      setError("This browser can't record voice notes. Try a recent version of Chrome, Safari, Firefox or Edge.");
      return;
    }
    setPhase("requesting");
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      setPhase("error");
      setError(recorderErrorMessage(err));
      return;
    }
    stream.current = media;
    chunks.current = [];
    levels.current = [];
    keep.current = true;
    const mimeType = pickMimeType();
    const rec = new MediaRecorder(media, mimeType ? { mimeType } : undefined);
    recorder.current = rec;

    // Live level: an analyser on the microphone, sampled 10 times a second.
    let analyser: AnalyserNode | null = null;
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioContext.current = ctx;
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(media).connect(analyser);
      }
    } catch {
      analyser = null; // the meter is a nicety; recording still works
    }
    const samples = analyser ? new Uint8Array(analyser.fftSize) : null;

    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.current.push(e.data);
    };
    rec.onstop = () => {
      const seconds = Math.min(VOICE_NOTE_MAX_SECONDS, (Date.now() - startedAt.current) / 1000);
      teardown();
      if (!keep.current || chunks.current.length === 0) {
        setPhase("idle");
        setElapsed(0);
        setLive([]);
        return;
      }
      const type = (rec.mimeType || mimeType || "audio/webm").split(";")[0]!;
      const ext = type === "audio/mp4" ? "m4a" : type === "audio/ogg" ? "ogg" : "webm";
      const blob = new Blob(chunks.current, { type });
      const file = new File([blob], `voice-note.${ext}`, { type });
      setNote({ file, url: URL.createObjectURL(blob), durationSeconds: seconds, waveform: downsampleLevels(levels.current) });
      setPhase("recorded");
    };

    startedAt.current = Date.now();
    rec.start(250);
    setPhase("recording");
    setElapsed(0);
    ticker.current = window.setInterval(() => {
      const secs = (Date.now() - startedAt.current) / 1000;
      setElapsed(secs);
      if (analyser && samples) {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += ((v - 128) / 128) ** 2;
        const level = Math.min(100, Math.sqrt(sum / samples.length) * 300);
        levels.current.push(level);
        setLive((l) => [...l.slice(-(LIVE_LEVELS - 1)), level]);
      }
      if (secs >= VOICE_NOTE_MAX_SECONDS) stop();
    }, LEVEL_EVERY_MS);
  }, [stop, teardown]);

  /** Stop and throw the recording away. */
  const cancel = useCallback(() => {
    keep.current = false;
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
    else {
      teardown();
      setPhase("idle");
    }
    setElapsed(0);
    setLive([]);
  }, [teardown]);

  /** Delete a finished recording (or clear an error). */
  const discard = useCallback(() => {
    setNote((n) => {
      if (n) URL.revokeObjectURL(n.url);
      return null;
    });
    setPhase("idle");
    setError(null);
    setElapsed(0);
    setLive([]);
  }, []);

  return { phase, elapsed, live, note, error, start, stop, cancel, discard, maxSeconds: VOICE_NOTE_MAX_SECONDS };
}
