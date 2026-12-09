"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Send, Plus, X, FileText, Film, Music, Reply, Pencil, Check, Image as ImageIcon, File as FileIcon, Mic, Coins, Music2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import { VoiceRecorderBar } from "@/components/chat/voice-recorder-bar";
import { SongPicker } from "@/components/songs/song-picker";
import { useTypingIndicator } from "@/hooks/use-typing-indicator";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { useVoiceRecorder } from "@/hooks/use-voice-recorder";
import { ALLOWED_MIME_TYPES, type MediaKind } from "@/lib/media-config";
import { uploadMedia } from "@/lib/media-upload";
import { cn } from "@/lib/utils";
import type { UploadedAssetRef } from "@/types/media";
import type { SongItem } from "@/types/api";

interface MessageComposerProps {
  chatId: string;
  onSend: (text: string, attachments?: UploadedAssetRef[]) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Overrides the typing-broadcast endpoint — defaults to the private-chat route. Group chat passes /api/groups/{groupId}/typing here instead. */
  typingEndpoint?: string;
  /** Phase 7 — enables the attachment picker. Omitted → text-only composer, exactly as before. */
  uploadContext?: { purpose: "chat_message" | "group_message"; targetId: string };
  /** Phase 10 — shows the "Replying to …" strip above the input; the parent attaches the reply to onSend. */
  replyingTo?: { senderName: string; snippet: string } | null;
  onCancelReply?: () => void;
  /** Phase 10 — edit mode: the input holds the message's text and submits through onSubmitEdit. `key` identifies the message. */
  editing?: { key: string; text: string; allowEmpty: boolean } | null;
  onSubmitEdit?: (text: string) => void;
  onCancelEdit?: () => void;
  /** Phase I-5 — adds "Crypto" to the "+" menu (send crypto from Beryva in this chat). */
  onCrypto?: () => void;
}

const ALL_TYPES = Object.keys(ALLOWED_MIME_TYPES);
const MEDIA_TYPES = ALL_TYPES.filter((t) => ALLOWED_MIME_TYPES[t]!.kind === "image" || ALLOWED_MIME_TYPES[t]!.kind === "video");
const DRAFT_PREFIX = "beryl-draft:";

function readDraft(key: string): string {
  try {
    return window.localStorage.getItem(DRAFT_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(key: string, text: string) {
  try {
    if (text.trim()) window.localStorage.setItem(DRAFT_PREFIX + key, text);
    else window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    // storage blocked: drafts just don't survive a reload
  }
}

/** Phase UI: the composer's Song tile shares a song as a message: its name and a link to its page (made tappable in the bubble). */
export function songMessage(song: Pick<SongItem, "songId" | "title" | "artist">): string {
  return `Song: ${song.title} by ${song.artist}\n/channels/song/${song.songId}`;
}

function KindIcon({ kind }: { kind: MediaKind }) {
  if (kind === "video") return <Film className="h-5 w-5 text-text-muted" aria-hidden="true" />;
  if (kind === "audio") return <Music className="h-5 w-5 text-text-muted" aria-hidden="true" />;
  return <FileText className="h-5 w-5 text-text-muted" aria-hidden="true" />;
}

/**
 * The chat composer (1:1 and groups). Phase C-3: a "+" menu (Media or
 * File) that turns into an "x" while open, a microphone for voice notes
 * next to Send, and the unsent text kept per chat as a draft.
 */
export function MessageComposer({
  chatId,
  onSend,
  disabled,
  disabledReason,
  typingEndpoint,
  uploadContext,
  replyingTo,
  onCancelReply,
  editing,
  onSubmitEdit,
  onCancelEdit,
  onCrypto,
}: MessageComposerProps) {
  const draftKey = uploadContext?.targetId ?? chatId;
  const [value, setValue] = useState(() => (typeof window === "undefined" ? "" : readDraft(draftKey)));
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Entering edit mode loads the message's text; leaving it brings the draft back.
  const editingKey = editing?.key ?? null;
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      if (!editingKey) return;
    }
    setValue(editingKey ? (editing?.text ?? "") : readDraft(draftKey));
    if (editingKey) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingKey]);

  const replyKey = replyingTo ? `${replyingTo.senderName}:${replyingTo.snippet}` : null;
  useEffect(() => {
    if (replyKey) inputRef.current?.focus();
  }, [replyKey]);
  const { notifyTyping, stopTyping } = useTypingIndicator(typingEndpoint ?? `/api/chats/${chatId}/typing`);
  const { state: upload, upload: startUpload, reset: resetUpload } = useMediaUpload(
    uploadContext?.purpose ?? "chat_message",
    uploadContext?.targetId ?? chatId
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [accept, setAccept] = useState(ALL_TYPES.join(","));

  // Phase C-3: voice notes.
  const recorder = useVoiceRecorder();
  const [voiceUpload, setVoiceUpload] = useState<{ progress: number | null; error: string | null }>({ progress: null, error: null });
  const recording = recorder.phase !== "idle";
  const [pickingSong, setPickingSong] = useState(false);

  const previewFile = upload.status === "uploading" || upload.status === "ready" ? upload.file : null;
  const previewKind = upload.status === "uploading" || upload.status === "ready" ? upload.kind : null;
  const previewUrl = useMemo(
    () => (previewFile && previewKind === "image" && typeof URL.createObjectURL === "function" ? URL.createObjectURL(previewFile) : null),
    [previewFile, previewKind]
  );
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const isUploading = upload.status === "uploading";
  const readyAsset = upload.status === "ready" ? upload.asset : null;
  const canSubmit = editing
    ? value.trim().length > 0 || editing.allowEmpty
    : !isUploading && (value.trim().length > 0 || readyAsset !== null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || disabled) return;
    if (editing) {
      onSubmitEdit?.(value.trim());
      return;
    }
    const trimmed = value.trim();
    if (readyAsset) {
      onSend(trimmed, [readyAsset]);
      resetUpload();
    } else {
      onSend(trimmed);
    }
    setValue("");
    writeDraft(draftKey, "");
    stopTyping();
  };

  const pickFile = (kind: "media" | "file") => {
    setAccept(kind === "media" ? MEDIA_TYPES.join(",") : ALL_TYPES.join(","));
    // The input's accept list must be set before it opens.
    window.setTimeout(() => fileInputRef.current?.click(), 0);
  };

  const sendVoiceNote = async () => {
    const note = recorder.note;
    if (!note || !uploadContext) return;
    setVoiceUpload({ progress: 0, error: null });
    try {
      const asset = await uploadMedia({
        purpose: uploadContext.purpose,
        targetId: uploadContext.targetId,
        file: note.file,
        onProgress: (progress) => setVoiceUpload({ progress, error: null }),
      });
      onSend("", [{ ...asset, voiceNote: true, waveform: note.waveform }]);
      setVoiceUpload({ progress: null, error: null });
      recorder.discard();
    } catch (err) {
      setVoiceUpload({ progress: null, error: err instanceof Error ? err.message : "Couldn't send the voice note. Try again." });
    }
  };

  if (disabled) {
    return (
      <div className="border-t border-border p-3 text-center text-sm text-text-muted">
        {disabledReason ?? "You can't message this person right now."}
      </div>
    );
  }

  return (
    <div className="border-t border-line/10">
      {(editing || replyingTo) && !recording && (
        <div className="flex items-center gap-3 px-3 pt-3">
          {editing ? <Pencil className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : <Reply className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
          <div className="min-w-0 flex-1 border-l-4 border-primary pl-2 text-sm">
            <p className="font-medium text-primary">{editing ? "Editing message" : `Replying to ${replyingTo?.senderName}`}</p>
            {!editing && replyingTo && <p className="truncate text-text-muted">{replyingTo.snippet}</p>}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={editing ? onCancelEdit : onCancelReply}
            aria-label={editing ? "Cancel editing" : "Cancel reply"}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {!editing && !recording && upload.status !== "idle" && (
        <div className="flex items-center gap-3 px-3 pt-3" aria-live="polite">
          {previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local blob: preview, not a remote image
            <img src={previewUrl} alt="" className="h-12 w-12 rounded object-cover" />
          ) : previewKind ? (
            <span className="flex h-12 w-12 items-center justify-center rounded bg-surface-raised text-text">
              <KindIcon kind={previewKind} />
            </span>
          ) : null}
          <div className="min-w-0 flex-1 text-sm">
            {upload.status === "error" ? (
              <p className="text-error" role="alert">
                {upload.message}
              </p>
            ) : (
              <>
                <p className="truncate text-text">{upload.file.name}</p>
                <p className="text-xs text-text-muted">
                  {upload.status === "uploading" ? `Uploading… ${Math.round(upload.progress * 100)}%` : "Ready to send"}
                </p>
              </>
            )}
          </div>
          {isUploading && <Spinner />}
          <Button type="button" variant="ghost" size="sm" onClick={resetUpload} aria-label="Remove attachment">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {recording ? (
        <VoiceRecorderBar recorder={recorder} uploadProgress={voiceUpload.progress} uploadError={voiceUpload.error} onSend={() => void sendVoiceNote()} />
      ) : (
        <form onSubmit={handleSubmit} className="flex items-center gap-2 px-3 pb-3 pt-2.5">
          {uploadContext && !editing && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={accept}
                className="hidden"
                data-testid="attachment-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void startUpload(file);
                }}
              />
              <Menu
                label="Add to message"
                side="top"
                align="start"
                tiles
                entries={[
                  { label: "Media", icon: <ImageIcon className="h-5 w-5" aria-hidden="true" />, onSelect: () => pickFile("media") },
                  { label: "File", icon: <FileIcon className="h-5 w-5" aria-hidden="true" />, onSelect: () => pickFile("file") },
                  ...(onCrypto ? [{ label: "Crypto", icon: <Coins className="h-5 w-5" aria-hidden="true" />, onSelect: onCrypto }] : []),
                  { label: "Song", icon: <Music2 className="h-5 w-5" aria-hidden="true" />, onSelect: () => setPickingSong(true) },
                ]}
                trigger={(props) => (
                  <button
                    {...props}
                    type="button"
                    disabled={isUploading}
                    aria-label={props["aria-expanded"] ? "Close attachment menu" : "Add attachment"}
                    className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full border border-line/[0.16] bg-surface text-text hover:bg-surface-raised disabled:opacity-50"
                  >
                    <Plus
                      className={cn("h-6 w-6 transition-transform duration-base ease-out motion-reduce:transition-none", props["aria-expanded"] && "rotate-45")}
                      aria-hidden="true"
                      data-testid="plus-icon"
                    />
                  </button>
                )}
              />
            </>
          )}
          <Input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (!editing) writeDraft(draftKey, e.target.value);
              if (e.target.value.length > 0 && !editing) notifyTyping();
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              if (editing) onCancelEdit?.();
              else if (replyingTo) onCancelReply?.();
            }}
            placeholder={editing ? "Edit message…" : readyAsset ? "Add a caption…" : "Type a message…"}
            aria-label="Type a message"
            autoComplete="off"
            className="h-[46px] rounded-full border-line/[0.14] bg-surface px-4"
          />
          {uploadContext && !editing && !readyAsset && (
            <button
              type="button"
              aria-label="Record a voice note"
              onClick={() => void recorder.start()}
              disabled={isUploading}
              className={cn(
                "flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full disabled:opacity-50",
                canSubmit ? "border border-line/[0.16] bg-surface text-text hover:bg-surface-raised" : "bg-accent text-on-accent hover:bg-accent-hover"
              )}
            >
              <Mic className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          {/* Phase UI: with nothing typed the teal mic leads (Chat design); Send turns teal once there's something to send. */}
          <button
            type="submit"
            disabled={!canSubmit}
            aria-label={editing ? "Save edit" : "Send message"}
            className={cn(
              "flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed",
              canSubmit ? "bg-accent text-on-accent hover:bg-accent-hover" : "border border-line/[0.16] bg-surface text-text-muted"
            )}
          >
            {editing ? <Check className="h-5 w-5" aria-hidden="true" /> : <Send className="h-5 w-5" aria-hidden="true" />}
          </button>
        </form>
      )}
      {pickingSong && (
        <SongPicker
          onClose={() => setPickingSong(false)}
          onSelect={(song) => {
            setPickingSong(false);
            onSend(songMessage(song));
          }}
        />
      )}
    </div>
  );
}
