// Phase C-2: Communities (the Community tab in Channels). Limits and lists
// shared by the server and the client. No server-only imports.

export const COMMUNITY_NAME_MIN = 3;
export const COMMUNITY_NAME_MAX = 50;
export const COMMUNITY_DESCRIPTION_MAX = 500;
export const COMMUNITY_RULES_MAX = 10;
export const COMMUNITY_RULE_TITLE_MAX = 60;
export const COMMUNITY_RULE_DETAILS_MAX = 200;

export const COMMUNITY_POST_MAX_LENGTH = 1000;
export const COMMUNITY_POST_MAX_PHOTOS = 4;
/** A "short video": up to two minutes. */
export const COMMUNITY_POST_VIDEO_MAX_SECONDS = 2 * 60;
/** Reply threads indent this many levels; deeper replies line up with the last level. */
export const COMMUNITY_THREAD_INDENT_LEVELS = 4;

export const COMMUNITY_TOPICS = [
  { value: "technology", label: "Technology" },
  { value: "business", label: "Business" },
  { value: "design", label: "Design and art" },
  { value: "music", label: "Music" },
  { value: "sports", label: "Sports" },
  { value: "gaming", label: "Gaming" },
  { value: "food", label: "Food" },
  { value: "travel", label: "Travel" },
  { value: "faith", label: "Faith" },
  { value: "education", label: "Education" },
  { value: "health", label: "Health and fitness" },
  { value: "fashion", label: "Fashion and beauty" },
  { value: "news", label: "News and politics" },
  { value: "other", label: "Other" },
] as const;
export type CommunityTopic = (typeof COMMUNITY_TOPICS)[number]["value"];
export const COMMUNITY_TOPIC_VALUES = COMMUNITY_TOPICS.map((t) => t.value) as [
  CommunityTopic,
  ...CommunityTopic[],
];

export function topicLabel(topic: string): string {
  return COMMUNITY_TOPICS.find((t) => t.value === topic)?.label ?? "Other";
}

export type CommunityJoinType = "open" | "request";
export type CommunityRole = "owner" | "moderator" | "member";

/** A URL-safe slug from a community name: "Lagos Runners!" → "lagos-runners". */
export function slugifyCommunityName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base || "community";
}

/** @username in post text: 3 to 24 of a-z, 0-9, dot and underscore (Beryl's username rules). */
export const MENTION_PATTERN = /(^|[^a-zA-Z0-9_.@])@([a-z0-9._]{3,24})/g;

export function extractMentions(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const username = match[2]!.replace(/\.+$/, "");
    if (username.length >= 3) found.add(username);
  }
  return Array.from(found).slice(0, 10);
}
