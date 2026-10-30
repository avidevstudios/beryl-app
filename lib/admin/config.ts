/**
 * Phase A-1: the admin console's roles, permissions, timings and limits, in
 * one place. Shared by the server (which enforces every check) and the
 * console's screens (which only use it to hide what a role can't do).
 *
 * Least privilege: each role gets only what its job needs. The server
 * checks the permission on every route and every action
 * (server/admin/guard.ts); hiding a button is never the check.
 */

export const ADMIN_ROLES = ["owner", "compliance", "support", "moderator"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ROLE_LABELS: Record<AdminRole, string> = {
  owner: "Owner",
  compliance: "Compliance",
  support: "Support",
  moderator: "Moderator",
};

export const ROLE_DESCRIPTIONS: Record<AdminRole, string> = {
  owner: "Everything in the console.",
  compliance: "Identity checks, money, the ledger, disputes, kill switches and the audit log.",
  support: "People's accounts and money (read), force log out, freeze money, disputes, pausing money features.",
  moderator: "Reports, takedowns, warning, suspending and banning people, songs.",
};

export const ADMIN_PERMISSIONS = [
  "dashboard.view",
  "users.view",
  "users.view_money",
  "users.notes",
  "users.force_logout",
  "users.restrict",
  "users.freeze_money",
  "users.unfreeze_money",
  "users.raise_limits",
  "kyc.review",
  "moderation.act",
  "takedowns.manage",
  "money.view",
  "money.recheck",
  "money.ledger_adjust",
  "money.reconcile",
  "money.webhooks",
  "disputes.view",
  "disputes.manage",
  "disputes.resolve",
  "switches.pause",
  "switches.resume",
  "songs.manage",
  "audit.view",
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

const ALL: readonly AdminPermission[] = ADMIN_PERMISSIONS;

export const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  owner: ALL,
  compliance: [
    "dashboard.view",
    "users.view",
    "users.view_money",
    "users.notes",
    "users.force_logout",
    "users.restrict",
    "users.freeze_money",
    "users.unfreeze_money",
    "users.raise_limits",
    "kyc.review",
    "moderation.act",
    "takedowns.manage",
    "money.view",
    "money.recheck",
    "money.ledger_adjust",
    "money.reconcile",
    "money.webhooks",
    "disputes.view",
    "disputes.manage",
    "disputes.resolve",
    "switches.pause",
    "switches.resume",
    "songs.manage",
    "audit.view",
  ],
  support: [
    "dashboard.view",
    "users.view",
    "users.view_money",
    "users.notes",
    "users.force_logout",
    "users.freeze_money",
    "money.view",
    "money.recheck",
    "disputes.view",
    "disputes.manage",
    "switches.pause",
  ],
  moderator: ["dashboard.view", "users.view", "users.notes", "users.restrict", "moderation.act", "takedowns.manage", "songs.manage"],
};

export function can(role: AdminRole | null | undefined, permission: AdminPermission): boolean {
  return Boolean(role && ROLE_PERMISSIONS[role]?.includes(permission));
}

// ---------------------------------------------------------------------------
// Four-eyes: high-risk actions wait for a second admin before they take effect.

export const FOUR_EYES_KINDS = ["ledger_adjustment", "unfreeze_money", "raise_limits", "resume_switch", "resolve_p2p"] as const;
export type FourEyesKind = (typeof FOUR_EYES_KINDS)[number];

/** Who may ask for, and who may approve, each high-risk action. The approver is never the one who asked. */
export const FOUR_EYES_PERMISSION: Record<FourEyesKind, AdminPermission> = {
  ledger_adjustment: "money.ledger_adjust",
  unfreeze_money: "users.unfreeze_money",
  raise_limits: "users.raise_limits",
  resume_switch: "switches.resume",
  resolve_p2p: "disputes.resolve",
};

export const FOUR_EYES_LABELS: Record<FourEyesKind, string> = {
  ledger_adjustment: "Ledger adjustment",
  unfreeze_money: "Unfreeze money",
  raise_limits: "Raise limits",
  resume_switch: "Turn a money feature back on",
  resolve_p2p: "Resolve a large P2P dispute",
};

/** A request nobody decided on stops working after this long. */
export const APPROVAL_TTL_HOURS = 72;

// ---------------------------------------------------------------------------
// Sessions and the step-up

/** An admin session ends after this long without a request. */
export const ADMIN_IDLE_MINUTES = 15;
/** And after this long in any case, however active. */
export const ADMIN_MAX_HOURS = 8;
/** A passkey challenge, or the enrolment of a new factor, must be finished this fast. */
export const ADMIN_CHALLENGE_MINUTES = 5;
/** The one-time setup code from `npm run admin:grant` works this long. */
export const ADMIN_SETUP_CODE_HOURS = 24;
/** Authenticator codes: 6 digits, 30-second steps, one step of clock drift either way. */
export const TOTP = { digits: 6, periodSeconds: 30, window: 1 } as const;

// ---------------------------------------------------------------------------
// Rate limits (per admin unless noted)

export const ADMIN_RATE_LIMITS = {
  read: { limit: 240, windowSeconds: 60 },
  write: { limit: 60, windowSeconds: 10 * 60 },
  export: { limit: 10, windowSeconds: 10 * 60 },
  /** Step-up tries per Beryl user (wrong codes included). */
  stepUp: { limit: 10, windowSeconds: 15 * 60 },
  /** Setting up a factor, per Beryl user. */
  enrol: { limit: 10, windowSeconds: 60 * 60 },
  /** Uploads of dispute evidence. */
  upload: { limit: 30, windowSeconds: 10 * 60 },
} as const;

// ---------------------------------------------------------------------------
// Kill switches

export const KILL_SWITCHES = ["money", "sends", "swaps", "naira_transfers", "trades", "creator", "p2p"] as const;
export type KillSwitchKey = (typeof KILL_SWITCHES)[number];

export const KILL_SWITCH_LABELS: Record<KillSwitchKey, string> = {
  money: "The whole money area",
  sends: "Crypto sends",
  swaps: "Swaps",
  naira_transfers: "Naira transfers and bank payouts",
  trades: "Buying and selling crypto with naira",
  creator: "Tips and paid posts",
  p2p: "P2P marketplace",
};

/** What people see while a switch is on, unless the admin writes their own. */
export const KILL_SWITCH_DEFAULT_MESSAGES: Record<KillSwitchKey, string> = {
  money: "BitKorra is paused for maintenance. Your money is safe. Check back soon.",
  sends: "Sending crypto is paused for a short while. Your money is safe. Try again later.",
  swaps: "Swaps are paused for a short while. Your money is safe. Try again later.",
  naira_transfers: "Naira transfers are paused for a short while. Your money is safe. Try again later.",
  trades: "Buying and selling crypto is paused for a short while. Your money is safe. Try again later.",
  creator: "Tips and paid posts are paused for a short while. Your money is safe. Try again later.",
  p2p: "The P2P marketplace is paused for a short while. Crypto already in escrow is safe and can still be released or returned.",
};

// ---------------------------------------------------------------------------
// People

export const RESTRICTION_KINDS = ["suspended", "banned"] as const;
export type RestrictionKind = (typeof RESTRICTION_KINDS)[number];
/** Suspensions are for a set number of days. */
export const SUSPENSION_DAYS = [1, 3, 7, 30] as const;

/** A ledger adjustment, at most (kobo). Bigger corrections need several, each approved. */
export const MAX_ADJUSTMENT_KOBO = 10_000_000 * 100;

/** Dispute evidence: what an admin can attach. */
export const EVIDENCE = { maxBytes: 2 * 1024 * 1024, types: ["image/png", "image/jpeg", "image/webp", "application/pdf"] } as const;

export const DISPUTE_STATES = ["open", "waiting_buyer", "waiting_seller", "under_review", "resolved_buyer", "resolved_seller", "cancelled"] as const;
export type DisputeState = (typeof DISPUTE_STATES)[number];
export const DISPUTE_STATE_LABELS: Record<DisputeState, string> = {
  open: "Open",
  waiting_buyer: "Waiting on buyer",
  waiting_seller: "Waiting on seller",
  under_review: "Under review",
  resolved_buyer: "Resolved for buyer",
  resolved_seller: "Resolved for seller",
  cancelled: "Cancelled",
};
export const DISPUTE_CLOSED: readonly DisputeState[] = ["resolved_buyer", "resolved_seller", "cancelled"];

/** Reason text every changing action needs. */
export const REASON = { min: 10, max: 500 } as const;
