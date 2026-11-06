import { Types } from "mongoose";
import { User } from "@/models/User";
import { verifySessionToken } from "@/server/lib/session";
import type { KeyActor } from "@/server/beryva/lock/lock.service";

// Phase DEMO test helpers.

/** A fixed test seed: 32 bytes. Never a real wallet's. */
export const TEST_DEMO_SEED = "7e".repeat(32);

let n = 0;
export async function realUser(prefix = "real") {
  n += 1;
  return User.create({ email: `${prefix}${n}-${Date.now()}@example.test`, name: `${prefix} ${n}`, username: `${prefix}${n}${Date.now() % 100000}` });
}

export async function visitorUser(expiresInMs = 24 * 3600_000) {
  n += 1;
  return User.create({ name: `Visitor ${n}`, username: `demo.v${n}${Date.now() % 100000}`, demo: { role: "visitor", expiresAt: new Date(Date.now() + expiresInMs), slot: null } });
}

export async function castUser(key = "x") {
  n += 1;
  return User.create({ name: `Cast ${n}`, username: `cast${n}${Date.now() % 100000}`, demo: { role: "cast", key } });
}

export async function actorFromToken(token: string): Promise<KeyActor> {
  const p = (await verifySessionToken(token))!;
  return { userId: p.userId, sessionId: p.sessionId, context: { sessionId: p.sessionId, device: "Chrome on Windows" } };
}

export const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);
