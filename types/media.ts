// Client-safe shapes for the Phase 7 upload API — mirrors the JSON sent to
// / returned from /api/uploads/sign, the message POST routes, and
// /api/groups/[groupId]/avatar. Same hand-kept-in-sync convention as
// types/api.ts. No server-only imports here.

import type { CloudinaryResourceType, MediaKind, UploadPurpose } from "@/lib/media-config";

export type { CloudinaryResourceType, MediaKind, UploadPurpose };

/** Body of POST /api/uploads/sign. `mimeType`/`sizeBytes` are declared by the client and only used to reject obviously-invalid uploads early — the stored asset is re-verified after upload. */
export interface SignUploadRequest {
  purpose: UploadPurpose;
  targetId: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * What the browser needs to POST the file directly to Cloudinary. Contains
 * the (public) API key and a signature — never the API secret.
 */
export interface SignedUploadPayload {
  uploadUrl: string;
  kind: MediaKind;
  resourceType: CloudinaryResourceType;
  fields: {
    api_key: string;
    timestamp: number;
    signature: string;
    public_id: string;
    allowed_formats?: string;
  };
}

/**
 * The only asset information the client sends back to our API. Note:
 * deliberately NO url, size, dimensions or duration — the server reads
 * those from Cloudinary itself during verification.
 */
export interface UploadedAssetRef {
  publicId: string;
  resourceType: CloudinaryResourceType;
  kind: MediaKind;
  /** Display name only; sanitized server-side. */
  fileName?: string;
  /** Phase C-3: an audio attachment recorded in the composer (at most 5 minutes). */
  voiceNote?: boolean;
  /** Phase C-3: voice notes only, levels 0 to 100 measured while recording. */
  waveform?: number[];
}

/** A persisted, verified attachment as returned in message views. */
export interface AttachmentView {
  url: string;
  type: MediaKind;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  sizeBytes: number | null;
  fileName: string | null;
  /** Phase C-3: the server always sends these; optional so older fixtures and payloads still fit. */
  voiceNote?: boolean;
  waveform?: number[] | null;
}

export type MediaRejectionReason =
  | "not_configured"
  | "invalid_context"
  | "kind_not_allowed"
  | "unsupported_type"
  | "too_large"
  | "not_found"
  | "type_mismatch"
  | "unsupported_format"
  | "invalid_dimensions"
  | "too_long"
  | "mixed_kinds"
  | "too_many_attachments"
  | "verification_failed";
