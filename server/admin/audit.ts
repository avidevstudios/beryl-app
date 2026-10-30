import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { AdminAuditLog, type IAdminAuditLog } from "@/models/admin/AdminAuditLog";
import { can, REASON, type AdminPermission, type AdminRole } from "@/lib/admin/config";

/**
 * Phase A-1: who is acting in the console, and the one way to write the
 * admin audit log. Every admin service takes an AdminActor and writes a
 * row for each action, including refused ones.
 */
export interface AdminActor {
  userId: string;
  role: AdminRole;
  /** The Beryl session and the admin session on top of it. */
  sessionId: string;
  adminSessionId: string;
  ip?: string | null;
  device?: string | null;
}

export interface AuditInput {
  action: string;
  targetType?: string | null;
  targetId?: string | Types.ObjectId | null;
  reason?: string | null;
  detail?: string | null;
  outcome?: IAdminAuditLog["outcome"];
  approvalId?: Types.ObjectId | null;
}

/** One audit row. `actor` null = the command line or the server itself. */
export async function audit(actor: Pick<AdminActor, "userId" | "role" | "ip" | "device"> | null, input: AuditInput): Promise<void> {
  await connectToDatabase();
  await AdminAuditLog.create({
    adminUserId: actor ? new Types.ObjectId(actor.userId) : null,
    role: actor?.role ?? null,
    action: input.action.slice(0, 60),
    targetType: input.targetType ?? null,
    targetId: input.targetId ? input.targetId.toString().slice(0, 80) : null,
    reason: input.reason?.slice(0, 500) ?? null,
    detail: input.detail?.slice(0, 300) ?? null,
    outcome: input.outcome ?? "ok",
    approvalId: input.approvalId ?? null,
    ip: actor?.ip?.slice(0, 64) ?? null,
    device: actor?.device?.slice(0, 120) ?? null,
    at: new Date(),
  });
}

/** Shared result shape of admin services. The message is shown in the console as is. */
export type AdminFailureReason =
  | "forbidden"
  | "not_found"
  | "bad_input"
  | "reason_required"
  | "conflict"
  | "own_request"
  | "expired"
  | "rate_limited"
  | "failed"
  /** Phase I-8: this needs a second admin (a four-eyes request) instead. */
  | "four_eyes";

export type AdminFailure = { ok: false; reason: AdminFailureReason; message: string; resetAt?: Date };

export function adminFail(reason: AdminFailureReason, message: string, extra: Partial<AdminFailure> = {}): AdminFailure {
  return { ok: false, reason, message, ...extra };
}

/**
 * Every service checks the role again (the route already did): an action
 * is never reachable by a role without its permission, whoever calls it.
 * A refusal is logged.
 */
export async function need(actor: AdminActor, permission: AdminPermission, action: string, target?: { type: string; id: string | Types.ObjectId }): Promise<AdminFailure | null> {
  if (can(actor.role, permission)) return null;
  await audit(actor, { action, targetType: target?.type, targetId: target?.id, outcome: "denied", detail: `needs ${permission}` });
  return adminFail("forbidden", "Your role can't do that.");
}

/** The written reason every changing action needs. Returns the trimmed reason, or a failure. */
export function reasonOf(reason: unknown): string | AdminFailure {
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < REASON.min) return adminFail("reason_required", `Write a reason (at least ${REASON.min} characters). It goes in the audit log.`);
  if (text.length > REASON.max) return adminFail("bad_input", `Keep the reason under ${REASON.max} characters.`);
  return text;
}

export function oid(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export function validId(id: unknown): id is string {
  return typeof id === "string" && Types.ObjectId.isValid(id) && /^[0-9a-f]{24}$/i.test(id);
}
