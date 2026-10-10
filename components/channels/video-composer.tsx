"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { usePostVideo } from "@/hooks/use-videos";
import { MAX_VIDEO_CAPTION_LENGTH } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";

/** Phase 13b — post a video (≤ 3 min, signed direct upload, purpose "channel_video") with an optional caption. */
export function VideoComposer({ currentUserId, onDone }: { currentUserId: string; onDone: () => void }) {
  const upload = useMediaUpload("channel_video", currentUserId);
  const postVideo = usePostVideo();
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);

  const file = upload.state.status === "idle" ? null : upload.state.file;
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (upload.state.status !== "ready") return;
    setError(null);
    postVideo.mutate(
      { media: upload.state.asset, ...(caption.trim() ? { caption: caption.trim() } : {}) },
      {
        onSuccess: onDone,
        onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't post the video."),
      }
    );
  };

  return (
    <form onSubmit={handleSubmit} aria-label="Post a video" className="flex flex-col gap-3 rounded-xl border border-border p-3">
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        Video (up to 3 minutes)
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          aria-label="Choose a video"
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
      {previewUrl && upload.state.status === "ready" && <video src={previewUrl} controls className="max-h-64 rounded-lg" />}
      <textarea
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
        maxLength={MAX_VIDEO_CAPTION_LENGTH}
        rows={2}
        placeholder="Add a caption (optional)"
        aria-label="Caption"
        className="rounded border border-border bg-surface px-3 py-2 text-sm text-text"
      />
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={upload.state.status !== "ready" || postVideo.isPending}>
          {postVideo.isPending && <Spinner />}
          Post video
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
