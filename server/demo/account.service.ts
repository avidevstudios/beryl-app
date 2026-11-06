import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaUnlock } from "@/models/beryva/BeryvaUnlock";
import { TESTNET_NOTICE_VERSION } from "@/lib/beryva/limits";
import { rateLimiter } from "@/server/lib/rate-limit";
import { issueSession, type DeviceInfo } from "@/server/services/auth.service";
import { verifySessionToken } from "@/server/lib/session";
import { DEMO_RATE_LIMITS, DEMO_TTL_MS } from "@/server/demo/config";
import { ensureCast } from "@/server/demo/cast";
import { leaseSlot } from "@/server/demo/pool.service";
import { seedVisitor } from "@/server/demo/seed.service";

/**
 * Phase DEMO: "Try the demo". One click makes a fresh demo account with
 * no email, wallet or PIN, fills it (server/demo/seed.service.ts), lends
 * it a pool wallet when one is free, and signs it in. It's deleted 24
 * hours later by the daily job (server/demo/cleanup.service.ts).
 *
 * Demo accounts can't change how they sign in, can't reach the admin
 * console, can't upload files, never see or reach real accounts
 * (server/demo/realm.ts), and their money actions are tiny and capped
 * (server/demo/signer.service.ts).
 */
const FIRST_NAMES = ["Sam", "Ife", "Chidi", "Zara", "Noah", "Amara", "Tobi", "Lola", "Femi", "Nneka"];

export type StartDemoResult =
  | { ok: true; userId: Types.ObjectId; token: string; hasWallet: boolean }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

async function freeUsername(): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const username = `demo.${randomBytes(4).toString("hex")}`;
    if (!(await User.exists({ username }))) return username;
  }
  throw new Error("Couldn't find a free demo username.");
}

export async function startDemo(device: DeviceInfo & { ip?: string }, now = new Date()): Promise<StartDemoResult> {
  const ip = device.ip?.split(",")[0]?.trim() || "unknown";
  const [perIp, total] = await Promise.all([
    rateLimiter.consume(`demo-start:${ip}`, DEMO_RATE_LIMITS.startPerIp.limit, DEMO_RATE_LIMITS.startPerIp.windowSeconds),
    rateLimiter.consume("demo-start:all", DEMO_RATE_LIMITS.startTotal.limit, DEMO_RATE_LIMITS.startTotal.windowSeconds),
  ]);
  if (!perIp.allowed) return { ok: false, reason: "rate_limited", resetAt: perIp.resetAt };
  if (!total.allowed) return { ok: false, reason: "rate_limited", resetAt: total.resetAt };

  await connectToDatabase();
  const cast = await ensureCast();
  const expiresAt = new Date(now.getTime() + DEMO_TTL_MS);
  const first = FIRST_NAMES[randomBytes(1)[0]! % FIRST_NAMES.length]!;
  const userId = new Types.ObjectId();
  await User.create({
    _id: userId,
    name: `${first} (demo)`,
    username: await freeUsername(),
    bio: "Trying Beryl and BitKorra. This demo account is deleted 24 hours after it was made.",
    demo: { role: "visitor", slot: null, expiresAt, key: null },
    // Nobody outside the demo can find them anyway; inside it, the cast may message them.
    privacy: { findByPhone: "nobody", findByUsername: "everyone", whoCanMessage: "friends", whoCanSeeLastSeen: "everyone", whoCanSeeStatus: "friends" },
    lastSeenAt: now,
  });

  const slot = await leaseSlot(userId, now);
  if (slot) {
    await User.updateOne({ _id: userId }, { $set: { "demo.slot": slot.index } });
    await BeryvaAccount.create({ userId, openedAt: now, noticeVersion: TESTNET_NOTICE_VERSION, noticeAcceptedAt: now, walletCount: 0, sendByUsername: true });
    // The pool wallet's public side. Its keys stay on the BitKorra server (server/demo/keys.ts).
    await BeryvaWallet.create({
      userId,
      addresses: slot.addresses,
      lockProofPublicKey: slot.lockProofPublicKey,
      phraseConfirmedAt: now,
      previous: [],
      // History is read from the networks; arrivals from before today are listed, not announced.
      scan: { startedAt: now },
    });
  }
  await seedVisitor({ visitorId: userId, cast, slot, now });

  const token = await signInDemo(userId, device, expiresAt);
  return { ok: true, userId, token, hasWallet: Boolean(slot) };
}

/**
 * A session for a demo account, and its demo grant (no lock to open:
 * checkGrant treats it as unlocked until the account expires). Used on
 * start and when a demo account moves to the other app.
 */
export async function signInDemo(userId: Types.ObjectId, device: DeviceInfo, expiresAt: Date): Promise<string> {
  const token = await issueSession(userId, device);
  const payload = await verifySessionToken(token);
  if (payload && (await BeryvaWallet.exists({ userId }))) {
    const sessionId = new Types.ObjectId(payload.sessionId);
    await BeryvaUnlock.updateOne(
      { sessionId },
      { $set: { userId, method: "demo", lastActiveAt: new Date(), expiresAt }, $setOnInsert: { sessionId } },
      { upsert: true }
    );
  }
  return token;
}

export interface DemoAccountView {
  expiresAt: string;
  hasWallet: boolean;
  name: string | null;
}

/** What the demo banner shows, or null for a real account. */
export async function demoAccountView(userId: string | Types.ObjectId): Promise<DemoAccountView | null> {
  await connectToDatabase();
  const user = await User.findById(userId).select("demo").lean();
  if (user?.demo?.role !== "visitor" || !user.demo.expiresAt) return null;
  const { DemoSlot } = await import("@/models/demo/DemoSlot");
  const slot = await DemoSlot.findOne({ leasedTo: user._id }).select("name").lean();
  return { expiresAt: user.demo.expiresAt.toISOString(), hasWallet: Boolean(slot), name: slot?.name ?? null };
}
