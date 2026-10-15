import { describe, it, expect, vi, beforeEach } from "vitest";
import { Types } from "mongoose";

// A cookie jar standing in for the browser: the real session code (server/lib/session.ts) reads and writes it.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

import { User } from "@/models/User";
import { Session } from "@/models/Misc";
import { issueSession } from "@/server/services/auth.service";
import { getCurrentUserId, createSessionToken, SESSION_COOKIE_NAME, LAST_ACTIVE_WRITE_INTERVAL_MS } from "@/server/lib/session";
import { listSessions, revokeSession, revokeOtherSessions, SESSION_REVOKE_RATE_LIMIT } from "@/server/services/session.service";
import { parseUserAgent } from "@/lib/user-agent";
import * as meRoute from "@/app/api/auth/me/route";
import * as logoutRoute from "@/app/api/auth/logout/route";
import * as realtimeTokenRoute from "@/app/api/realtime/token/route";
import * as sessionsRoute from "@/app/api/settings/sessions/route";
import * as sessionRoute from "@/app/api/settings/sessions/[sessionId]/route";
import * as revokeOthersRoute from "@/app/api/settings/sessions/revoke-others/route";
import { startAtFreshRateLimitWindow, seedRateLimit } from "./helpers/rate-limit-window";

/** Phase 14 — Settings → Devices: sessions are listed, revoked for real, and old ones still work. */

const CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";

async function makeUser() {
  const id = new Types.ObjectId();
  await User.create({ _id: id, email: `${id}@test.dev`, username: `u_${id.toString().slice(-6)}`, name: "User", phoneNumber: `+1555${id.toString().slice(-7)}` });
  return id;
}

/** Signs in on a "device": returns its token and session id. */
async function signIn(userId: Types.ObjectId, userAgent = CHROME_WINDOWS) {
  const token = await issueSession(userId, { userAgent });
  const sessionId = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).sessionId as string;
  return { token, sessionId };
}

/** Makes the next request come from this device. */
const useDevice = (token: string) => jar.set(SESSION_COOKIE_NAME, token);

beforeEach(() => jar.clear());

describe("recording sessions", () => {
  it("each sign-in records browser, OS and device type — never the token", async () => {
    const me = await makeUser();
    const { token, sessionId } = await signIn(me, SAFARI_IPHONE);
    const row = await Session.findById(sessionId).lean();
    expect(row).toMatchObject({ deviceName: "Safari on iOS", browser: "Safari", os: "iOS", deviceType: "mobile" });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(row)).not.toContain(token.split(".")[2]);
  });

  it("reads common user agents", () => {
    expect(parseUserAgent(CHROME_WINDOWS)).toMatchObject({ label: "Chrome on Windows", deviceType: "desktop" });
    expect(parseUserAgent(FIREFOX_LINUX)).toMatchObject({ label: "Firefox on Linux", deviceType: "desktop" });
    expect(parseUserAgent(`${CHROME_WINDOWS} Edg/129.0.0.0`).browser).toBe("Edge");
    expect(parseUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36")).toMatchObject({ label: "Chrome on Android", deviceType: "mobile" });
    expect(parseUserAgent(undefined).label).toBe("Unknown device");
    expect(parseUserAgent("curl/8.0").label).toBe("Unknown device");
  });
});

describe("the request check", () => {
  it("a live session is accepted; revoked, someone else's or unknown ones are refused", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const { token, sessionId } = await signIn(me);
    useDevice(token);
    expect(await getCurrentUserId()).toBe(me.toString());

    // A token claiming another user for this session id is refused.
    useDevice(await createSessionToken({ userId: other.toString(), sessionId }));
    expect(await getCurrentUserId()).toBeNull();
    useDevice(await createSessionToken({ userId: me.toString(), sessionId: new Types.ObjectId().toString() }));
    expect(await getCurrentUserId()).toBeNull();
    useDevice("not-a-token");
    expect(await getCurrentUserId()).toBeNull();

    await Session.updateOne({ _id: sessionId }, { $set: { revokedAt: new Date() } });
    useDevice(token);
    expect(await getCurrentUserId()).toBeNull();
  });

  it("refreshes lastActiveAt only when it's stale — one read per request otherwise", async () => {
    const me = await makeUser();
    const { token, sessionId } = await signIn(me);
    useDevice(token);
    const stale = new Date(Date.now() - LAST_ACTIVE_WRITE_INTERVAL_MS - 60_000);
    await Session.updateOne({ _id: sessionId }, { $set: { lastActiveAt: stale } });

    const update = vi.spyOn(Session, "updateOne");
    await getCurrentUserId();
    await vi.waitFor(async () => expect((await Session.findById(sessionId).lean())!.lastActiveAt.getTime()).toBeGreaterThan(stale.getTime()));
    expect(update).toHaveBeenCalledTimes(1);

    update.mockClear();
    await getCurrentUserId();
    await getCurrentUserId();
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("sessions from before Phase 14 keep working and show up sensibly", async () => {
    const me = await makeUser();
    // As Phase 1–13 stored it: deviceName = first 80 characters of the user agent, no browser/os fields
    // (and, if the user agent itself was never stored, only that truncated copy to go on).
    const old = await Session.create({ userId: me, refreshTokenHash: "x", deviceName: FIREFOX_LINUX.slice(0, 80), userAgent: FIREFOX_LINUX });
    const legacy = await Session.create({ userId: me, refreshTokenHash: "x", deviceName: SAFARI_IPHONE.slice(0, 80) });
    useDevice(await createSessionToken({ userId: me.toString(), sessionId: old._id.toString() }));
    expect(await getCurrentUserId()).toBe(me.toString());

    const sessions = await listSessions(me, old._id.toString());
    expect(sessions.map((s) => [s.label, s.current])).toEqual(
      expect.arrayContaining([
        ["Firefox on Linux", true],
        ["iOS device", false],
      ])
    );
    expect(sessions.find((s) => s.sessionId === legacy._id.toString())?.deviceType).toBe("mobile");
  });
});

describe("listing and revoking", () => {
  it("lists only my live sessions, the current one first and marked", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const phone = await signIn(me, SAFARI_IPHONE);
    const laptop = await signIn(me, CHROME_WINDOWS);
    const gone = await signIn(me, FIREFOX_LINUX);
    await signIn(other);
    await Session.updateOne({ _id: gone.sessionId }, { $set: { revokedAt: new Date() } });
    await Session.updateOne({ _id: phone.sessionId }, { $set: { lastActiveAt: new Date(Date.now() + 1000) } });

    const sessions = await listSessions(me, laptop.sessionId);
    expect(sessions.map((s) => [s.label, s.current])).toEqual([
      ["Chrome on Windows", true],
      ["Safari on iOS", false],
    ]);
  });

  it("revokes one of my other sessions; not the current one, and never someone else's", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const laptop = await signIn(me);
    const phone = await signIn(me, SAFARI_IPHONE);
    const theirs = await signIn(other);

    expect(await revokeSession(me, laptop.sessionId, laptop.sessionId)).toEqual({ ok: false, reason: "current_session" });
    expect(await revokeSession(me, laptop.sessionId, theirs.sessionId)).toEqual({ ok: false, reason: "not_found" });
    expect((await Session.findById(theirs.sessionId).lean())?.revokedAt).toBeUndefined();
    expect(await revokeSession(me, laptop.sessionId, phone.sessionId)).toEqual({ ok: true, revoked: 1 });
    expect(await revokeSession(me, laptop.sessionId, phone.sessionId)).toEqual({ ok: false, reason: "not_found" });

    useDevice(phone.token);
    expect(await getCurrentUserId()).toBeNull();
    useDevice(laptop.token);
    expect(await getCurrentUserId()).toBe(me.toString());
  });

  it("log out all other devices keeps only this one — and leaves other users alone", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const laptop = await signIn(me);
    await signIn(me, SAFARI_IPHONE);
    await signIn(me, FIREFOX_LINUX);
    const theirs = await signIn(other);

    expect(await revokeOtherSessions(me, laptop.sessionId)).toEqual({ ok: true, revoked: 2 });
    expect((await listSessions(me, laptop.sessionId)).map((s) => s.sessionId)).toEqual([laptop.sessionId]);
    useDevice(theirs.token);
    expect(await getCurrentUserId()).toBe(other.toString());
  });

  it("revoking is rate limited", async () => {
    startAtFreshRateLimitWindow(SESSION_REVOKE_RATE_LIMIT.windowSeconds);
    const me = await makeUser();
    const laptop = await signIn(me);
    const phone = await signIn(me, SAFARI_IPHONE);
    await seedRateLimit(`session-revoke:${me}`, SESSION_REVOKE_RATE_LIMIT.windowSeconds, SESSION_REVOKE_RATE_LIMIT.limit);
    expect(await revokeSession(me, laptop.sessionId, phone.sessionId)).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await revokeOtherSessions(me, laptop.sessionId)).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("revocation is real on every route", () => {
  it("a revoked device is refused by API routes and can't refresh its realtime token", async () => {
    const me = await makeUser();
    const laptop = await signIn(me);
    const phone = await signIn(me, SAFARI_IPHONE);
    const tokenRequest = () =>
      realtimeTokenRoute.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ topics: [`user:${me}`] }) }) as never);

    useDevice(phone.token);
    expect((await meRoute.GET()).status).toBe(200);
    expect((await tokenRequest()).status).not.toBe(401);

    useDevice(laptop.token);
    const revoked = await sessionRoute.DELETE(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ sessionId: phone.sessionId }) });
    expect(revoked.status).toBe(200);

    useDevice(phone.token);
    expect((await meRoute.GET()).status).toBe(401);
    expect((await tokenRequest()).status).toBe(401);
    expect((await sessionsRoute.GET()).status).toBe(401);
  });

  it("the Devices routes: list with the current one marked, can't touch someone else's session", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const laptop = await signIn(me);
    await signIn(me, SAFARI_IPHONE);
    const theirs = await signIn(other);

    useDevice(laptop.token);
    const list = await (await sessionsRoute.GET()).json();
    expect(list.sessions).toHaveLength(2);
    expect(list.sessions[0]).toMatchObject({ sessionId: laptop.sessionId, current: true });

    const attempt = await sessionRoute.DELETE(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ sessionId: theirs.sessionId }) });
    expect(attempt.status).toBe(404);
    expect((await sessionRoute.DELETE(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ sessionId: laptop.sessionId }) })).status).toBe(400);

    expect(await (await revokeOthersRoute.POST()).json()).toEqual({ revoked: 1 });
    useDevice(theirs.token);
    expect((await meRoute.GET()).status).toBe(200);
  });

  it("signing out revokes that session, so the same token is refused afterwards", async () => {
    const me = await makeUser();
    const { token, sessionId } = await signIn(me);
    useDevice(token);
    expect((await logoutRoute.POST()).status).toBe(200);
    expect((await Session.findById(sessionId).lean())?.revokedAt).toBeInstanceOf(Date);
    expect(jar.has(SESSION_COOKIE_NAME)).toBe(false);

    useDevice(token); // the old cookie, replayed
    expect((await meRoute.GET()).status).toBe(401);
  });
});
