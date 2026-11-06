import { Types } from "mongoose";
import { isDemoAccount } from "@/server/demo/realm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Session } from "@/models/Misc";
import { AdminUser, type IAdminUser } from "@/models/admin/AdminUser";
import { AdminChallenge, AdminCredential, AdminSession, AdminSetupCode, type IAdminSession } from "@/models/admin/AdminAuth";
import { rateLimiter } from "@/server/lib/rate-limit";
import { passkeySite } from "@/server/beryva/config";
import { audit } from "@/server/admin/audit";
import {
  base32Encode,
  newSetupCode,
  newTotpSecret,
  normalizeSetupCode,
  openSecret,
  otpauthUri,
  randomToken,
  sameHash,
  sealSecret,
  sha256Hex,
  verifyTotp,
} from "@/server/admin/crypto";
import {
  ADMIN_CHALLENGE_MINUTES,
  ADMIN_IDLE_MINUTES,
  ADMIN_MAX_HOURS,
  ADMIN_RATE_LIMITS,
  ADMIN_ROLES,
  ADMIN_SETUP_CODE_HOURS,
  type AdminRole,
} from "@/lib/admin/config";

/**
 * Phase A-1: getting into the admin console.
 *
 * 1. Admins exist only through `npm run admin:grant <email> <role>`
 *    (grantAdmin below), which prints a one-time setup code. There's no
 *    sign-up and no route that makes an admin.
 * 2. Every visit needs the normal Beryl sign-in plus a fresh step-up: a
 *    passkey, or a 6-digit authenticator code. The first factor can only be
 *    set up with the setup code, so a stolen Beryl session can't add its own.
 * 3. A step-up opens an admin session bound to that Beryl session. It ends
 *    after ADMIN_IDLE_MINUTES without a request, after ADMIN_MAX_HOURS in any
 *    case, when the Beryl session is logged out, or when the admin is revoked.
 *
 * Every step is in the admin audit log.
 */

export type AuthReason =
  | "not_admin"
  | "rate_limited"
  | "setup_required"
  | "setup_code_invalid"
  | "already_set_up"
  | "challenge_invalid"
  | "passkey_failed"
  | "code_invalid"
  | "no_factor"
  | "server_misconfigured";

export type AuthFailure = { ok: false; reason: AuthReason; message: string; resetAt?: Date };

const MESSAGES: Record<AuthReason, string> = {
  not_admin: "This account isn't an admin.",
  rate_limited: "Too many tries. Wait a few minutes and try again.",
  setup_required: "Set up a passkey or an authenticator app first.",
  setup_code_invalid: "That setup code isn't right, expired or was already used. Ask the owner to run the grant command again.",
  already_set_up: "You've already set up a way in. Use it to continue.",
  challenge_invalid: "That request expired or was already used. Start again.",
  passkey_failed: "That passkey couldn't be checked. Try again.",
  code_invalid: "That code isn't right, or it was already used. Wait for the next one and try again.",
  no_factor: "You haven't set that up.",
  server_misconfigured: "The admin console isn't set up on this server yet (ADMIN_SECRET_KEY).",
};

function fail(reason: AuthReason, extra: Partial<AuthFailure> = {}): AuthFailure {
  return { ok: false, reason, message: MESSAGES[reason], ...extra };
}

const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);

/** Where admin passkeys live: ADMIN_ORIGIN and ADMIN_RP_ID, or the same site as Beryva's passkeys. */
export function adminSite(): { rpId: string; origin: string; rpName: string } {
  const configured = process.env.ADMIN_ORIGIN?.trim();
  if (!configured) return { ...passkeySite(), rpName: "BitKorra admin" };
  const origin = new URL(configured).origin;
  return { origin, rpId: process.env.ADMIN_RP_ID?.trim() || new URL(origin).hostname, rpName: "BitKorra admin" };
}

export interface RequestInfo {
  ip?: string | null;
  device?: string | null;
}

// ---------------------------------------------------------------------------
// Granting and revoking (the command line only)

export type GrantResult = { ok: true; email: string; role: AdminRole; setupCode: string | null } | { ok: false; message: string };

/** `npm run admin:grant <email> <role>`. Prints a setup code when the admin has no factor yet. */
export async function grantAdmin(email: string, role: string): Promise<GrantResult> {
  await connectToDatabase();
  if (!(ADMIN_ROLES as readonly string[]).includes(role)) return { ok: false, message: `Role must be one of: ${ADMIN_ROLES.join(", ")}.` };
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select("_id email").lean();
  if (!user) return { ok: false, message: "No account uses that email. Sign up in the app first." };
  const before = await AdminUser.findOne({ userId: user._id }).lean();
  await AdminUser.updateOne(
    { userId: user._id },
    { $set: { role, revokedAt: null, ...(before && !before.revokedAt ? {} : { grantedAt: new Date() }) } },
    { upsert: true }
  );
  let setupCode: string | null = null;
  if (!(await AdminCredential.exists({ userId: user._id }))) {
    setupCode = newSetupCode();
    await AdminSetupCode.updateOne(
      { userId: user._id },
      { $set: { codeHash: sha256Hex(normalizeSetupCode(setupCode)), expiresAt: new Date(Date.now() + ADMIN_SETUP_CODE_HOURS * 3600_000), usedAt: null, attempts: 0 } },
      { upsert: true }
    );
  }
  await audit(null, {
    action: before && !before.revokedAt ? "admin_role_changed" : "admin_granted",
    targetType: "user",
    targetId: user._id,
    detail: `${before && !before.revokedAt ? `${before.role} to ` : ""}${role} (command line)${setupCode ? ", setup code issued" : ""}`,
  });
  return { ok: true, email: user.email ?? email, role: role as AdminRole, setupCode };
}

/** `npm run admin:revoke <email>`: the role, its factors and every admin session go at once. */
export async function revokeAdmin(email: string): Promise<{ ok: true } | { ok: false; message: string }> {
  await connectToDatabase();
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select("_id").lean();
  if (!user) return { ok: false, message: "No account uses that email." };
  const res = await AdminUser.updateOne({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (res.modifiedCount === 0) return { ok: false, message: "That account isn't an admin." };
  await Promise.all([
    AdminSession.updateMany({ userId: user._id, endedAt: null }, { $set: { endedAt: new Date() } }),
    AdminCredential.deleteMany({ userId: user._id }),
    AdminSetupCode.deleteMany({ userId: user._id }),
    AdminChallenge.deleteMany({ userId: user._id }),
  ]);
  await audit(null, { action: "admin_revoked", targetType: "user", targetId: user._id, detail: "command line; factors and sessions removed" });
  return { ok: true };
}

export async function activeAdmin(userId: string | Types.ObjectId): Promise<IAdminUser | null> {
  await connectToDatabase();
  // Phase DEMO: a demo account is never an admin, whatever the table says.
  if (await isDemoAccount(userId)) return null;
  return AdminUser.findOne({ userId: oid(userId), revokedAt: null });
}

// ---------------------------------------------------------------------------
// What the console's door shows

export interface DoorView {
  role: AdminRole;
  name: string;
  hasPasskey: boolean;
  hasTotp: boolean;
  /** No factor yet: set one up with the setup code. */
  needsSetup: boolean;
}

export async function doorView(userId: string): Promise<DoorView | null> {
  const admin = await activeAdmin(userId);
  if (!admin) return null;
  const [user, factors] = await Promise.all([User.findById(admin.userId).select("name").lean(), AdminCredential.find({ userId: admin.userId }).select("kind").lean()]);
  const hasPasskey = factors.some((f) => f.kind === "passkey");
  const hasTotp = factors.some((f) => f.kind === "totp");
  return { role: admin.role, name: user?.name ?? "", hasPasskey, hasTotp, needsSetup: !hasPasskey && !hasTotp };
}

async function limited(kind: "stepUp" | "enrol", userId: string): Promise<AuthFailure | null> {
  const { limit, windowSeconds } = ADMIN_RATE_LIMITS[kind];
  const r = await rateLimiter.consume(`admin-${kind}:${userId}`, limit, windowSeconds);
  return r.allowed ? null : fail("rate_limited", { resetAt: r.resetAt });
}

interface Who {
  userId: string;
  sessionId: string;
  info: RequestInfo;
}

async function auditWho(who: Who, role: AdminRole | null, action: string, outcome: "ok" | "denied" | "failed", detail?: string) {
  await audit(role ? { userId: who.userId, role, ip: who.info.ip, device: who.info.device } : null, { action, targetType: "admin", targetId: who.userId, outcome, detail });
}

// ---------------------------------------------------------------------------
// Setting up a factor

/**
 * Checks the one-time setup code (only for an admin with no factor yet).
 * Adding a second factor later needs a live admin session instead.
 */
async function checkSetupCode(who: Who, code: string | undefined, admin: IAdminUser): Promise<{ ok: true; setupCodeId: Types.ObjectId | null } | AuthFailure> {
  const hasFactor = await AdminCredential.exists({ userId: admin.userId });
  if (hasFactor) {
    const session = await liveSessionFor(who.userId, who.sessionId);
    if (!session) return fail("already_set_up");
    return { ok: true, setupCodeId: null };
  }
  const row = await AdminSetupCode.findOne({ userId: admin.userId });
  const given = normalizeSetupCode(code ?? "");
  if (!row || row.usedAt || row.expiresAt < new Date() || row.attempts >= 5 || given.length !== 10) {
    if (row && !row.usedAt) await AdminSetupCode.updateOne({ _id: row._id }, { $inc: { attempts: 1 } });
    await auditWho(who, admin.role, "admin_setup_code", "denied");
    return fail("setup_code_invalid");
  }
  if (!sameHash(sha256Hex(given), row.codeHash)) {
    await AdminSetupCode.updateOne({ _id: row._id }, { $inc: { attempts: 1 } });
    await auditWho(who, admin.role, "admin_setup_code", "denied");
    return fail("setup_code_invalid");
  }
  return { ok: true, setupCodeId: row._id };
}

/** Marks the setup code used, once (an atomic update, so two finishes can't both use it). */
async function useSetupCode(setupCodeId: Types.ObjectId | null | undefined): Promise<boolean> {
  if (!setupCodeId) return true;
  const res = await AdminSetupCode.updateOne({ _id: setupCodeId, usedAt: null, expiresAt: { $gt: new Date() } }, { $set: { usedAt: new Date() } });
  return res.modifiedCount === 1;
}

export async function startTotpEnrol(who: Who, input: { setupCode?: string }): Promise<{ ok: true; challengeId: string; secret: string; uri: string } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("enrol", who.userId);
  if (denied) return denied;
  const checked = await checkSetupCode(who, input.setupCode, admin);
  if (!checked.ok) return checked;
  if (await AdminCredential.exists({ userId: admin.userId, kind: "totp" })) return fail("already_set_up");
  const user = await User.findById(admin.userId).select("email").lean();
  const secret = newTotpSecret();
  let sealed;
  try {
    sealed = sealSecret(secret, who.userId);
  } catch {
    return fail("server_misconfigured");
  }
  const ch = await AdminChallenge.create({
    userId: admin.userId,
    sessionId: oid(who.sessionId),
    purpose: "enrol_totp",
    totpSecret: sealed,
    setupCodeId: checked.setupCodeId,
    expiresAt: new Date(Date.now() + ADMIN_CHALLENGE_MINUTES * 60_000),
  });
  return { ok: true, challengeId: ch._id.toString(), secret: base32Encode(secret), uri: otpauthUri(secret, user?.email ?? who.userId) };
}

export async function finishTotpEnrol(who: Who, input: { challengeId: string; code: string }): Promise<{ ok: true; token: string; session: IAdminSession } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("stepUp", who.userId);
  if (denied) return denied;
  const ch = await takeChallenge(who, input.challengeId, "enrol_totp", { keepOnFailure: true });
  if (!ch || !ch.totpSecret) return fail("challenge_invalid");
  const step = verifyTotp(openSecret(ch.totpSecret, who.userId), input.code);
  if (step === null) {
    await auditWho(who, admin.role, "admin_enrol_totp", "failed", "wrong code");
    return fail("code_invalid");
  }
  await AdminChallenge.deleteOne({ _id: ch._id });
  if (!(await useSetupCode(ch.setupCodeId))) return fail("setup_code_invalid");
  await AdminCredential.create({ userId: admin.userId, kind: "totp", label: "Authenticator app", totpSecret: ch.totpSecret, lastStep: step });
  await auditWho(who, admin.role, "admin_enrol_totp", "ok");
  return openSession(who, admin, "totp");
}

export async function startPasskeyEnrol(who: Who, input: { setupCode?: string }): Promise<{ ok: true; challengeId: string; options: PublicKeyCredentialCreationOptionsJSON } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("enrol", who.userId);
  if (denied) return denied;
  const checked = await checkSetupCode(who, input.setupCode, admin);
  if (!checked.ok) return checked;
  const [user, existing] = await Promise.all([User.findById(admin.userId).select("email name").lean(), AdminCredential.find({ userId: admin.userId, kind: "passkey" }).lean()]);
  const site = adminSite();
  const options = await generateRegistrationOptions({
    rpName: site.rpName,
    rpID: site.rpId,
    userName: user?.email ?? who.userId,
    userDisplayName: `${user?.name ?? "Admin"} (BitKorra admin)`,
    userID: new TextEncoder().encode(`beryl-admin:${who.userId}`),
    attestationType: "none",
    timeout: 120_000,
    excludeCredentials: existing.map((p) => ({ id: p.credentialId!, transports: p.transports as never })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    // Same algorithms as Beryva's passkeys (passkey.service.ts).
    supportedAlgorithmIDs: [-8, -7, -257],
  });
  const ch = await AdminChallenge.create({
    userId: admin.userId,
    sessionId: oid(who.sessionId),
    purpose: "enrol_passkey",
    challenge: options.challenge,
    setupCodeId: checked.setupCodeId,
    expiresAt: new Date(Date.now() + ADMIN_CHALLENGE_MINUTES * 60_000),
  });
  return { ok: true, challengeId: ch._id.toString(), options };
}

export async function finishPasskeyEnrol(
  who: Who,
  input: { challengeId: string; response: RegistrationResponseJSON; label?: string }
): Promise<{ ok: true; token: string; session: IAdminSession } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("stepUp", who.userId);
  if (denied) return denied;
  const ch = await takeChallenge(who, input.challengeId, "enrol_passkey");
  if (!ch?.challenge) return fail("challenge_invalid");
  const site = adminSite();
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: { ...input.response, clientExtensionResults: {} },
      expectedChallenge: ch.challenge,
      expectedOrigin: site.origin,
      expectedRPID: site.rpId,
      requireUserVerification: true,
    });
  } catch {
    verification = null;
  }
  if (!verification?.verified || !verification.registrationInfo) {
    await auditWho(who, admin.role, "admin_enrol_passkey", "failed");
    return fail("passkey_failed");
  }
  if (!(await useSetupCode(ch.setupCodeId))) return fail("setup_code_invalid");
  const { credential } = verification.registrationInfo;
  await AdminCredential.create({
    userId: admin.userId,
    kind: "passkey",
    label: (input.label?.trim() || who.info.device || "Passkey").slice(0, 60),
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    transports: credential.transports ?? [],
  });
  await auditWho(who, admin.role, "admin_enrol_passkey", "ok");
  return openSession(who, admin, "passkey");
}

// ---------------------------------------------------------------------------
// The step-up

export async function startPasskeyStepUp(who: Who): Promise<{ ok: true; challengeId: string; options: PublicKeyCredentialRequestOptionsJSON } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("stepUp", who.userId);
  if (denied) return denied;
  const passkeys = await AdminCredential.find({ userId: admin.userId, kind: "passkey" }).lean();
  if (passkeys.length === 0) return fail("no_factor");
  const options = await generateAuthenticationOptions({
    rpID: adminSite().rpId,
    allowCredentials: passkeys.map((p) => ({ id: p.credentialId!, transports: p.transports as never })),
    userVerification: "required",
    timeout: 120_000,
  });
  const ch = await AdminChallenge.create({
    userId: admin.userId,
    sessionId: oid(who.sessionId),
    purpose: "stepup",
    challenge: options.challenge,
    expiresAt: new Date(Date.now() + ADMIN_CHALLENGE_MINUTES * 60_000),
  });
  return { ok: true, challengeId: ch._id.toString(), options };
}

export async function finishPasskeyStepUp(who: Who, input: { challengeId: string; response: AuthenticationResponseJSON }): Promise<{ ok: true; token: string; session: IAdminSession } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("stepUp", who.userId);
  if (denied) return denied;
  const ch = await takeChallenge(who, input.challengeId, "stepup");
  if (!ch?.challenge) return fail("challenge_invalid");
  const passkey = await AdminCredential.findOne({ userId: admin.userId, kind: "passkey", credentialId: input.response?.id });
  if (!passkey?.credentialId || !passkey.publicKey) {
    await auditWho(who, admin.role, "admin_step_up", "failed", "unknown passkey");
    return fail("passkey_failed");
  }
  const site = adminSite();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: { ...input.response, clientExtensionResults: {} },
      expectedChallenge: ch.challenge,
      expectedOrigin: site.origin,
      expectedRPID: site.rpId,
      credential: { id: passkey.credentialId, publicKey: Uint8Array.from(Buffer.from(passkey.publicKey, "base64url")), counter: passkey.counter ?? 0, transports: passkey.transports as never },
      requireUserVerification: true,
    });
  } catch {
    verification = null;
  }
  if (!verification?.verified) {
    await auditWho(who, admin.role, "admin_step_up", "failed", "passkey");
    return fail("passkey_failed");
  }
  await AdminCredential.updateOne({ _id: passkey._id }, { $set: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() } });
  return openSession(who, admin, "passkey");
}

export async function totpStepUp(who: Who, input: { code: string }): Promise<{ ok: true; token: string; session: IAdminSession } | AuthFailure> {
  const admin = await activeAdmin(who.userId);
  if (!admin) return fail("not_admin");
  const denied = await limited("stepUp", who.userId);
  if (denied) return denied;
  const factor = await AdminCredential.findOne({ userId: admin.userId, kind: "totp" });
  if (!factor?.totpSecret) return fail("no_factor");
  let secret: Buffer;
  try {
    secret = openSecret(factor.totpSecret, who.userId);
  } catch {
    return fail("server_misconfigured");
  }
  const step = verifyTotp(secret, input.code, { afterStep: factor.lastStep ?? 0 });
  if (step === null) {
    await auditWho(who, admin.role, "admin_step_up", "failed", "authenticator code");
    return fail("code_invalid");
  }
  // A code works once: only a newer step than the last one used is accepted (atomic, so two at once can't both pass).
  const claimed = await AdminCredential.updateOne({ _id: factor._id, lastStep: { $lt: step } }, { $set: { lastStep: step, lastUsedAt: new Date() } });
  if (claimed.modifiedCount !== 1) return fail("code_invalid");
  return openSession(who, admin, "totp");
}

/** A challenge made for this admin, this Beryl session and this purpose, still valid. Used up when read. */
async function takeChallenge(who: Who, challengeId: string, purpose: "stepup" | "enrol_passkey" | "enrol_totp", opts: { keepOnFailure?: boolean } = {}) {
  if (!Types.ObjectId.isValid(challengeId)) return null;
  const filter = { _id: new Types.ObjectId(challengeId), userId: oid(who.userId), sessionId: oid(who.sessionId), purpose, expiresAt: { $gt: new Date() } };
  return opts.keepOnFailure ? AdminChallenge.findOne(filter) : AdminChallenge.findOneAndDelete(filter);
}

// ---------------------------------------------------------------------------
// Admin sessions

async function openSession(who: Who, admin: IAdminUser, factor: "passkey" | "totp"): Promise<{ ok: true; token: string; session: IAdminSession }> {
  const now = new Date();
  // One admin session per Beryl session: a new step-up replaces the old one.
  await AdminSession.updateMany({ userId: admin.userId, sessionId: oid(who.sessionId), endedAt: null }, { $set: { endedAt: now } });
  const token = randomToken();
  const session = await AdminSession.create({
    userId: admin.userId,
    sessionId: oid(who.sessionId),
    tokenHash: sha256Hex(token),
    factor,
    steppedUpAt: now,
    lastActiveAt: now,
    expiresAt: new Date(now.getTime() + ADMIN_MAX_HOURS * 3600_000),
    ip: who.info.ip ?? null,
    device: who.info.device ?? null,
  });
  await auditWho(who, admin.role, "admin_step_up", "ok", factor);
  return { ok: true, token, session };
}

/** The live admin session of this Beryl session, if any (no token check: for the door's "add another factor"). */
async function liveSessionFor(userId: string, sessionId: string): Promise<IAdminSession | null> {
  const now = new Date();
  return AdminSession.findOne({
    userId: oid(userId),
    sessionId: oid(sessionId),
    endedAt: null,
    expiresAt: { $gt: now },
    lastActiveAt: { $gt: new Date(now.getTime() - ADMIN_IDLE_MINUTES * 60_000) },
  });
}

export type SessionCheck = { ok: true; admin: IAdminUser; session: IAdminSession } | { ok: false; reason: "not_admin" | "step_up_required" };

/**
 * The admin session behind this token, if it's still good: same Beryl
 * session (which must itself still be live), not idle too long, not past
 * its maximum, the admin not revoked. A good check counts as activity.
 */
export async function checkAdminSession(userId: string, sessionId: string, token: string | null | undefined, opts: { touch?: boolean } = {}): Promise<SessionCheck> {
  await connectToDatabase();
  const admin = await activeAdmin(userId);
  if (!admin) return { ok: false, reason: "not_admin" };
  if (!token || token.length < 20 || token.length > 100) return { ok: false, reason: "step_up_required" };
  const session = await AdminSession.findOne({ tokenHash: sha256Hex(token) });
  const now = new Date();
  if (
    !session ||
    session.endedAt ||
    !session.userId.equals(admin.userId) ||
    session.sessionId.toString() !== sessionId ||
    session.expiresAt <= now ||
    now.getTime() - session.lastActiveAt.getTime() > ADMIN_IDLE_MINUTES * 60_000
  ) {
    return { ok: false, reason: "step_up_required" };
  }
  const beryl = await Session.findById(session.sessionId).select("revokedAt").lean();
  if (!beryl || beryl.revokedAt) {
    await AdminSession.updateOne({ _id: session._id }, { $set: { endedAt: now } });
    return { ok: false, reason: "step_up_required" };
  }
  if (opts.touch !== false) {
    await AdminSession.updateOne({ _id: session._id, endedAt: null }, { $set: { lastActiveAt: now } });
    session.lastActiveAt = now;
  }
  return { ok: true, admin, session };
}

export async function endAdminSession(userId: string, token: string | null | undefined): Promise<void> {
  if (!token) return;
  await connectToDatabase();
  const res = await AdminSession.findOneAndUpdate({ tokenHash: sha256Hex(token), userId: oid(userId), endedAt: null }, { $set: { endedAt: new Date() } });
  if (res) {
    const admin = await activeAdmin(userId);
    await audit(admin ? { userId, role: admin.role, ip: res.ip, device: res.device } : null, { action: "admin_left", targetType: "admin", targetId: userId });
  }
}

/** The admin's own factors, for the console's "Your sign-in" panel. */
export async function listFactors(userId: string): Promise<{ id: string; kind: "passkey" | "totp"; label: string; addedAt: string; lastUsedAt: string | null }[]> {
  const rows = await AdminCredential.find({ userId: oid(userId) }).sort({ createdAt: 1 }).lean();
  return rows.map((r) => ({ id: r._id.toString(), kind: r.kind, label: r.label, addedAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }));
}
