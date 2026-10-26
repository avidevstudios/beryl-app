import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { expect } from "vitest";
import { User } from "@/models/User";
import { Session } from "@/models/Misc";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { simulatedBank, simulatedDesk, simulatedKyc } from "@/server/beryva/naira/providers/simulated";
import { openNairaAccount, simulateDeposit } from "@/server/beryva/naira/account.service";
import { decideAddressReview, submitAddress, submitIdentity } from "@/server/beryva/naira/kyc.service";
import { confirmNairaOp } from "@/server/beryva/naira/transfer.service";
import { walletUser } from "@/tests/helpers/beryva-browser";

/**
 * Phase I-7 tests: a person ready for naira (Beryva wallet with its lock,
 * a verified phone, a tier, a naira account, money deposited through the
 * simulator's webhook), on the simulated bank, KYC and crypto desk.
 */
export const TEST_PRICES = [
  { asset: "USDC", ngn: 1500 },
  { asset: "BTC", ngn: 150_000_000 },
];

export function useSimulatedNaira(prices: { asset: string; ngn: number }[] | null = TEST_PRICES) {
  setNairaProvidersForTests({ accounts: simulatedBank(), kyc: simulatedKyc(), desk: simulatedDesk(async () => prices) });
}

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function nairaUser(entropy: Uint8Array, opts: { tier?: 0 | 1 | 2 | 3; deposit?: number; sessionAgeHours?: number; first?: string; last?: string } = {}) {
  const ctx = await walletUser(entropy);
  const tier = opts.tier ?? 1;
  if (tier >= 1) await User.updateOne({ _id: ctx.user._id }, { $set: { phoneVerified: true } });
  // Sessions are older than the new-device cooling period unless a test says otherwise.
  await Session.collection.updateOne({ _id: new Types.ObjectId(ctx.sessionId) }, { $set: { createdAt: new Date(Date.now() - (opts.sessionAgeHours ?? 48) * 60 * 60 * 1000) } });
  if (tier >= 2) {
    const r = await submitIdentity(ctx.actor, { method: "bvn", number: "22212345678", firstName: opts.first ?? "Adaeze", lastName: opts.last ?? "Okafor", dateOfBirth: "1994-03-12", selfieSha256: sha("selfie") });
    expect(r).toMatchObject({ ok: true });
  }
  if (tier >= 3) {
    expect(await submitAddress(ctx.actor, { line1: "12 Admiralty Way", city: "Lekki", state: "Lagos", documentSha256: sha("bill") })).toMatchObject({ ok: true });
    // Phase A-1: Tier 3 waits for an admin (the KYC review queue).
    expect(await decideAddressReview(ctx.user._id, { approve: true }, new Types.ObjectId())).toBe("decided");
  }
  let accountNumber: string | null = null;
  if (tier >= 1) {
    const acc = await openNairaAccount(ctx.actor);
    if (!acc.ok) throw new Error(`account refused: ${acc.reason}`);
    accountNumber = acc.account.accountNumber;
  }
  if (opts.deposit) expect(await simulateDeposit(ctx.actor, { amount: opts.deposit, senderName: "Test Sender" })).toEqual({ ok: true, result: "credited" });
  return { ...ctx, accountNumber };
}

/** The naira key page: the PIN for this operation's intent, then confirm. */
export async function confirmWithLock(ctx: Awaited<ReturnType<typeof nairaUser>>, op: { opId: string; intentHash: string | null }, pin = "482913") {
  const proof = await ctx.browser.confirmWithPin(pin, op.opId, op.intentHash!);
  expect(proof).toMatchObject({ ok: true });
  return confirmNairaOp(ctx.actor, op.opId);
}
