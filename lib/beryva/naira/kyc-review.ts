import type { Tier3RejectReason } from "@/models/beryva/naira/NairaKyc";

/**
 * Phase A-1: what a person reads when an admin turns down their proof of
 * address (the verify screen and the notification). The admin's own reason
 * stays in the admin audit log.
 */
export const TIER3_REJECT_MESSAGES: Record<Tier3RejectReason, string> = {
  unreadable: "We couldn't read the document. Send a clear photo or PDF of the whole page.",
  name_mismatch: "The name on the document doesn't match your verified name.",
  address_mismatch: "The address on the document doesn't match the one you entered.",
  too_old: "The document is older than 3 months. Send a recent one.",
  wrong_document: "That isn't a utility bill or bank statement. Send one of those.",
};

export const TIER3_REJECT_LABELS: Record<Tier3RejectReason, string> = {
  unreadable: "Can't read it",
  name_mismatch: "Name doesn't match",
  address_mismatch: "Address doesn't match",
  too_old: "Older than 3 months",
  wrong_document: "Wrong kind of document",
};
