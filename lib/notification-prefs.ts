/**
 * Phase 14 — per-type notification switches (Settings → Notifications).
 * Shared by the server (notification.service.ts filters on it) and the
 * settings form, so it must stay free of server-only imports. Every
 * switch is on unless the user turns it off: a missing field means on.
 */

export const NOTIFICATION_PREF_KEYS = ["follows", "groups", "reactions", "calls", "channel", "communities"] as const;
export type NotificationPrefKey = (typeof NOTIFICATION_PREF_KEYS)[number];
export type NotificationPrefs = Record<NotificationPrefKey, boolean>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  follows: true,
  groups: true,
  reactions: true,
  calls: true,
  channel: true,
  communities: true,
};

/** Which switch governs each notification type. */
export const NOTIFICATION_PREF_FOR_TYPE = {
  follow: "follows",
  friendship: "follows",
  group_added: "groups",
  group_admin: "groups",
  group_join_request: "groups",
  group_join_approved: "groups",
  message_reaction: "reactions",
  missed_call: "calls",
  missed_group_call: "calls",
  video_like: "channel",
  video_comment: "channel",
  community_reply: "communities",
  community_like: "communities",
  community_repost: "communities",
  community_mention: "communities",
  community_join_request: "communities",
  community_join_approved: "communities",
  community_report: "communities",
} as const satisfies Record<string, NotificationPrefKey>;

export const NOTIFICATION_PREF_LABELS: Record<NotificationPrefKey, { title: string; description: string }> = {
  follows: { title: "Followers", description: "Someone follows you or follows you back." },
  groups: { title: "Group activity", description: "Added to a group, made admin, join requests and approvals." },
  reactions: { title: "Reactions", description: "Someone reacts to one of your messages." },
  calls: { title: "Missed calls", description: "Voice, video and group calls you didn't answer. Incoming calls still ring." },
  channel: { title: "Channel likes and comments", description: "Likes and comments on your channel videos." },
  communities: {
    title: "Communities",
    description: "Replies, likes, reposts and mentions in communities, approved requests, and, if you moderate, join requests and reports.",
  },
};
