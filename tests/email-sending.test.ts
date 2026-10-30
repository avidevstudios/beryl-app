import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ResendEmailProvider, emailProvider } from "@/server/services/email/email-provider";
import { otpEmail } from "@/server/services/otp.service";
import { POST as requestOtpRoute } from "@/app/api/auth/otp/request/route";

// Phase S-1: real email for sign-in codes goes through Resend. These tests
// send against a fake Resend (a stubbed fetch), never the real one.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const message = { to: "ada@example.com", subject: "Your BitKorra verification code", text: "123456", html: "<p>123456</p>" };

describe("Resend provider", () => {
  it("posts the message to Resend with the API key and the configured sender", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_FROM", "BitKorra <codes@bitkorra.example>");
    const fake = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fake);

    await new ResendEmailProvider().send(message);

    expect(fake).toHaveBeenCalledTimes(1);
    const [url, init] = fake.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
    expect(JSON.parse(init.body as string)).toEqual({ from: "BitKorra <codes@bitkorra.example>", to: "ada@example.com", subject: message.subject, html: message.html, text: message.text });
  });

  it("throws when Resend refuses (for example a sender domain that isn't verified yet)", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("EMAIL_FROM", "onboarding@resend.dev");
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"message":"You can only send testing emails to your own email address"}', { status: 403 })));
    await expect(new ResendEmailProvider().send(message)).rejects.toThrow(/Resend send failed \(403\)/);
  });

  it("refuses to send without a key and a sender, and never calls out", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("EMAIL_FROM", "");
    const fake = vi.fn();
    vi.stubGlobal("fetch", fake);
    await expect(new ResendEmailProvider().send(message)).rejects.toThrow(/RESEND_API_KEY/);
    expect(fake).not.toHaveBeenCalled();
  });
});

describe("the sign-in code email", () => {
  it("carries the code and the name of the app that sent it", () => {
    const bitkorra = otpEmail("ada@example.com", "042917", "BitKorra");
    expect(bitkorra.subject).toBe("Your BitKorra verification code");
    expect(bitkorra.text).toContain("042917");
    expect(bitkorra.html).toContain("042917");
    expect(otpEmail("ada@example.com", "042917", "Beryl").subject).toBe("Your Beryl verification code");
    // Checklist Part 2: no em dashes in what people read.
    expect(`${bitkorra.subject}${bitkorra.text}${bitkorra.html}`).not.toContain("—");
  });

  it("when sending fails, sign-in answers with a clear 503 that points to wallet sign-in", async () => {
    vi.spyOn(emailProvider, "send").mockRejectedValue(new Error("Resend send failed (403)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await requestOtpRoute(
      new NextRequest("https://app.example/api/auth/otp/request", { method: "POST", body: JSON.stringify({ email: "someone@example.com" }), headers: { "content-type": "application/json" } })
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.code).toBe("email_unavailable");
    expect(body.error.message).toMatch(/wallet/);
  });
});
