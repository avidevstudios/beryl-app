export interface SmsMessage {
  to: string; // E.164
  text: string;
}

export interface SmsProvider {
  send(message: SmsMessage): Promise<void>;
}

/**
 * Same pluggable pattern as email/email-provider.ts. No real SMS provider
 * is wired up yet (Phase 8): a real one (Twilio, Vonage, …) just needs to
 * implement SmsProvider and be selected at the bottom of this file.
 *
 * In production, with no provider configured, sending fails loudly instead
 * of pretending to work — phone verification is unavailable rather than a
 * fake auth path.
 */
class UnconfiguredSmsProvider implements SmsProvider {
  async send(): Promise<void> {
    throw new Error("No SMS provider is configured. Phone verification is unavailable in production.");
  }
}

/**
 * Dev-only fallback: logs the SMS to the server console (the `npm run dev`
 * terminal) and captures the last message per number in memory, so tests
 * can read a real code and exercise the actual verify path end-to-end.
 */
const capturedByRecipient = new Map<string, SmsMessage>();

class ConsoleSmsProvider implements SmsProvider {
  async send(message: SmsMessage): Promise<void> {
    capturedByRecipient.set(message.to, message);
    // eslint-disable-next-line no-console
    console.log(`\n📱 [dev SMS — no SMS provider configured]\nTo: ${message.to}\n${message.text}\n`);
  }
}

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Test/dev-only helper — throws in production so it can't be relied on outside tests/dev. */
export function getLastCapturedSms(to: string): SmsMessage | undefined {
  if (isProduction()) throw new Error("getLastCapturedSms is only available with the dev ConsoleSmsProvider.");
  return capturedByRecipient.get(to);
}

export const smsProvider: SmsProvider = isProduction() ? new UnconfiguredSmsProvider() : new ConsoleSmsProvider();
