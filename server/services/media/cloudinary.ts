import { v2 as cloudinary } from "cloudinary";
import type { CloudinaryResourceType } from "@/lib/media-config";

/**
 * The only module that talks to the Cloudinary SDK. media.service.ts holds
 * all the policy (who may upload what, where, and what gets persisted);
 * this file is just credentials + three primitive operations, so tests can
 * mock Cloudinary at one seam (see tests/media.service.test.ts).
 *
 * CLOUDINARY_API_SECRET is read here and never leaves the server — it is
 * only ever used as the HMAC key for api_sign_request and for Admin API
 * calls. What the browser receives is the resulting signature.
 */

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function getCloudinaryCredentials(): CloudinaryCredentials | null {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function configured(): CloudinaryCredentials {
  const creds = getCloudinaryCredentials();
  if (!creds) {
    throw new Error(
      "Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in .env.local."
    );
  }
  cloudinary.config({
    cloud_name: creds.cloudName,
    api_key: creds.apiKey,
    api_secret: creds.apiSecret,
    secure: true,
  });
  return creds;
}

/** Signs upload params with the API secret (Cloudinary's standard SHA-1 request signature). */
export function signUploadParams(params: Record<string, string | number>): string {
  const creds = configured();
  return cloudinary.utils.api_sign_request(params, creds.apiSecret);
}

export function uploadUrlFor(resourceType: CloudinaryResourceType): string {
  const creds = configured();
  return `https://api.cloudinary.com/v1_1/${creds.cloudName}/${resourceType}/upload`;
}

/** Subset of an Admin API resource response that verification relies on. */
export interface CloudinaryResource {
  public_id: string;
  resource_type: string;
  type: string;
  format?: string;
  bytes: number;
  width?: number;
  height?: number;
  duration?: number;
  secure_url: string;
}

export class CloudinaryNotFoundError extends Error {}

/** Looks the asset up via the Admin API — the authoritative record of what was actually stored, independent of anything the client reports. */
export async function fetchResource(publicId: string, resourceType: CloudinaryResourceType): Promise<CloudinaryResource> {
  configured();
  try {
    return (await cloudinary.api.resource(publicId, { resource_type: resourceType, type: "upload" })) as CloudinaryResource;
  } catch (err) {
    const status = (err as { error?: { http_code?: number }; http_code?: number })?.error?.http_code ??
      (err as { http_code?: number })?.http_code;
    if (status === 404) throw new CloudinaryNotFoundError(`Asset not found: ${publicId}`);
    throw err;
  }
}

/** Best-effort removal of an asset that failed verification, so rejected uploads don't linger in storage. */
export async function destroyResource(publicId: string, resourceType: CloudinaryResourceType): Promise<void> {
  configured();
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
}

/**
 * Phase W-2: a paid post's public preview. Cloudinary makes a heavily
 * blurred, small JPEG from one of Beryl's own files (for a video, its first
 * frame) and stores it as a new image; the original is deleted afterwards
 * by the caller. Nothing of the full-quality file stays public.
 */
export async function uploadBlurredPreview(source: { publicId: string; resourceType: CloudinaryResourceType }, folder: string): Promise<{ url: string; publicId: string }> {
  const creds = configured();
  const frame = source.resourceType === "video" ? "so_0/" : "";
  const sourceUrl = `https://res.cloudinary.com/${creds.cloudName}/${source.resourceType}/upload/${frame}${source.publicId}.jpg`;
  const res = (await cloudinary.uploader.upload(sourceUrl, {
    folder,
    resource_type: "image",
    transformation: [{ width: 480, crop: "limit" }, { effect: "blur:2000" }, { quality: "auto:low" }],
  })) as { secure_url: string; public_id: string };
  return { url: res.secure_url, publicId: res.public_id };
}

/**
 * Phase UI: uploads a file from the owner's disk (npm run songs:import and
 * songs:seed, through scripts/song-uploader.ts). Configures the SDK from the
 * three CLOUDINARY_* variables first: on its own the SDK only reads
 * CLOUDINARY_URL, so an unconfigured call fails with "Must supply api_key".
 */
export async function uploadLocalFile(filePath: string, resourceType: CloudinaryResourceType, folder: string): Promise<{ url: string; publicId: string; durationSeconds?: number }> {
  configured();
  const res = await cloudinary.uploader.upload(filePath, {
    resource_type: resourceType,
    folder,
    unique_filename: true,
    use_filename: false,
    overwrite: false,
  });
  return { url: res.secure_url, publicId: res.public_id, durationSeconds: typeof res.duration === "number" ? res.duration : undefined };
}

/**
 * Phase DEMO: uploads image bytes made on the server (the demo cast's photo,
 * drawn in code by server/demo/demo-image.ts). Only the owner's pool setup
 * calls it (npm run demo:pool); people always upload straight from the browser.
 */
export async function uploadImageBytes(bytes: Uint8Array, folder: string): Promise<{ url: string; publicId: string; width: number; height: number }> {
  configured();
  const res = await cloudinary.uploader.upload(`data:image/png;base64,${Buffer.from(bytes).toString("base64")}`, { folder, resource_type: "image" });
  return { url: res.secure_url, publicId: res.public_id, width: res.width, height: res.height };
}
