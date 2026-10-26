import { Types, type FilterQuery } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { NairaOperation, type INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { NairaReconciliation, type INairaReconciliation } from "@/models/beryva/naira/NairaReconciliation";
import { NairaWebhookEvent, type INairaWebhookEvent } from "@/models/beryva/naira/NairaWebhookEvent";
import { refreshOp } from "@/server/beryva/naira/transfer.service";
import { refreshSend } from "@/server/beryva/send/tracker";
import { reconcile } from "@/server/beryva/naira/reconcile.service";
import { replayWebhookEvent } from "@/server/beryva/naira/webhook.service";
import { accountsProvider } from "@/server/beryva/naira/providers";
import { audit, adminFail, need, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { requestApproval, type ApprovalView } from "@/server/admin/approvals.service";
import { isStuck, nairaOpRow, peopleById, sendRow, STUCK_MINUTES, type AdminNairaOpRow, type AdminSendRow } from "@/server/admin/views";

/**
 * Phase A-1: money operations in the console: naira operations and crypto
 * sends and swaps with filters, "check again" on anything stuck (asks the
 * provider or the network, the same path the trackers use), manual ledger
 * adjustments (four-eyes, approvals.service.ts), reconciliation runs and
 * the webhook events with replay. Nothing here edits a journal or a
 * movement's history.
 */

const PAGE = 50;

export interface NairaOpFilter {
  kind?: string;
  status?: string;
  stuck?: boolean;
  userId?: string;
  cursor?: string;
}

export async function listNairaOps(actor: AdminActor, f: NairaOpFilter): Promise<{ ok: true; items: AdminNairaOpRow[]; nextCursor: string | null } | AdminFailure> {
  const denied = await need(actor, "money.view", "view_naira_ops");
  if (denied) return denied;
  await connectToDatabase();
  const q: FilterQuery<INairaOperation> = { status: { $ne: "draft" } };
  if (f.kind && ["deposit", "transfer", "payout", "buy", "sell"].includes(f.kind)) q.kind = f.kind as INairaOperation["kind"];
  if (f.status && ["confirming", "processing", "completed", "failed", "cancelled"].includes(f.status)) q.status = f.status as INairaOperation["status"];
  if (f.stuck) {
    q.status = { $in: ["confirming", "processing"] };
    q.updatedAt = { $lt: new Date(Date.now() - STUCK_MINUTES * 60_000) };
  }
  if (f.userId) {
    if (!validId(f.userId)) return { ok: true, items: [], nextCursor: null };
    q.$or = [{ userId: new Types.ObjectId(f.userId) }, { counterpartyUserId: new Types.ObjectId(f.userId) }];
  }
  if (f.cursor && validId(f.cursor)) q._id = { $lt: new Types.ObjectId(f.cursor) };
  const rows = await NairaOperation.find(q).sort({ _id: -1 }).limit(PAGE + 1).lean();
  const page = rows.slice(0, PAGE);
  const people = await peopleById(page.flatMap((o) => [o.userId, o.counterpartyUserId]));
  return { ok: true, items: page.map((o) => nairaOpRow(o as never, people)), nextCursor: rows.length > PAGE ? page[page.length - 1]!._id.toString() : null };
}

export interface SendFilter {
  kind?: "transfer" | "swap" | "trade";
  status?: string;
  stuck?: boolean;
  userId?: string;
  cursor?: string;
}

export async function listSends(actor: AdminActor, f: SendFilter): Promise<{ ok: true; items: AdminSendRow[]; nextCursor: string | null } | AdminFailure> {
  const denied = await need(actor, "money.view", "view_sends");
  if (denied) return denied;
  await connectToDatabase();
  const q: FilterQuery<IBeryvaSend> = { status: { $nin: ["draft"] } };
  if (f.kind === "transfer") Object.assign(q, { $or: [{ kind: "transfer" }, { kind: { $exists: false } }], naira: null });
  if (f.kind === "swap") q.kind = { $in: ["swap", "approve"] };
  if (f.kind === "trade") q["naira.opId"] = { $exists: true };
  if (f.status && ["broadcasting", "pending", "confirmed", "failed", "cancelled"].includes(f.status)) q.status = f.status as IBeryvaSend["status"];
  if (f.stuck) {
    q.status = { $in: ["broadcasting", "pending"] };
    q.broadcastAt = { $lt: new Date(Date.now() - STUCK_MINUTES * 60_000) };
  }
  if (f.userId) {
    if (!validId(f.userId)) return { ok: true, items: [], nextCursor: null };
    q.userId = new Types.ObjectId(f.userId);
  }
  if (f.cursor && validId(f.cursor)) q._id = { $lt: new Types.ObjectId(f.cursor) };
  const rows = await BeryvaSend.find(q).sort({ _id: -1 }).limit(PAGE + 1).lean();
  const page = rows.slice(0, PAGE);
  const people = await peopleById(page.map((s) => s.userId));
  return { ok: true, items: page.map((s) => sendRow(s as never, people)), nextCursor: rows.length > PAGE ? page[page.length - 1]!._id.toString() : null };
}

/** Manual review of something stuck: ask its provider or network again now. */
export async function recheck(actor: AdminActor, input: { type: unknown; id: unknown; reason: unknown }): Promise<{ ok: true; status: string; changed: boolean } | AdminFailure> {
  const denied = await need(actor, "money.recheck", "recheck");
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(input.id)) return adminFail("not_found", "That doesn't exist.");
  await connectToDatabase();
  let before: string;
  let after: string;
  if (input.type === "naira_op") {
    const op = await NairaOperation.findById(input.id);
    if (!op) return adminFail("not_found", "That operation doesn't exist.");
    before = op.status;
    after = (await refreshOp(op, { force: true })).status;
  } else if (input.type === "send") {
    const send = await BeryvaSend.findById(input.id);
    if (!send) return adminFail("not_found", "That send doesn't exist.");
    before = send.status;
    after = (await refreshSend(send, { force: true })).status;
  } else return adminFail("bad_input", "Pick a naira operation or a send.");
  await audit(actor, { action: "recheck", targetType: input.type, targetId: input.id, reason, detail: `${before} to ${after}` });
  return { ok: true, status: after, changed: before !== after };
}

export async function requestAdjustment(
  actor: AdminActor,
  input: { userId: unknown; direction: unknown; amountKobo: unknown; reason: unknown }
): Promise<{ ok: true; approval: ApprovalView } | AdminFailure> {
  if (typeof input.userId !== "string") return adminFail("bad_input", "Pick a person.");
  if (input.direction !== "credit" && input.direction !== "debit") return adminFail("bad_input", "Pick add or take back.");
  return requestApproval(actor, { kind: "ledger_adjustment", userId: input.userId, direction: input.direction, amount: Number(input.amountKobo), reason: input.reason });
}

// ---------------------------------------------------------------------------
// Reconciliation

export interface ReconciliationView {
  id: string;
  trigger: string;
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  journals: number;
  debits: number;
  credits: number;
  problems: string[];
  provider: { name: string; accountsChecked: number; depositsCredited: number; payoutsChecked: number; payoutsSettled: number; ordersChecked: number; walletBalance: number | null };
}

function reconciliationView(r: INairaReconciliation): ReconciliationView {
  return {
    id: r._id.toString(),
    trigger: r.trigger,
    ok: r.ok,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt.toISOString(),
    journals: r.ledger.journals,
    debits: r.ledger.debits,
    credits: r.ledger.credits,
    problems: r.problems,
    provider: {
      name: r.provider.name,
      accountsChecked: r.provider.accountsChecked,
      depositsCredited: r.provider.depositsCredited,
      payoutsChecked: r.provider.payoutsChecked,
      payoutsSettled: r.provider.payoutsSettled,
      ordersChecked: r.provider.ordersChecked,
      walletBalance: r.provider.walletBalance ?? null,
    },
  };
}

export async function listReconciliations(actor: AdminActor): Promise<{ ok: true; items: ReconciliationView[] } | AdminFailure> {
  const denied = await need(actor, "money.reconcile", "view_reconciliations");
  if (denied) return denied;
  await connectToDatabase();
  const rows = await NairaReconciliation.find({}).sort({ startedAt: -1 }).limit(30).lean<INairaReconciliation[]>();
  return { ok: true, items: rows.map(reconciliationView) };
}

export async function runReconciliation(actor: AdminActor, input: { reason: unknown }): Promise<{ ok: true; run: ReconciliationView } | AdminFailure> {
  const denied = await need(actor, "money.reconcile", "run_reconciliation");
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  const run = await reconcile("admin");
  await audit(actor, { action: "run_reconciliation", targetType: "reconciliation", targetId: run._id, reason, detail: run.ok ? "passed" : `${run.problems.length} problems`, outcome: "ok" });
  return { ok: true, run: reconciliationView(run) };
}

// ---------------------------------------------------------------------------
// Webhooks

export interface WebhookView {
  id: string;
  provider: string;
  eventType: string;
  signatureValid: boolean;
  receivedAt: string;
  processedAt: string | null;
  result: string | null;
  error: string | null;
  deliveries: number;
  /** Can be replayed: verified, from the provider in use, and never finished. */
  replayable: boolean;
  /** The body as received, shortened. It never holds keys: the signature comes in a header that isn't stored. */
  body: string;
}

export async function listWebhooks(actor: AdminActor, filter: { show?: string }): Promise<{ ok: true; items: WebhookView[] } | AdminFailure> {
  const denied = await need(actor, "money.webhooks", "view_webhooks");
  if (denied) return denied;
  await connectToDatabase();
  const q: FilterQuery<INairaWebhookEvent> = {};
  if (filter.show === "failed") Object.assign(q, { signatureValid: true, processedAt: null });
  if (filter.show === "unverified") q.signatureValid = false;
  const rows = await NairaWebhookEvent.find(q).sort({ receivedAt: -1 }).limit(100).lean<INairaWebhookEvent[]>();
  const current = accountsProvider().info.name;
  return {
    ok: true,
    items: rows.map((r) => ({
      id: r._id.toString(),
      provider: r.provider,
      eventType: r.eventType,
      signatureValid: r.signatureValid,
      receivedAt: r.receivedAt.toISOString(),
      processedAt: r.processedAt?.toISOString() ?? null,
      result: r.result ?? null,
      error: r.error ?? null,
      deliveries: r.deliveries,
      replayable: r.signatureValid && !r.processedAt && r.provider === current,
      body: r.rawBody.slice(0, 4000),
    })),
  };
}

export async function replayWebhook(actor: AdminActor, eventId: string, input: { reason: unknown }): Promise<{ ok: true; result: string } | AdminFailure> {
  const denied = await need(actor, "money.webhooks", "replay_webhook", { type: "webhook", id: eventId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(eventId)) return adminFail("not_found", "That event doesn't exist.");
  const out = await replayWebhookEvent(accountsProvider(), new Types.ObjectId(eventId));
  if (out.result === "not_replayable") {
    await audit(actor, { action: "replay_webhook", targetType: "webhook", targetId: eventId, reason, outcome: "failed", detail: "not replayable" });
    return adminFail("conflict", "That event can't be replayed: it was already processed, its signature didn't verify, or it's from another provider.");
  }
  await audit(actor, { action: "replay_webhook", targetType: "webhook", targetId: eventId, reason, outcome: out.status === 200 ? "ok" : "failed", detail: out.result });
  return { ok: true, result: out.result };
}

export { isStuck };
