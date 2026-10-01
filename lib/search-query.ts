export type SearchQueryKind = "phone" | "username" | "invalid";

/**
 * Classifies raw search input as a phone-number lookup or a username
 * lookup. This is UX routing only — it decides which endpoint the client
 * calls, not whether access is granted. The actual phone-vs-username
 * *permission* split (§1 of docs/architecture.md) is enforced entirely
 * server-side, in the two distinct route handlers and their DTOs.
 *
 * Rule: starts with "+" and is otherwise digits -> phone. Otherwise, if it
 * matches the username character set -> username. Otherwise -> invalid
 * (caller should show a hint rather than searching).
 */
export function classifySearchQuery(raw: string): SearchQueryKind {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "invalid";

  if (trimmed.startsWith("+")) {
    // Phase 8: visual separators are allowed ("+1 (555) 123-4567").
    return /^\+[0-9]{7,15}$/.test(trimmed.replace(/[\s\-().]/g, "")) ? "phone" : "invalid";
  }

  // A bare run of digits (no leading +) is treated as an incomplete phone
  // number rather than a username, since usernames that are all-digits
  // are legal but rare — this favors the more common intent.
  if (/^[0-9]+$/.test(trimmed)) {
    return "invalid";
  }

  // Phase 8: a single leading "@" is accepted ("@john").
  return /^[a-zA-Z0-9._]{3,24}$/.test(trimmed.replace(/^@/, "")) ? "username" : "invalid";
}
