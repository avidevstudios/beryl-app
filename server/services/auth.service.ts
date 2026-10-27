import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User, type IUser } from "@/models/User";
import { Session } from "@/models/Misc";
import { createSessionToken } from "@/server/lib/session";
import { parseUserAgent } from "@/lib/user-agent";
import { nanoid } from "nanoid";
import bcrypt from "bcryptjs";

export interface DeviceInfo {
  userAgent?: string;
  ip?: string;
}

/**
 * Finds an existing user by email, or reports that one doesn't exist yet
 * (the caller decides whether to route to onboarding). Does not create a
 * placeholder account — a user only exists once they've completed
 * username + profile creation, so a half-finished signup can't leave a
 * "ghost" account occupying an email address.
 */
export async function findUserByEmail(email: string): Promise<(IUser & { _id: Types.ObjectId }) | null> {
  await connectToDatabase();
  return User.findOne({ email: email.toLowerCase() });
}

export async function createUser(params: {
  /** Phase W-1: none for an account made with a wallet. */
  email?: string;
  name: string;
  username: string;
}): Promise<IUser & { _id: Types.ObjectId }> {
  await connectToDatabase();
  return User.create({
    ...(params.email ? { email: params.email.toLowerCase() } : {}),
    name: params.name,
    username: params.username.toLowerCase(),
  });
}

/**
 * Issues a session: creates a Session record (for the devices/sessions
 * settings screen and revocation) and returns a signed JWT to be set as
 * the httpOnly session cookie. The JWT itself only carries userId +
 * sessionId — every authenticated request re-checks the Session record
 * via getCurrentUserId() (server/lib/session.ts), so revoking a device
 * (logout / "log out all other devices") takes effect immediately rather
 * than waiting for the JWT to expire on its own.
 */
export async function issueSession(userId: Types.ObjectId, device: DeviceInfo): Promise<string> {
  await connectToDatabase();
  // We store a random opaque id (not the JWT itself) as the "refresh token"
  // reference, hashed, so the DB never holds a usable session token.
  const sessionRef = nanoid(32);
  const refreshTokenHash = await bcrypt.hash(sessionRef, 10);

  // Phase 14: what the Devices screen shows, read from the user agent once at sign-in.
  const userAgent = device.userAgent?.slice(0, 512);
  const parsed = parseUserAgent(userAgent);
  const session = await Session.create({
    userId,
    refreshTokenHash,
    deviceName: parsed.label,
    browser: parsed.browser,
    os: parsed.os,
    deviceType: parsed.deviceType,
    userAgent,
    ip: device.ip,
  });

  return createSessionToken({ userId: userId.toString(), sessionId: session._id.toString() });
}
