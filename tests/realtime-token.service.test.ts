import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { randomUUID } from "crypto";
import { Types } from "mongoose";
import { exportJWK, generateKeyPair, jwtVerify, decodeProtectedHeader, type KeyLike } from "jose";
import { User } from "@/models/User";
import { Follow, Block } from "@/models/Relationship";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { createGroup, removeGroupMember, leaveGroup } from "@/server/services/group.service";
import {
  issueRealtimeToken,
  authorizeRealtimeTopics,
  TOKEN_TTL_SECONDS,
  TOKEN_RATE_LIMIT,
} from "@/server/services/realtime/realtime-token.service";
import { startAtFreshRateLimitWindow } from "./helpers/rate-limit-window";

let publicKey: KeyLike;
let kid: string;
let privateJwkJson: string;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  publicKey = pair.publicKey;
  kid = randomUUID();
  privateJwkJson = JSON.stringify({ ...(await exportJWK(pair.privateKey)), kid, alg: "ES256" });
});

beforeEach(() => {
  process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY = privateJwkJson;
  delete process.env.SUPABASE_JWT_SECRET;
});

afterAll(() => {
  delete process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY;
  delete process.env.SUPABASE_JWT_SECRET;
});

async function makeUser() {
  const id = new Types.ObjectId();
  await User.create({
    _id: id,
    email: `${id}@test.dev`,
    username: `user_${id.toString().slice(-6)}`,
    name: "Test User",
  });
  return id;
}

async function makeFriendChat() {
  const a = await makeUser();
  const b = await makeUser();
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
  const created = await findOrCreateChat(a, b);
  if (!created.ok) throw new Error("setup failed");
  return { a, b, topic: `chat:${created.chatId}` };
}

async function makeGroupTopic(creator: Types.ObjectId, members: Types.ObjectId[]) {
  const created = await createGroup(creator, { name: "G", memberIds: members });
  if (!created.ok) throw new Error("setup failed");
  return { groupId: created.groupId, topic: `group:${created.groupId}` };
}

describe("issueRealtimeToken", () => {
  it("gives a chat participant a short-lived ES256 token scoped to exactly that topic", async () => {
    const { a, topic } = await makeFriendChat();
    const result = await issueRealtimeToken(a, [topic]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.topics).toEqual([topic]);
    expect(result.denied).toEqual([]);

    const header = decodeProtectedHeader(result.token);
    expect(header).toMatchObject({ alg: "ES256", kid });

    const { payload } = await jwtVerify(result.token, publicKey, { audience: "authenticated", issuer: "beryl" });
    expect(payload.sub).toBe(a.toString());
    expect(payload.role).toBe("authenticated");
    expect(payload.beryl_topics).toEqual([topic]);
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(TOKEN_TTL_SECONDS);
    expect(Math.abs(result.expiresAt - (payload.exp ?? 0) * 1000)).toBe(0);
  });

  it("denies a non-participant entirely (403-style forbidden, no token)", async () => {
    const { topic } = await makeFriendChat();
    const outsider = await makeUser();
    expect(await issueRealtimeToken(outsider, [topic])).toEqual({ ok: false, reason: "forbidden", denied: [topic] });
  });

  it("only grants the permitted topics when some requested ones aren't", async () => {
    const { a, topic: mine } = await makeFriendChat();
    const { topic: theirs } = await makeFriendChat();
    const result = await issueRealtimeToken(a, [mine, theirs]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.topics).toEqual([mine]);
    expect(result.denied).toEqual([theirs]);
    const { payload } = await jwtVerify(result.token, publicKey);
    expect(payload.beryl_topics).toEqual([mine]);
  });

  it("denies a chat participant once either side has blocked the other", async () => {
    const { a, b, topic } = await makeFriendChat();
    expect((await issueRealtimeToken(a, [topic])).ok).toBe(true);

    await Block.create({ blockerId: b, blockedId: a });
    expect(await issueRealtimeToken(a, [topic])).toEqual({ ok: false, reason: "forbidden", denied: [topic] });
    expect(await issueRealtimeToken(b, [topic])).toEqual({ ok: false, reason: "forbidden", denied: [topic] });
  });

  it("grants group members and denies non-members", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const outsider = await makeUser();
    const { topic } = await makeGroupTopic(creator, [member]);

    expect((await issueRealtimeToken(member, [topic])).ok).toBe(true);
    expect(await issueRealtimeToken(outsider, [topic])).toEqual({ ok: false, reason: "forbidden", denied: [topic] });
  });

  it("a removed group member loses access at the next token request", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const { groupId, topic } = await makeGroupTopic(creator, [member]);
    expect((await issueRealtimeToken(member, [topic])).ok).toBe(true);

    await removeGroupMember(groupId, creator, member);
    expect(await issueRealtimeToken(member, [topic])).toEqual({ ok: false, reason: "forbidden", denied: [topic] });
  });

  it("a member who left loses access at the next token request", async () => {
    const creator = await makeUser();
    const member = await makeUser();
    const { groupId, topic } = await makeGroupTopic(creator, [member]);
    await leaveGroup(groupId, member);
    expect(await issueRealtimeToken(member, [topic])).toEqual({ ok: false, reason: "forbidden", denied: [topic] });
  });

  it("grants your own user:{id} topic and denies anyone else's (Phase 11)", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const own = await issueRealtimeToken(me, [`user:${me}`]);
    expect(own.ok && own.topics).toEqual([`user:${me}`]);

    expect(await issueRealtimeToken(me, [`user:${other}`])).toEqual({ ok: false, reason: "forbidden", denied: [`user:${other}`] });
    const mixed = await authorizeRealtimeTopics(me, [`user:${me}`, `user:${other}`]);
    expect(mixed).toEqual({ granted: [`user:${me}`], denied: [`user:${other}`] });
  });

  it("rejects malformed topics and empty / oversized topic lists", async () => {
    const user = await makeUser();
    expect(await issueRealtimeToken(user, [])).toEqual({ ok: false, reason: "invalid_topics" });
    expect(await issueRealtimeToken(user, ["chat:*"])).toEqual({ ok: false, reason: "invalid_topics" });
    expect(await issueRealtimeToken(user, ["realtime:chat:abc"])).toEqual({ ok: false, reason: "invalid_topics" });
    const tooMany = Array.from({ length: 21 }, () => `chat:${new Types.ObjectId().toString()}`);
    expect(await issueRealtimeToken(user, tooMany)).toEqual({ ok: false, reason: "invalid_topics" });
  });

  it("is rate-limited per user with the shared limiter", async () => {
    // Fixed-window limiter: start at the beginning of a window so a slow run can't straddle a boundary.
    startAtFreshRateLimitWindow(TOKEN_RATE_LIMIT.windowSeconds);
    const { a, topic } = await makeFriendChat();
    for (let i = 0; i < TOKEN_RATE_LIMIT.limit; i++) {
      expect((await issueRealtimeToken(a, [topic])).ok).toBe(true);
    }
    const blocked = await issueRealtimeToken(a, [topic]);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("rate_limited");
  });

  it("reports not_configured (no token, no fallback to public channels) when no signing key is set", async () => {
    delete process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY;
    const { a, topic } = await makeFriendChat();
    expect(await issueRealtimeToken(a, [topic])).toEqual({ ok: false, reason: "not_configured" });
  });

  it("falls back to the legacy HS256 JWT secret when no ES256 key is configured", async () => {
    delete process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY;
    process.env.SUPABASE_JWT_SECRET = "legacy-test-secret-legacy-test-secret-123";
    const { a, topic } = await makeFriendChat();
    const result = await issueRealtimeToken(a, [topic]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(decodeProtectedHeader(result.token).alg).toBe("HS256");
    const { payload } = await jwtVerify(result.token, new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
    expect(payload.beryl_topics).toEqual([topic]);
  });
});

describe("signing-key misconfiguration (Phase 9 bugfix)", () => {
  it("refuses an API key (a JWT) pasted into SUPABASE_JWT_SECRET instead of minting tokens Realtime would reject", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY;
    // Shape of a legacy service_role API key: header.payload.signature, "eyJ…".
    process.env.SUPABASE_JWT_SECRET = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl";
    const { a, topic } = await makeFriendChat();
    expect(await issueRealtimeToken(a, [topic])).toEqual({ ok: false, reason: "not_configured" });
    vi.restoreAllMocks();
  });
});

describe("authorizeRealtimeTopics", () => {
  it("dedupes and splits topics into granted / denied", async () => {
    const { a, topic } = await makeFriendChat();
    const stranger = `group:${new Types.ObjectId().toString()}`;
    expect(await authorizeRealtimeTopics(a, [topic, topic, stranger])).toEqual({ granted: [topic], denied: [stranger] });
  });
});
