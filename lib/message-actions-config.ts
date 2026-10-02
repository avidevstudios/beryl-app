// Phase 10 — message action rules shared by the server (which enforces
// them) and the client (which only uses them to decide which actions to
// show). Client-safe: no server-only imports.

/** Own text messages and captions can be edited for this long after sending. */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;

/** "Delete for everyone" on your own message is allowed for this long. Group admins have no limit. */
export const DELETE_FOR_EVERYONE_WINDOW_MS = 60 * 60 * 1000;

/** The quick reaction set — the only emoji the server accepts. */
export const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "🙏", "👍"] as const;
export type QuickReaction = (typeof QUICK_REACTIONS)[number];

/** One forward request may go to at most this many chats/groups. */
export const MAX_FORWARD_TARGETS = 5;

/** Reply quotes carry at most this much of the original text. */
export const REPLY_SNIPPET_LENGTH = 160;

/** Rate limits (per user) for the write actions — enforced with server/lib/rate-limit.ts. */
export const MESSAGE_ACTION_RATE_LIMITS = {
  edit: { limit: 30, windowSeconds: 10 * 60 },
  reaction: { limit: 60, windowSeconds: 60 },
  forward: { limit: 20, windowSeconds: 10 * 60 },
} as const;
