/**
 * Phase I-4: the security events of the Beryva in-app wallet and its lock.
 * Each one is written to the audit log and sent as an in-app alert (it
 * can't be switched off) and an email (server/beryva/lock/alerts.ts).
 * Shared by the server (email) and the notifications list (in-app text).
 */
export const SECURITY_EVENTS = {
  wallet_created: {
    subject: "Your BitKorra wallet was created",
    text: "Your BitKorra wallet was created. Keep your recovery phrase on paper, somewhere safe.",
  },
  unlock_failed: {
    subject: "Wrong BitKorra PIN entered several times",
    text: "Someone entered the wrong BitKorra PIN several times on one of your devices, so BitKorra is paused there for a while. If this wasn't you, remove that device in BitKorra security.",
  },
  pin_wiped: {
    subject: "Your BitKorra PIN was turned off on a device",
    text: "The BitKorra PIN was entered wrong 10 times on one of your devices, so it no longer works there. Unlock with a passkey or your recovery phrase to set a new one.",
  },
  phrase_shown: {
    subject: "Your BitKorra recovery phrase was shown",
    text: "Your BitKorra recovery phrase was shown on one of your devices. If this wasn't you, move your test funds to a new wallet.",
  },
  pin_changed: {
    subject: "Your BitKorra PIN was changed",
    text: "Your BitKorra PIN was changed on one of your devices.",
  },
  new_device: {
    subject: "Your BitKorra wallet was opened on a new device",
    text: "Your BitKorra wallet was opened on a new device with a passkey. If this wasn't you, remove that device in BitKorra security.",
  },
  wallet_restored: {
    subject: "Your BitKorra wallet was restored on a device",
    text: "Your BitKorra wallet was restored on a device with its recovery phrase. If this wasn't you, someone has your phrase: move your test funds to a new wallet.",
  },
  device_revoked: {
    subject: "A device was removed from your BitKorra wallet",
    text: "A device was removed from your BitKorra wallet. Its PIN no longer works.",
  },
  passkey_added: {
    subject: "A passkey was added to your BitKorra wallet",
    text: "A passkey was added to your BitKorra wallet. If this wasn't you, remove it in BitKorra security.",
  },
  passkey_removed: {
    subject: "A passkey was removed from your BitKorra wallet",
    text: "A passkey was removed from your BitKorra wallet.",
  },
  start_over_requested: {
    subject: "Someone asked to start your BitKorra wallet over",
    text: "A request to replace your BitKorra wallet with a new one was made. It happens in 72 hours. If this wasn't you, unlock BitKorra and cancel it in BitKorra security.",
  },
  start_over_cancelled: {
    subject: "Starting over was cancelled",
    text: "The request to replace your BitKorra wallet was cancelled. Your wallet stays as it is.",
  },
  send_gate_enabled: {
    subject: "A passkey can now confirm BitKorra sends on a device",
    text: "A passkey can now confirm sends from your BitKorra wallet on one of your devices. If this wasn't you, remove that device in BitKorra security.",
  },
  start_over_completed: {
    subject: "Your BitKorra wallet was replaced",
    text: "Your BitKorra wallet was replaced with a new one after the 72-hour wait. The old wallet's funds stay at its old addresses.",
  },
} as const;

export type SecurityEvent = keyof typeof SECURITY_EVENTS;

export function isSecurityEvent(value: unknown): value is SecurityEvent {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SECURITY_EVENTS, value);
}

export function securityEventText(detail: string | null | undefined): string {
  return isSecurityEvent(detail) ? SECURITY_EVENTS[detail].text : "There was a security change to your BitKorra wallet. Check BitKorra security.";
}
