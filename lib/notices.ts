/**
 * Phase A-1: notices from Beryl about a person's own account (type
 * "beryl_notice", `detail` = the event): results of a review, a warning, a
 * removed post, money frozen or unfrozen. Like security alerts they can't
 * be switched off. Each says what happened and where to look, never who
 * reported or which admin acted.
 */
export const NOTICE_EVENTS = [
  "kyc_address_approved",
  "kyc_address_rejected",
  "warning",
  "content_removed",
  "money_frozen",
  "money_unfrozen",
  "limits_raised",
] as const;
export type NoticeEvent = (typeof NOTICE_EVENTS)[number];

export function noticeText(event: string | null | undefined): string {
  switch (event) {
    case "kyc_address_approved":
      return "Your proof of address was approved. You're now Tier 3.";
    case "kyc_address_rejected":
      return "Your proof of address wasn't accepted. Open Verify to see why and send another.";
    case "warning":
      return "You've received a warning for breaking Beryl's rules. Repeated breaks can lead to a suspension.";
    case "content_removed":
      return "One of your posts was removed for breaking Beryl's rules.";
    case "money_frozen":
      return "Money can't leave your BitKorra account for now while we check something. Your balance is safe.";
    case "money_unfrozen":
      return "Your BitKorra account is back to normal. You can send and pay again.";
    case "limits_raised":
      return "Your naira limits were raised. See them on your naira page.";
    default:
      return "There's an update about your account.";
  }
}

export function noticeHref(event: string | null | undefined): string | null {
  if (event === "kyc_address_approved" || event === "kyc_address_rejected") return "/wallet/naira/verify";
  if (event === "money_frozen" || event === "money_unfrozen" || event === "limits_raised") return "/wallet/naira";
  return null;
}
