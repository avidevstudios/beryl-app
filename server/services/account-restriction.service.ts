import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User, type IUser } from "@/models/User";
import { Session } from "@/models/Misc";
import { revokeBeryvaDevicesForSessions } from "@/server/beryva/lock/lock.service";

/**
 * Phase A-1: suspended and banned accounts (set from the admin console).
 * Restricting someone ends every one of their sessions at once (each
 * request checks its session, server/lib/session.ts), and sign-in refuses
 * them until the suspension ends or the ban is lifted.
 */
export function activeRestriction(user: Pick<IUser, "restriction"> | null | undefined, now = new Date()): { kind: "suspended" | "banned"; until: Date | null } | null {
  const r = user?.restriction;
  if (!r) return null;
  if (r.kind === "suspended" && r.until && r.until <= now) return null;
  return { kind: r.kind, until: r.until ?? null };
}

/** What sign-in says to a restricted account, or null. No reason is given: that goes to them by email or support. */
export function signInRefusal(user: Pick<IUser, "restriction"> | null | undefined): string | null {
  const r = activeRestriction(user);
  if (!r) return null;
  if (r.kind === "banned") return "This account has been banned for breaking Beryl's rules.";
  const until = r.until ? r.until.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" }) : "further notice";
  return `This account is suspended until ${until}.`;
}

/** Ends every live session of this person (and their Beryva devices' PINs on those sessions, as a lost phone would). */
export async function endAllSessions(userId: Types.ObjectId): Promise<number> {
  await connectToDatabase();
  const live = await Session.find({ userId, revokedAt: { $exists: false } }).select("_id").lean();
  if (live.length === 0) return 0;
  const ids = live.map((s) => s._id);
  const res = await Session.updateMany({ _id: { $in: ids }, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  await revokeBeryvaDevicesForSessions(userId, ids, {});
  return res.modifiedCount;
}

export async function setRestriction(userId: Types.ObjectId, restriction: { kind: "suspended" | "banned"; until: Date | null } | null): Promise<void> {
  await connectToDatabase();
  await User.updateOne({ _id: userId }, { $set: { restriction: restriction ? { ...restriction, at: new Date() } : null } });
  if (restriction) await endAllSessions(userId);
}
