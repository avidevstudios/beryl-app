import { useCallback, useEffect, useRef, useState } from "react";
import { uploadMedia, validateFileForPurpose } from "@/lib/media-upload";
import type { MediaKind, UploadPurpose } from "@/lib/media-config";
import type { UploadedAssetRef } from "@/types/media";

export type MediaUploadState =
  | { status: "idle" }
  | { status: "uploading"; file: File; kind: MediaKind; progress: number }
  | { status: "ready"; file: File; kind: MediaKind; asset: UploadedAssetRef }
  | { status: "error"; file: File | null; message: string };

/**
 * Reusable single-file upload state machine (idle → uploading → ready |
 * error) for any UploadPurpose — used by MessageComposer (chat + group)
 * and GroupAvatarUploader. Starting a new upload or calling reset() aborts
 * any in-flight one.
 */
export function useMediaUpload(purpose: UploadPurpose, targetId: string) {
  const [state, setState] = useState<MediaUploadState>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState({ status: "idle" });
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const upload = useCallback(
    async (file: File): Promise<UploadedAssetRef | null> => {
      abortRef.current?.abort();
      const validation = validateFileForPurpose(file, purpose);
      if (!validation.ok) {
        setState({ status: "error", file, message: validation.message });
        return null;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setState({ status: "uploading", file, kind: validation.kind, progress: 0 });

      try {
        const asset = await uploadMedia({
          purpose,
          targetId,
          file,
          signal: controller.signal,
          onProgress: (progress) => {
            if (abortRef.current === controller) setState({ status: "uploading", file, kind: validation.kind, progress });
          },
        });
        if (abortRef.current !== controller) return null;
        setState({ status: "ready", file, kind: validation.kind, asset });
        return asset;
      } catch (err) {
        if (abortRef.current !== controller) return null;
        setState({ status: "error", file, message: err instanceof Error ? err.message : "Upload failed." });
        return null;
      }
    },
    [purpose, targetId]
  );

  return { state, upload, reset };
}
