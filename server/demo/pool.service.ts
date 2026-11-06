import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { DemoSlot, type IDemoSlot, type DemoSlotKind } from "@/models/demo/DemoSlot";
import { User } from "@/models/User";
import { DEMO_BANK_SLOT, DEMO_CAST_SLOT_BASE, DEMO_MAX_VISITOR_SLOTS, DEMO_RECLAIM_IDLE_MS } from "@/server/demo/config";
import { slotWallet } from "@/server/demo/keys";

/**
 * Phase DEMO: the pool of demo wallets. A visitor holds one slot for the
 * life of their demo account; the next visitor gets it back with whatever
 * happened on chain since (its balance, its .korra name, its history).
 * The setup (records, coins, names, the cast's paid posts) is the owner's
 * one-off job: npm run demo:pool (scripts/demo-pool.ts, docs/demo.md).
 */
export function slotKind(index: number): DemoSlotKind {
  if (index === DEMO_BANK_SLOT) return "bank";
  if (index >= DEMO_CAST_SLOT_BASE) return "cast";
  return "visitor";
}

/** Writes the public side of these slots (addresses, lock-proof key) from DEMO_WALLET_SEED. Never a key. */
export async function ensureSlotRecords(indexes: number[]): Promise<IDemoSlot[]> {
  await connectToDatabase();
  const out: IDemoSlot[] = [];
  for (const index of indexes) {
    if (index > DEMO_MAX_VISITOR_SLOTS && index < DEMO_CAST_SLOT_BASE) throw new Error(`Slot ${index} is outside the pool.`);
    const w = slotWallet(index);
    const slot = await DemoSlot.findOneAndUpdate(
      { index },
      { $setOnInsert: { index, kind: slotKind(index), addresses: w.addresses, lockProofPublicKey: w.lockProofPublicKey, ready: false } },
      { upsert: true, new: true }
    );
    // The seed decides the addresses: a different seed means a different pool. Stop rather than mix two.
    if (slot!.addresses.evm !== w.addresses.evm) throw new Error(`Slot ${index} was made from a different DEMO_WALLET_SEED.`);
    out.push(slot!);
  }
  return out;
}

/**
 * Lends a ready visitor slot to this account, atomically (two visitors can
 * never hold one slot). With none free, the slot of the visitor gone
 * longest (no activity for an hour) is taken back: their account is
 * deleted early. Null when every slot is in use by someone active.
 */
export async function leaseSlot(userId: Types.ObjectId, now = new Date()): Promise<IDemoSlot | null> {
  await connectToDatabase();
  const free = await DemoSlot.findOneAndUpdate(
    { kind: "visitor", ready: true, leasedTo: null },
    { $set: { leasedTo: userId, leasedAt: now } },
    { sort: { leasedAt: 1, index: 1 }, new: true }
  );
  if (free) return free;

  const held = await DemoSlot.find({ kind: "visitor", ready: true, leasedTo: { $ne: null } }).select("index leasedTo").lean();
  if (held.length === 0) return null;
  const holders = await User.find({ _id: { $in: held.map((h) => h.leasedTo!) } })
    .select("lastSeenAt createdAt demo")
    .lean();
  const byId = new Map(holders.map((u) => [u._id.toString(), u]));
  const idle = held
    .map((h) => {
      const u = byId.get(h.leasedTo!.toString());
      // A slot whose holder is gone (or isn't a visitor any more) is free.
      const lastActive = u?.demo?.role === "visitor" ? (u.lastSeenAt ?? u.createdAt).getTime() : 0;
      return { slot: h, holder: h.leasedTo!, lastActive };
    })
    .filter((x) => now.getTime() - x.lastActive >= DEMO_RECLAIM_IDLE_MS)
    .sort((a, b) => a.lastActive - b.lastActive);

  for (const candidate of idle) {
    // Take it only if it still belongs to that idle holder (another visitor may have just taken it).
    const taken = await DemoSlot.findOneAndUpdate(
      { _id: candidate.slot._id, leasedTo: candidate.holder },
      { $set: { leasedTo: userId, leasedAt: now } },
      { new: true }
    );
    if (!taken) continue;
    const { deleteDemoAccount } = await import("@/server/demo/cleanup.service");
    await deleteDemoAccount(candidate.holder, { keepSlot: true });
    return taken;
  }
  return null;
}

/** Gives a visitor's slot back to the pool (only if they still hold it). */
export async function releaseSlot(userId: Types.ObjectId): Promise<void> {
  await connectToDatabase();
  await DemoSlot.updateMany({ leasedTo: userId }, { $set: { leasedTo: null } });
}

export async function slotOf(userId: string | Types.ObjectId): Promise<IDemoSlot | null> {
  await connectToDatabase();
  return DemoSlot.findOne({ leasedTo: typeof userId === "string" ? new Types.ObjectId(userId) : userId, kind: "visitor" });
}

export interface PoolStatus {
  visitors: { total: number; ready: number; leased: number };
  cast: number;
  bank: boolean;
}

export async function poolStatus(): Promise<PoolStatus> {
  await connectToDatabase();
  const [total, ready, leased, cast, bank] = await Promise.all([
    DemoSlot.countDocuments({ kind: "visitor" }),
    DemoSlot.countDocuments({ kind: "visitor", ready: true }),
    DemoSlot.countDocuments({ kind: "visitor", leasedTo: { $ne: null } }),
    DemoSlot.countDocuments({ kind: "cast" }),
    DemoSlot.exists({ kind: "bank" }),
  ]);
  return { visitors: { total, ready, leased }, cast, bank: Boolean(bank) };
}
