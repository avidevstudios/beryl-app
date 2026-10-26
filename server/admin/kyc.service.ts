import { connectToDatabase } from "@/lib/mongodb";
import { NairaKyc, TIER3_REJECT_REASONS, type Tier3RejectReason } from "@/models/beryva/naira/NairaKyc";
import { decideAddressReview } from "@/server/beryva/naira/kyc.service";
import { audit, adminFail, need, oid, reasonOf, validId, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, type PersonRef } from "@/server/admin/views";

/**
 * Phase A-1: the KYC review queue. Tier 3 proofs of address, after the
 * (for now simulated) provider check, wait here for compliance. The
 * document itself never reached Beryl (only its SHA-256), so the reviewer
 * sees the address, the verified legal name and the provider's result,
 * and asks the provider for the document when that's wired in (Dojah).
 */
export interface KycReviewRow {
  user: PersonRef | null;
  legalName: string | null;
  address: { line1: string; city: string; state: string };
  provider: string;
  providerRef: string;
  documentHash: string;
  submittedAt: string;
}

export async function listKycQueue(actor: AdminActor): Promise<{ ok: true; items: KycReviewRow[] } | AdminFailure> {
  const denied = await need(actor, "kyc.review", "view_kyc_queue");
  if (denied) return denied;
  await connectToDatabase();
  const rows = await NairaKyc.find({ tier3: null, "tier3Review.status": "pending" }).sort({ "tier3Review.submittedAt": 1 }).limit(200).lean();
  const people = await peopleById(rows.map((r) => r.userId));
  return {
    ok: true,
    items: rows.map((r) => {
      const n = r.tier2?.legalName;
      return {
        user: people.get(r.userId.toString()) ?? null,
        legalName: n ? [n.first, n.middle, n.last].filter(Boolean).join(" ") : null,
        address: r.tier3Review!.address,
        provider: r.tier3Review!.provider,
        providerRef: r.tier3Review!.providerRef,
        documentHash: r.tier3Review!.documentHash,
        submittedAt: r.tier3Review!.submittedAt.toISOString(),
      };
    }),
  };
}

export async function decideKyc(
  actor: AdminActor,
  userId: string,
  input: { approve: boolean; rejectReason?: string; reason: unknown }
): Promise<{ ok: true } | AdminFailure> {
  const denied = await need(actor, "kyc.review", input.approve ? "approve_kyc" : "reject_kyc", { type: "user", id: userId });
  if (denied) return denied;
  const reason = reasonOf(input.reason);
  if (typeof reason !== "string") return reason;
  if (!validId(userId)) return adminFail("not_found", "That submission doesn't exist.");
  if (userId === actor.userId) return adminFail("forbidden", "You can't review your own submission.");
  if (!input.approve && !TIER3_REJECT_REASONS.includes(input.rejectReason as Tier3RejectReason)) return adminFail("bad_input", "Pick what's wrong with the document. The person sees it.");
  const result = await decideAddressReview(
    userId,
    input.approve ? { approve: true } : { approve: false, reason: input.rejectReason as Tier3RejectReason },
    oid(actor.userId)
  );
  if (result === "not_pending") return adminFail("conflict", "That submission was already decided, or it was withdrawn.");
  await audit(actor, { action: input.approve ? "approve_kyc" : "reject_kyc", targetType: "user", targetId: userId, reason, detail: input.approve ? "tier 3" : `tier 3: ${input.rejectReason}` });
  return { ok: true };
}
