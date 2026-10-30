import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaChallenge } from "@/models/beryva/BeryvaChallenge";
import { emailProvider } from "@/server/services/email/email-provider";
import { recordSecurityEvent } from "@/server/beryva/lock/alerts";
import { START_OVER_WAIT_MS, checkGrant, fail, getWallet, limited, oid, type KeyActor, type LockFailure } from "@/server/beryva/lock/lock.service";
import { START_OVER_WAIT_HOURS } from "@/lib/beryva/limits";

/**
 * Phase I-4: "start over" for someone who lost the phrase and every device
 * (docs/beryva-key-design.md 6.7). An email code, a security alert, then a
 * 72-hour wait before a new wallet can replace the old one. Anyone who can
 * still unlock the old wallet can cancel it meanwhile, so a stolen Beryl
 * session can't quietly swap a person's addresses.
 */
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_CODE_TRIES = 5;

const hashCode = (userId: string, code: string) => createHash("sha256").update(`beryva-start-over|${userId}|${code}`).digest("hex");

export async function sendStartOverCode(actor: KeyActor): Promise<{ ok: true } | LockFailure> {
  const denied = await limited("startOverCode", actor.userId);
  if (denied) return denied;
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet");
  if (wallet.startOver) return fail("start_over_pending");
  const user = await User.findById(actor.userId).select("email name").lean();
  if (!user?.email) return fail("bad_input");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await BeryvaChallenge.create({
    userId: oid(actor.userId),
    sessionId: oid(actor.sessionId),
    kind: "email_code",
    purpose: "start_over",
    value: hashCode(actor.userId, code),
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  await emailProvider.send({
    to: user.email,
    subject: "Your code to start your BitKorra wallet over",
    text: [
      `Your code is ${code}. It expires in 10 minutes.`,
      "",
      `Starting over replaces your BitKorra wallet with a new one after a ${START_OVER_WAIT_HOURS}-hour wait. The old wallet's funds stay at its old addresses.`,
      "If you didn't ask for this, ignore this email and don't share the code with anyone.",
    ].join("\n"),
    html: `<p>Your code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px;">${code}</p><p>It expires in 10 minutes.</p><p>Starting over replaces your BitKorra wallet with a new one after a ${START_OVER_WAIT_HOURS}-hour wait. The old wallet's funds stay at its old addresses.</p><p>If you didn't ask for this, ignore this email and don't share the code with anyone.</p>`,
  });
  return { ok: true };
}

export async function requestStartOver(actor: KeyActor, input: { code: string }): Promise<{ ok: true; readyAt: string } | LockFailure> {
  const denied = await limited("startOver", actor.userId);
  if (denied) return denied;
  if (!/^\d{6}$/.test(input.code ?? "")) return fail("code_invalid");
  await connectToDatabase();
  const row = await BeryvaChallenge.findOne({ userId: oid(actor.userId), sessionId: oid(actor.sessionId), kind: "email_code", purpose: "start_over", usedAt: null }).sort({ createdAt: -1 });
  if (!row || row.expiresAt.getTime() <= Date.now() || row.attempts >= MAX_CODE_TRIES) return fail("code_expired");
  const given = Buffer.from(hashCode(actor.userId, input.code), "hex");
  if (!timingSafeEqual(given, Buffer.from(row.value, "hex"))) {
    await BeryvaChallenge.updateOne({ _id: row._id }, { $inc: { attempts: 1 } });
    return fail("code_invalid");
  }
  const used = await BeryvaChallenge.updateOne({ _id: row._id, usedAt: null }, { $set: { usedAt: new Date() } });
  if (used.modifiedCount === 0) return fail("code_expired");
  const now = new Date();
  const readyAt = new Date(now.getTime() + START_OVER_WAIT_MS);
  const res = await BeryvaWallet.updateOne({ userId: oid(actor.userId), startOver: null }, { $set: { startOver: { requestedAt: now, readyAt } } });
  if (res.matchedCount === 0) return (await getWallet(actor.userId)) ? fail("start_over_pending") : fail("no_wallet");
  await recordSecurityEvent({ userId: actor.userId, action: "start_over_requested", context: actor.context, alert: "start_over_requested" });
  return { ok: true, readyAt: readyAt.toISOString() };
}

/** Only someone who can still unlock the wallet can cancel. */
export async function cancelStartOver(actor: KeyActor): Promise<{ ok: true } | LockFailure> {
  const denied = await limited("startOver", actor.userId);
  if (denied) return denied;
  if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked");
  await connectToDatabase();
  const res = await BeryvaWallet.updateOne({ userId: oid(actor.userId), startOver: { $ne: null } }, { $set: { startOver: null } });
  if (res.modifiedCount === 0) return fail("no_start_over");
  await recordSecurityEvent({ userId: actor.userId, action: "start_over_cancelled", context: actor.context, alert: "start_over_cancelled" });
  return { ok: true };
}
