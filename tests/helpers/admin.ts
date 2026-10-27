import { NextRequest } from "next/server";
import { expect } from "vitest";
import { User } from "@/models/User";
import { Session } from "@/models/Misc";
import { AdminCredential } from "@/models/admin/AdminAuth";
import { createSessionToken } from "@/server/lib/session";
import { finishTotpEnrol, grantAdmin, startTotpEnrol } from "@/server/admin/auth.service";
import { base32Decode, hotp, totpStep } from "@/server/admin/crypto";
import type { AdminActor } from "@/server/admin/audit";
import type { AdminRole } from "@/lib/admin/config";

/**
 * Phase A-1 tests: admins with a real setup code, a real authenticator
 * secret and a real admin session, and a cookie jar for driving the
 * route handlers. The jar lives on globalThis so a test's hoisted
 * next/headers mock can reach it without importing this file (which would
 * import the mocked module back: a cycle that hangs):
 *
 *   vi.mock("next/headers", () => ({ cookies: () => (globalThis as { __adminCookies?: unknown }).__adminCookies }));
 */
const g = globalThis as { __adminJar?: Map<string, string>; __adminCookies?: unknown };
export const jar: Map<string, string> = (g.__adminJar ??= new Map<string, string>());
g.__adminCookies = {
  get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  set: (name: string, value: string) => void jar.set(name, value),
  delete: (name: string) => void jar.delete(name),
};

let n = 0;
export async function person(prefix = "person") {
  n += 1;
  const stamp = `${Date.now() % 1_000_000}${n}`;
  return User.create({ email: `${prefix}${stamp}@example.test`, name: `${prefix} ${n}`, username: `${prefix}${stamp}`.slice(0, 24) });
}

export async function sessionFor(userId: string): Promise<string> {
  return (await Session.create({ userId, refreshTokenHash: "x", deviceName: "Firefox on Linux", browser: "Firefox", os: "Linux" }))._id.toString();
}

/** The code an authenticator shows `ahead` steps from now. */
export function codeFor(secret: Buffer, ahead = 0): string {
  return hotp(secret, totpStep() + ahead);
}

/** Lets the next authenticator code be accepted again (as if 30 seconds passed). */
export async function forgetLastCode(userId: string) {
  await AdminCredential.updateOne({ userId, kind: "totp" }, { $set: { lastStep: 0 } });
}

export interface TestAdmin {
  userId: string;
  sessionId: string;
  role: AdminRole;
  secret: Buffer;
  token: string;
  actor: AdminActor;
  /** Signs this admin's browser in: Beryl session cookie plus admin cookie. */
  signIn: () => Promise<void>;
}

/** An admin set up the real way: grant (setup code), authenticator enrolment, admin session. */
export async function makeAdmin(role: AdminRole): Promise<TestAdmin> {
  const user = await person(role.slice(0, 4));
  const userId = user._id.toString();
  const sessionId = await sessionFor(userId);
  const granted = await grantAdmin(user.email!, role);
  if (!granted.ok || !granted.setupCode) throw new Error("grant failed");
  const who = { userId, sessionId, info: { ip: "198.51.100.7", device: "Firefox on Linux" } };
  const started = await startTotpEnrol(who, { setupCode: granted.setupCode });
  if (!started.ok) throw new Error(`enrol failed: ${started.reason}`);
  const secret = base32Decode(started.secret);
  const finished = await finishTotpEnrol(who, { challengeId: started.challengeId, code: codeFor(secret) });
  expect(finished).toMatchObject({ ok: true });
  if (!finished.ok) throw new Error("enrol finish failed");
  const actor: AdminActor = { userId, role, sessionId, adminSessionId: finished.session._id.toString(), ip: who.info.ip, device: who.info.device };
  return {
    userId,
    sessionId,
    role,
    secret,
    token: finished.token,
    actor,
    signIn: async () => {
      jar.clear();
      jar.set("beryl_session", await createSessionToken({ userId, sessionId }));
      jar.set("beryl_admin", finished.token);
    },
  };
}

/** A fabricated actor of a role, for service-level role checks (the guard is tested on its own). */
export async function actorOf(role: AdminRole): Promise<AdminActor> {
  const user = await person(`r${role.slice(0, 3)}`);
  return { userId: user._id.toString(), role, sessionId: "000000000000000000000000", adminSessionId: "000000000000000000000000", ip: "198.51.100.8", device: "Test" };
}

export function req(method: string, path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.7" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export const params = <T>(p: T) => ({ params: Promise.resolve(p) });
