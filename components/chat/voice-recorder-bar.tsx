"use client";

import { Mic, Send, Square, Trash2, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { Spinner } from "@/components/ui/spinner";
import { VoiceNotePlayer } from "@/components/chat/voice-note-player";
import { formatDuration } from "@/lib/song-config";
import type { useVoiceRecorder } from "@/hooks/use-voice-recorder";

type Recorder = ReturnType<typeof useVoiceRecorder>;

interface VoiceRecorderBarProps {
  recorder: Recorder;
  /** Uploading the finished note: 0 to 1, or null when not uploading. */
  uploadProgress: number | null;
  uploadError: string | null;
  onSend: () => void;
}

/**
 * Phase C-3: the composer while a voice note is being made. Recording: a
 * timer, a live level meter, Cancel and Stop. Recorded: a preview with
 * play / pause, then Delete or Send.
 */
export function VoiceRecorderBar({ recorder, uploadProgress, uploadError, onSend }: VoiceRecorderBarProps) {
  const { phase, elapsed, live, note, error } = recorder;

  if (phase === "error") {
    return (
      <div className="flex items-center gap-3 p-3" role="alert">
        <Mic className="h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm text-text">{error}</p>
        <IconButton label="Close message" icon={<X className="h-5 w-5" aria-hidden="true" />} onClick={recorder.discard} />
      </div>
    );
  }

  if (phase === "requesting") {
    return (
      <div className="flex items-center gap-3 p-3" role="status">
        <Spinner className="h-5 w-5" label="Waiting for the microphone" />
        <p className="flex-1 text-sm text-text-muted">Allow the microphone to record a voice note…</p>
        <IconButton label="Cancel recording" icon={<X className="h-5 w-5" aria-hidden="true" />} onClick={recorder.cancel} />
      </div>
    );
  }

  if (phase === "recording") {
    const left = recorder.maxSeconds - elapsed;
    return (
      <div className="flex items-center gap-2 p-3" data-testid="voice-recording">
        <IconButton label="Cancel recording" icon={<Trash2 className="h-5 w-5" aria-hidden="true" />} onClick={recorder.cancel} />
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-danger" aria-hidden="true" />
        <span className="w-12 shrink-0 text-sm font-medium tabular-nums text-text" role="timer" aria-label={`Recording, ${formatDuration(elapsed)}`}>
          {formatDuration(elapsed)}
        </span>
        <div className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden" aria-hidden="true">
          {live.map((level, i) => (
            <span key={i} className="w-[3px] shrink-0 rounded-full bg-accent-text" style={{ height: `${Math.max(10, level)}%` }} />
          ))}
        </div>
        {left <= 30 && <span className="shrink-0 text-xs text-text-muted">{Math.ceil(left)} s left</span>}
        <IconButton variant="secondary" label="Stop recording" icon={<Square className="h-4 w-4 fill-current" aria-hidden="true" />} onClick={recorder.stop} />
      </div>
    );
  }

  if (phase === "recorded" && note) {
    const uploading = uploadProgress !== null;
    return (
      <div className="flex flex-col gap-1 p-3" data-testid="voice-preview">
        <div className="flex items-center gap-2">
          <IconButton label="Delete voice note" icon={<Trash2 className="h-5 w-5" aria-hidden="true" />} onClick={recorder.discard} disabled={uploading} />
          <div className="min-w-0 flex-1 rounded-full bg-surface-raised px-2">
            <VoiceNotePlayer url={note.url} durationSeconds={note.durationSeconds} waveform={note.waveform} label="Voice note preview" />
          </div>
          <IconButton
            variant="primary"
            label="Send voice note"
            icon={uploading ? <Spinner className="h-5 w-5 text-on-accent" label="Sending" /> : <Send className="h-5 w-5" aria-hidden="true" />}
            onClick={onSend}
            disabled={uploading}
          />
        </div>
        {uploading && <p className="text-right text-xs text-text-muted" aria-live="polite">Sending… {Math.round(uploadProgress * 100)}%</p>}
        {uploadError && (
          <p className="text-sm text-danger" role="alert">
            {uploadError}
          </p>
        )}
      </div>
    );
  }

  return null;
}
