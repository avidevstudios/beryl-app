import { api } from "@/lib/api-client";
import { ALLOWED_KINDS_FOR_PURPOSE, ALLOWED_MIME_TYPES, formatBytes, maxBytesFor, type MediaKind, type UploadPurpose } from "@/lib/media-config";
import type { SignedUploadPayload, UploadedAssetRef } from "@/types/media";

/**
 * Client half of the Phase 7 upload pipeline — shared by the chat composer,
 * the group composer and the group avatar uploader (via
 * hooks/use-media-upload.ts). The file goes browser → Cloudinary directly;
 * our API only signs the upload beforehand and verifies it afterwards.
 */

export type FileValidation = { ok: true; kind: MediaKind } | { ok: false; message: string };

/** Early, UX-only check against lib/media-config.ts. The server re-checks everything after upload. */
export function validateFileForPurpose(file: File, purpose: UploadPurpose): FileValidation {
  const entry = ALLOWED_MIME_TYPES[file.type.toLowerCase()];
  if (!entry) return { ok: false, message: "That file type isn't supported." };
  if (!ALLOWED_KINDS_FOR_PURPOSE[purpose].includes(entry.kind)) {
    if (purpose === "group_avatar" || purpose === "profile_photo" || purpose === "channel_photo" || purpose === "channel_post_photo" || purpose === "community_image") {
      return { ok: false, message: "Choose an image file." };
    }
    if (purpose === "channel_video") return { ok: false, message: "Choose a video file." };
    if (purpose === "community_post_media") return { ok: false, message: "Choose photos or a video." };
    return { ok: false, message: purpose === "status" ? "Choose a photo or a video." : "That file type isn't allowed here." };
  }
  const max = maxBytesFor(purpose, entry.kind);
  if (file.size > max) return { ok: false, message: `That file is too large (max ${formatBytes(max)}).` };
  if (file.size === 0) return { ok: false, message: "That file is empty." };
  return { ok: true, kind: entry.kind };
}

export class UploadError extends Error {}

export interface UploadOptions {
  purpose: UploadPurpose;
  targetId: string;
  file: File;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

function postToCloudinary(
  payload: SignedUploadPayload,
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<{ public_id: string }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(payload.fields)) {
      if (value !== undefined) form.append(key, String(value));
    }
    form.append("file", file);

    // XHR rather than fetch: fetch has no upload-progress events.
    const xhr = new XMLHttpRequest();
    xhr.open("POST", payload.uploadUrl);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as { public_id: string });
        } catch {
          reject(new UploadError("Upload failed."));
        }
      } else {
        reject(new UploadError("Upload failed. Try again."));
      }
    };
    xhr.onerror = () => reject(new UploadError("Upload failed. Check your connection."));
    xhr.onabort = () => reject(new UploadError("Upload cancelled."));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(form);
  });
}

/** Sign → upload directly to Cloudinary → return the asset REFERENCE the API will verify (never a URL). */
export async function uploadMedia({ purpose, targetId, file, onProgress, signal }: UploadOptions): Promise<UploadedAssetRef> {
  const validation = validateFileForPurpose(file, purpose);
  if (!validation.ok) throw new UploadError(validation.message);

  const payload = await api.post<SignedUploadPayload>("/api/uploads/sign", {
    purpose,
    targetId,
    mimeType: file.type,
    sizeBytes: file.size,
  });

  const uploaded = await postToCloudinary(payload, file, onProgress, signal);
  if (uploaded.public_id !== payload.fields.public_id) throw new UploadError("Upload failed.");

  return {
    publicId: payload.fields.public_id,
    resourceType: payload.resourceType,
    kind: payload.kind,
    fileName: file.name,
  };
}
