"use client";

import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useMediaUpload } from "@/hooks/use-media-upload";
import { useUpdateGroupAvatar } from "@/hooks/use-group-mutations";
import { ALLOWED_MIME_TYPES } from "@/lib/media-config";

interface GroupAvatarUploaderProps {
  groupId: string;
  name: string;
  avatarUrl: string | null;
  /** From GroupInfo.canChangeInfo — UI gating only; the server enforces canChangeGroupInfo regardless. */
  canChange: boolean;
}

const IMAGE_ACCEPT = Object.entries(ALLOWED_MIME_TYPES)
  .filter(([, entry]) => entry.kind === "image")
  .map(([mime]) => mime)
  .join(",");

/**
 * Phase 7 group avatar flow: pick image → signed direct upload to
 * Cloudinary (useMediaUpload, purpose "group_avatar") → PUT
 * /api/groups/[groupId]/avatar, where the server verifies the asset and
 * the viewer's canChangeGroupInfo permission before saving.
 */
export function GroupAvatarUploader({ groupId, name, avatarUrl, canChange }: GroupAvatarUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { state, upload, reset } = useMediaUpload("group_avatar", groupId);
  const updateAvatar = useUpdateGroupAvatar(groupId);
  const [saveError, setSaveError] = useState<string | null>(null);

  const busy = state.status === "uploading" || updateAvatar.isPending;
  const errorMessage = state.status === "error" ? state.message : saveError;

  const handleFile = async (file: File) => {
    setSaveError(null);
    const asset = await upload(file);
    if (!asset) return;
    updateAvatar.mutate(asset, {
      onSuccess: () => reset(),
      onError: (err) => {
        reset();
        setSaveError(err instanceof Error ? err.message : "Couldn't update the group photo.");
      },
    });
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative">
        <Avatar src={avatarUrl} name={name} size="xl" />
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-background/60">
            <Spinner className="h-6 w-6" />
          </span>
        )}
      </div>
      {canChange && (
        <>
          <input
            ref={inputRef}
            type="file"
            accept={IMAGE_ACCEPT}
            className="hidden"
            data-testid="group-avatar-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleFile(file);
            }}
          />
          <Button variant="ghost" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
            <Camera className="h-4 w-4" aria-hidden="true" />
            {state.status === "uploading"
              ? `Uploading… ${Math.round(state.progress * 100)}%`
              : updateAvatar.isPending
                ? "Saving…"
                : "Change photo"}
          </Button>
        </>
      )}
      {errorMessage && (
        <p className="text-sm text-error" role="alert">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
