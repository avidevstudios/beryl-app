"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Send, Paperclip, X, FileText, Film, Music, Reply, Pencil, Check } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useTypingIndicator } from "@/hooks/use-typing-indicator";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { ALLOWED_MIME_TYPES, type MediaKind } from "@/lib/media-config";
import type { UploadedAssetRef } from "@/types/media";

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
}

const ACCEPT = Object.keys(ALLOWED_MIME_TYPES).join(",");

function KindIcon({ kind }: { kind: MediaKind }) {
  if (kind === "video") return <Film className="h-5 w-5 text-text-muted" aria-hidden="true" />;
  if (kind === "audio") return <Music className="h-5 w-5 text-text-muted" aria-hidden="true" />;
  return <FileText className="h-5 w-5 text-text-muted" aria-hidden="true" />;
}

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
}: MessageComposerProps) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Entering edit mode loads the message's text; leaving it clears the input.
  const editingKey = editing?.key ?? null;
  useEffect(() => {
    setValue(editingKey ? editing?.text ?? "" : "");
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
    stopTyping();
  };

  if (disabled) {
    return (
      <div className="border-t border-border p-3 text-center text-sm text-text-muted">
        {disabledReason ?? "You can't message this person right now."}
      </div>
    );
  }

  return (
    <div className="border-t border-border">
      {(editing || replyingTo) && (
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

      {!editing && upload.status !== "idle" && (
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

      <form onSubmit={handleSubmit} className="flex items-center gap-2 p-3">
        {uploadContext && !editing && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              data-testid="attachment-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void startUpload(file);
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              aria-label="Attach file"
            >
              <Paperclip className="h-4 w-4" aria-hidden="true" />
            </Button>
          </>
        )}
        <Input
          ref={inputRef}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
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
        />
        <Button type="submit" size="icon" disabled={!canSubmit} aria-label={editing ? "Save edit" : "Send message"}>
          {editing ? <Check className="h-4 w-4" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
        </Button>
      </form>
    </div>
  );
}
