import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";

/**
 * Phase DEMO: demo accounts and real accounts live side by side in one
 * database but never see each other. The rule, for any two people:
 *
 * - real and real: as before (blocks and privacy decide);
 * - real and demo: separated, both ways, always;
 * - a demo visitor and the demo cast: as two real people would be;
 * - two demo visitors: separated (each demo is its own little world).
 *
 * "Separated" works exactly like a block that neither side can lift: every
 * read path that already hides blocked people asks this module too
 * (relationship.service.ts for messages, calls, follows, profiles, status
 * and search; the block lists behind the feeds, communities, notifications,
 * the P2P market, tips and sends by @username).
 */
export type DemoRole = "visitor" | "cast";

type Who = { id: Types.ObjectId; role: DemoRole | null };

const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);

/** Two people who must never see each other because of demo mode. */
export function realmSeparated(a: Who, b: Who): boolean {
  if (a.id.equals(b.id)) return false;
  if (!a.role && !b.role) return false;
  if (!a.role || !b.role) return true;
  return a.role === "visitor" && b.role === "visitor";
}

async function rolesOf(ids: Types.ObjectId[]): Promise<Map<string, DemoRole | null>> {
  await connectToDatabase();
  const rows = await User.find({ _id: { $in: ids } }).select("demo.role").lean();
  const out = new Map<string, DemoRole | null>();
  for (const id of ids) out.set(id.toString(), null);
  for (const r of rows) out.set(r._id.toString(), (r.demo?.role as DemoRole | undefined) ?? null);
  return out;
}

/** The viewer's demo role, or null for a real account. */
export async function demoRoleOf(userId: string | Types.ObjectId): Promise<DemoRole | null> {
  const id = oid(userId);
  return (await rolesOf([id])).get(id.toString()) ?? null;
}

export async function isDemoAccount(userId: string | Types.ObjectId): Promise<boolean> {
  return (await demoRoleOf(userId)) !== null;
}

/** A demo visitor (made by "Try the demo"), not the demo cast. */
export async function isDemoVisitor(userId: string | Types.ObjectId): Promise<boolean> {
  return (await demoRoleOf(userId)) === "visitor";
}

/** Which of `targets` the viewer must never see because of demo mode. One query. */
export async function realmSeparatedFrom(viewer: string | Types.ObjectId, targets: (string | Types.ObjectId)[]): Promise<Set<string>> {
  const me = oid(viewer);
  const ids = targets.map(oid);
  if (ids.length === 0) return new Set();
  const roles = await rolesOf([me, ...ids]);
  const mine: Who = { id: me, role: roles.get(me.toString()) ?? null };
  const out = new Set<string>();
  for (const id of ids) {
    if (realmSeparated(mine, { id, role: roles.get(id.toString()) ?? null })) out.add(id.toString());
  }
  return out;
}

export async function realmSeparatedPair(a: string | Types.ObjectId, b: string | Types.ObjectId): Promise<boolean> {
  return (await realmSeparatedFrom(a, [b])).has(oid(b).toString());
}

/**
 * Everyone the viewer must not see because of demo mode, for the queries
 * that already leave blocked people out with `$nin`:
 *
 * - a real viewer: every demo account (a few dozen at most: the cast and
 *   the visitors of the last 24 hours);
 * - a demo visitor: everyone except themselves and the demo cast;
 * - the cast: every real account.
 *
 * A demo visitor's list grows with the number of real accounts. That's fine
 * at the size BitKorra and Beryl run at today; past tens of thousands of
 * accounts, turn it into an allowlist (`$in`) on the feed queries instead.
 */
export async function realmHiddenIds(viewer: string | Types.ObjectId): Promise<Types.ObjectId[]> {
  await connectToDatabase();
  const me = oid(viewer);
  const role = await demoRoleOf(me);
  if (!role) {
    const rows = await User.find({ "demo.role": { $exists: true } }).select("_id").lean();
    return rows.map((r) => r._id);
  }
  const filter = role === "visitor" ? { _id: { $ne: me }, "demo.role": { $ne: "cast" } } : { "demo.role": { $exists: false } };
  const rows = await User.find(filter).select("_id").lean();
  return rows.map((r) => r._id);
}

/** Blocked ids plus the realm's hidden ids, without duplicates. */
export async function withRealmHidden(viewer: string | Types.ObjectId, blocked: Types.ObjectId[]): Promise<Types.ObjectId[]> {
  const hidden = await realmHiddenIds(viewer);
  if (hidden.length === 0) return blocked;
  const seen = new Set(blocked.map((b) => b.toString()));
  return [...blocked, ...hidden.filter((h) => !seen.has(h.toString()))];
}
