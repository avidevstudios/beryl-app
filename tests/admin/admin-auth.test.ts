import { describe, it, expect, vi, beforeEach } from "vitest";
import { codeFor, forgetLastCode, jar, makeAdmin, params, person, req, sessionFor } from "@/tests/helpers/admin";

vi.mock("next/headers", () => ({ cookies: () => (globalThis as { __adminCookies?: unknown }).__adminCookies }));

import { Types } from "mongoose";
import { Session } from "@/models/Misc";
import { AdminAuditLog } from "@/models/admin/AdminAuditLog";
import { AdminChallenge, AdminCredential, AdminSession, AdminSetupCode } from "@/models/admin/AdminAuth";
import { createSessionToken } from "@/server/lib/session";
import {
  checkAdminSession,
  finishPasskeyEnrol,
  finishPasskeyStepUp,
  finishTotpEnrol,
  grantAdmin,
  revokeAdmin,
  startPasskeyEnrol,
  startPasskeyStepUp,
  startTotpEnrol,
  totpStepUp,
} from "@/server/admin/auth.service";
import { base32Decode, base32Encode, hotp, openSecret, verifyTotp } from "@/server/admin/crypto";
import { SoftAuthenticator } from "@/tests/helpers/soft-authenticator";
import * as doorRoute from "@/app/api/admin/door/route";
import * as totpRoute from "@/app/api/admin/step-up/totp/route";
import * as dashboardRoute from "@/app/api/admin/dashboard/route";
import * as sessionRoute from "@/app/api/admin/session/route";
import { ADMIN_IDLE_MINUTES, ADMIN_MAX_HOURS } from "@/lib/admin/config";

// Phase A-1: getting into the admin console. No sign-up: the command line
// grants; the first factor needs the one-time setup code; every visit needs
// a fresh step-up (passkey or authenticator code); the admin session ends
// after 15 idle minutes, after 8 hours, or with its Beryl session.

beforeEach(() => jar.clear());

describe("authenticator codes (RFC 4226 and RFC 6238 test vectors)", () => {
  const secret = Buffer.from("12345678901234567890", "ascii");

  it("HOTP matches RFC 4226 appendix D", () => {
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expected.forEach((code, counter) => expect(hotp(secret, counter)).toBe(code));
  });

  it("TOTP matches RFC 6238 appendix B (SHA-1, 8 digits)", () => {
    const vectors: [number, string][] = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [t, code] of vectors) expect(hotp(secret, Math.floor(t / 30), 8)).toBe(code);
  });

  it("accepts one step of drift either way, refuses older steps and anything else", () => {
    const at = 1_700_000_000_000;
    const step = Math.floor(at / 30_000);
    expect(verifyTotp(secret, hotp(secret, step), { atMs: at })).toBe(step);
    expect(verifyTotp(secret, hotp(secret, step - 1), { atMs: at })).toBe(step - 1);
    expect(verifyTotp(secret, hotp(secret, step + 1), { atMs: at })).toBe(step + 1);
    expect(verifyTotp(secret, hotp(secret, step - 2), { atMs: at })).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step), { atMs: at, afterStep: step })).toBeNull();
    expect(verifyTotp(secret, "12345", { atMs: at })).toBeNull();
    expect(verifyTotp(secret, "abcdef", { atMs: at })).toBeNull();
  });

  it("base32 round-trips", () => {
    const b = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255, 9]);
    expect(base32Decode(base32Encode(b))).toEqual(b);
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
  });
});

describe("granting and revoking (command line only)", () => {
  it("needs an existing account and a real role, and prints a setup code only while there's no factor", async () => {
    expect(await grantAdmin("nobody@example.test", "owner")).toMatchObject({ ok: false });
    const u = await person("g");
    expect(await grantAdmin(u.email!, "superuser")).toMatchObject({ ok: false });
    const first = await grantAdmin(u.email!, "support");
    expect(first).toMatchObject({ ok: true, role: "support" });
    expect(first.ok && first.setupCode).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    // Only the hash is stored.
    const row = await AdminSetupCode.findOne({ userId: u._id }).lean();
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(first.ok ? first.setupCode!.replace("-", "") : "x");
    const log = await AdminAuditLog.find({ targetId: u._id.toString() }).lean();
    expect(log.map((l) => l.action)).toEqual(["admin_granted"]);
    expect(log[0]!.adminUserId).toBeNull();
  });

  it("revoking removes the role, factors and sessions at once", async () => {
    const a = await makeAdmin("compliance");
    expect(await checkAdminSession(a.userId, a.sessionId, a.token)).toMatchObject({ ok: true });
    const user = await (await import("@/models/User")).User.findById(a.userId).lean();
    expect(await revokeAdmin(user!.email!)).toEqual({ ok: true });
    expect(await checkAdminSession(a.userId, a.sessionId, a.token)).toEqual({ ok: false, reason: "not_admin" });
    expect(await AdminCredential.countDocuments({ userId: a.userId })).toBe(0);
    expect(await AdminSession.countDocuments({ userId: a.userId, endedAt: null })).toBe(0);
    expect(await revokeAdmin(user!.email!)).toMatchObject({ ok: false });
  });
});

describe("the setup code and the first factor", () => {
  it("a wrong setup code is refused and logged; after 5 tries even the right one stops working", async () => {
    const u = await person("s");
    const g = await grantAdmin(u.email!, "moderator");
    const sessionId = await sessionFor(u._id.toString());
    const who = { userId: u._id.toString(), sessionId, info: {} };
    for (let i = 0; i < 5; i++) expect(await startTotpEnrol(who, { setupCode: "AAAAA-AAAAA" })).toMatchObject({ ok: false, reason: "setup_code_invalid" });
    expect(await startTotpEnrol(who, { setupCode: g.ok ? g.setupCode! : "" })).toMatchObject({ ok: false, reason: "setup_code_invalid" });
    expect(await AdminAuditLog.countDocuments({ action: "admin_setup_code", outcome: "denied" })).toBeGreaterThanOrEqual(5);
  });

  it("works once: after the first factor, another session can't use it to add its own", async () => {
    const u = await person("o");
    const g = await grantAdmin(u.email!, "owner");
    const code = g.ok ? g.setupCode! : "";
    const s1 = await sessionFor(u._id.toString());
    const who = { userId: u._id.toString(), sessionId: s1, info: {} };
    const started = await startTotpEnrol(who, { setupCode: code });
    if (!started.ok) throw new Error("start failed");
    const secret = base32Decode(started.secret);
    expect(await finishTotpEnrol(who, { challengeId: started.challengeId, code: "000000" === codeFor(secret) ? "111111" : "000000" })).toMatchObject({ ok: false, reason: "code_invalid" });
    expect(await finishTotpEnrol(who, { challengeId: started.challengeId, code: codeFor(secret) })).toMatchObject({ ok: true });
    // A stolen Beryl session (another session of the same person) can't add a factor, with or without the code.
    const s2 = await sessionFor(u._id.toString());
    expect(await startPasskeyEnrol({ userId: u._id.toString(), sessionId: s2, info: {} }, { setupCode: code })).toMatchObject({ ok: false, reason: "already_set_up" });
    expect(await startPasskeyEnrol({ userId: u._id.toString(), sessionId: s2, info: {} }, {})).toMatchObject({ ok: false, reason: "already_set_up" });
    // The secret is encrypted at rest.
    const cred = await AdminCredential.findOne({ userId: u._id, kind: "totp" }).lean();
    expect(JSON.stringify(cred)).not.toContain(started.secret);
    expect(openSecret(cred!.totpSecret!, u._id.toString())).toEqual(secret);
  });

  it("a challenge only finishes from the Beryl session that started it", async () => {
    const u = await person("c");
    const g = await grantAdmin(u.email!, "owner");
    const s1 = await sessionFor(u._id.toString());
    const s2 = await sessionFor(u._id.toString());
    const started = await startTotpEnrol({ userId: u._id.toString(), sessionId: s1, info: {} }, { setupCode: g.ok ? g.setupCode! : "" });
    if (!started.ok) throw new Error("start failed");
    expect(await finishTotpEnrol({ userId: u._id.toString(), sessionId: s2, info: {} }, { challengeId: started.challengeId, code: codeFor(base32Decode(started.secret)) })).toMatchObject({ ok: false, reason: "challenge_invalid" });
  });

  it("passkeys: set up with the setup code, then step up with them", async () => {
    const u = await person("p");
    const g = await grantAdmin(u.email!, "compliance");
    const sessionId = await sessionFor(u._id.toString());
    const who = { userId: u._id.toString(), sessionId, info: { device: "Chrome on Mac" } };
    const auth = new SoftAuthenticator("localhost", "http://localhost:3000");
    const opts = await startPasskeyEnrol(who, { setupCode: g.ok ? g.setupCode! : "" });
    if (!opts.ok) throw new Error("passkey options failed");
    expect(opts.options.authenticatorSelection?.userVerification).toBe("required");
    // Without user verification it's refused.
    const noUv = await finishPasskeyEnrol(who, { challengeId: opts.challengeId, response: auth.register(opts.options.challenge, { userVerified: false }) as never });
    expect(noUv).toMatchObject({ ok: false });
    const again = await startPasskeyEnrol(who, { setupCode: g.ok ? g.setupCode! : "" });
    if (!again.ok) throw new Error("passkey options failed");
    const enrolled = await finishPasskeyEnrol(who, { challengeId: again.challengeId, response: auth.register(again.options.challenge) as never });
    expect(enrolled).toMatchObject({ ok: true });

    const step = await startPasskeyStepUp(who);
    if (!step.ok) throw new Error("step-up options failed");
    expect(await finishPasskeyStepUp(who, { challengeId: step.challengeId, response: auth.authenticate(step.options.challenge, { origin: "https://evil.example" }) as never })).toMatchObject({ ok: false, reason: "passkey_failed" });
    const step2 = await startPasskeyStepUp(who);
    if (!step2.ok) throw new Error("step-up options failed");
    const ok = await finishPasskeyStepUp(who, { challengeId: step2.challengeId, response: auth.authenticate(step2.options.challenge) as never });
    expect(ok).toMatchObject({ ok: true });
    // The challenge is used up.
    expect(await finishPasskeyStepUp(who, { challengeId: step2.challengeId, response: auth.authenticate(step2.options.challenge) as never })).toMatchObject({ ok: false, reason: "challenge_invalid" });
    expect(await AdminChallenge.countDocuments({ userId: u._id, purpose: "stepup" })).toBe(0);
  });
});

describe("the step-up and the admin session", () => {
  it("a code works once (a replay is refused), and a wrong code is logged", async () => {
    const a = await makeAdmin("support");
    const who = { userId: a.userId, sessionId: a.sessionId, info: {} };
    expect(await totpStepUp(who, { code: "999999" === codeFor(a.secret, 1) ? "888888" : "999999" })).toMatchObject({ ok: false, reason: "code_invalid" });
    const code = codeFor(a.secret, 1);
    expect(await totpStepUp(who, { code })).toMatchObject({ ok: true });
    expect(await totpStepUp(who, { code })).toMatchObject({ ok: false, reason: "code_invalid" });
    expect(await AdminAuditLog.countDocuments({ adminUserId: new Types.ObjectId(a.userId), action: "admin_step_up", outcome: "failed" })).toBeGreaterThanOrEqual(2);
  });

  it("ends after 15 idle minutes and after 8 hours however active", async () => {
    const a = await makeAdmin("moderator");
    expect(await checkAdminSession(a.userId, a.sessionId, a.token)).toMatchObject({ ok: true });
    await AdminSession.updateOne({ _id: a.actor.adminSessionId }, { $set: { lastActiveAt: new Date(Date.now() - (ADMIN_IDLE_MINUTES * 60 + 5) * 1000) } });
    expect(await checkAdminSession(a.userId, a.sessionId, a.token)).toEqual({ ok: false, reason: "step_up_required" });

    const b = await makeAdmin("moderator");
    await AdminSession.updateOne({ _id: b.actor.adminSessionId }, { $set: { expiresAt: new Date(Date.now() - 1000), steppedUpAt: new Date(Date.now() - ADMIN_MAX_HOURS * 3600_000 - 1000) } });
    expect(await checkAdminSession(b.userId, b.sessionId, b.token)).toEqual({ ok: false, reason: "step_up_required" });
  });

  it("is bound to its Beryl session: logged out there, or used from another session, it doesn't work", async () => {
    const a = await makeAdmin("owner");
    const other = await sessionFor(a.userId);
    expect(await checkAdminSession(a.userId, other, a.token)).toEqual({ ok: false, reason: "step_up_required" });
    await Session.updateOne({ _id: a.sessionId }, { $set: { revokedAt: new Date() } });
    expect(await checkAdminSession(a.userId, a.sessionId, a.token)).toEqual({ ok: false, reason: "step_up_required" });
  });
});

describe("the routes", () => {
  it("non-admins get a plain 404 from the door and every admin route", async () => {
    const u = await person("n");
    const sid = await sessionFor(u._id.toString());
    jar.set("beryl_session", await createSessionToken({ userId: u._id.toString(), sessionId: sid }));
    expect((await doorRoute.GET(req("GET", "/api/admin/door"))).status).toBe(404);
    expect((await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({}))).status).toBe(404);
    jar.clear();
    expect((await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({}))).status).toBe(401);
  });

  it("an admin without a live step-up gets 401 step_up_required; the step-up route sets the admin cookie", async () => {
    const a = await makeAdmin("support");
    jar.set("beryl_session", await createSessionToken({ userId: a.userId, sessionId: a.sessionId }));
    const before = await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({}));
    expect(before.status).toBe(401);
    expect((await before.json()).error.code).toBe("step_up_required");
    const door = await (await doorRoute.GET(req("GET", "/api/admin/door"))).json();
    expect(door).toMatchObject({ steppedUp: false, door: { role: "support", hasTotp: true, hasPasskey: false, needsSetup: false } });
    await forgetLastCode(a.userId);
    const res = await totpRoute.POST(req("POST", "/api/admin/step-up/totp", { code: codeFor(a.secret) }));
    expect(res.status).toBe(200);
    expect(jar.get("beryl_admin")).toBeTruthy();
    expect((await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({}))).status).toBe(200);
    // Leaving ends the admin session; the Beryl session stays.
    expect((await sessionRoute.DELETE()).status).toBe(200);
    expect(jar.get("beryl_admin")).toBeUndefined();
    expect(jar.get("beryl_session")).toBeTruthy();
  });

  it("an idle admin session is refused by the routes too", async () => {
    const a = await makeAdmin("owner");
    await a.signIn();
    expect((await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({}))).status).toBe(200);
    await AdminSession.updateOne({ _id: a.actor.adminSessionId }, { $set: { lastActiveAt: new Date(Date.now() - (ADMIN_IDLE_MINUTES + 1) * 60_000) } });
    expect((await dashboardRoute.GET(req("GET", "/api/admin/dashboard"), params({}))).status).toBe(401);
  });
});
