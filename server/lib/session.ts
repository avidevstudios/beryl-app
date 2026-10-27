import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { Session } from "@/models/Misc";

const SESSION_COOKIE = "beryl_session";
const alg = "HS256";

function getSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "AUTH_SECRET is not set (or is too short). Generate one with `openssl rand -base64 32` and put it in .env.local."
    );
  }
  return new TextEncoder().encode(secret);
}

export interface SessionPayload {
  userId: string;
  sessionId: string;
}

export async function createSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(getSecret());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    if (typeof payload.userId !== "string" || typeof payload.sessionId !== "string") return null;
    return { userId: payload.userId, sessionId: payload.sessionId };
  } catch {
    return null;
  }
}

/** Reads and verifies the session cookie for the current request (Server Components / Route Handlers). */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

/** How stale lastActiveAt may get before a request refreshes it — keeps most requests to a single read. */
export const LAST_ACTIVE_WRITE_INTERVAL_MS = 5 * 60 * 1000;

/**
 * The signed-in session for this request, but ONLY if its Session record
 * is still valid (exists, belongs to the token's user, not revoked). A
 * signed JWT alone is not sufficient — this is what makes "log out this
 * device" / "log out all other devices" (Settings → Devices) take effect
 * on the very next request, rather than when a 30-day token expires.
 *
 * Cost: one indexed _id lookup per request; lastActiveAt is written at
 * most every LAST_ACTIVE_WRITE_INTERVAL_MS, never awaited.
 */
export async function getCurrentSession(): Promise<SessionPayload | null> {
  const session = await getSession();
  if (!session || !Types.ObjectId.isValid(session.sessionId)) return null;

  await connectToDatabase();
  const record = await Session.findById(session.sessionId).select("userId revokedAt lastActiveAt").lean();
  if (!record || record.revokedAt || record.userId.toString() !== session.userId) return null;

  const now = Date.now();
  if (!record.lastActiveAt || now - record.lastActiveAt.getTime() > LAST_ACTIVE_WRITE_INTERVAL_MS) {
    // Best-effort — don't fail the request if this write hiccups.
    Session.updateOne({ _id: record._id, revokedAt: { $exists: false } }, { $set: { lastActiveAt: new Date(now) } }).catch(() => {});
  }

  return session;
}

/** Throws-free helper for API routes and pages: the signed-in userId, or null (see getCurrentSession). */
export async function getCurrentUserId(): Promise<string | null> {
  return (await getCurrentSession())?.userId ?? null;
}

export async function setSessionCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export const SESSION_COOKIE_NAME = SESSION_COOKIE;

const PENDING_SIGNUP_COOKIE = "beryl_pending_signup";

export interface PendingSignupPayload {
  email: string;
}

/**
 * Issued once an OTP is successfully verified for an email with no
 * existing account. Short-lived (15 min) and scoped to exactly one
 * purpose: proving to /api/auth/complete-profile that this email was
 * just OTP-verified, without needing to re-send/re-check a code. It is
 * NOT a session token and cannot be used to authenticate as an existing
 * user — complete-profile only ever creates a brand new account from it.
 */
export async function createPendingSignupToken(email: string): Promise<string> {
  return new SignJWT({ email, purpose: "pending_signup" })
    .setProtectedHeader({ alg })
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(getSecret());
}

export async function verifyPendingSignupToken(token: string): Promise<PendingSignupPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    if (payload.purpose !== "pending_signup" || typeof payload.email !== "string") return null;
    return { email: payload.email };
  } catch {
    return null;
  }
}

export async function setPendingSignupCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(PENDING_SIGNUP_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 15,
  });
}

export async function getPendingSignupEmail(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(PENDING_SIGNUP_COOKIE)?.value;
  if (!token) return null;
  const payload = await verifyPendingSignupToken(token);
  return payload?.email ?? null;
}

export async function clearPendingSignupCookie(): Promise<void> {
  const store = await cookies();
  store.delete(PENDING_SIGNUP_COOKIE);
  store.delete(PENDING_WALLET_COOKIE);
}

const PENDING_WALLET_COOKIE = "beryl_pending_wallet";

export interface PendingWalletPayload {
  chain: "ethereum" | "solana";
  address: string;
  kind: "eoa" | "contract";
}

/**
 * Phase W-1: like the pending-signup token, but for a wallet that just
 * proved itself (a signed Sign-In with Ethereum or Solana message) and
 * isn't tied to any account yet. 15 minutes, one purpose: letting
 * complete-profile make a new account for that wallet. Never a session.
 */
export async function createPendingWalletToken(p: PendingWalletPayload): Promise<string> {
  return new SignJWT({ ...p, purpose: "pending_wallet_signup" })
    .setProtectedHeader({ alg })
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(getSecret());
}

export async function verifyPendingWalletToken(token: string): Promise<PendingWalletPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    if (payload.purpose !== "pending_wallet_signup" || (payload.chain !== "ethereum" && payload.chain !== "solana") || typeof payload.address !== "string") return null;
    return { chain: payload.chain, address: payload.address, kind: payload.kind === "contract" ? "contract" : "eoa" };
  } catch {
    return null;
  }
}

export async function setPendingWalletCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(PENDING_WALLET_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 15,
  });
}

export async function getPendingWallet(): Promise<PendingWalletPayload | null> {
  const store = await cookies();
  const token = store.get(PENDING_WALLET_COOKIE)?.value;
  return token ? verifyPendingWalletToken(token) : null;
}
