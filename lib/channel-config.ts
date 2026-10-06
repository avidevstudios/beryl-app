// Phase 13b — channel video limits, shared by the server and the client. No server-only imports.

export const MAX_VIDEO_CAPTION_LENGTH = 500;
export const MAX_VIDEO_COMMENT_LENGTH = 500;
/** A view counts once the video has played this long (and once per viewer). */
export const VIEW_AFTER_SECONDS = 3;

/** A still frame for a Cloudinary video (its first frame as a JPEG) — for grids. */
export function videoPosterUrl(videoUrl: string): string {
  return videoUrl.includes("/video/upload/")
    ? videoUrl.replace("/video/upload/", "/video/upload/so_0/").replace(/\.[a-z0-9]+$/i, ".jpg")
    : videoUrl;
}
