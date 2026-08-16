import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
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

/** Throws-free helper for API routes: returns the userId, but ONLY if the
 * underlying Session record is still valid (not revoked). A signed JWT
 * alone is not sufficient — this is what makes "log out this device" /
 * "log out all other devices" (settings screen) actually take effect
 * immediately, rather than waiting for a 30-day token to expire on its
 * own. */
export async function getCurrentUserId(): Promise<string | null> {
  const session = await getSession();
  if (!session) return null;

  await connectToDatabase();
  const record = await Session.findById(session.sessionId).select("revokedAt");
  if (!record || record.revokedAt) return null;

  // Best-effort — don't fail the request if this write hiccups.
  Session.updateOne({ _id: session.sessionId }, { $set: { lastActiveAt: new Date() } }).catch(() => {});

  return session.userId;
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
}
