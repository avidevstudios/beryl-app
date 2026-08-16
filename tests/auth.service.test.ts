import { describe, it, expect } from "vitest";
import { requestOtp, verifyOtp } from "@/server/services/otp.service";
import { findUserByEmail, createUser } from "@/server/services/auth.service";
import { createPendingSignupToken, verifyPendingSignupToken } from "@/server/lib/session";
import { getLastCapturedEmail } from "@/server/services/email/email-provider";
import { OtpCode } from "@/models/OtpCode";

function extractCode(text: string): string {
  const match = text.match(/\b(\d{6})\b/);
  const code = match?.[1];
  if (!code) throw new Error(`Could not find a 6-digit code in captured email: ${text}`);
  return code;
}

describe("otp.service", () => {
  it("rejects verification when no code was ever requested", async () => {
    const result = await verifyOtp("nobody@test.dev", "123456", "sign_in");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_found");
  });

  it("accepts the correct code end-to-end, then rejects reuse of the same code", async () => {
    await requestOtp("correct@test.dev", "sign_in");
    const sent = getLastCapturedEmail("correct@test.dev");
    expect(sent).toBeDefined();
    const code = extractCode(sent!.text);

    const first = await verifyOtp("correct@test.dev", code, "sign_in");
    expect(first.ok).toBe(true);

    const second = await verifyOtp("correct@test.dev", code, "sign_in");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe("not_found");
  });

  it("rejects an incorrect code and increments attempts", async () => {
    await requestOtp("attempts@test.dev", "sign_in");
    const sent = getLastCapturedEmail("attempts@test.dev");
    const realCode = extractCode(sent!.text);
    const wrongCode = realCode === "000000" ? "111111" : "000000";

    const first = await verifyOtp("attempts@test.dev", wrongCode, "sign_in");
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.reason).toBe("incorrect");

    const record = await OtpCode.findOne({ email: "attempts@test.dev" }).sort({ createdAt: -1 });
    expect(record?.attempts).toBe(1);
  });

  it("locks out after 5 incorrect attempts, even with the right code on the 6th try", async () => {
    await requestOtp("lockout@test.dev", "sign_in");
    const sent = getLastCapturedEmail("lockout@test.dev");
    const realCode = extractCode(sent!.text);
    const wrongCode = realCode === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i++) {
      await verifyOtp("lockout@test.dev", wrongCode, "sign_in");
    }

    const result = await verifyOtp("lockout@test.dev", realCode, "sign_in");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("too_many_attempts");
  });

  it("keeps sign_in and verify_email codes independent for the same email", async () => {
    await requestOtp("dual@test.dev", "sign_in");
    const signInCode = extractCode(getLastCapturedEmail("dual@test.dev")!.text);

    const crossPurpose = await verifyOtp("dual@test.dev", signInCode, "verify_email");
    expect(crossPurpose.ok).toBe(false);
  });
});

describe("auth.service", () => {
  it("creates a user and can find them by email afterward", async () => {
    const created = await createUser({ email: "new@test.dev", name: "New User", username: "new_user" });
    expect(created.email).toBe("new@test.dev");

    const found = await findUserByEmail("new@test.dev");
    expect(found).not.toBeNull();
    expect(found?.username).toBe("new_user");
  });

  it("returns null for an email with no account", async () => {
    const found = await findUserByEmail("nobody-here@test.dev");
    expect(found).toBeNull();
  });
});

describe("pending signup token", () => {
  it("round-trips the email and rejects tampering", async () => {
    const token = await createPendingSignupToken("pending@test.dev");
    const payload = await verifyPendingSignupToken(token);
    expect(payload?.email).toBe("pending@test.dev");

    const tampered = token.slice(0, -2) + "xx";
    const badPayload = await verifyPendingSignupToken(tampered);
    expect(badPayload).toBeNull();
  });
});
