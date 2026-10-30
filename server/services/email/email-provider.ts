export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Resend free tier (100 emails/day, 3,000/month) — no credit card
 * required. Swappable: any other provider (Brevo, SES, etc.) just needs
 * to implement EmailProvider and be swapped in at the bottom of this
 * file — nothing else in the codebase talks to Resend directly.
 */
export class ResendEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!apiKey || !from) {
      throw new Error(
        "RESEND_API_KEY / EMAIL_FROM not set. See .env.example and docs/deployment.md."
      );
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Resend send failed (${res.status}): ${body}`);
    }
  }
}

/**
 * Dev-only fallback: if no Resend key is configured, log the email to the
 * server console instead of throwing. This exists so `npm run dev` works
 * before a developer has set up Resend — it is NEVER selected in
 * production (see emailProvider export below), so it can't silently
 * become a fake production auth path.
 *
 * It also captures the last message per recipient in memory, which tests
 * use to read a real OTP code and exercise the actual verify-success path
 * end-to-end, instead of mocking around it.
 */
const capturedByRecipient = new Map<string, EmailMessage>();

class ConsoleEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<void> {
    capturedByRecipient.set(message.to.toLowerCase(), message);
    // eslint-disable-next-line no-console
    console.log(`\n📧 [dev email — no RESEND_API_KEY set]\nTo: ${message.to}\nSubject: ${message.subject}\n${message.text}\n`);
  }
}

/**
 * Test/dev-only helper — reads back the last email "sent" to an address
 * via the console provider. Throws if the real Resend provider is active,
 * so it can't be accidentally relied on outside tests/dev.
 */
export function getLastCapturedEmail(to: string): EmailMessage | undefined {
  if (emailProviderIsResend()) {
    throw new Error("getLastCapturedEmail is only available with the dev ConsoleEmailProvider.");
  }
  return capturedByRecipient.get(to.toLowerCase());
}

function emailProviderIsResend(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.RESEND_API_KEY);
}

export const emailProvider: EmailProvider =
  process.env.NODE_ENV === "production" || process.env.RESEND_API_KEY
    ? new ResendEmailProvider()
    : new ConsoleEmailProvider();
