import { SignJWT, importJWK, type JWK, type KeyLike } from "jose";
import { Types } from "mongoose";
import { rateLimiter } from "@/server/lib/rate-limit";
import { getChatIfParticipant } from "@/server/services/chat.service";
import { getGroupMembership } from "@/server/services/group-permission.service";
import { getRelationshipState } from "@/server/services/relationship.service";

/**
 * Phase 9 — Supabase Realtime authorization for PRIVATE channels.
 *
 * Beryl has its own auth and keeps membership in MongoDB, so Supabase can't
 * decide on its own who may join `chat:{id}` / `group:{id}`. Instead:
 *   1. The browser asks POST /api/realtime/token for the topics it wants.
 *   2. This service checks each topic against MongoDB (chat participant and
 *      not blocked / current group member) and mints a short-lived JWT that
 *      lists ONLY the permitted topics in a `beryl_topics` claim.
 *   3. The JWT is signed with a key the Supabase project trusts (an imported
 *      ES256 signing key — preferred — or the legacy HS256 JWT secret).
 *   4. An RLS policy on realtime.messages (supabase/realtime-policies.sql)
 *      lets a socket receive a broadcast only when realtime.topic() is in
 *      its token's beryl_topics. There is no INSERT policy, so browsers can
 *      never send on any channel — every event is published server-side.
 *
 * Access is re-checked on every token request; tokens live TOKEN_TTL_SECONDS
 * and the client refreshes before expiry, so someone removed from a group,
 * who left it, or who got blocked loses the topic at the next refresh (at
 * most TOKEN_TTL_SECONDS later). An expired, un-refreshed token disconnects.
 */

export const TOKEN_TTL_SECONDS = 5 * 60;
export const TOKEN_RATE_LIMIT = { limit: 60, windowSeconds: 10 * 60 };
export const MAX_TOPICS_PER_TOKEN = 20;
/** chat:{id} / group:{id} (Phase 9) and user:{id} — your own inbox/notification feed (Phase 11). */
export const REALTIME_TOPIC_REGEX = /^(chat|group|user):([0-9a-f]{24})$/;

type SigningKey = { alg: "ES256"; key: KeyLike | Uint8Array; kid?: string } | { alg: "HS256"; key: Uint8Array };

let cachedKey: { source: string; key: SigningKey } | null = null;

/**
 * Preferred: SUPABASE_REALTIME_JWT_PRIVATE_KEY — a private ES256 JWK (with
 * `kid`) that was imported into the Supabase project as a JWT signing key.
 * Fallback: SUPABASE_JWT_SECRET — the project's legacy HS256 JWT secret.
 */
/**
 * A common mix-up: pasting the legacy anon/service_role API KEY (itself a
 * JWT, "eyJ…") into SUPABASE_JWT_SECRET instead of the project's JWT
 * SECRET. Tokens signed with it fail Realtime's signature check
 * (JwtSignatureError), so refuse it loudly instead of minting bad tokens.
 */
function looksLikeJwt(value: string): boolean {
  return value.startsWith("eyJ") && value.split(".").length === 3;
}

let warnedMisconfigured = false;
function usableLegacySecret(): string | undefined {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) return undefined;
  if (looksLikeJwt(secret)) {
    if (!warnedMisconfigured) {
      warnedMisconfigured = true;
      // eslint-disable-next-line no-console
      console.error(
        "[realtime] SUPABASE_JWT_SECRET contains an API key (a JWT), not the project's JWT secret. " +
          "Realtime will reject tokens signed with it. Use SUPABASE_REALTIME_JWT_PRIVATE_KEY (recommended) — see .env.example."
      );
    }
    return undefined;
  }
  return secret;
}

async function getSigningKey(): Promise<SigningKey | null> {
  const jwkJson = process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY;
  const legacySecret = jwkJson ? undefined : usableLegacySecret();
  const source = jwkJson ? `jwk:${jwkJson.length}` : legacySecret ? `hs:${legacySecret.length}` : "";
  if (!source) return null;
  if (cachedKey?.source === source) return cachedKey.key;

  let key: SigningKey;
  if (jwkJson) {
    const jwk = JSON.parse(jwkJson) as JWK;
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d) {
      throw new Error("SUPABASE_REALTIME_JWT_PRIVATE_KEY must be a private ES256 (EC P-256) JWK.");
    }
    key = { alg: "ES256", key: await importJWK(jwk, "ES256"), kid: jwk.kid };
  } else {
    key = { alg: "HS256", key: new TextEncoder().encode(legacySecret) };
  }
  cachedKey = { source, key };
  return key;
}

export function isRealtimeAuthConfigured(): boolean {
  return Boolean(process.env.SUPABASE_REALTIME_JWT_PRIVATE_KEY || usableLegacySecret());
}

function toId(id: string | Types.ObjectId): Types.ObjectId {
  return typeof id === "string" ? new Types.ObjectId(id) : id;
}

async function canJoinTopic(userId: Types.ObjectId, topic: string): Promise<boolean> {
  const match = REALTIME_TOPIC_REGEX.exec(topic);
  if (!match) return false;
  const [, kind, id] = match as unknown as [string, "chat" | "group" | "user", string];

  // Phase 11: a user topic carries that user's list updates and notifications — only they may join it.
  if (kind === "user") return id === userId.toString();

  if (kind === "group") {
    return (await getGroupMembership(id, userId)).isMember;
  }

  const chat = await getChatIfParticipant(id, userId);
  if (!chat) return false;
  const otherId = chat.participantIds.find((p) => !p.equals(userId));
  if (!otherId) return false;
  // A block in either direction ends live delivery (no new messages can be sent anyway).
  const state = await getRelationshipState(userId, otherId);
  return !state.isBlockedByViewer && !state.isBlockedByTarget;
}

/** Splits requested topics into the ones this user may join right now and the rest. */
export async function authorizeRealtimeTopics(
  userId: string | Types.ObjectId,
  topics: string[]
): Promise<{ granted: string[]; denied: string[] }> {
  const uid = toId(userId);
  const unique = Array.from(new Set(topics));
  const results = await Promise.all(unique.map(async (t) => [t, await canJoinTopic(uid, t)] as const));
  return {
    granted: results.filter(([, ok]) => ok).map(([t]) => t),
    denied: results.filter(([, ok]) => !ok).map(([t]) => t),
  };
}

export async function mintRealtimeToken(
  userId: string,
  topics: string[],
  now: number = Date.now()
): Promise<{ token: string; expiresAt: number }> {
  const signingKey = await getSigningKey();
  if (!signingKey) throw new Error("Realtime token signing is not configured.");

  const iat = Math.floor(now / 1000);
  const exp = iat + TOKEN_TTL_SECONDS;
  const header =
    signingKey.alg === "ES256"
      ? { alg: "ES256", typ: "JWT", ...(signingKey.kid ? { kid: signingKey.kid } : {}) }
      : { alg: "HS256", typ: "JWT" };

  const token = await new SignJWT({ role: "authenticated", beryl_topics: topics })
    .setProtectedHeader(header)
    .setSubject(userId)
    .setAudience("authenticated")
    .setIssuer("beryl")
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(signingKey.key);

  return { token, expiresAt: exp * 1000 };
}

export type IssueRealtimeTokenResult =
  | { ok: true; token: string; expiresAt: number; topics: string[]; denied: string[] }
  | { ok: false; reason: "not_configured" | "invalid_topics" }
  | { ok: false; reason: "forbidden"; denied: string[] }
  | { ok: false; reason: "rate_limited"; resetAt: Date };

export async function issueRealtimeToken(
  userId: string | Types.ObjectId,
  topics: string[]
): Promise<IssueRealtimeTokenResult> {
  if (!isRealtimeAuthConfigured()) return { ok: false, reason: "not_configured" };
  if (topics.length === 0 || topics.length > MAX_TOPICS_PER_TOKEN || topics.some((t) => !REALTIME_TOPIC_REGEX.test(t))) {
    return { ok: false, reason: "invalid_topics" };
  }

  const uid = toId(userId);
  const limit = await rateLimiter.consume(`realtime-token:${uid}`, TOKEN_RATE_LIMIT.limit, TOKEN_RATE_LIMIT.windowSeconds);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", resetAt: limit.resetAt };

  const { granted, denied } = await authorizeRealtimeTopics(uid, topics);
  if (granted.length === 0) return { ok: false, reason: "forbidden", denied };

  const { token, expiresAt } = await mintRealtimeToken(uid.toString(), granted);
  return { ok: true, token, expiresAt, topics: granted, denied };
}
