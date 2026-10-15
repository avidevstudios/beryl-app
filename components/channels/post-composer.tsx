"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ImagePlus, Video, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Tabs } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { ChannelSetupForm } from "@/components/onboarding/channel-setup-form";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { usePostVideo } from "@/hooks/use-videos";
import { uploadMedia, validateFileForPurpose } from "@/lib/media-upload";
import { MAX_PHOTOS_PER_POST, MAX_VIDEO_CAPTION_LENGTH } from "@/lib/channel-config";
import { ApiError } from "@/lib/api-client";
import type { UploadedAssetRef } from "@/types/media";

type Kind = "video" | "photos";

interface PhotoItem {
  id: number;
  file: File;
  previewUrl: string;
  status: "uploading" | "ready" | "error";
  progress: number;
  asset?: UploadedAssetRef;
  message?: string;
}

/**
 * Phase C-1: post a video (up to 3 minutes) or 1 to 10 photos, with a
 * caption. Files go straight to Cloudinary (signed upload, own folder) and
 * the server verifies each one before the post exists. Without a channel,
 * the existing channel setup comes first.
 */
export function PostComposer({ onClose }: { onClose: () => void }) {
  const { data: me } = useCurrentUser();
  const user = me?.user;

  return (
    <Dialog title="New post" onClose={onClose}>
      {!user ? (
        <div className="flex justify-center py-6">
          <Spinner className="h-5 w-5" />
        </div>
      ) : user.hasChannel ? (
        <ComposerForm userId={user.userId} onDone={onClose} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text">Create your channel first. It&apos;s where your posts live.</p>
          <ChannelSetupForm
            defaultUsername={user.username}
            defaultDisplayName={user.name}
            avatarUrl={user.avatarUrl}
            onSkip={onClose}
            submitLabel="Create channel"
          />
        </div>
      )}
    </Dialog>
  );
}

function ComposerForm({ userId, onDone }: { userId: string; onDone: () => void }) {
  const [kind, setKind] = useState<Kind>("video");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const post = usePostVideo();
  const { toast } = useToast();

  // Video: one file.
  const video = useMediaUpload("channel_video", userId);
  const videoFile = video.state.status === "idle" ? null : video.state.file;
  const videoPreview = useMemo(() => (videoFile ? URL.createObjectURL(videoFile) : null), [videoFile]);
  useEffect(() => () => {
    if (videoPreview) URL.revokeObjectURL(videoPreview);
  }, [videoPreview]);

  // Photos: up to MAX_PHOTOS_PER_POST, each uploaded on its own with its own progress.
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const nextId = useRef(1);
  const controllers = useRef(new Map<number, AbortController>());
  useEffect(
    () => () => {
      for (const c of controllers.current.values()) c.abort();
    },
    []
  );
  // Previews are freed when a photo is removed, and all of them when the composer closes.
  const latest = useRef<PhotoItem[]>([]);
  latest.current = photos;
  useEffect(() => () => latest.current.forEach((p) => URL.revokeObjectURL(p.previewUrl)), []);

  const updatePhoto = (id: number, next: Partial<PhotoItem>) => setPhotos((list) => list.map((p) => (p.id === id ? { ...p, ...next } : p)));

  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    setError(null);
    const room = MAX_PHOTOS_PER_POST - photos.length;
    const chosen = Array.from(files).slice(0, room);
    if (files.length > room) setError(`A post can have up to ${MAX_PHOTOS_PER_POST} photos.`);
    for (const file of chosen) {
      const id = nextId.current++;
      const item: PhotoItem = { id, file, previewUrl: URL.createObjectURL(file), status: "uploading", progress: 0 };
      const check = validateFileForPurpose(file, "channel_post_photo");
      if (!check.ok) {
        setPhotos((list) => [...list, { ...item, status: "error", message: check.message }]);
        continue;
      }
      setPhotos((list) => [...list, item]);
      const controller = new AbortController();
      controllers.current.set(id, controller);
      uploadMedia({
        purpose: "channel_post_photo",
        targetId: userId,
        file,
        signal: controller.signal,
        onProgress: (progress) => updatePhoto(id, { progress }),
      })
        .then((asset) => updatePhoto(id, { status: "ready", asset, progress: 1 }))
        .catch((err: unknown) => {
          if (!controller.signal.aborted) updatePhoto(id, { status: "error", message: err instanceof Error ? err.message : "Upload failed." });
        })
        .finally(() => controllers.current.delete(id));
    }
  };

  const removePhoto = (id: number) => {
    controllers.current.get(id)?.abort();
    const gone = photos.find((p) => p.id === id);
    if (gone) URL.revokeObjectURL(gone.previewUrl);
    setPhotos((list) => list.filter((p) => p.id !== id));
  };

  const photosReady = photos.length > 0 && photos.every((p) => p.status === "ready");
  const ready = kind === "video" ? video.state.status === "ready" : photosReady;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setError(null);
    const text = caption.trim();
    const input =
      kind === "video" && video.state.status === "ready"
        ? { media: video.state.asset }
        : { photos: photos.map((p) => p.asset!).filter(Boolean) };
    post.mutate(
      { ...input, ...(text ? { caption: text } : {}) },
      {
        onSuccess: () => {
          toast({ title: "Posted", tone: "success" });
          onDone();
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't post. Try again."),
      }
    );
  };

  return (
    <form onSubmit={submit} aria-label="New post" className="flex flex-col gap-4">
      <Tabs
        label="Post type"
        variant="segmented"
        value={kind}
        onChange={(k) => {
          setKind(k);
          setError(null);
        }}
        items={[
          { value: "video", label: "Video" },
          { value: "photos", label: "Photos" },
        ]}
      />

      {kind === "video" ? (
        <div className="flex flex-col gap-2">
          <label className="flex min-h-tap cursor-pointer items-center justify-center gap-2 rounded-card border-hairline border-dashed border-border-control px-4 py-6 text-sm font-medium text-text hover:bg-surface-raised">
            <Video className="h-5 w-5 text-text-muted" aria-hidden="true" />
            {videoFile ? "Choose a different video" : "Choose a video (up to 3 minutes)"}
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className="sr-only"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) void video.upload(chosen);
                e.target.value = "";
              }}
            />
          </label>
          {video.state.status === "uploading" && <Progress label="Uploading video" value={video.state.progress} />}
          {video.state.status === "error" && (
            <p role="alert" className="text-sm text-danger">
              {video.state.message}
            </p>
          )}
          {videoPreview && video.state.status === "ready" && <video src={videoPreview} controls muted className="max-h-64 rounded-card bg-black" />}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {photos.length > 0 && (
            <ul aria-label="Photos" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photos.map((p, i) => (
                <li key={p.id} className="relative aspect-square overflow-hidden rounded-lg bg-surface-raised">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.previewUrl} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
                  {p.status === "uploading" && (
                    <span className="absolute inset-x-0 bottom-0 bg-black/60 px-1 py-0.5 text-center text-xs text-white">
                      {Math.round(p.progress * 100)}%
                    </span>
                  )}
                  {p.status === "error" && (
                    <span role="alert" className="absolute inset-x-0 bottom-0 bg-black/75 px-1 py-0.5 text-center text-xs text-white">
                      {p.message ?? "Upload failed"}
                    </span>
                  )}
                  <IconButton
                    size="sm"
                    label={`Remove photo ${i + 1}`}
                    icon={<X className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => removePhoto(p.id)}
                    className="absolute right-1 top-1 bg-black/60 text-white hover:bg-black/80 hover:text-white"
                  />
                </li>
              ))}
            </ul>
          )}
          {photos.length < MAX_PHOTOS_PER_POST && (
            <label className="flex min-h-tap cursor-pointer items-center justify-center gap-2 rounded-card border-hairline border-dashed border-border-control px-4 py-6 text-sm font-medium text-text hover:bg-surface-raised">
              <ImagePlus className="h-5 w-5 text-text-muted" aria-hidden="true" />
              {photos.length === 0 ? `Choose photos (up to ${MAX_PHOTOS_PER_POST})` : "Add more photos"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                className="sr-only"
                onChange={(e) => {
                  addPhotos(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          )}
          <p className="text-xs text-text-muted">
            {photos.length}/{MAX_PHOTOS_PER_POST} photos. People swipe through them in this order. Photo posts have no sound.
          </p>
        </div>
      )}

      <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
        Caption (optional)
        <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          maxLength={MAX_VIDEO_CAPTION_LENGTH}
          rows={2}
          className="rounded border-hairline border-border-control bg-surface px-3 py-2 text-base font-normal text-text sm:text-sm"
        />
      </label>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={!ready} loading={post.isPending} loadingText="Posting…">
          Post
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Progress({ label, value }: { label: string; value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-text-muted">
        {label}… {pct}%
      </p>
      <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-surface-raised">
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
