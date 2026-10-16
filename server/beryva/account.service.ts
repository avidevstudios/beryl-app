import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { rateLimiter } from "@/server/lib/rate-limit";
import { BERYVA_RATE_LIMITS, TESTNET_NOTICE_VERSION } from "@/lib/beryva/limits";

/** Phase I-3: opening Beryva (the first-visit test network notice). */

export interface BeryvaAccountView {
  opened: boolean;
  openedAt: string | null;
  /** True when they agreed to an older notice: they're asked to agree again. */
  noticeOutdated: boolean;
  walletCount: number;
}

function toId(id: string | Types.ObjectId) {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

export async function getBeryvaAccount(userId: string | Types.ObjectId): Promise<BeryvaAccountView> {
  await connectToDatabase();
  const account = await BeryvaAccount.findOne({ userId: toId(userId) }).lean();
  if (!account) return { opened: false, openedAt: null, noticeOutdated: false, walletCount: 0 };
  const outdated = account.noticeVersion !== TESTNET_NOTICE_VERSION;
  return { opened: !outdated, openedAt: account.openedAt.toISOString(), noticeOutdated: outdated, walletCount: account.walletCount };
}

/** Only an opened account (current notice) may use the wallet routes. */
export async function hasOpenedBeryva(userId: string | Types.ObjectId): Promise<boolean> {
  await connectToDatabase();
  return Boolean(await BeryvaAccount.exists({ userId: toId(userId), noticeVersion: TESTNET_NOTICE_VERSION }));
}

export type OpenResult = { ok: true; account: BeryvaAccountView } | { ok: false; reason: "rate_limited"; resetAt: Date };

/** They agreed to the test network notice: record that, and when. Opening again is harmless. */
export async function openBeryva(userId: string | Types.ObjectId): Promise<OpenResult> {
  const limit = await rateLimiter.consume(`beryva-open:${userId}`, BERYVA_RATE_LIMITS.open.limit, BERYVA_RATE_LIMITS.open.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  await connectToDatabase();
  const now = new Date();
  await BeryvaAccount.updateOne(
    { userId: toId(userId) },
    // The first opening is kept; agreeing again (a newer notice) only updates the notice fields.
    { $set: { noticeVersion: TESTNET_NOTICE_VERSION, noticeAcceptedAt: now }, $setOnInsert: { userId: toId(userId), openedAt: now, walletCount: 0 } },
    { upsert: true }
  );
  return { ok: true, account: await getBeryvaAccount(userId) };
}
