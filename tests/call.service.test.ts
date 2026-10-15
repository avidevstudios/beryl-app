import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "crypto";
import { Types } from "mongoose";
import { NextRequest } from "next/server";
import { User } from "@/models/User";
import { Call, CallLine, Notification } from "@/models/Misc";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import {
  startCall,
  acceptCall,
  declineCall,
  endCall,
  heartbeatCall,
  getCall,
  getActiveCall,
  listCalls,
  relaySignal,
  getIceServers,
  turnCredentials,
  RING_TIMEOUT_SECONDS,
  CALL_STALE_SECONDS,
  CALL_SIGNAL_RATE_LIMIT,
} from "@/server/services/call.service";
import { listNotifications, NOTIFICATION_COOLDOWN_SECONDS } from "@/server/services/notification.service";
import { getCapturedRealtimeEvents, clearCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import { callSignalSchema, MAX_SDP_LENGTH } from "@/validators/call";
import { getCurrentUserId } from "@/server/lib/session";
import { POST as signalRoute } from "@/app/api/calls/[callId]/signal/route";
import { GET as iceRoute } from "@/app/api/calls/[callId]/ice-servers/route";
import { POST as startRoute } from "@/app/api/calls/route";
import { startAtFreshRateLimitWindow, seedRateLimit } from "./helpers/rate-limit-window";

vi.mock("@/server/lib/session", () => ({ getCurrentUserId: vi.fn() }));

const DEVICE_A = "device-aaaa-1111";
const DEVICE_B = "device-bbbb-2222";

async function makeUser(name = "Test User") {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name,
    phoneNumber: `+1555${id.toString().slice(-7)}`,
  });
  return id;
}

async function friends(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

async function pair(names: [string, string] = ["Caller", "Callee"]) {
  const a = await makeUser(names[0]);
  const b = await makeUser(names[1]);
  await friends(a, b);
  return { a, b };
}

async function ringing(a: Types.ObjectId, b: Types.ObjectId, type: "voice" | "video" = "voice") {
  const started = await startCall(a, b, type, DEVICE_A);
  if (!started.ok) throw new Error(`start failed: ${started.reason}`);
  return started.call.callId;
}

async function connected(a: Types.ObjectId, b: Types.ObjectId) {
  const callId = await ringing(a, b);
  const accepted = await acceptCall(callId, b, DEVICE_B);
  if (!accepted.ok) throw new Error("accept failed");
  return callId;
}

const events = (userId: Types.ObjectId, event: string) =>
  getCapturedRealtimeEvents().filter((e) => e.channel === `user:${userId}` && e.event === event);
const statusOf = async (callId: string) => (await Call.findById(callId).lean())?.status;
const lines = () => CallLine.countDocuments({});

beforeAll(async () => {
  await Promise.all([CallLine.createIndexes(), Notification.createIndexes()]);
});
beforeEach(() => clearCapturedRealtimeEvents());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete process.env.TURN_URLS;
  delete process.env.TURN_SHARED_SECRET;
  delete process.env.TURN_CREDENTIAL_TTL_SECONDS;
});

describe("starting a call", () => {
  it("rings the callee live on user:{id} and holds a line for both", async () => {
    const { a, b } = await pair();
    const started = await startCall(a, b, "video", DEVICE_A);
    expect(started).toMatchObject({ ok: true, call: { status: "ringing", type: "video", direction: "outgoing", peer: { name: "Callee" } } });
    const [incoming] = events(b, "call:incoming");
    expect(incoming?.payload).toMatchObject({ call: { direction: "incoming", type: "video", peer: { name: "Caller" } } });
    expect(await lines()).toBe(2);
  });

  it("is authorized by canCall: not yourself, not across a block, not past the callee's privacy", async () => {
    const { a, b } = await pair();
    const stranger = await makeUser();
    expect(await startCall(a, a, "voice", DEVICE_A)).toEqual({ ok: false, reason: "self" });
    expect(await startCall(a, stranger, "voice", DEVICE_A)).toMatchObject({ ok: false });
    await Block.create({ blockerId: b, blockedId: a });
    expect(await startCall(a, b, "voice", DEVICE_A)).toMatchObject({ ok: false, reason: "blocked_by_target" });
    expect(await Call.countDocuments({})).toBe(0);
    expect(await lines()).toBe(0);
  });

  it("calling someone already in a call is busy: recorded, the caller is freed, the callee gets a missed call", async () => {
    const { a, b } = await pair(["Ann", "Bob"]);
    const cat = await makeUser("Cat");
    await friends(cat, b);
    await connected(a, b);

    const busy = await startCall(cat, b, "voice", DEVICE_A);
    expect(busy).toMatchObject({ ok: false, reason: "busy" });
    if (busy.ok || busy.reason !== "busy") throw new Error("expected busy");
    expect(await statusOf((busy as { callId: string }).callId)).toBe("busy");
    expect(await CallLine.exists({ userId: cat })).toBeNull();
    expect((await listNotifications(b)).items).toMatchObject([{ type: "missed_call", actor: { name: "Cat" }, href: "/calls" }]);
  });

  it("you can't start a second call while in one", async () => {
    const { a, b } = await pair();
    const c = await makeUser();
    await friends(a, c);
    await ringing(a, b);
    expect(await startCall(a, c, "voice", DEVICE_A)).toEqual({ ok: false, reason: "already_in_call" });
  });

  it("a line left on a finished call is reclaimed", async () => {
    const { a, b } = await pair();
    const callId = await ringing(a, b);
    await Call.updateOne({ _id: callId }, { $set: { status: "ended" } }); // a crash before the lines were released
    expect(await lines()).toBe(2);
    expect(await startCall(a, b, "voice", DEVICE_A)).toMatchObject({ ok: true });
  });
});

describe("accept / decline / end", () => {
  it("only the callee can accept; both sides hear call:accepted with the answering tab", async () => {
    const { a, b } = await pair();
    const outsider = await makeUser();
    const callId = await ringing(a, b);

    expect(await acceptCall(callId, outsider, DEVICE_B)).toEqual({ ok: false, reason: "not_found" });
    expect(await acceptCall(callId, a, DEVICE_B)).toEqual({ ok: false, reason: "not_found" });
    expect(await acceptCall(callId, b, DEVICE_B)).toMatchObject({ ok: true, call: { status: "accepted" } });
    for (const user of [a, b]) {
      expect(events(user, "call:accepted")[0]?.payload).toEqual({ callId, calleeDeviceId: DEVICE_B });
    }
  });

  it("two tabs accepting at once: exactly one wins", async () => {
    const { a, b } = await pair();
    const callId = await ringing(a, b);
    const results = await Promise.all([acceptCall(callId, b, DEVICE_B), acceptCall(callId, b, "device-cccc-3333")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "not_ringing" });
  });

  it("decline (callee only) frees both lines, tells both sides, and is not a missed call", async () => {
    const { a, b } = await pair();
    const callId = await ringing(a, b);
    expect(await declineCall(callId, a)).toEqual({ ok: false, reason: "not_found" });
    expect(await declineCall(callId, b)).toMatchObject({ ok: true, call: { status: "declined" } });
    expect(await lines()).toBe(0);
    expect(events(a, "call:ended")[0]?.payload).toMatchObject({ callId, status: "declined" });
    expect(events(b, "call:ended")).toHaveLength(1);
    expect(await Notification.countDocuments({ type: "missed_call" })).toBe(0);
    expect(await acceptCall(callId, b, DEVICE_B)).toEqual({ ok: false, reason: "not_ringing" });
  });

  it("the caller hanging up while ringing cancels it — a missed call for the callee", async () => {
    const { a, b } = await pair();
    const callId = await ringing(a, b, "video");
    expect(await endCall(callId, a)).toMatchObject({ ok: true, call: { status: "cancelled" } });
    expect((await listNotifications(b)).items).toMatchObject([{ type: "missed_call", callType: "video" }]);
  });

  it("ending an accepted call records the duration; a second end (another tab) gets not_active", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { a, b } = await pair();
    const callId = await connected(a, b);
    vi.setSystemTime(Date.now() + 30_000);
    await heartbeatCall(callId, a);
    await heartbeatCall(callId, b);
    vi.setSystemTime(Date.now() + 12_000);

    const results = await Promise.all([endCall(callId, a), endCall(callId, b)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: "not_active" });
    const call = await Call.findById(callId).lean();
    expect(call).toMatchObject({ status: "ended", durationSeconds: 42 });
    expect(await lines()).toBe(0);
    expect(await Notification.countDocuments({ type: "missed_call" })).toBe(0);
  });

  it("a non-participant can't end, read or heartbeat a call", async () => {
    const { a, b } = await pair();
    const outsider = await makeUser();
    const callId = await connected(a, b);
    expect(await endCall(callId, outsider)).toEqual({ ok: false, reason: "not_found" });
    expect(await getCall(callId, outsider)).toBeNull();
    expect(await heartbeatCall(callId, outsider)).toEqual({ ok: false });
    expect(await statusOf(callId)).toBe("accepted");
  });
});

describe("timeouts (lazy, no background worker)", () => {
  it("ringing past the timeout becomes missed — even with the caller's tab gone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { a, b } = await pair();
    const callId = await ringing(a, b);
    vi.setSystemTime(Date.now() + (RING_TIMEOUT_SECONDS + 1) * 1000);

    // Nobody touches the call except the callee's tab asking after its timer.
    expect(await getCall(callId, b)).toMatchObject({ status: "missed" });
    expect(await lines()).toBe(0);
    expect(events(a, "call:ended")[0]?.payload).toMatchObject({ status: "missed" });
    expect((await listNotifications(b)).items.map((n) => n.type)).toEqual(["missed_call"]);
    expect(await acceptCall(callId, b, DEVICE_B)).toEqual({ ok: false, reason: "not_ringing" });
  });

  it("an accept that arrives after the timeout is refused and the call is missed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { a, b } = await pair();
    const callId = await ringing(a, b);
    vi.setSystemTime(Date.now() + (RING_TIMEOUT_SECONDS + 1) * 1000);
    expect(await acceptCall(callId, b, DEVICE_B)).toEqual({ ok: false, reason: "not_ringing" });
    expect(await statusOf(callId)).toBe("missed");
  });

  it("an accepted call ends when one side stops heart-beating; heartbeats keep it alive", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { a, b } = await pair();
    const callId = await connected(a, b);

    for (let i = 0; i < 4; i++) {
      vi.setSystemTime(Date.now() + 15_000);
      await heartbeatCall(callId, a);
      await heartbeatCall(callId, b);
    }
    expect(await getActiveCall(a)).toMatchObject({ callId, status: "accepted" });

    vi.setSystemTime(Date.now() + 15_000);
    await heartbeatCall(callId, a); // b's tab closed
    vi.setSystemTime(Date.now() + CALL_STALE_SECONDS * 1000);
    expect(await getActiveCall(a)).toBeNull();
    expect(await Call.findById(callId).lean()).toMatchObject({ status: "ended", durationSeconds: 60 });
  });
});

describe("history", () => {
  it("All / Missed / Incoming / Outgoing from each side, newest first", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { a, b } = await pair(["Ann", "Bob"]);
    const tick = () => vi.setSystemTime(Date.now() + 1000);

    const out1 = await connected(a, b); // a → b, completed
    await endCall(out1, a);
    tick();
    const missed = await ringing(a, b); // a → b, cancelled (b missed it)
    await endCall(missed, a);
    tick();
    const incoming = await ringing(b, a, "video"); // b → a, declined
    await declineCall(incoming, a);
    tick();
    await ringing(a, b); // still ringing: not history yet

    const ids = async (user: Types.ObjectId, filter: "all" | "missed" | "incoming" | "outgoing") =>
      (await listCalls(user, { filter })).items.map((c) => c.callId);
    expect(await ids(a, "all")).toEqual([incoming, missed, out1]);
    expect(await ids(a, "outgoing")).toEqual([missed, out1]);
    expect(await ids(a, "incoming")).toEqual([incoming]);
    expect(await ids(a, "missed")).toEqual([]);
    expect(await ids(b, "missed")).toEqual([missed]);
    expect(await ids(b, "incoming")).toEqual([missed, out1]);

    const [first] = (await listCalls(a, { filter: "all" })).items;
    expect(first).toMatchObject({ direction: "incoming", type: "video", status: "declined", peer: { name: "Bob" } });
  });

  it("paginates with a cursor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { a, b } = await pair();
    for (let i = 0; i < 3; i++) {
      await endCall(await ringing(a, b), a);
      vi.setSystemTime(Date.now() + 1000);
    }
    const page1 = await listCalls(a, { limit: 2 });
    expect(page1.items).toHaveLength(2);
    const page2 = await listCalls(a, { limit: 2, cursor: page1.nextCursor });
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
  });

  it("missed-call notifications: one row per caller, and repeats inside the cooldown stay quiet", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(NOTIFICATION_COOLDOWN_SECONDS);
    const { a, b } = await pair();
    await endCall(await ringing(a, b), a);
    await endCall(await ringing(a, b), a);
    expect(await Notification.countDocuments({ userId: b, type: "missed_call" })).toBe(1);
    expect(events(b, "notification:new")).toHaveLength(1);
  });
});

describe("signaling relay", () => {
  const offer = { type: "offer" as const, sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" };

  it("forwards to the other participant's tab — accepted calls and participants only", async () => {
    const { a, b } = await pair();
    const outsider = await makeUser();
    const callId = await ringing(a, b);
    expect(await relaySignal(callId, a, offer)).toEqual({ ok: false, reason: "not_active" });

    await acceptCall(callId, b, DEVICE_B);
    expect(await relaySignal(callId, outsider, offer)).toEqual({ ok: false, reason: "not_found" });
    expect(await relaySignal(callId, a, offer)).toEqual({ ok: true });
    expect(events(b, "call:signal")[0]?.payload).toEqual({ callId, toDevice: DEVICE_B, signal: offer });

    const candidates = { type: "candidates" as const, candidates: [{ candidate: "candidate:1 1 udp 1 10.0.0.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 }] };
    expect(await relaySignal(callId, b, candidates)).toEqual({ ok: true });
    expect(events(a, "call:signal")[0]?.payload).toEqual({ callId, toDevice: DEVICE_A, signal: candidates });
  });

  it("never logs SDP or candidates", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { a, b } = await pair();
    const callId = await connected(a, b);
    await relaySignal(callId, a, offer);
    const printed = log.mock.calls.flat().map(String).join("\n");
    expect(printed).toContain("call:signal");
    expect(printed).not.toContain("127.0.0.1");
  });

  it("is rate limited", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(CALL_SIGNAL_RATE_LIMIT.windowSeconds);
    const { a, b } = await pair();
    const callId = await connected(a, b);
    // The limiter starts one short of its limit: the next signal is the last allowed, the one after is refused.
    await seedRateLimit(`call-signal:${a}:${callId}`, CALL_SIGNAL_RATE_LIMIT.windowSeconds, CALL_SIGNAL_RATE_LIMIT.limit - 1);
    expect(await relaySignal(callId, a, offer)).toEqual({ ok: true });
    expect(await relaySignal(callId, a, offer)).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("the route validates and size-limits the payload", async () => {
    const { a, b } = await pair();
    const callId = await connected(a, b);
    vi.mocked(getCurrentUserId).mockResolvedValue(a.toString());
    const post = (body: unknown) =>
      signalRoute(new NextRequest(`http://localhost/api/calls/${callId}/signal`, { method: "POST", body: JSON.stringify(body) }), {
        params: Promise.resolve({ callId }),
      });

    expect((await post(offer)).status).toBe(200);
    expect((await post({ type: "offer", sdp: "x".repeat(MAX_SDP_LENGTH + 1) })).status).toBe(400);
    expect((await post({ type: "candidates", candidates: Array.from({ length: 51 }, () => ({ candidate: "c" })) })).status).toBe(400);
    expect((await post({ type: "hello" })).status).toBe(400);
    expect(callSignalSchema.safeParse({ type: "answer", sdp: "v=0" }).success).toBe(true);

    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await post(offer)).status).toBe(401);
  });
});

describe("ICE servers", () => {
  it("participants of an active call only; public STUN by default", async () => {
    const { a, b } = await pair();
    const outsider = await makeUser();
    const callId = await ringing(a, b);
    expect(await getIceServers(callId, outsider)).toEqual({ ok: false, reason: "not_found" });
    const result = await getIceServers(callId, b);
    expect(result).toMatchObject({ ok: true, expiresAt: null });
    if (!result.ok) throw new Error("expected ok");
    expect(result.iceServers).toHaveLength(1);
    expect(result.iceServers[0]?.urls[0]).toMatch(/^stun:/);

    await endCall(callId, a);
    expect(await getIceServers(callId, a)).toEqual({ ok: false, reason: "not_active" });
  });

  it("adds TURN with time-limited credentials when configured", async () => {
    process.env.TURN_URLS = "turn:turn.example.test:3478,turns:turn.example.test:5349";
    process.env.TURN_SHARED_SECRET = "test-shared-secret";
    process.env.TURN_CREDENTIAL_TTL_SECONDS = "600";
    const { a, b } = await pair();
    const callId = await ringing(a, b);

    const before = Date.now();
    const result = await getIceServers(callId, a);
    if (!result.ok) throw new Error("expected ok");
    const turn = result.iceServers[1]!;
    expect(turn.urls).toEqual(["turn:turn.example.test:3478", "turns:turn.example.test:5349"]);
    const [expiry, user] = turn.username!.split(":");
    expect(user).toBe(a.toString());
    expect(Number(expiry) * 1000 - before).toBeGreaterThan(590_000);
    expect(Number(expiry) * 1000 - before).toBeLessThanOrEqual(601_000);
    expect(result.expiresAt).toBe(Number(expiry) * 1000);
    expect(turn.credential).toBe(createHmac("sha1", "test-shared-secret").update(turn.username!).digest("base64"));
  });

  it("credentials carry their own expiry", () => {
    const now = Date.UTC(2026, 0, 1);
    const creds = turnCredentials("u1", "s", 3600, now);
    expect(creds.username).toBe(`${now / 1000 + 3600}:u1`);
    expect(creds.expiresAt).toBe(now + 3600_000);
    expect(turnCredentials("u1", "s", 3600, now + 1000).credential).not.toBe(creds.credential);
  });

  it("the route is never cached", async () => {
    const { a, b } = await pair();
    const callId = await ringing(a, b);
    vi.mocked(getCurrentUserId).mockResolvedValue(a.toString());
    const res = await iceRoute(new NextRequest(`http://localhost/api/calls/${callId}/ice-servers`), { params: Promise.resolve({ callId }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("start route", () => {
  it("maps busy and privacy refusals to plain messages", async () => {
    const { a, b } = await pair();
    const stranger = await makeUser();
    vi.mocked(getCurrentUserId).mockResolvedValue(a.toString());
    const post = (calleeId: Types.ObjectId) =>
      startRoute(
        new NextRequest("http://localhost/api/calls", {
          method: "POST",
          body: JSON.stringify({ calleeId: calleeId.toString(), type: "voice", deviceId: DEVICE_A }),
        })
      );
    const refused = await post(stranger);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toBe("You can't call this person.");
    expect((await post(b)).status).toBe(200);
  });
});
