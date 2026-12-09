/**
 * The Cloudinary uploader for the song scripts (songs:import, songs:seed).
 * Songs go to beryl/songs/audio, covers to beryl/songs/covers.
 */
import type { SongUploader } from "@/server/services/song-import.service";

export async function cloudinarySongUploader(): Promise<SongUploader> {
  const { v2: cloudinary } = await import("cloudinary");
  return {
    async upload(filePath, kind) {
      const result = await cloudinary.uploader.upload(filePath, {
        resource_type: kind === "audio" ? "video" : "image",
        folder: kind === "audio" ? "beryl/songs/audio" : "beryl/songs/covers",
        unique_filename: true,
        use_filename: false,
        overwrite: false,
      });
      return { url: result.secure_url, publicId: result.public_id, durationSeconds: typeof result.duration === "number" ? result.duration : undefined };
    },
    async remove(publicId, kind) {
      await cloudinary.uploader.destroy(publicId, { resource_type: kind === "audio" ? "video" : "image", invalidate: true });
    },
  };
}
