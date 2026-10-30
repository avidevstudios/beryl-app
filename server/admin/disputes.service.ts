import { createHash, randomInt } from "node:crypto";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { AdminUser } from "@/models/admin/AdminUser";
import { Dispute, DisputeEvidence, type IDispute } from "@/models/admin/Dispute";
import { audit, adminFail, need, oid, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, type PersonRef } from "@/server/admin/views";
import { DISPUTE_CLOSED, DISPUTE_STATES, EVIDENCE, type DisputeState } from "@/lib/admin/config";
import { FOUR_EYES_RESOLVE_KOBO } from "@/lib/beryva/p2p/config";

/**
 * Phase A-1: the disputes framework for I-8 (P2P). Cases with states,
 * the two sides, evidence, internal notes and a timeline. There's no P2P
 * logic yet: I-8 opens cases from orders and makes "resolved for buyer"
 * and "resolved for seller" release or return the escrow. Until then a
 * resolution only records the decision.
 *
 * Resolving needs disputes.resolve (owner, compliance); everything else
 * disputes.manage. A closed case can't change.
 */

/** Which states a case can move to from each state. */
export const DISPUTE_MOVES: Record<DisputeState, readonly DisputeState[]> = {
  open: ["waiting_buyer", "waiting_seller", "under_review", "cancelled"],
  waiting_buyer: ["waiting_seller", "under_review", "cancelled"],
  waiting_seller: ["waiting_buyer", "under_review", "cancelled"],
  under_review: ["waiting_buyer", "waiting_seller", "resolved_buyer", "resolved_seller", "cancelled"],
  resolved_buyer: [],
  resolved_seller: [],
  cancelled: [],
};

export interface DisputeRow {
  disputeId: string;
  ref: string;
  subject: string;
  state: DisputeState;
  buyer: PersonRef | null;
  seller: PersonRef | null;
  amount: string | null;
  assignedTo: PersonRef | null;
  createdAt: string;
  updatedAt: string;
}

export interface DisputeView extends DisputeRow {
  orderRef: string | null;
  moves: DisputeState[];
  timeline: { at: string; by: PersonRef | null; kind: string; state: DisputeState | null; text: string | null; evidenceId: string | null }[];
  evidence: { evidenceId: string; fileName: string; contentType: string; size: number; sha256: string; source: string; uploadedBy: PersonRef | null; createdAt: string }[];
}

async function rows(list: IDispute[]): Promise<{ people: Map<string, PersonRef>; rows: DisputeRow[] }> {
  const people = await peopleById(list.flatMap((d) => [d.buyerId, d.sellerId, d.assignedTo, ...d.timeline.map((t) => t.by)]));
  return {
    people,
    rows: list.map((d) => ({
      disputeId: d._id.toString(),
      ref: d.ref,
      subject: d.subject,
      state: d.state,
      buyer: people.get(d.buyerId.toString()) ?? null,
      seller: people.get(d.sellerId.toString()) ?? null,
      amount: d.amount ? `${d.amount}${d.asset ? ` ${d.asset}` : ""}` : null,
      assignedTo: d.assignedTo ? (people.get(d.assignedTo.toString()) ?? null) : null,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    })),
  };
}

export async function listDisputes(actor: AdminActor, filter: { state?: string; mine?: boolean }): Promise<{ ok: true; items: DisputeRow[] } | AdminFailure> {
  const denied = await need(actor, "disputes.view", "view_disputes");
  if (denied) return denied;
  await connectToDatabase();
  const q: Record<string, unknown> = {};
  if (filter.state === "open") q.state = { $nin: DISPUTE_CLOSED };
  else if (filter.state === "closed") q.state = { $in: DISPUTE_CLOSED };
  else if (filter.state && (DISPUTE_STATES as readonly string[]).includes(filter.state)) q.state = filter.state;
  if (filter.mine) q.assignedTo = oid(actor.userId);
  const list = await Dispute.find(q).sort({ updatedAt: -1 }).limit(200).lean<IDispute[]>();
  return { ok: true, items: (await rows(list)).rows };
}

export async function getDispute(actor: AdminActor, disputeId: string): Promise<{ ok: true; dispute: DisputeView } | AdminFailure> {
  const denied = await need(actor, "disputes.view", "view_dispute", { type: "dispute", id: disputeId });
  if (denied) return denied;
  if (!validId(disputeId)) return adminFail("not_found", "That case doesn't exist.");
  await connectToDatabase();
  const d = await Dispute.findById(disputeId).lean<IDispute>();
  if (!d) return adminFail("not_found", "That case doesn't exist.");
  const evidence = await DisputeEvidence.find({ disputeId: d._id }).select("-data").sort({ createdAt: 1 }).lean();
  const { people, rows: [row] } = await rows([d]);
  const uploaders = await peopleById(evidence.map((e) => e.uploadedBy));
  return {
    ok: true,
    dispute: {
      ...row!,
      orderRef: d.orderRef ?? null,
      moves: [...DISPUTE_MOVES[d.state]],
      timeline: d.timeline.map((t) => ({ at: t.at.toISOString(), by: people.get(t.by.toString()) ?? null, kind: t.kind, state: t.state ?? null, text: t.text ?? null, evidenceId: t.evidenceId?.toString() ?? null })),
      evidence: evidence.map((e) => ({
        evidenceId: e._id.toString(),
        fileName: e.fileName,
        contentType: e.contentType,
        size: e.size,
        sha256: e.sha256,
        source: e.source,
        uploadedBy: uploaders.get(e.uploadedBy.toString()) ?? null,
        createdAt: e.createdAt.toISOString(),
      })),
    },
  };
}

async function userByHandle(handle: unknown): Promise<Types.ObjectId | null> {
  if (typeof handle !== "string") return null;
  const username = handle.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9._]{3,24}$/.test(username)) return null;
  return (await User.findOne({ username }).select("_id").lean())?._id ?? null;
}

export async function openDispute(
  actor: AdminActor,
  input: { subject: unknown; buyer: unknown; seller: unknown; amount?: unknown; asset?: unknown; orderRef?: unknown; reason: unknown }
): Promise<{ ok: true; disputeId: string } | AdminFailure> {
  const denied = await need(actor, "disputes.manage", "open_dispute");
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  if (subject.length < 5 || subject.length > 140) return adminFail("bad_input", "Write a subject of 5 to 140 characters.");
  await connectToDatabase();
  const [buyerId, sellerId] = await Promise.all([userByHandle(input.buyer), userByHandle(input.seller)]);
  if (!buyerId) return adminFail("bad_input", "No one has that buyer username.");
  if (!sellerId) return adminFail("bad_input", "No one has that seller username.");
  if (buyerId.equals(sellerId)) return adminFail("bad_input", "The buyer and the seller must be different people.");
  const amount = typeof input.amount === "string" && input.amount.trim() ? input.amount.trim() : null;
  if (amount && !/^\d{1,15}(\.\d{1,8})?$/.test(amount)) return adminFail("bad_input", "Write the amount as a number, like 25000 or 0.015.");
  const asset = typeof input.asset === "string" && input.asset.trim() ? input.asset.trim().toUpperCase() : null;
  if (asset && !/^[A-Z]{2,6}$/.test(asset)) return adminFail("bad_input", "Write the asset like NGN, USDC or BTC.");
  const orderRef = typeof input.orderRef === "string" && input.orderRef.trim() ? input.orderRef.trim().slice(0, 80) : null;
  const now = new Date();
  const d = await Dispute.create({
    ref: `D-${randomInt(100000, 999999)}`,
    subject,
    state: "open",
    buyerId,
    sellerId,
    amount,
    asset,
    orderRef,
    openedBy: oid(actor.userId),
    timeline: [{ at: now, by: oid(actor.userId), kind: "opened", state: "open", text: reason }],
  });
  await audit(actor, { action: "open_dispute", targetType: "dispute", targetId: d._id, reason, detail: d.ref });
  return { ok: true, disputeId: d._id.toString() };
}

/** Moves a case to another state. A closed case can't move; resolving needs disputes.resolve. */
export async function moveDispute(actor: AdminActor, disputeId: string, input: { state: unknown; reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const to = input.state as DisputeState;
  if (!(DISPUTE_STATES as readonly string[]).includes(to)) return adminFail("bad_input", "That isn't a case state.");
  const resolving = to === "resolved_buyer" || to === "resolved_seller";
  const denied = await need(actor, resolving ? "disputes.resolve" : "disputes.manage", "move_dispute", { type: "dispute", id: disputeId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(disputeId)) return adminFail("not_found", "That case doesn't exist.");
  await connectToDatabase();
  const d = await Dispute.findById(disputeId).select("state ref buyerId sellerId orderRef").lean();
  if (!d) return adminFail("not_found", "That case doesn't exist.");
  if (d.buyerId.toString() === actor.userId || d.sellerId.toString() === actor.userId) return adminFail("forbidden", "You're one of the two sides of this case, so another admin has to handle it.");
  if (!DISPUTE_MOVES[d.state].includes(to)) return adminFail("conflict", "A case can't move to that state from where it is now.");
  // Phase I-8: a P2P case is resolved on chain by the arbiter key; large ones need a second admin (four-eyes).
  if (resolving) {
    const { orderOfCase } = await import("@/server/beryva/p2p/arbiter");
    const order = await orderOfCase(d.orderRef);
    if (order) {
      if (order.naira > FOUR_EYES_RESOLVE_KOBO) return adminFail("four_eyes", "This order is large: ask for a second admin's approval (Request four-eyes resolution).");
      const r = await resolveCaseOnChain(disputeId, to === "resolved_buyer", actor.userId, reason);
      if (!r.ok) return adminFail("failed", r.message);
      await audit(actor, { action: "move_dispute", targetType: "dispute", targetId: disputeId, reason, detail: `${d.ref}: resolved on chain for the ${to === "resolved_buyer" ? "buyer" : "seller"}, ${r.hash}` });
      return { ok: true };
    }
  }
  const closing = DISPUTE_CLOSED.includes(to);
  // Atomic on the state it was read in: two admins moving it at once can't both win.
  const res = await Dispute.updateOne(
    { _id: d._id, state: d.state },
    { $set: { state: to, ...(closing ? { closedAt: new Date() } : {}) }, $push: { timeline: { at: new Date(), by: oid(actor.userId), kind: "state", state: to, text: reason } } }
  );
  if (res.modifiedCount === 0) return adminFail("conflict", "Someone else changed this case. Reload it.");
  await audit(actor, { action: "move_dispute", targetType: "dispute", targetId: disputeId, reason, detail: `${d.ref}: ${d.state} to ${to}` });
  return { ok: true };
}

/**
 * Phase I-8: the arbiter key settles a P2P case's escrow on chain, then the
 * case closes with the decision (the escrow's own event also closes it).
 * Used directly for normal orders and by four-eyes for large ones.
 */
export async function resolveCaseOnChain(disputeId: string, toBuyer: boolean, adminUserId: string, reason: string): Promise<{ ok: true; hash: string } | { ok: false; message: string }> {
  await connectToDatabase();
  const d = await Dispute.findById(disputeId);
  const { orderOfCase, arbiterResolve } = await import("@/server/beryva/p2p/arbiter");
  const order = d ? await orderOfCase(d.orderRef) : null;
  if (!d || !order) return { ok: false, message: "That case isn't about a P2P order." };
  const r = await arbiterResolve(order, toBuyer, { adminUserId, disputeRef: d.ref });
  if (!r.ok) return { ok: false, message: r.message };
  const state: DisputeState = toBuyer ? "resolved_buyer" : "resolved_seller";
  await Dispute.updateOne(
    { _id: d._id },
    { $set: { state, closedAt: d.closedAt ?? new Date() }, $push: { timeline: { at: new Date(), by: oid(adminUserId), kind: "state", state, text: `${reason} (on chain: ${r.hash})`.slice(0, 2000) } } }
  );
  return { ok: true, hash: r.hash };
}

/**
 * Phase I-8: the P2P order behind a case, for the admin deciding it: the
 * order, its chat (system messages included), its transactions and the
 * escrow as it stands on chain now. Every read is in the admin audit log.
 */
export interface CaseOrderView {
  ref: string;
  status: string;
  chain: "solana" | "sepolia";
  asset: string;
  amountText: string;
  nairaText: string;
  method: string;
  bank: { bankName: string; accountNumber: string; accountName: string } | null;
  buyerAddress: string;
  sellerAddress: string;
  deadline: string | null;
  nairaPaid: boolean;
  fourEyes: boolean;
  onChain: { state: string; amount: string; feeBps: number; deadline: string | null } | null;
  txs: { step: string; hash: string; url: string; at: string }[];
  chat: { id: string; from: "buyer" | "seller" | "system"; text: string; at: string }[];
}

export async function caseOrder(actor: AdminActor, disputeId: string): Promise<{ ok: true; order: CaseOrderView | null } | AdminFailure> {
  const denied = await need(actor, "disputes.view", "view_case_order", { type: "dispute", id: disputeId });
  if (denied) return denied;
  if (!validId(disputeId)) return adminFail("not_found", "That case doesn't exist.");
  await connectToDatabase();
  const d = await Dispute.findById(disputeId).select("ref orderRef").lean();
  if (!d) return adminFail("not_found", "That case doesn't exist.");
  const { orderOfCase } = await import("@/server/beryva/p2p/arbiter");
  const o = await orderOfCase(d.orderRef);
  if (!o) return { ok: true, order: null };
  const [{ P2pMessage }, { p2pChain }, { decodeEscrowAccount }, { EVM_STATES }, { txExplorerUrl }, { formatUnitsDown }, { nairaText }] = await Promise.all([
    import("@/models/beryva/p2p/P2pOrder"),
    import("@/server/beryva/p2p/chain"),
    import("@/lib/beryva/p2p/solana"),
    import("@/lib/beryva/p2p/evm"),
    import("@/lib/beryva/creator/config"),
    import("@/lib/beryva/creator/amounts"),
    import("@/server/beryva/p2p/common"),
  ]);
  let onChain: CaseOrderView["onChain"] = null;
  try {
    if (o.chain === "solana") {
      const raw = await p2pChain().sol.account(o.escrowKey);
      const e = raw ? decodeEscrowAccount(raw) : null;
      onChain = e ? { state: e.state, amount: e.amount.toString(), feeBps: e.feeBps, deadline: new Date(e.deadline * 1000).toISOString() } : { state: "closed (settled or never funded)", amount: "0", feeBps: 0, deadline: null };
    } else {
      const e = await p2pChain().evm.escrow(o.escrowKey as `0x${string}`);
      onChain = { state: EVM_STATES[e.state] ?? String(e.state), amount: e.amount.toString(), feeBps: e.feeBps, deadline: e.deadline ? new Date(e.deadline * 1000).toISOString() : null };
    }
  } catch {
    onChain = null;
  }
  const messages = await P2pMessage.find({ orderId: o._id }).sort({ createdAt: 1 }).limit(500).lean();
  await audit(actor, { action: "view_case_order", targetType: "dispute", targetId: disputeId, detail: `${d.ref}: order ${o.ref}, chat and escrow read` });
  return {
    ok: true,
    order: {
      ref: o.ref,
      status: o.status,
      chain: o.chain,
      asset: o.asset,
      amountText: `${formatUnitsDown(BigInt(o.amount), o.asset)} ${o.asset}`,
      nairaText: nairaText(o.naira),
      method: o.method,
      bank: o.bank ?? null,
      buyerAddress: o.buyer.address,
      sellerAddress: o.seller.address,
      deadline: o.deadline ? new Date(o.deadline * 1000).toISOString() : null,
      nairaPaid: Boolean(o.nairaPaidAt),
      fourEyes: o.naira > FOUR_EYES_RESOLVE_KOBO,
      onChain,
      txs: o.txs.map((t) => ({ step: t.step, hash: t.hash, url: txExplorerUrl(o.chain, t.hash), at: t.at.toISOString() })),
      chat: messages.map((m) => ({ id: m._id.toString(), from: !m.senderId ? "system" : m.senderId.equals(o.buyerId) ? "buyer" : "seller", text: m.text, at: m.createdAt.toISOString() })),
    },
  };
}

export async function noteDispute(actor: AdminActor, disputeId: string, input: { text: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "disputes.manage", "note_dispute", { type: "dispute", id: disputeId });
  if (denied) return denied;
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (text.length < 2 || text.length > 2000) return adminFail("bad_input", "Write a note of up to 2000 characters.");
  if (!validId(disputeId)) return adminFail("not_found", "That case doesn't exist.");
  await connectToDatabase();
  const res = await Dispute.updateOne({ _id: disputeId, state: { $nin: DISPUTE_CLOSED } }, { $push: { timeline: { at: new Date(), by: oid(actor.userId), kind: "note", text } } });
  if (res.matchedCount === 0) return adminFail("conflict", "That case is closed or doesn't exist.");
  await audit(actor, { action: "note_dispute", targetType: "dispute", targetId: disputeId });
  return { ok: true };
}

export async function assignDispute(actor: AdminActor, disputeId: string, input: { adminUserId: unknown; reason: unknown }): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "disputes.manage", "assign_dispute", { type: "dispute", id: disputeId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(disputeId) || !validId(input.adminUserId)) return adminFail("not_found", "That case or admin doesn't exist.");
  await connectToDatabase();
  const admin = await AdminUser.findOne({ userId: input.adminUserId, revokedAt: null }).select("role").lean();
  if (!admin || !["owner", "compliance", "support"].includes(admin.role)) return adminFail("bad_input", "Cases go to an owner, compliance or support admin.");
  const res = await Dispute.updateOne(
    { _id: disputeId, state: { $nin: DISPUTE_CLOSED } },
    { $set: { assignedTo: oid(input.adminUserId) }, $push: { timeline: { at: new Date(), by: oid(actor.userId), kind: "assigned", text: reason } } }
  );
  if (res.matchedCount === 0) return adminFail("conflict", "That case is closed or doesn't exist.");
  await audit(actor, { action: "assign_dispute", targetType: "dispute", targetId: disputeId, reason, detail: `to ${input.adminUserId}` });
  return { ok: true };
}

/** Magic bytes of the allowed types: the file must be what it says it is. */
/** Phase I-8: also used for P2P payment proof. */
export function sniff(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  return null;
}

export async function addEvidence(
  actor: AdminActor,
  disputeId: string,
  input: { fileName: string; bytes: Buffer; source: unknown }
): Promise<{ ok: true; evidenceId: string } | AdminFailure> {
  const denied = await need(actor, "disputes.manage", "add_evidence", { type: "dispute", id: disputeId });
  if (denied) return denied;
  if (input.source !== "buyer" && input.source !== "seller" && input.source !== "beryl") return adminFail("bad_input", "Say who the evidence came from.");
  if (input.bytes.length === 0 || input.bytes.length > EVIDENCE.maxBytes) return adminFail("bad_input", "Attach a file of up to 2 MB.");
  const type = sniff(input.bytes);
  if (!type || !(EVIDENCE.types as readonly string[]).includes(type)) return adminFail("bad_input", "Attach a PNG, JPEG or WebP image, or a PDF.");
  if (!validId(disputeId)) return adminFail("not_found", "That case doesn't exist.");
  await connectToDatabase();
  const d = await Dispute.findOne({ _id: disputeId, state: { $nin: DISPUTE_CLOSED } }).select("_id ref").lean();
  if (!d) return adminFail("conflict", "That case is closed or doesn't exist.");
  const fileName = input.fileName.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "evidence";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const ev = await DisputeEvidence.create({ disputeId: d._id, fileName, contentType: type, size: input.bytes.length, sha256, data: input.bytes, uploadedBy: oid(actor.userId), source: input.source });
  await Dispute.updateOne({ _id: d._id }, { $push: { timeline: { at: new Date(), by: oid(actor.userId), kind: "evidence", text: `${fileName} (from ${input.source})`, evidenceId: ev._id } } });
  await audit(actor, { action: "add_evidence", targetType: "dispute", targetId: disputeId, detail: `${d.ref}: ${fileName}, ${type}, sha256 ${sha256.slice(0, 16)}` });
  return { ok: true, evidenceId: ev._id.toString() };
}

export async function getEvidence(actor: AdminActor, disputeId: string, evidenceId: string): Promise<{ ok: true; fileName: string; contentType: string; bytes: Buffer } | AdminFailure> {
  const denied = await need(actor, "disputes.view", "open_evidence", { type: "dispute", id: disputeId });
  if (denied) return denied;
  if (!validId(disputeId) || !validId(evidenceId)) return adminFail("not_found", "That file doesn't exist.");
  await connectToDatabase();
  const ev = await DisputeEvidence.findOne({ _id: evidenceId, disputeId }).select("+data fileName contentType").lean();
  if (!ev) return adminFail("not_found", "That file doesn't exist.");
  await audit(actor, { action: "open_evidence", targetType: "dispute", targetId: disputeId, detail: evidenceId });
  return { ok: true, fileName: ev.fileName, contentType: ev.contentType, bytes: Buffer.from(ev.data.buffer ?? ev.data) };
}
