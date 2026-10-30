import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { NairaKyc, type INairaKyc, type Tier3RejectReason } from "@/models/beryva/naira/NairaKyc";
import { createSecurityNotification } from "@/server/services/notification.service";
import { TIER3_REJECT_MESSAGES } from "@/lib/beryva/naira/kyc-review";
import { kycProvider } from "@/server/beryva/naira/providers";
import type { IdentityMethod, ProviderInfo } from "@/server/beryva/naira/providers/types";
import { auditNaira, failNaira, nairaAccess, nairaLimited, oid, type NairaFailure } from "@/server/beryva/naira/common";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import { TIER_LIMITS, type KycTier, type TierLimits } from "@/lib/beryva/naira/config";

/**
 * Phase I-7: KYC tiers (lib/beryva/naira/config.ts has the limits).
 *
 * - Tier 1: the sign-in email (verified by its code at every sign-in) and
 *   a verified phone number.
 * - Tier 2: a BVN or NIN that matches the person's legal name and date of
 *   birth, and a selfie. Needs Tier 1.
 * - Tier 3: proof of address. Needs Tier 2. Phase A-1: after the
 *   provider's check it waits for an admin (the KYC review queue in the
 *   admin console), who approves it or turns it down with a reason the
 *   person sees. They're told either way.
 *
 * The number and the date of birth go to the KYC provider and are
 * forgotten; only the last 4 digits, the provider's reference and the
 * verified legal name are kept. Every pass and fail is in the audit log.
 */
export interface KycView {
  tier: KycTier;
  phoneVerified: boolean;
  tier2: { method: IdentityMethod; last4: string; legalName: string; verifiedAt: string } | null;
  tier3: { city: string; state: string; verifiedAt: string } | null;
  /** Phase A-1: a proof of address waiting for review, or the last one turned down (and why). */
  tier3Review: { status: "pending" | "rejected"; submittedAt: string; city: string; state: string; rejectedMessage: string | null } | null;
  limits: Record<KycTier, TierLimits>;
  provider: ProviderInfo;
}

export function legalNameOf(kyc: Pick<INairaKyc, "tier2"> | null | undefined): string | null {
  const n = kyc?.tier2?.legalName;
  return n ? [n.first, n.middle, n.last].filter(Boolean).join(" ") : null;
}

export async function kycStatus(userId: string | Types.ObjectId): Promise<{ tier: KycTier; phoneVerified: boolean; kyc: INairaKyc | null; legalName: string | null; profileName: string }> {
  await connectToDatabase();
  const id = oid(userId);
  const [user, kyc] = await Promise.all([User.findById(id).select("phoneVerified name").lean(), NairaKyc.findOne({ userId: id })]);
  const phoneVerified = Boolean(user?.phoneVerified);
  let tier: KycTier = 0;
  if (phoneVerified) tier = 1;
  if (tier === 1 && kyc?.tier2) tier = 2;
  if (tier === 2 && kyc?.tier3) tier = 3;
  return { tier, phoneVerified, kyc, legalName: legalNameOf(kyc), profileName: user?.name ?? "" };
}

export async function kycView(userId: string): Promise<KycView> {
  const s = await kycStatus(userId);
  const t2 = s.kyc?.tier2;
  const t3 = s.kyc?.tier3;
  const review = s.kyc?.tier3Review;
  return {
    tier: s.tier,
    phoneVerified: s.phoneVerified,
    tier2: t2 ? { method: t2.method, last4: t2.last4, legalName: s.legalName ?? "", verifiedAt: t2.verifiedAt.toISOString() } : null,
    tier3: t3 ? { city: t3.address.city, state: t3.address.state, verifiedAt: t3.verifiedAt.toISOString() } : null,
    tier3Review:
      review && !t3
        ? {
            status: review.status,
            submittedAt: review.submittedAt.toISOString(),
            city: review.address.city,
            state: review.address.state,
            rejectedMessage: review.status === "rejected" && review.rejectedReason ? TIER3_REJECT_MESSAGES[review.rejectedReason] : null,
          }
        : null,
    limits: TIER_LIMITS,
    provider: kycProvider().info,
  };
}

/** Whole years between a YYYY-MM-DD birthday and now. */
export function ageOn(dateOfBirth: string, now = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const birth = new Date(Date.UTC(y, mo - 1, d));
  if (birth.getUTCFullYear() !== y || birth.getUTCMonth() !== mo - 1 || birth.getUTCDate() !== d || birth > now) return null;
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() < mo - 1 || (now.getUTCMonth() === mo - 1 && now.getUTCDate() < d)) age--;
  return age;
}

const KYC_FAIL: Record<"no_match" | "not_found" | "unclear" | "unavailable", string> = {
  no_match: "The name or date of birth doesn't match that number's records. Check them and try again.",
  not_found: "That number wasn't found. Check it and try again.",
  unclear: "The check couldn't be completed with that picture. Try again with a clear one.",
  unavailable: "The identity check isn't answering right now. Nothing was saved. Try again in a few minutes.",
};

export interface IdentityInput {
  method: IdentityMethod;
  number: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  dateOfBirth: string;
  selfieSha256: string;
}

export async function submitIdentity(actor: KeyActor, input: IdentityInput): Promise<{ ok: true; kyc: KycView } | NairaFailure> {
  const denied = await nairaLimited("kyc", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const status = await kycStatus(actor.userId);
  if (status.tier < 1) return failNaira("kyc_order", "Verify your phone number first (Settings, then Profile). That's Tier 1.");
  if (status.kyc?.tier2) return failNaira("kyc_done", "Your identity is already verified.");
  const age = ageOn(input.dateOfBirth);
  if (age === null) return failNaira("bad_input", "Enter your date of birth.");
  if (age < 18) return failNaira("kyc_failed", "You need to be 18 or older to use naira in BitKorra.");

  const provider = kycProvider();
  const identity = await provider.verifyIdentity({
    method: input.method,
    number: input.number,
    firstName: input.firstName,
    lastName: input.lastName,
    middleName: input.middleName,
    dateOfBirth: input.dateOfBirth,
  });
  const last4 = input.number.slice(-4);
  if (!identity.ok) {
    await recordFailure(actor, `tier 2 ${input.method} ending ${last4}: ${identity.reason}`);
    return failNaira(identity.reason === "unavailable" ? "provider_unavailable" : "kyc_failed", KYC_FAIL[identity.reason]);
  }
  const selfie = await provider.checkSelfie({ identityRef: identity.ref, imageSha256: input.selfieSha256 });
  if (!selfie.ok) {
    await recordFailure(actor, `tier 2 selfie: ${selfie.reason}`);
    return failNaira(selfie.reason === "unavailable" ? "provider_unavailable" : "kyc_failed", selfie.reason === "no_match" ? "The selfie doesn't match the photo on record. Try again in good light." : KYC_FAIL[selfie.reason]);
  }
  const now = new Date();
  await NairaKyc.updateOne(
    { userId: oid(actor.userId), tier2: null },
    {
      $set: {
        tier2: {
          method: input.method,
          last4,
          provider: provider.info.name,
          providerRef: identity.ref,
          legalName: identity.legalName,
          selfie: { provider: provider.info.name, providerRef: selfie.ref, checkedAt: now },
          verifiedAt: now,
        },
      },
      $setOnInsert: { failedChecks: 0 },
    },
    { upsert: true }
  ).catch(async (err) => {
    // Two submits at once: the other one saved first.
    if ((err as { code?: number }).code !== 11000) throw err;
  });
  await auditNaira({ userId: actor.userId, action: "naira_kyc_passed", context: actor.context, detail: `tier 2 ${input.method} ending ${last4} (${provider.info.name})` });
  return { ok: true, kyc: await kycView(actor.userId) };
}

export interface AddressInput {
  line1: string;
  city: string;
  state: string;
  documentSha256: string;
}

export async function submitAddress(actor: KeyActor, input: AddressInput): Promise<{ ok: true; kyc: KycView } | NairaFailure> {
  const denied = await nairaLimited("kyc", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  const status = await kycStatus(actor.userId);
  if (status.tier < 2) return failNaira("kyc_order", "Verify your identity (Tier 2) first.");
  if (status.kyc?.tier3) return failNaira("kyc_done", "Your address is already verified.");
  if (status.kyc?.tier3Review?.status === "pending") return failNaira("kyc_order", "Your proof of address is already waiting for review. We'll let you know.");
  const provider = kycProvider();
  const check = await provider.checkAddress({ ...input, legalName: status.legalName ?? status.profileName });
  if (!check.ok) {
    await recordFailure(actor, `tier 3 address: ${check.reason}`);
    return failNaira(check.reason === "unavailable" ? "provider_unavailable" : "kyc_failed", check.reason === "no_match" ? "That document doesn't show your name and this address. Try another one." : KYC_FAIL[check.reason]);
  }
  // Phase A-1: it now waits for an admin. Only one at a time: a pending one can't be replaced.
  const res = await NairaKyc.updateOne(
    { userId: oid(actor.userId), tier3: null, "tier3Review.status": { $ne: "pending" } },
    {
      $set: {
        tier3Review: {
          address: { line1: input.line1, city: input.city, state: input.state },
          provider: provider.info.name,
          providerRef: check.ref,
          documentHash: input.documentSha256,
          submittedAt: new Date(),
          status: "pending",
          rejectedReason: null,
          decidedAt: null,
        },
      },
    }
  );
  if (res.modifiedCount !== 1) return failNaira("kyc_order", "Your proof of address is already waiting for review. We'll let you know.");
  await auditNaira({ userId: actor.userId, action: "naira_kyc_submitted", context: actor.context, detail: `tier 3 address in ${input.state} (${provider.info.name}), waiting for review` });
  return { ok: true, kyc: await kycView(actor.userId) };
}

export type AddressDecision = { approve: true } | { approve: false; reason: Tier3RejectReason };

/**
 * Phase A-1: an admin's decision on a waiting proof of address (called
 * by the admin console's KYC queue, which checks the role and writes the
 * admin audit log). Atomic: of two admins deciding at once, one wins.
 */
export async function decideAddressReview(userId: string | Types.ObjectId, decision: AddressDecision, adminId: Types.ObjectId): Promise<"decided" | "not_pending"> {
  await connectToDatabase();
  const id = oid(userId);
  const kyc = await NairaKyc.findOne({ userId: id, tier3: null, "tier3Review.status": "pending" });
  const review = kyc?.tier3Review;
  if (!kyc || !review) return "not_pending";
  const now = new Date();
  const update = decision.approve
    ? {
        $set: {
          tier3: { address: review.address, provider: review.provider, providerRef: review.providerRef, documentHash: review.documentHash, verifiedAt: now, reviewedBy: adminId },
          tier3Review: null,
        },
      }
    : { $set: { "tier3Review.status": "rejected", "tier3Review.rejectedReason": decision.reason, "tier3Review.decidedAt": now } };
  const res = await NairaKyc.updateOne({ _id: kyc._id, tier3: null, "tier3Review.status": "pending", "tier3Review.submittedAt": review.submittedAt }, update);
  if (res.modifiedCount !== 1) return "not_pending";
  await auditNaira({
    userId: id,
    action: "naira_kyc_reviewed",
    context: { device: "BitKorra admin console" },
    detail: decision.approve ? `tier 3 approved` : `tier 3 turned down: ${decision.reason}`,
  });
  await createSecurityNotification({ userId: id, type: "beryl_notice", detail: decision.approve ? "kyc_address_approved" : "kyc_address_rejected" });
  return "decided";
}

async function recordFailure(actor: KeyActor, detail: string): Promise<void> {
  await NairaKyc.updateOne({ userId: oid(actor.userId) }, { $inc: { failedChecks: 1 } }, { upsert: true }).catch(() => undefined);
  await auditNaira({ userId: actor.userId, action: "naira_kyc_failed", context: actor.context, detail });
}

export async function getKyc(actor: KeyActor): Promise<{ ok: true; kyc: KycView } | NairaFailure> {
  const denied = await nairaLimited("read", actor.userId);
  if (denied) return denied;
  const access = await nairaAccess(actor);
  if (access) return access;
  return { ok: true, kyc: await kycView(actor.userId) };
}
