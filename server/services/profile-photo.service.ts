import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { uploadFolderFor, verifyUploadedAsset } from "@/server/services/media.service";
import { destroyResource } from "@/server/services/media/cloudinary";
import { consumeSettingsRateLimit } from "@/server/services/settings.service";
import type { MediaRejectionReason, UploadedAssetRef } from "@/types/media";

/**
 * Phase 14 — your profile photo and your channel's photo. Same pipeline as
 * a group photo: signed direct upload to Cloudinary (purpose
 * "profile_photo" / "channel_photo", your own folder), then the server
 * verifies the asset with Cloudinary before saving its URL. Photos can't be
 * set by URL any more (validators/profile.ts). Replacing or removing a
 * photo deletes the old file, but only if it's in your own photo folder.
 */

export type PhotoResult =
  | { ok: true; url: string | null }
  | { ok: false; reason: "no_channel" }
  | { ok: false; reason: "invalid_attachment"; attachmentReason: MediaRejectionReason }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

type PhotoPurpose = "profile_photo" | "channel_photo";

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

/** The public_id of a stored photo URL — only when it's inside this user's own folder for that purpose. */
export function ownPhotoPublicId(url: string | null | undefined, purpose: PhotoPurpose, userId: Types.ObjectId): string | null {
  if (!url) return null;
  const folder = uploadFolderFor({ purpose, targetId: userId, uploaderId: userId });
  const match = url.match(new RegExp(`/image/upload/(?:v\\d+/)?(${folder.replace(/[/.]/g, "\\$&")}/[A-Za-z0-9-]+)\\.[a-z0-9]+$`));
  return match?.[1] ?? null;
}

function removeOldFile(url: string | null | undefined, purpose: PhotoPurpose, userId: Types.ObjectId) {
  const publicId = ownPhotoPublicId(url, purpose, userId);
  if (publicId) destroyResource(publicId, "image").catch(() => {});
}

async function currentUrl(purpose: PhotoPurpose, uid: Types.ObjectId): Promise<{ exists: boolean; url?: string }> {
  if (purpose === "profile_photo") {
    const user = await User.findById(uid).select("avatarUrl").lean();
    return { exists: Boolean(user), url: user?.avatarUrl };
  }
  const channel = await ChannelProfile.findOne({ userId: uid }).select("avatarUrl").lean();
  return { exists: Boolean(channel), url: channel?.avatarUrl };
}

async function saveUrl(purpose: PhotoPurpose, uid: Types.ObjectId, url: string | null) {
  const update = url ? { $set: { avatarUrl: url } } : { $unset: { avatarUrl: "" } };
  if (purpose === "profile_photo") await User.updateOne({ _id: uid }, update);
  else await ChannelProfile.updateOne({ userId: uid }, update);
}

async function setPhoto(purpose: PhotoPurpose, userId: string | Types.ObjectId, asset: UploadedAssetRef): Promise<PhotoResult> {
  const uid = toId(userId);
  await connectToDatabase();
  const before = await currentUrl(purpose, uid);
  if (!before.exists) return { ok: false, reason: "no_channel" };
  const limit = await consumeSettingsRateLimit(uid);
  if (!limit.ok) return limit;

  const verified = await verifyUploadedAsset(asset, { purpose, targetId: uid, uploaderId: uid });
  if (!verified.ok) return { ok: false, reason: "invalid_attachment", attachmentReason: verified.reason };

  await saveUrl(purpose, uid, verified.attachment.url);
  if (before.url !== verified.attachment.url) removeOldFile(before.url, purpose, uid);
  return { ok: true, url: verified.attachment.url };
}

async function removePhoto(purpose: PhotoPurpose, userId: string | Types.ObjectId): Promise<PhotoResult> {
  const uid = toId(userId);
  await connectToDatabase();
  const before = await currentUrl(purpose, uid);
  if (!before.exists) return { ok: false, reason: "no_channel" };
  const limit = await consumeSettingsRateLimit(uid);
  if (!limit.ok) return limit;

  await saveUrl(purpose, uid, null);
  removeOldFile(before.url, purpose, uid);
  return { ok: true, url: null };
}

export const setProfilePhoto = (userId: string | Types.ObjectId, asset: UploadedAssetRef) => setPhoto("profile_photo", userId, asset);
export const removeProfilePhoto = (userId: string | Types.ObjectId) => removePhoto("profile_photo", userId);
/** Needs a channel: without one this is no_channel. */
export const setChannelPhoto = (userId: string | Types.ObjectId, asset: UploadedAssetRef) => setPhoto("channel_photo", userId, asset);
export const removeChannelPhoto = (userId: string | Types.ObjectId) => removePhoto("channel_photo", userId);
