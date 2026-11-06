import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Session } from "@/models/Misc";
import { User } from "@/models/User";
import { BeryvaUnlock } from "@/models/beryva/BeryvaUnlock";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { issueSession } from "@/server/services/auth.service";
import { verifySessionToken } from "@/server/lib/session";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import { CAST, type CastKey } from "@/server/demo/cast";
import { demoSigningConfigured } from "@/server/demo/keys";
import { signDraftWithSlot } from "@/server/demo/signer.service";

/**
 * Phase DEMO: the demo cast acting on its own, signed by the BitKorra
 * server for the cast's pool wallets. Used for the welcome tip a new demo
 * visitor gets, and by the owner's pool setup (the paid post, test sends).
 *
 * The cast acts through one server session per cast member (labelled
 * "BitKorra demo server" in their device list), with a demo grant, so the
 * normal services and their checks run unchanged.
 */
const SERVER_DEVICE = "BitKorra demo server";

export async function castActor(key: CastKey): Promise<KeyActor> {
  await connectToDatabase();
  const member = CAST.find((c) => c.key === key)!;
  const user = await User.findOne({ "demo.role": "cast", "demo.key": key }).select("_id").lean();
  if (!user) throw new Error(`The demo cast member ${member.username} doesn't exist yet.`);
  let session: { _id: Types.ObjectId } | null = await Session.findOne({ userId: user._id, userAgent: SERVER_DEVICE, revokedAt: { $exists: false } })
    .select("_id")
    .lean<{ _id: Types.ObjectId }>();
  if (!session) {
    const token = await issueSession(user._id, { userAgent: SERVER_DEVICE });
    const payload = await verifySessionToken(token);
    session = { _id: new Types.ObjectId(payload!.sessionId) };
  }
  const sessionId = session._id;
  // A long grant, renewed on every use: the cast has no lock to open (like any demo account).
  await BeryvaUnlock.updateOne(
    { sessionId },
    { $set: { userId: user._id, method: "demo", lastActiveAt: new Date(), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }, $setOnInsert: { sessionId } },
    { upsert: true }
  );
  return { userId: user._id.toString(), sessionId: sessionId.toString(), context: { sessionId: sessionId.toString(), device: SERVER_DEVICE } };
}

export function castSlot(key: CastKey): number {
  return CAST.find((c) => c.key === key)!.slot;
}

/**
 * A real tip of 0.001 SOL on Solana devnet from one of the cast to a new
 * demo visitor's profile, so their notifications, history and creator page
 * show a real one within seconds. Best effort: runs after the response, and
 * a failure (the cast's wallet is empty, devnet is slow) only means no tip.
 * Once per visitor (the idempotency key).
 */
export async function welcomeTip(visitorId: Types.ObjectId): Promise<"sent" | "skipped" | string> {
  if (!demoSigningConfigured()) return "skipped";
  await connectToDatabase();
  if (!(await BeryvaWallet.exists({ userId: visitorId }))) return "skipped";
  const { CreatorPayment } = await import("@/models/beryva/creator/CreatorPayment");
  if (await CreatorPayment.exists({ creatorUserId: visitorId, kind: "tip", idempotencyKey: `demo-welcome-${visitorId.toString()}` })) return "skipped";
  // The same cast member for a given visitor, so the idempotency key (unique per payer) also stops a second tip.
  const tippers: CastKey[] = ["kemi", "ada", "dayo"];
  const key = tippers[parseInt(visitorId.toString().slice(-6), 16) % tippers.length]!;
  const actor = await castActor(key);
  const { reviewPayment } = await import("@/server/beryva/creator/payments.service");
  const review = await reviewPayment(actor, {
    kind: "tip",
    target: { type: "profile", id: visitorId.toString() },
    chain: "solana",
    asset: "SOL",
    amount: "0.001",
    note: "Welcome to the demo. This tip is real, on Solana devnet.",
    method: "beryva",
    idempotencyKey: `demo-welcome-${visitorId.toString()}`,
  });
  if (!review.ok) return review.message;
  const step = review.payment.steps.find((s) => s.status === "draft");
  if (!step) return "skipped";
  const sent = await signDraftWithSlot(actor, castSlot(key), step.sendId);
  return sent.ok ? "sent" : sent.message;
}
