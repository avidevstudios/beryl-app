"use client";

import { useRef, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { usePhoto } from "@/hooks/use-settings";
import { ALLOWED_MIME_TYPES } from "@/lib/media-config";

const IMAGE_ACCEPT = Object.entries(ALLOWED_MIME_TYPES)
  .filter(([, entry]) => entry.kind === "image")
  .map(([mime]) => mime)
  .join(",");

interface PhotoSettingProps {
  kind: "profile" | "channel";
  userId: string;
  name: string;
  avatarUrl: string | null;
}

/**
 * Phase 14 — profile or channel photo, same flow as GroupAvatarUploader:
 * pick an image → signed direct upload (purpose profile_photo /
 * channel_photo) → PUT, where the server verifies it with Cloudinary
 * before saving. Remove clears it.
 */
export function PhotoSetting({ kind, userId, name, avatarUrl }: PhotoSettingProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { state, upload, reset } = useMediaUpload(kind === "profile" ? "profile_photo" : "channel_photo", userId);
  const photo = usePhoto(kind);
  const [saveError, setSaveError] = useState<string | null>(null);

  const busy = state.status === "uploading" || photo.isPending;
  const errorMessage = state.status === "error" ? state.message : saveError;

  const handleFile = async (file: File) => {
    setSaveError(null);
    const asset = await upload(file);
    if (!asset) return;
    photo.mutate(asset, {
      onSuccess: () => reset(),
      onError: (err) => {
        reset();
        setSaveError(err.message || "Couldn't update the photo.");
      },
    });
  };

  return (
    <div className="flex items-center gap-4">
      <div className="relative">
        <Avatar src={avatarUrl} name={name} size="xl" />
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-background/60">
            <Spinner className="h-6 w-6" />
          </span>
        )}
      </div>
      <div className="flex flex-col items-start gap-1">
        <input
          ref={inputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          className="hidden"
          data-testid={`${kind}-photo-input`}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleFile(file);
          }}
        />
        <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Camera className="h-4 w-4" aria-hidden="true" />
          {state.status === "uploading" ? `Uploading… ${Math.round(state.progress * 100)}%` : photo.isPending ? "Saving…" : "Change photo"}
        </Button>
        {avatarUrl && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setSaveError(null);
              photo.mutate(null, { onError: (err) => setSaveError(err.message || "Couldn't remove the photo.") });
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove photo
          </Button>
        )}
        <p className="text-xs text-text-muted">JPG, PNG, GIF or WebP, up to 5 MB.</p>
        {errorMessage && (
          <p className="text-sm text-error" role="alert">
            {errorMessage}
          </p>
        )}
      </div>
    </div>
  );
}
