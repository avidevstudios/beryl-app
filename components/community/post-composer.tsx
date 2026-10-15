"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ImagePlus, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useToast } from "@/components/ui/toast";
import { useCreateCommunityPost } from "@/hooks/use-communities";
import { uploadMedia, validateFileForPurpose } from "@/lib/media-upload";
import {
  COMMUNITY_POST_MAX_LENGTH,
  COMMUNITY_POST_MAX_PHOTOS,
} from "@/lib/community-config";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import type { UploadedAssetRef } from "@/types/media";

interface Attachment {
  id: number;
  file: File;
  previewUrl: string;
  kind: "image" | "video";
  status: "uploading" | "ready" | "error";
  progress: number;
  asset?: UploadedAssetRef;
  message?: string;
}

interface PostComposerProps {
  communityId: string;
  communityName: string;
  replyTo?: { postId: string; username: string; text: string | null };
  /** The home feed: pick which of my communities to post in. */
  choices?: { communityId: string; name: string }[];
  onClose: () => void;
  onPosted?: (postId: string) => void;
}

/**
 * Phase C-2: write a post or a reply. Up to 1000 characters with up to 4
 * photos or 1 short video, uploaded straight to Cloudinary (signed, into this
 * member's folder for the community) and verified by the server. Posts
 * can't be edited later, so the count and media are shown before posting.
 */
export function PostComposer({
  communityId,
  communityName,
  replyTo,
  choices,
  onClose,
  onPosted,
}: PostComposerProps) {
  const [target, setTarget] = useState(communityId);
  const targetName =
    choices?.find((c) => c.communityId === target)?.name ?? communityName;
  const create = useCreateCommunityPost(target);
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [items, setItems] = useState<Attachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(1);
  const controllers = useRef(new Map<number, AbortController>());
  const latest = useRef<Attachment[]>([]);
  latest.current = items;
  useEffect(
    () => () => {
      for (const c of controllers.current.values()) c.abort();
      latest.current.forEach((a) => URL.revokeObjectURL(a.previewUrl));
    },
    [],
  );

  const length = text.trim().length;
  const over = length > COMMUNITY_POST_MAX_LENGTH;
  const hasVideo = items.some((a) => a.kind === "video");
  const uploading = items.some((a) => a.status === "uploading");
  const failed = items.some((a) => a.status === "error");
  const canPost =
    (length > 0 || items.length > 0) && !over && !uploading && !failed;

  const update = (id: number, next: Partial<Attachment>) =>
    setItems((list) => list.map((a) => (a.id === id ? { ...a, ...next } : a)));

  const add = (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    const chosen = Array.from(files);
    const videos = chosen.filter((f) => f.type.startsWith("video/"));
    if (videos.length && (chosen.length > 1 || items.length > 0)) {
      setError("A post can have up to 4 photos or 1 video, not both.");
      return;
    }
    if (hasVideo) {
      setError("A post can have 1 video. Remove it to add photos.");
      return;
    }
    const room = COMMUNITY_POST_MAX_PHOTOS - items.length;
    if (chosen.length > room)
      setError(`Up to ${COMMUNITY_POST_MAX_PHOTOS} photos.`);
    for (const file of chosen.slice(0, room)) {
      const id = nextId.current++;
      const check = validateFileForPurpose(file, "community_post_media");
      const base: Attachment = {
        id,
        file,
        previewUrl: URL.createObjectURL(file),
        kind: file.type.startsWith("video/") ? "video" : "image",
        status: "uploading",
        progress: 0,
      };
      if (!check.ok) {
        setItems((list) => [
          ...list,
          { ...base, status: "error", message: check.message },
        ]);
        continue;
      }
      setItems((list) => [...list, base]);
      const controller = new AbortController();
      controllers.current.set(id, controller);
      uploadMedia({
        purpose: "community_post_media",
        targetId: target,
        file,
        signal: controller.signal,
        onProgress: (progress) => update(id, { progress }),
      })
        .then((asset) => update(id, { status: "ready", asset, progress: 1 }))
        .catch((err: unknown) => {
          if (!controller.signal.aborted)
            update(id, {
              status: "error",
              message: err instanceof Error ? err.message : "Upload failed.",
            });
        })
        .finally(() => controllers.current.delete(id));
    }
  };

  const removeItem = (id: number) => {
    controllers.current.get(id)?.abort();
    const gone = items.find((a) => a.id === id);
    if (gone) URL.revokeObjectURL(gone.previewUrl);
    setItems((list) => list.filter((a) => a.id !== id));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canPost) return;
    setError(null);
    create.mutate(
      {
        ...(length ? { text: text.trim() } : {}),
        ...(items.length
          ? { media: items.map((a) => a.asset!).filter(Boolean) }
          : {}),
        ...(replyTo ? { parentId: replyTo.postId } : {}),
      },
      {
        onSuccess: (r) => {
          toast({
            title: replyTo ? "Reply posted" : `Posted in ${targetName}`,
            tone: "success",
          });
          onPosted?.(r.post.postId);
          onClose();
        },
        onError: (err) =>
          setError(
            err instanceof ApiError ? err.message : "Couldn't post. Try again.",
          ),
      },
    );
  };

  return (
    <Dialog title={replyTo ? "Reply" : "New post"} onClose={onClose}>
      <form
        onSubmit={submit}
        aria-label={replyTo ? "Reply" : "New post"}
        className="flex flex-col gap-3"
      >
        {replyTo ? (
          <div className="rounded-card border-hairline border-border bg-bg p-3 text-sm">
            <p className="text-text-muted">
              Replying to{" "}
              <span className="text-accent-text">@{replyTo.username}</span>
            </p>
            {replyTo.text && (
              <p className="mt-1 line-clamp-3 text-text">{replyTo.text}</p>
            )}
          </div>
        ) : choices && choices.length > 1 ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
            Post in
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                // Uploads belong to one community: start media again when it changes.
                items.forEach((a) => removeItem(a.id));
              }}
              className="h-11 rounded border-hairline border-border-control bg-surface px-3 text-base font-normal text-text sm:text-sm"
            >
              {choices.map((c) => (
                <option key={c.communityId} value={c.communityId}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-sm text-text-muted">Posting in {targetName}</p>
        )}

        <label className="sr-only" htmlFor="community-post-text">
          {replyTo ? "Your reply" : "Your post"}
        </label>
        <textarea
          id="community-post-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          autoFocus
          placeholder={replyTo ? "Post your reply" : "What's happening?"}
          aria-describedby="community-post-count"
          className="min-h-[120px] resize-y rounded border-hairline border-border-control bg-surface px-3 py-2 text-base text-text placeholder:text-text-muted"
        />

        {items.length > 0 && (
          <ul
            aria-label="Attached media"
            className={cn(
              "grid gap-2",
              items.length > 1 ? "grid-cols-2" : "grid-cols-1",
            )}
          >
            {items.map((a, i) => (
              <li
                key={a.id}
                className="relative overflow-hidden rounded-lg bg-surface-raised"
              >
                {a.kind === "video" ? (
                  <video
                    src={a.previewUrl}
                    muted
                    playsInline
                    className="max-h-64 w-full bg-black object-contain"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={a.previewUrl}
                    alt={`Photo ${i + 1}`}
                    className="aspect-square w-full object-cover"
                  />
                )}
                {a.status === "uploading" && (
                  <span className="absolute inset-x-0 bottom-0 bg-black/60 px-1 py-0.5 text-center text-xs text-white">
                    Uploading… {Math.round(a.progress * 100)}%
                  </span>
                )}
                {a.status === "error" && (
                  <span
                    role="alert"
                    className="absolute inset-x-0 bottom-0 bg-black/75 px-1 py-0.5 text-center text-xs text-white"
                  >
                    {a.message ?? "Upload failed"}
                  </span>
                )}
                <IconButton
                  size="sm"
                  label={
                    a.kind === "video"
                      ? "Remove video"
                      : `Remove photo ${i + 1}`
                  }
                  icon={<X className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => removeItem(a.id)}
                  className="absolute right-1 top-1 bg-black/60 text-white hover:bg-black/80 hover:text-white"
                />
              </li>
            ))}
          </ul>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 border-t-hairline border-border pt-3">
          <label
            className={cn(
              "flex h-11 cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-medium text-accent-text hover:bg-surface-raised",
              (hasVideo || items.length >= COMMUNITY_POST_MAX_PHOTOS) &&
                "pointer-events-none opacity-50",
            )}
          >
            <ImagePlus className="h-5 w-5" aria-hidden="true" />
            Photos or video
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
              multiple
              disabled={hasVideo || items.length >= COMMUNITY_POST_MAX_PHOTOS}
              className="sr-only"
              onChange={(e) => {
                add(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
          <div className="flex items-center gap-3">
            <span
              id="community-post-count"
              className={cn(
                "text-xs",
                over ? "text-danger" : "text-text-muted",
              )}
              aria-live="polite"
            >
              {length}/{COMMUNITY_POST_MAX_LENGTH}
            </span>
            <Button
              type="submit"
              disabled={!canPost}
              loading={create.isPending}
              loadingText="Posting…"
            >
              {replyTo ? "Reply" : "Post"}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
