import { Types } from "mongoose";
import { User } from "@/models/User";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import type { INairaOperation } from "@/models/beryva/naira/NairaOperation";
import { fmtAsset } from "@/server/beryva/send/views";
import { formatNaira } from "@/lib/beryva/naira/money";

/**
 * Phase A-1: what the admin console shows of people and money. Built here
 * so no response can carry a secret by accident: no session tokens, no
 * signed or unsigned transactions, no idempotency keys, no full BVN or NIN
 * (only the last 4 digits ever exist), phone numbers only by their last 4.
 */
export interface PersonRef {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export async function peopleById(ids: (Types.ObjectId | null | undefined)[]): Promise<Map<string, PersonRef>> {
  const unique = Array.from(new Set(ids.filter((x): x is Types.ObjectId => Boolean(x)).map((x) => x.toString()))).map((x) => new Types.ObjectId(x));
  if (unique.length === 0) return new Map();
  const rows = await User.find({ _id: { $in: unique } }).select("name username avatarUrl").lean();
  return new Map(rows.map((u) => [u._id.toString(), { userId: u._id.toString(), name: u.name, username: u.username, avatarUrl: u.avatarUrl ?? null }]));
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return `•••• ${phone.slice(-4)}`;
}

export interface AdminSendRow {
  sendId: string;
  user: PersonRef | null;
  kind: "transfer" | "swap" | "approve" | "name" | "creator" | "p2p";
  /** Set for the on-chain leg of a naira trade. */
  nairaRole: "buy" | "sell" | null;
  asset: string;
  network: string;
  amount: string;
  toAddress: string;
  status: IBeryvaSend["status"];
  hash: string | null;
  failureReason: string | null;
  confirmations: number;
  createdAt: string;
  broadcastAt: string | null;
  lastCheckedAt: string | null;
  /** Moving for longer than it should (STUCK_MINUTES). */
  stuck: boolean;
}

/** A send or naira operation still moving after this long is shown as stuck. */
export const STUCK_MINUTES = 30;

export function isStuck(status: string, since: Date | null | undefined, now = Date.now()): boolean {
  if (!since) return false;
  return ["broadcasting", "pending", "confirming", "processing"].includes(status) && now - since.getTime() > STUCK_MINUTES * 60_000;
}

export function sendRow(s: IBeryvaSend & { createdAt?: Date; lastCheckedAt?: Date | null }, people: Map<string, PersonRef>): AdminSendRow {
  return {
    sendId: s._id.toString(),
    user: people.get(s.userId.toString()) ?? null,
    kind: s.kind ?? "transfer",
    nairaRole: s.naira?.role ?? null,
    asset: s.asset,
    network: s.network,
    amount: `${fmtAsset(s.asset, s.amount, 8)} ${s.asset}`,
    toAddress: s.toAddress,
    status: s.status,
    hash: s.hash ?? null,
    failureReason: s.failureReason ?? null,
    confirmations: s.confirmations ?? 0,
    createdAt: (s.createdAt ?? s._id.getTimestamp()).toISOString(),
    broadcastAt: s.broadcastAt?.toISOString() ?? null,
    lastCheckedAt: s.lastCheckedAt?.toISOString() ?? null,
    stuck: isStuck(s.status, s.broadcastAt ?? s.createdAt ?? null),
  };
}

export interface AdminNairaOpRow {
  opId: string;
  user: PersonRef | null;
  counterparty: PersonRef | null;
  kind: INairaOperation["kind"];
  status: INairaOperation["status"];
  amount: string;
  /** Null when there was no fee. */
  fee: string | null;
  /** Bank payouts: the bank and the account's last 4 digits and name. */
  bank: string | null;
  trade: string | null;
  provider: string;
  providerRef: string | null;
  failureReason: string | null;
  createdAt: string;
  submittedAt: string | null;
  completedAt: string | null;
  stuck: boolean;
}

export function nairaOpRow(op: INairaOperation & { createdAt?: Date }, people: Map<string, PersonRef>): AdminNairaOpRow {
  const created = op.createdAt ?? op._id.getTimestamp();
  return {
    opId: op._id.toString(),
    user: people.get(op.userId.toString()) ?? null,
    counterparty: op.counterpartyUserId ? (people.get(op.counterpartyUserId.toString()) ?? null) : null,
    kind: op.kind,
    status: op.status,
    amount: formatNaira(op.amount),
    fee: op.fee > 0 ? formatNaira(op.fee) : null,
    bank: op.bank ? `${op.bank.bankName}, ••••${op.bank.accountNumber.slice(-4)}, ${op.bank.accountName}${op.bank.ownName ? "" : " (not their name)"}` : null,
    trade: op.trade ? `${op.trade.side} ${fmtAsset(op.trade.asset, op.trade.cryptoAmount, 8)} ${op.trade.asset} at ${formatNaira(op.trade.rate)}` : null,
    provider: op.provider,
    providerRef: op.providerRef ?? null,
    failureReason: op.failureReason ?? null,
    createdAt: created.toISOString(),
    submittedAt: op.submittedAt?.toISOString() ?? null,
    completedAt: op.completedAt?.toISOString() ?? null,
    stuck: isStuck(op.status, op.submittedAt ?? created),
  };
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
