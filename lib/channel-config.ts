// Phase 13b — channel post limits, shared by the server and the client. No server-only imports.

export const MAX_VIDEO_CAPTION_LENGTH = 500;
export const MAX_VIDEO_COMMENT_LENGTH = 500;
/** Phase C-1: a view counts once a post has been on screen this long (and once per viewer). */
export const VIEW_AFTER_SECONDS = 2;
/** Phase C-1: a photo post holds 1 to 10 photos. */
export const MAX_PHOTOS_PER_POST = 10;
export const MAX_REPORT_DETAILS_LENGTH = 500;

/** Phase C-1: why someone reports a post. Stored on the Report row for review. */
export const REPORT_REASONS = [
  { value: "spam", label: "Spam or scam" },
  { value: "harassment", label: "Harassment or bullying" },
  { value: "hate", label: "Hate speech" },
  { value: "violence", label: "Violence or threats" },
  { value: "nudity", label: "Nudity or sexual content" },
  { value: "self_harm", label: "Self-harm" },
  { value: "false_information", label: "False information" },
  { value: "other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["value"];

/** A still frame for a Cloudinary video (its first frame as a JPEG) — for grids. */
export function videoPosterUrl(videoUrl: string): string {
  return videoUrl.includes("/video/upload/")
    ? videoUrl.replace("/video/upload/", "/video/upload/so_0/").replace(/\.[a-z0-9]+$/i, ".jpg")
    : videoUrl;
}

/** The post's own link. Opens the Channels feed at this post for a signed-in user. */
export function postShareUrl(postId: string, origin: string = typeof window !== "undefined" ? window.location.origin : ""): string {
  return `${origin}/channels/v/${postId}`;
}

/** 999, 1.2K, 3.4M: counts on the feed's action buttons. */
export function formatCompactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
