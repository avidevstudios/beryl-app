import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { AdminAuditLog, type IAdminAuditLog } from "@/models/admin/AdminAuditLog";
import { audit, need, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, escapeRegex, type PersonRef } from "@/server/admin/views";

/**
 * Phase A-1: reading the admin audit log, with filters, and exporting it
 * as CSV. Reading and exporting are logged themselves.
 */
export interface AuditFilter {
  adminId?: string;
  action?: string;
  targetId?: string;
  outcome?: string;
  from?: string;
  to?: string;
  cursor?: string;
}

export interface AuditRow {
  id: string;
  at: string;
  admin: PersonRef | null;
  role: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  detail: string | null;
  outcome: string;
  approvalId: string | null;
  ip: string | null;
  device: string | null;
}

function toFilter(f: AuditFilter): FilterQuery<IAdminAuditLog> | null {
  const q: FilterQuery<IAdminAuditLog> = {};
  if (f.adminId) {
    if (!Types.ObjectId.isValid(f.adminId)) return null;
    q.adminUserId = new Types.ObjectId(f.adminId);
  }
  if (f.action) q.action = { $regex: `^${escapeRegex(f.action.slice(0, 60))}` };
  if (f.targetId) q.targetId = f.targetId.slice(0, 80);
  if (f.outcome && ["ok", "denied", "failed", "requested"].includes(f.outcome)) q.outcome = f.outcome as IAdminAuditLog["outcome"];
  const at: Record<string, Date> = {};
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) at.$gte = new Date(`${f.from}T00:00:00+01:00`);
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) at.$lt = new Date(new Date(`${f.to}T00:00:00+01:00`).getTime() + 86400_000);
  if (f.cursor) {
    if (!Types.ObjectId.isValid(f.cursor)) return null;
    q._id = { $lt: new Types.ObjectId(f.cursor) };
  }
  if (Object.keys(at).length) q.at = at;
  return q;
}

async function rowsOf(docs: IAdminAuditLog[]): Promise<AuditRow[]> {
  const people = await peopleById(docs.map((d) => d.adminUserId));
  return docs.map((d) => ({
    id: d._id.toString(),
    at: d.at.toISOString(),
    admin: d.adminUserId ? (people.get(d.adminUserId.toString()) ?? null) : null,
    role: d.role ?? null,
    action: d.action,
    targetType: d.targetType ?? null,
    targetId: d.targetId ?? null,
    reason: d.reason ?? null,
    detail: d.detail ?? null,
    outcome: d.outcome,
    approvalId: d.approvalId?.toString() ?? null,
    ip: d.ip ?? null,
    device: d.device ?? null,
  }));
}

export async function listAudit(actor: AdminActor, f: AuditFilter): Promise<{ ok: true; items: AuditRow[]; nextCursor: string | null } | AdminFailure> {
  const denied = await need(actor, "audit.view", "view_audit");
  if (denied) return denied;
  await connectToDatabase();
  const filter = toFilter(f);
  if (!filter) return { ok: true, items: [], nextCursor: null };
  const docs = await AdminAuditLog.find(filter).sort({ _id: -1 }).limit(101).lean<IAdminAuditLog[]>();
  const page = docs.slice(0, 100);
  return { ok: true, items: await rowsOf(page), nextCursor: docs.length > 100 ? page[page.length - 1]!._id.toString() : null };
}

/** A cell that a spreadsheet would run as a formula is escaped (as in the naira statement CSV). */
export function csvCell(v: string | null | undefined): string {
  let s = v ?? "";
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportAudit(actor: AdminActor, f: AuditFilter): Promise<{ ok: true; csv: string; rows: number } | AdminFailure> {
  const denied = await need(actor, "audit.view", "export_audit");
  if (denied) return denied;
  await connectToDatabase();
  const filter = toFilter({ ...f, cursor: undefined });
  const docs = filter ? await AdminAuditLog.find(filter).sort({ _id: -1 }).limit(10_000).lean<IAdminAuditLog[]>() : [];
  const rows = await rowsOf(docs);
  const header = ["time", "admin", "role", "action", "target type", "target", "reason", "detail", "outcome", "approval", "ip", "device"];
  const lines = rows.map((r) =>
    [r.at, r.admin ? `@${r.admin.username}` : "command line", r.role, r.action, r.targetType, r.targetId, r.reason, r.detail, r.outcome, r.approvalId, r.ip, r.device].map(csvCell).join(",")
  );
  await audit(actor, { action: "export_audit", detail: `${rows.length} rows${f.from || f.to ? ` ${f.from ?? ""}..${f.to ?? ""}` : ""}` });
  return { ok: true, csv: [header.join(","), ...lines].join("\r\n") + "\r\n", rows: rows.length };
}

export type { AdminFailure };
