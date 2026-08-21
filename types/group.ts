export type GroupDenialReason =
  | "not_member"
  | "self"
  | "insufficient_role"
  | "not_found"
  | "blocked"
  | "member_cap_reached"
  | "already_member";

export interface GroupPermissionResult {
  allowed: boolean;
  reason?: GroupDenialReason;
}

export function allowGroup(): GroupPermissionResult {
  return { allowed: true };
}

export function denyGroup(reason: GroupDenialReason): GroupPermissionResult {
  return { allowed: false, reason };
}
