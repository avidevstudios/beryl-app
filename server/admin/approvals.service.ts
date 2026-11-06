import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { AdminApproval, type IAdminApproval } from "@/models/admin/AdminApproval";
import { KillSwitch, MoneyControl } from "@/models/beryva/MoneyControls";
import { LEDGER, postJournal } from "@/server/beryva/naira/ledger";
import { auditNaira } from "@/server/beryva/naira/common";
import { createSecurityNotification } from "@/server/services/notification.service";
import { audit, adminFail, need, oid, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import {
  APPROVAL_TTL_HOURS,
  can,
  FOUR_EYES_KINDS,
  FOUR_EYES_LABELS,
  FOUR_EYES_PERMISSION,
  KILL_SWITCHES,
  KILL_SWITCH_LABELS,
  MAX_ADJUSTMENT_KOBO,
  type FourEyesKind,
  type KillSwitchKey,
} from "@/lib/admin/config";
import { formatNaira } from "@/lib/beryva/naira/money";

/**
 * Phase A-1: the four-eyes rule. A high-risk action is stored as a request
 * with its exact payload and reason, and runs only when a second admin
 * (with the same permission, never the one who asked) approves it.
 *
 * - ledger_adjustment: a balanced journal on a person's naira balance,
 *   from or to the adjustment accounts. Old journals are never touched.
 * - unfreeze_money: lifts a freeze on a person's money.
 * - raise_limits: lifts a person's naira limits above their tier's, until a date.
 * - resume_switch: turns a paused money feature back on.
 *
 * Each step (asked, approved or turned down, run or failed) is in the
 * admin audit log, linked by the request's id.
 */

const SYSTEM_CONTEXT = { device: "BitKorra admin console" };

export interface ApprovalView {
  approvalId: string;
  kind: FourEyesKind;
  kindLabel: string;
  summary: string;
  reason: string;
  status: IAdminApproval["status"];
  targetType: "user" | "switch" | "dispute";
  targetId: string;
  requestedBy: { userId: string; name: string };
  requestedAt: string;
  expiresAt: string;
  decidedBy: { userId: string; name: string } | null;
  decidedAt: string | null;
  decisionReason: string | null;
  result: string | null;
  /** The viewer asked for it (so they can't approve it). */
  mine: boolean;
}

async function namesOf(ids: Types.ObjectId[]): Promise<Map<string, string>> {
  const rows = await User.find({ _id: { $in: ids } }).select("name username").lean();
  return new Map(rows.map((u) => [u._id.toString(), `${u.name} (@${u.username})`]));
}

export async function toApprovalViews(rows: IAdminApproval[], viewerId: string): Promise<ApprovalView[]> {
  const names = await namesOf(rows.flatMap((r) => [r.requestedBy, ...(r.decidedBy ? [r.decidedBy] : [])]));
  return rows.map((r) => ({
    approvalId: r._id.toString(),
    kind: r.kind,
    kindLabel: FOUR_EYES_LABELS[r.kind],
    summary: r.summary,
    reason: r.reason,
    status: r.status === "pending" && r.expiresAt <= new Date() ? "expired" : r.status,
    targetType: r.targetType,
    targetId: r.targetId,
    requestedBy: { userId: r.requestedBy.toString(), name: names.get(r.requestedBy.toString()) ?? "Admin" },
    requestedAt: r.requestedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    decidedBy: r.decidedBy ? { userId: r.decidedBy.toString(), name: names.get(r.decidedBy.toString()) ?? "Admin" } : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionReason: r.decisionReason ?? null,
    result: r.result ?? null,
    mine: r.requestedBy.toString() === viewerId,
  }));
}

// ---------------------------------------------------------------------------
// Asking

export type RequestInput =
  | { kind: "ledger_adjustment"; userId: string; direction: "credit" | "debit"; amount: number; reason: unknown }
  | { kind: "unfreeze_money"; userId: string; reason: unknown }
  | { kind: "raise_limits"; userId: string; perTransfer?: number | null; dailyOut?: number | null; tradePerOrder?: number | null; tradeDaily?: number | null; untilDays: number; reason: unknown }
  | { kind: "resume_switch"; key: KillSwitchKey; reason: unknown }
  /** Phase I-8: resolving a P2P dispute above FOUR_EYES_RESOLVE_KOBO. */
  | { kind: "resolve_p2p"; disputeId: string; toBuyer: boolean; reason: unknown };

const positiveKobo = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

async function userLabel(userId: Types.ObjectId): Promise<string | null> {
  const u = await User.findById(userId).select("username").lean();
  return u ? `@${u.username}` : null;
}

/** Checks a request and works out what will run, without running it. */
async function plan(input: RequestInput): Promise<{ targetType: "user" | "switch" | "dispute"; targetId: string; payload: Record<string, unknown>; summary: string } | AdminFailure> {
  if (input.kind === "resolve_p2p") {
    if (!validId(input.disputeId)) return adminFail("bad_input", "Pick a case.");
    const { Dispute } = await import("@/models/admin/Dispute");
    const { orderOfCase } = await import("@/server/beryva/p2p/arbiter");
    const d = await Dispute.findById(input.disputeId).select("ref orderRef state").lean();
    const order = d ? await orderOfCase(d.orderRef) : null;
    if (!d || !order) return adminFail("not_found", "That case isn't about a P2P order.");
    if (order.status !== "disputed") return adminFail("conflict", "That order isn't in dispute on chain.");
    return { targetType: "dispute", targetId: input.disputeId, payload: { disputeId: input.disputeId, toBuyer: Boolean(input.toBuyer) }, summary: `Resolve ${d.ref} (order ${order.ref}) for the ${input.toBuyer ? "buyer" : "seller"}` };
  }
  if (input.kind === "resume_switch") {
    if (!KILL_SWITCHES.includes(input.key)) return adminFail("bad_input", "That switch doesn't exist.");
    const row = await KillSwitch.findOne({ key: input.key }).lean();
    if (!row?.paused) return adminFail("conflict", "That feature isn't paused.");
    return { targetType: "switch", targetId: input.key, payload: { key: input.key }, summary: `Turn back on: ${KILL_SWITCH_LABELS[input.key]}` };
  }
  if (!validId(input.userId)) return adminFail("bad_input", "Pick a person.");
  const userId = new Types.ObjectId(input.userId);
  const who = await userLabel(userId);
  if (!who) return adminFail("not_found", "That person doesn't exist.");
  if (input.kind === "unfreeze_money") {
    const control = await MoneyControl.findOne({ userId }).lean();
    if (!control?.frozenAt) return adminFail("conflict", "Their money isn't frozen.");
    return { targetType: "user", targetId: input.userId, payload: { userId: input.userId }, summary: `Unfreeze money for ${who}` };
  }
  if (input.kind === "ledger_adjustment") {
    if (input.direction !== "credit" && input.direction !== "debit") return adminFail("bad_input", "Pick add or take back.");
    if (!positiveKobo(input.amount) || input.amount > MAX_ADJUSTMENT_KOBO) return adminFail("bad_input", `The amount must be between ₦0.01 and ${formatNaira(MAX_ADJUSTMENT_KOBO)}.`);
    return {
      targetType: "user",
      targetId: input.userId,
      payload: { userId: input.userId, direction: input.direction, amount: input.amount },
      summary: `${input.direction === "credit" ? "Add" : "Take back"} ${formatNaira(input.amount)} ${input.direction === "credit" ? "to" : "from"} ${who}'s naira balance`,
    };
  }
  // raise_limits
  const fields = ["perTransfer", "dailyOut", "tradePerOrder", "tradeDaily"] as const;
  const limits: Record<string, number> = {};
  for (const f of fields) {
    const v = input[f];
    if (v === undefined || v === null) continue;
    if (!positiveKobo(v)) return adminFail("bad_input", "Limits must be positive amounts.");
    limits[f] = v;
  }
  if (Object.keys(limits).length === 0) return adminFail("bad_input", "Set at least one limit.");
  if (!Number.isInteger(input.untilDays) || input.untilDays < 1 || input.untilDays > 365) return adminFail("bad_input", "Pick how long the raise lasts (1 to 365 days).");
  const parts = [
    limits.perTransfer ? `${formatNaira(limits.perTransfer)} a transfer` : null,
    limits.dailyOut ? `${formatNaira(limits.dailyOut)} a day out` : null,
    limits.tradePerOrder ? `${formatNaira(limits.tradePerOrder)} a trade` : null,
    limits.tradeDaily ? `${formatNaira(limits.tradeDaily)} of trades a day` : null,
  ].filter(Boolean);
  return { targetType: "user", targetId: input.userId, payload: { userId: input.userId, limits, untilDays: input.untilDays }, summary: `Raise ${who}'s limits to ${parts.join(", ")} for ${input.untilDays} days` };
}

export async function requestApproval(actor: AdminActor, input: RequestInput): Promise<{ ok: true; approval: ApprovalView } | AdminFailure> {
  await connectToDatabase();
  if (!FOUR_EYES_KINDS.includes(input.kind)) return adminFail("bad_input", "That isn't something that can be asked for.");
  const denied = await need(actor, FOUR_EYES_PERMISSION[input.kind], `request_${input.kind}`);
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  const planned = await plan(input);
  if ("ok" in planned) return planned;
  const open = await AdminApproval.exists({ kind: input.kind, targetType: planned.targetType, targetId: planned.targetId, status: "pending", expiresAt: { $gt: new Date() } });
  if (open) return adminFail("conflict", "There's already a request like this waiting. Approve or cancel that one first.");
  const now = new Date();
  const row = await AdminApproval.create({
    kind: input.kind,
    ...planned,
    reason,
    requestedBy: oid(actor.userId),
    requestedAt: now,
    expiresAt: new Date(now.getTime() + APPROVAL_TTL_HOURS * 3600_000),
    status: "pending",
  });
  await audit(actor, { action: `request_${input.kind}`, targetType: planned.targetType, targetId: planned.targetId, reason, detail: planned.summary, outcome: "requested", approvalId: row._id });
  const [view] = await toApprovalViews([row], actor.userId);
  return { ok: true, approval: view! };
}

// ---------------------------------------------------------------------------
// Deciding

export async function listApprovals(actor: AdminActor, filter: { status?: "pending" | "decided" } = {}): Promise<ApprovalView[]> {
  await connectToDatabase();
  // Only the kinds this role can act on.
  const kinds = FOUR_EYES_KINDS.filter((k) => can(actor.role, FOUR_EYES_PERMISSION[k]));
  const query: Record<string, unknown> = { kind: { $in: kinds } };
  if (filter.status === "pending") Object.assign(query, { status: "pending", expiresAt: { $gt: new Date() } });
  if (filter.status === "decided") query.status = { $ne: "pending" };
  const rows = await AdminApproval.find(query).sort({ requestedAt: -1 }).limit(200);
  return toApprovalViews(rows, actor.userId);
}

export async function decideApproval(actor: AdminActor, approvalId: string, input: { approve: boolean; reason: unknown }): Promise<{ ok: true; approval: ApprovalView } | AdminFailure> {
  await connectToDatabase();
  if (!validId(approvalId)) return adminFail("not_found", "That request doesn't exist.");
  const row = await AdminApproval.findById(approvalId);
  if (!row) return adminFail("not_found", "That request doesn't exist.");
  const denied = await need(actor, FOUR_EYES_PERMISSION[row.kind], `decide_${row.kind}`, { type: row.targetType, id: row.targetId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  // The four-eyes rule itself: whoever asked can never approve (or turn down) their own request.
  if (row.requestedBy.toString() === actor.userId) {
    await audit(actor, { action: `decide_${row.kind}`, targetType: row.targetType, targetId: row.targetId, reason, outcome: "denied", detail: "own request", approvalId: row._id });
    return adminFail("own_request", "You asked for this, so another admin has to decide on it.");
  }
  if (row.status !== "pending") return adminFail("conflict", "This request was already decided.");
  const now = new Date();
  if (row.expiresAt <= now) {
    await AdminApproval.updateOne({ _id: row._id, status: "pending" }, { $set: { status: "expired" } });
    return adminFail("expired", "This request expired. Ask again if it's still needed.");
  }
  // Claim it: of two admins deciding at once, one wins.
  const claimed = await AdminApproval.findOneAndUpdate(
    { _id: row._id, status: "pending", requestedBy: { $ne: oid(actor.userId) } },
    { $set: { status: input.approve ? "approved" : "rejected", decidedBy: oid(actor.userId), decidedAt: now, decisionReason: reason } },
    { new: true }
  );
  if (!claimed) return adminFail("conflict", "This request was already decided.");
  await audit(actor, { action: input.approve ? `approve_${row.kind}` : `reject_${row.kind}`, targetType: row.targetType, targetId: row.targetId, reason, detail: row.summary, approvalId: row._id });
  if (input.approve) {
    const outcome = await execute(claimed);
    await AdminApproval.updateOne({ _id: claimed._id }, { $set: outcome.ok ? { result: outcome.result } : { status: "failed", result: outcome.result } });
    await audit(actor, { action: `run_${row.kind}`, targetType: row.targetType, targetId: row.targetId, detail: outcome.result, outcome: outcome.ok ? "ok" : "failed", approvalId: row._id });
  }
  const fresh = await AdminApproval.findById(row._id);
  const [view] = await toApprovalViews([fresh!], actor.userId);
  return { ok: true, approval: view! };
}

export async function cancelApproval(actor: AdminActor, approvalId: string): Promise<{ ok: true } | AdminFailure> {
  await connectToDatabase();
  if (!validId(approvalId)) return adminFail("not_found", "That request doesn't exist.");
  const res = await AdminApproval.findOneAndUpdate({ _id: oid(approvalId), requestedBy: oid(actor.userId), status: "pending" }, { $set: { status: "cancelled", decidedAt: new Date() } });
  if (!res) return adminFail("not_found", "Only the admin who asked can cancel a waiting request.");
  await audit(actor, { action: `cancel_${res.kind}`, targetType: res.targetType, targetId: res.targetId, approvalId: res._id });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Running an approved request

async function execute(row: IAdminApproval): Promise<{ ok: boolean; result: string }> {
  try {
    const p = row.payload as Record<string, unknown>;
    if (row.kind === "resolve_p2p") {
      const { resolveCaseOnChain } = await import("@/server/admin/disputes.service");
      const r = await resolveCaseOnChain(String(p.disputeId), Boolean(p.toBuyer), row.decidedBy!.toString(), `four-eyes ${row._id}: ${row.reason}`);
      return r.ok ? { ok: true, result: `Resolved on chain: ${r.hash}` } : { ok: false, result: r.message };
    }
    if (row.kind === "resume_switch") {
      const res = await KillSwitch.updateOne({ key: p.key, paused: true }, { $set: { paused: false, changedBy: row.decidedBy, changedAt: new Date() } });
      return res.modifiedCount === 1 ? { ok: true, result: "Turned back on." } : { ok: false, result: "It was already on." };
    }
    const userId = new Types.ObjectId(String(p.userId));
    if (row.kind === "unfreeze_money") {
      const res = await MoneyControl.updateOne({ userId, frozenAt: { $ne: null } }, { $set: { frozenAt: null, frozenBy: null, frozenReason: null } });
      if (res.modifiedCount !== 1) return { ok: false, result: "Their money wasn't frozen any more." };
      await auditNaira({ userId, action: "money_unfrozen", context: SYSTEM_CONTEXT, detail: `four-eyes ${row._id}` });
      await createSecurityNotification({ userId, type: "beryl_notice", detail: "money_unfrozen" });
      return { ok: true, result: "Unfrozen." };
    }
    if (row.kind === "raise_limits") {
      const limits = p.limits as Record<string, number>;
      const until = new Date(Date.now() + Number(p.untilDays) * 86400_000);
      await MoneyControl.updateOne({ userId }, { $set: { limits: { perTransfer: limits.perTransfer ?? null, dailyOut: limits.dailyOut ?? null, tradePerOrder: limits.tradePerOrder ?? null, tradeDaily: limits.tradeDaily ?? null, until } } }, { upsert: true });
      await auditNaira({ userId, action: "naira_limits_raised", context: SYSTEM_CONTEXT, detail: `four-eyes ${row._id}, until ${until.toISOString().slice(0, 10)}` });
      await createSecurityNotification({ userId, type: "beryl_notice", detail: "limits_raised" });
      return { ok: true, result: `Raised until ${until.toISOString().slice(0, 10)}.` };
    }
    // ledger_adjustment: always one balanced line, from or to the adjustment accounts.
    const amount = Number(p.amount);
    const user = LEDGER.user(userId);
    const line = p.direction === "credit" ? { debit: LEDGER.adjustmentsIn, credit: user, amount } : { debit: user, credit: LEDGER.adjustmentsOut, amount };
    const posted = await postJournal({ idempotencyKey: `adjustment:${row._id}`, kind: "adjustment", lines: [line], memo: `four-eyes ${row._id}: ${row.reason}`.slice(0, 200) });
    if (!posted.ok) return { ok: false, result: posted.reason === "insufficient" ? "Their balance is lower than the amount to take back. Nothing moved." : `The ledger refused it (${posted.reason}). Nothing moved.` };
    await auditNaira({ userId, action: "naira_adjustment", context: SYSTEM_CONTEXT, amount, detail: `${p.direction} four-eyes ${row._id}` });
    return { ok: true, result: `Posted journal ${posted.journal._id}.` };
  } catch (err) {
    return { ok: false, result: `It failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}` };
  }
}
