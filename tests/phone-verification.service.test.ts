import { describe, it, expect } from "vitest";
import { Types } from "mongoose";
import { User } from "@/models/User";
import { PhoneOtpCode } from "@/models/PhoneOtpCode";
import {
  requestPhoneVerification,
  verifyPhoneCode,
  PHONE_RATE_LIMITS,
} from "@/server/services/phone-verification.service";
import { getLastCapturedSms } from "@/server/services/sms/sms-provider";
import { normalizePhoneNumber, maskPhoneNumber } from "@/lib/phone";
import { startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";

async function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name: "Test User",
    ...overrides,
  });
  return id;
}

let counter = 0;
/** A distinct valid E.164 number per test, so per-number rate limits never collide. */
function freshNumber(): string {
  counter += 1;
  return `+1555${String(1000000 + counter).slice(-7)}`;
}

function codeFromLastSms(phone: string): string {
  const sms = getLastCapturedSms(phone);
  const match = sms?.text.match(/\b(\d{6})\b/);
  if (!match) throw new Error("expected a 6-digit code in the captured SMS");
  return match[1]!;
}

async function storedPhone(userId: Types.ObjectId) {
  return User.findById(userId).select("+phoneNumber phoneVerified").lean();
}

describe("normalizePhoneNumber / maskPhoneNumber", () => {
  it("strips visual separators and requires a + country code (E.164)", () => {
    expect(normalizePhoneNumber("+1 (555) 123-4567")).toBe("+15551234567");
    expect(normalizePhoneNumber(" +44 20.7123.4567 ")).toBe("+442071234567");
    expect(normalizePhoneNumber("5551234567")).toBeNull();
    expect(normalizePhoneNumber("+0123456789")).toBeNull();
    expect(normalizePhoneNumber("+12")).toBeNull();
    expect(normalizePhoneNumber("+1555abc4567")).toBeNull();
  });

  it("masks all but the last 4 digits", () => {
    expect(maskPhoneNumber("+15551234567")).toBe("+•••••••4567");
  });
});

describe("requestPhoneVerification", () => {
  it("rejects a number that isn't valid E.164, without sending anything", async () => {
    const user = await makeUser();
    expect(await requestPhoneVerification(user, "555-1234")).toEqual({ ok: false, reason: "invalid_phone" });
    expect(await PhoneOtpCode.countDocuments({ userId: user })).toBe(0);
  });

  it("stores a hashed code for the normalized number and sends it by SMS", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    const formatted = `${phone.slice(0, 2)} (${phone.slice(2, 5)}) ${phone.slice(5, 8)}-${phone.slice(8)}`;

    const result = await requestPhoneVerification(user, formatted);
    expect(result).toEqual({ ok: true, phoneNumber: phone, expiresInMinutes: 10 });

    const record = await PhoneOtpCode.findOne({ userId: user, phoneNumber: phone });
    expect(record).not.toBeNull();
    const code = codeFromLastSms(phone);
    expect(record?.codeHash).not.toContain(code);

    // Nothing is saved on the user until the code is verified.
    const u = await storedPhone(user);
    expect(u?.phoneNumber).toBeUndefined();
    expect(u?.phoneVerified).toBe(false);
  });

  it("refuses a number already verified on ANOTHER account (uniqueness)", async () => {
    const phone = freshNumber();
    await makeUser({ phoneNumber: phone, phoneVerified: true });
    const user = await makeUser();
    expect(await requestPhoneVerification(user, phone)).toEqual({ ok: false, reason: "phone_taken" });
  });

  it("reports already_verified when re-requesting your own verified number", async () => {
    const phone = freshNumber();
    const user = await makeUser({ phoneNumber: phone, phoneVerified: true });
    expect(await requestPhoneVerification(user, phone)).toEqual({ ok: false, reason: "already_verified" });
  });

  it("rate-limits requests per user with the shared limiter", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(PHONE_RATE_LIMITS.requestPerUser.windowSeconds);
    const user = await makeUser();
    for (let i = 0; i < PHONE_RATE_LIMITS.requestPerUser.limit; i++) {
      expect((await requestPhoneVerification(user, freshNumber())).ok).toBe(true);
    }
    const blocked = await requestPhoneVerification(user, freshNumber());
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("rate_limited");
  });

  it("rate-limits requests per number, even across different accounts", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(PHONE_RATE_LIMITS.requestPerNumber.windowSeconds);
    const phone = freshNumber();
    for (let i = 0; i < PHONE_RATE_LIMITS.requestPerNumber.limit; i++) {
      expect((await requestPhoneVerification(await makeUser(), phone)).ok).toBe(true);
    }
    const blocked = await requestPhoneVerification(await makeUser(), phone);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("rate_limited");
  });
});

describe("verifyPhoneCode", () => {
  it("verifies the right code and only then saves the number on the user", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);

    const result = await verifyPhoneCode(user, phone, codeFromLastSms(phone));
    expect(result).toEqual({ ok: true, phoneNumber: phone });

    const u = await storedPhone(user);
    expect(u?.phoneNumber).toBe(phone);
    expect(u?.phoneVerified).toBe(true);
  });

  it("accepts the number in a different format than it was requested in", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    const spaced = `${phone.slice(0, 2)} ${phone.slice(2)}`;
    expect((await verifyPhoneCode(user, spaced, codeFromLastSms(phone))).ok).toBe(true);
  });

  it("rejects a wrong code, counts the attempt, and locks out after 5 wrong attempts", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    const code = codeFromLastSms(phone);
    const wrong = code === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i++) {
      expect(await verifyPhoneCode(user, phone, wrong)).toEqual({ ok: false, reason: "incorrect" });
    }
    expect(await verifyPhoneCode(user, phone, code)).toEqual({ ok: false, reason: "too_many_attempts" });
    expect((await storedPhone(user))?.phoneVerified).toBe(false);
  });

  it("rejects an expired code", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    await PhoneOtpCode.updateOne({ userId: user, phoneNumber: phone }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    expect(await verifyPhoneCode(user, phone, codeFromLastSms(phone))).toEqual({ ok: false, reason: "expired" });
  });

  it("won't verify a code against a different number, or for a different user", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    const code = codeFromLastSms(phone);

    expect(await verifyPhoneCode(user, freshNumber(), code)).toEqual({ ok: false, reason: "not_found" });
    expect(await verifyPhoneCode(await makeUser(), phone, code)).toEqual({ ok: false, reason: "not_found" });
  });

  it("can't reuse a consumed code", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    const code = codeFromLastSms(phone);
    expect((await verifyPhoneCode(user, phone, code)).ok).toBe(true);
    expect(await verifyPhoneCode(user, phone, code)).toEqual({ ok: false, reason: "not_found" });
  });

  it("re-checks uniqueness at verify time if another account verified the number in between", async () => {
    const phone = freshNumber();
    const first = await makeUser();
    const second = await makeUser();
    await requestPhoneVerification(first, phone);
    const firstCode = codeFromLastSms(phone);
    await requestPhoneVerification(second, phone);
    const secondCode = codeFromLastSms(phone);

    expect((await verifyPhoneCode(second, phone, secondCode)).ok).toBe(true);
    expect(await verifyPhoneCode(first, phone, firstCode)).toEqual({ ok: false, reason: "phone_taken" });
    expect((await storedPhone(first))?.phoneNumber).toBeUndefined();
  });

  it("rate-limits verification attempts per user", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(PHONE_RATE_LIMITS.verifyPerUser.windowSeconds);
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    for (let i = 0; i < PHONE_RATE_LIMITS.verifyPerUser.limit; i++) {
      await verifyPhoneCode(user, phone, "999999");
    }
    const blocked = await verifyPhoneCode(user, phone, codeFromLastSms(phone));
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("rate_limited");
  });

  it("makes a verified number findable — and only a verified one", async () => {
    const user = await makeUser();
    const phone = freshNumber();
    await requestPhoneVerification(user, phone);
    expect(await User.exists({ phoneNumber: phone })).toBeNull();

    await verifyPhoneCode(user, phone, codeFromLastSms(phone));
    expect((await User.exists({ phoneNumber: phone }))?._id.toString()).toBe(user.toString());
  });
});
