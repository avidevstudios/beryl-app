import { createHash, randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { DemoHandoff } from "@/models/demo/DemoHandoff";
import { User } from "@/models/User";
import { rateLimiter } from "@/server/lib/rate-limit";
import type { DeviceInfo } from "@/server/services/auth.service";
import { DEMO_HANDOFF_TTL_SECONDS, DEMO_RATE_LIMITS } from "@/server/demo/config";
import { signInDemo } from "@/server/demo/account.service";

/**
 * Phase DEMO: a demo account moving between Beryl and BitKorra (each app
 * signs its own sessions). The app it's leaving makes a one-time code; the
 * app it's going to swaps it for a session of the same demo account.
 *
 * Only demo visitors get codes, and a code only ever signs in a demo
 * visitor whose account hasn't expired, so this can't open a real account.
 */
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const CODE = /^[A-Za-z0-9_-]{43}$/;

export type HandoffResult = { ok: true; code: string } | { ok: false; reason: "not_demo" | "rate_limited"; resetAt?: Date };

export async function createHandoff(userId: string): Promise<HandoffResult> {
  await connectToDatabase();
  const user = await User.findById(userId).select("demo").lean();
  if (user?.demo?.role !== "visitor" || !user.demo.expiresAt || user.demo.expiresAt <= new Date()) return { ok: false, reason: "not_demo" };
  const limit = await rateLimiter.consume(`demo-handoff:${userId}`, DEMO_RATE_LIMITS.handoff.limit, DEMO_RATE_LIMITS.handoff.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };
  const code = randomBytes(32).toString("base64url");
  await DemoHandoff.create({ codeHash: sha256(code), userId: user._id, expiresAt: new Date(Date.now() + DEMO_HANDOFF_TTL_SECONDS * 1000) });
  return { ok: true, code };
}

/** Uses the code up (once, atomically) and signs its demo account in here. Null for anything that isn't a live code. */
export async function redeemHandoff(code: string, device: DeviceInfo): Promise<{ userId: Types.ObjectId; token: string } | null> {
  if (!CODE.test(code)) return null;
  await connectToDatabase();
  const now = new Date();
  const row = await DemoHandoff.findOneAndUpdate({ codeHash: sha256(code), usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } }, { new: true });
  if (!row) return null;
  const user = await User.findById(row.userId).select("demo").lean();
  if (user?.demo?.role !== "visitor" || !user.demo.expiresAt || user.demo.expiresAt <= now) return null;
  const token = await signInDemo(user._id, device, user.demo.expiresAt);
  return { userId: user._id, token };
}
