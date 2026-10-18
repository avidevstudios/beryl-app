/**
 * Phase I-4: the security events of the Beryva in-app wallet and its lock.
 * Each one is written to the audit log and sent as an in-app alert (it
 * can't be switched off) and an email (server/beryva/lock/alerts.ts).
 * Shared by the server (email) and the notifications list (in-app text).
 */
export const SECURITY_EVENTS = {
  wallet_created: {
    subject: "Your Beryva wallet was created",
    text: "Your Beryva wallet was created. Keep your recovery phrase on paper, somewhere safe.",
  },
  unlock_failed: {
    subject: "Wrong Beryva PIN entered several times",
    text: "Someone entered the wrong Beryva PIN several times on one of your devices, so Beryva is paused there for a while. If this wasn't you, remove that device in Beryva security.",
  },
  pin_wiped: {
    subject: "Your Beryva PIN was turned off on a device",
    text: "The Beryva PIN was entered wrong 10 times on one of your devices, so it no longer works there. Unlock with a passkey or your recovery phrase to set a new one.",
  },
  phrase_shown: {
    subject: "Your Beryva recovery phrase was shown",
    text: "Your Beryva recovery phrase was shown on one of your devices. If this wasn't you, move your test funds to a new wallet.",
  },
  pin_changed: {
    subject: "Your Beryva PIN was changed",
    text: "Your Beryva PIN was changed on one of your devices.",
  },
  new_device: {
    subject: "Your Beryva wallet was opened on a new device",
    text: "Your Beryva wallet was opened on a new device with a passkey. If this wasn't you, remove that device in Beryva security.",
  },
  wallet_restored: {
    subject: "Your Beryva wallet was restored on a device",
    text: "Your Beryva wallet was restored on a device with its recovery phrase. If this wasn't you, someone has your phrase: move your test funds to a new wallet.",
  },
  device_revoked: {
    subject: "A device was removed from your Beryva wallet",
    text: "A device was removed from your Beryva wallet. Its PIN no longer works.",
  },
  passkey_added: {
    subject: "A passkey was added to your Beryva wallet",
    text: "A passkey was added to your Beryva wallet. If this wasn't you, remove it in Beryva security.",
  },
  passkey_removed: {
    subject: "A passkey was removed from your Beryva wallet",
    text: "A passkey was removed from your Beryva wallet.",
  },
  start_over_requested: {
    subject: "Someone asked to start your Beryva wallet over",
    text: "A request to replace your Beryva wallet with a new one was made. It happens in 72 hours. If this wasn't you, unlock Beryva and cancel it in Beryva security.",
  },
  start_over_cancelled: {
    subject: "Starting over was cancelled",
    text: "The request to replace your Beryva wallet was cancelled. Your wallet stays as it is.",
  },
  send_gate_enabled: {
    subject: "A passkey can now confirm Beryva sends on a device",
    text: "A passkey can now confirm sends from your Beryva wallet on one of your devices. If this wasn't you, remove that device in Beryva security.",
  },
  start_over_completed: {
    subject: "Your Beryva wallet was replaced",
    text: "Your Beryva wallet was replaced with a new one after the 72-hour wait. The old wallet's funds stay at its old addresses.",
  },
} as const;

export type SecurityEvent = keyof typeof SECURITY_EVENTS;

export function isSecurityEvent(value: unknown): value is SecurityEvent {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(SECURITY_EVENTS, value);
}

export function securityEventText(detail: string | null | undefined): string {
  return isSecurityEvent(detail) ? SECURITY_EVENTS[detail].text : "There was a security change to your Beryva wallet. Check Beryva security.";
}
