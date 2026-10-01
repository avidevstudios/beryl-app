/**
 * E.164 phone normalization shared by phone search and phone verification
 * (client-safe — no server imports). Deliberately dependency-free: accepts
 * an international number with a leading "+" and common visual separators
 * (spaces, dashes, dots, parentheses), strips the separators, and validates
 * the E.164 shape. Numbers without a "+" country code are rejected rather
 * than guessed, so the same person can't end up stored under two forms.
 */
export const E164_REGEX = /^\+[1-9]\d{6,14}$/;

export function normalizePhoneNumber(raw: string): string | null {
  const stripped = raw.trim().replace(/[\s\-().]/g, "");
  return E164_REGEX.test(stripped) ? stripped : null;
}

/** Shows only the last 4 digits, e.g. "+•••••••4567" — for confirmations, never for lookups. */
export function maskPhoneNumber(e164: string): string {
  if (e164.length <= 5) return e164;
  return `+${"•".repeat(e164.length - 5)}${e164.slice(-4)}`;
}
