"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { MemberPicker } from "@/components/group/member-picker";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { useCreateStatus } from "@/hooks/use-status";
import { ApiError } from "@/lib/api-client";
import {
  MAX_STATUS_TEXT_LENGTH,
  STATUS_AUDIENCE_LABELS,
  STATUS_BACKGROUNDS,
  type StatusAudienceChoice,
} from "@/lib/status-config";
import { cn } from "@/lib/utils";
import type { StatusKind } from "@/types/api";

interface StatusComposerProps {
  currentUserId: string;
  onDone: () => void;
}

const KINDS: { value: StatusKind; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "image", label: "Photo" },
  { value: "video", label: "Video" },
];

/**
 * Phase 13a — post a status: text on a coloured background, or a photo /
 * video (signed direct upload, purpose "status") with an optional caption,
 * shared with friends, followers or selected friends.
 */
export function StatusComposer({ currentUserId, onDone }: StatusComposerProps) {
  const [kind, setKind] = useState<StatusKind>("text");
  const [text, setText] = useState("");
  const [background, setBackground] = useState<string>(STATUS_BACKGROUNDS[0]);
  const [audience, setAudience] = useState<StatusAudienceChoice>("friends");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const upload = useMediaUpload("status", currentUserId);
  const create = useCreateStatus();

  const file = upload.state.status === "idle" ? null : upload.state.file;
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const switchKind = (next: StatusKind) => {
    setKind(next);
    upload.reset();
    setError(null);
  };

  const toggle = (userId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });

  const ready =
    (kind === "text" ? text.trim().length > 0 : upload.state.status === "ready") && (audience !== "custom" || selected.size > 0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const media = upload.state.status === "ready" ? upload.state.asset : undefined;
    create.mutate(
      {
        type: kind,
        ...(text.trim() ? { text: text.trim() } : {}),
        ...(kind === "text" ? { backgroundColor: background } : { media }),
        audience,
        ...(audience === "custom" ? { audienceIds: Array.from(selected) } : {}),
      },
      {
        onSuccess: onDone,
        onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't post your status."),
      }
    );
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-xl border border-border p-3" aria-label="New status">
      <div role="tablist" className="flex gap-2">
        {KINDS.map((k) => (
          <button
            key={k.value}
            type="button"
            role="tab"
            aria-selected={kind === k.value}
            onClick={() => switchKind(k.value)}
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              kind === k.value ? "bg-primary text-primary-foreground" : "bg-surface-elevated text-text-muted hover:text-text"
            )}
          >
            {k.label}
          </button>
        ))}
      </div>

      {kind === "text" ? (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_STATUS_TEXT_LENGTH}
            placeholder="What's on your mind?"
            aria-label="Status text"
            rows={4}
            className="rounded-lg p-4 text-center text-lg font-medium text-white placeholder:text-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            style={{ backgroundColor: background }}
          />
          <div className="flex gap-2" role="radiogroup" aria-label="Background colour">
            {STATUS_BACKGROUNDS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={background === color}
                aria-label={`Background ${color}`}
                onClick={() => setBackground(color)}
                className={cn("h-7 w-7 rounded-full border-2", background === color ? "border-text" : "border-transparent")}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm text-text-muted">
            {kind === "image" ? "Photo" : "Video (up to 60 seconds)"}
            <input
              type="file"
              accept={kind === "image" ? "image/jpeg,image/png,image/gif,image/webp" : "video/mp4,video/webm,video/quicktime"}
              aria-label={kind === "image" ? "Choose a photo" : "Choose a video"}
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) void upload.upload(chosen);
              }}
              className="text-sm text-text"
            />
          </label>
          {upload.state.status === "uploading" && (
            <p className="flex items-center gap-2 text-sm text-text-muted">
              <Spinner /> Uploading… {Math.round(upload.state.progress * 100)}%
            </p>
          )}
          {upload.state.status === "error" && <p role="alert" className="text-sm text-error">{upload.state.message}</p>}
          {previewUrl && upload.state.status === "ready" &&
            (kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt="Preview" className="max-h-64 rounded-lg object-contain" />
            ) : (
              <video src={previewUrl} controls className="max-h-64 rounded-lg" />
            ))}
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_STATUS_TEXT_LENGTH}
            placeholder="Add a caption (optional)"
            aria-label="Caption"
            className="rounded border border-border bg-surface px-3 py-2 text-sm text-text"
          />
        </>
      )}

      <label className="flex items-center justify-between gap-3 text-sm text-text">
        Who can see it
        <select
          value={audience}
          onChange={(e) => setAudience(e.target.value as StatusAudienceChoice)}
          className="rounded border border-border bg-surface px-2 py-1.5 text-sm"
        >
          {(Object.keys(STATUS_AUDIENCE_LABELS) as StatusAudienceChoice[]).map((a) => (
            <option key={a} value={a}>
              {STATUS_AUDIENCE_LABELS[a]}
            </option>
          ))}
        </select>
      </label>
      {audience === "custom" && <MemberPicker currentUserId={currentUserId} selected={selected} onToggle={toggle} />}

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={!ready || create.isPending}>
          {create.isPending && <Spinner />}
          Post status
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
