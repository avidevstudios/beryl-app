export type DenialReason =
  | "blocked"
  | "blocked_by_target"
  | "self"
  | "not_friends"
  | "private_status"
  | "not_in_audience"
  | "not_found"
  | "phone_discovery_disabled"
  | "last_seen_hidden";

export interface PermissionResult {
  allowed: boolean;
  reason?: DenialReason;
}

export interface RelationshipState {
  isSelf: boolean;
  isBlockedByViewer: boolean;
  isBlockedByTarget: boolean;
  isFollowingTarget: boolean;
  isFollowedByTarget: boolean;
  isFriend: boolean;
  hasExistingChat: boolean;
}

export function allow(): PermissionResult {
  return { allowed: true };
}

export function deny(reason: DenialReason): PermissionResult {
  return { allowed: false, reason };
}
