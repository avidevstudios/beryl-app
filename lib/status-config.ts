// Phase 13a — status limits and choices, shared by the server
// (status.service.ts) and the client (composer, viewer). No server-only imports.

/** A status disappears this long after it's posted. */
export const STATUS_LIFETIME_HOURS = 24;
/** At most this many statuses live at once per person. */
export const MAX_ACTIVE_STATUSES = 30;
export const MAX_STATUS_TEXT_LENGTH = 700;
export const MAX_STATUS_REPLY_LENGTH = 1000;
/** "Selected friends" — the most people one status can be shared with. */
export const MAX_STATUS_AUDIENCE = 250;

/** Text status backgrounds — a small fixed set (the server rejects anything else). */
export const STATUS_BACKGROUNDS = ["#03498F", "#0F766E", "#7C3AED", "#B91C1C", "#C2410C", "#1F2937"] as const;
export type StatusBackground = (typeof STATUS_BACKGROUNDS)[number];

export type StatusKind = "text" | "image" | "video";
export type StatusAudienceChoice = "friends" | "followers" | "custom";

export const STATUS_AUDIENCE_LABELS: Record<StatusAudienceChoice, string> = {
  friends: "Friends",
  followers: "Followers",
  custom: "Selected friends",
};

/** How long a text/photo status shows in the viewer before moving on (videos play to the end). */
export const STATUS_DISPLAY_MS = 5_000;

/** The label a reply quote uses for a status without text. */
export const STATUS_KIND_LABELS: Record<StatusKind, string> = {
  text: "Status",
  image: "📷 Photo status",
  video: "🎬 Video status",
};
