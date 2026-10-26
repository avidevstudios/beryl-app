import { connectToDatabase } from "@/lib/mongodb";
import { AdminUser } from "@/models/admin/AdminUser";
import { need, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, type PersonRef } from "@/server/admin/views";
import type { AdminRole } from "@/lib/admin/config";

/** Phase A-1: the active admins (for assigning a case). Roles change only by `npm run admin:grant`. */
export async function listAdmins(actor: AdminActor): Promise<{ ok: true; items: (PersonRef & { role: AdminRole })[] } | AdminFailure> {
  const denied = await need(actor, "disputes.manage", "view_admins");
  if (denied) return denied;
  await connectToDatabase();
  const rows = await AdminUser.find({ revokedAt: null }).select("userId role").lean();
  const people = await peopleById(rows.map((r) => r.userId));
  return { ok: true, items: rows.flatMap((r) => { const p = people.get(r.userId.toString()); return p ? [{ ...p, role: r.role }] : []; }) };
}
