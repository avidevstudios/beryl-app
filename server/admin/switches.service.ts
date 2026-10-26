import { connectToDatabase } from "@/lib/mongodb";
import { KillSwitch } from "@/models/beryva/MoneyControls";
import { AdminApproval } from "@/models/admin/AdminApproval";
import { audit, adminFail, need, oid, reasonOf, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { requestApproval, type ApprovalView } from "@/server/admin/approvals.service";
import { peopleById, type PersonRef } from "@/server/admin/views";
import { KILL_SWITCHES, KILL_SWITCH_DEFAULT_MESSAGES, KILL_SWITCH_LABELS, type KillSwitchKey } from "@/lib/admin/config";

/**
 * Phase A-1: kill switches. Pausing takes effect on the very next request
 * (the money services read the switches every time, server/beryva/controls.ts).
 * Turning one back on is a four-eyes request.
 */
export interface SwitchView {
  key: KillSwitchKey;
  label: string;
  paused: boolean;
  message: string;
  changedBy: PersonRef | null;
  changedAt: string | null;
  /** A "turn back on" request is waiting for a second admin. */
  resumeRequested: boolean;
}

export async function listSwitches(actor: AdminActor): Promise<{ ok: true; items: SwitchView[] } | AdminFailure> {
  const denied = await need(actor, "switches.pause", "view_switches");
  if (denied) return denied;
  await connectToDatabase();
  const [rows, pending] = await Promise.all([
    KillSwitch.find({}).lean(),
    AdminApproval.find({ kind: "resume_switch", status: "pending", expiresAt: { $gt: new Date() } }).select("targetId").lean(),
  ]);
  const people = await peopleById(rows.map((r) => r.changedBy));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const waiting = new Set(pending.map((p) => p.targetId));
  return {
    ok: true,
    items: KILL_SWITCHES.map((key) => {
      const r = byKey.get(key);
      return {
        key,
        label: KILL_SWITCH_LABELS[key],
        paused: Boolean(r?.paused),
        message: r?.message || KILL_SWITCH_DEFAULT_MESSAGES[key],
        changedBy: r?.changedBy ? (people.get(r.changedBy.toString()) ?? null) : null,
        changedAt: r?.changedAt.toISOString() ?? null,
        resumeRequested: waiting.has(key),
      };
    }),
  };
}

export async function pauseSwitch(actor: AdminActor, key: string, input: { message?: unknown; reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "switches.pause", "pause_switch", { type: "switch", id: key });
  if (denied) return denied;
  if (!KILL_SWITCHES.includes(key as KillSwitchKey)) return adminFail("not_found", "That switch doesn't exist.");
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  const custom = typeof input.message === "string" ? input.message.trim() : "";
  if (custom.length > 200) return adminFail("bad_input", "Keep the message for people under 200 characters.");
  if (custom.includes(String.fromCharCode(0x2014))) return adminFail("bad_input", "Use a comma or a full stop instead of a long dash.");
  await connectToDatabase();
  const k = key as KillSwitchKey;
  const res = await KillSwitch.updateOne(
    { key: k, paused: { $ne: true } },
    { $set: { paused: true, message: custom || KILL_SWITCH_DEFAULT_MESSAGES[k], changedBy: oid(actor.userId), changedAt: new Date() } },
    { upsert: true }
  ).catch((err: { code?: number }) => {
    if (err.code === 11000) return { modifiedCount: 0, upsertedCount: 0 };
    throw err;
  });
  if (res.modifiedCount === 0 && res.upsertedCount === 0) return adminFail("conflict", "That feature is already paused.");
  await audit(actor, { action: "pause_switch", targetType: "switch", targetId: k, reason, detail: custom ? `message: ${custom}` : "default message" });
  return { ok: true };
}

export async function requestResume(actor: AdminActor, key: string, input: { reason: unknown }): Promise<{ ok: true; approval: ApprovalView } | AdminFailure> {
  if (!KILL_SWITCHES.includes(key as KillSwitchKey)) return adminFail("not_found", "That switch doesn't exist.");
  return requestApproval(actor, { kind: "resume_switch", key: key as KillSwitchKey, reason: input.reason });
}
