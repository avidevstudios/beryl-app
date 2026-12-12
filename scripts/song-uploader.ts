/**
 * The Cloudinary uploader for the song scripts (songs:import, songs:seed).
 * Songs go to beryl/songs/audio, covers to beryl/songs/covers.
 *
 * Goes through server/services/media/cloudinary.ts, which configures the SDK
 * from CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET
 * right before each call (so a dry run still needs no credentials).
 */
import type { SongUploader } from "@/server/services/song-import.service";
import { destroyResource, uploadLocalFile } from "@/server/services/media/cloudinary";

export async function cloudinarySongUploader(): Promise<SongUploader> {
  return {
    async upload(filePath, kind) {
      return uploadLocalFile(filePath, kind === "audio" ? "video" : "image", kind === "audio" ? "beryl/songs/audio" : "beryl/songs/covers");
    },
    async remove(publicId, kind) {
      await destroyResource(publicId, kind === "audio" ? "video" : "image");
    },
  };
}
