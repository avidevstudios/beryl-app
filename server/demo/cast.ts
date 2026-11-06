import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ChannelProfile } from "@/models/ChannelProfile";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { DemoSlot } from "@/models/demo/DemoSlot";
import { TESTNET_NOTICE_VERSION } from "@/lib/beryva/limits";
import { DEMO_CAST_SLOT_BASE } from "@/server/demo/config";

/**
 * Phase DEMO: the demo cast, the made-up people a visitor chats with,
 * follows and tips. Each profile says it's a demo account. They're kept
 * (only visitors expire) and never see or reach real accounts
 * (server/demo/realm.ts). Their wallets are pool slots 1000 and up.
 */
export type CastKey = "tolu" | "kemi" | "dayo" | "ada";

export interface CastMember {
  key: CastKey;
  name: string;
  username: string;
  bio: string;
  slot: number;
}

export const CAST: CastMember[] = [
  { key: "tolu", name: "Tolu Adeyemi", username: "tolu.demo", bio: "Photographer in Lagos. Full-size prints unlock as paid posts. Demo account.", slot: DEMO_CAST_SLOT_BASE },
  { key: "kemi", name: "Kemi Okafor", username: "kemi.demo", bio: "Product designer. Splits every dinner bill in test USDC. Demo account.", slot: DEMO_CAST_SLOT_BASE + 1 },
  { key: "dayo", name: "Dayo Bello", username: "dayo.demo", bio: "Weekend football, weekday spreadsheets. Demo account.", slot: DEMO_CAST_SLOT_BASE + 2 },
  { key: "ada", name: "Ada Nwosu", username: "ada.demo", bio: "Writes Solana programs, devnet only for now. Demo account.", slot: DEMO_CAST_SLOT_BASE + 3 },
];

export type CastIds = Record<CastKey, Types.ObjectId>;

/**
 * The cast, made on first use and found by key after that. Their wallets
 * are attached once the pool's cast slots exist (npm run demo:pool -- init).
 */
export async function ensureCast(): Promise<CastIds> {
  await connectToDatabase();
  const ids = {} as CastIds;
  for (const c of CAST) {
    let user: { _id: Types.ObjectId } | null = await User.findOne({ "demo.role": "cast", "demo.key": c.key }).select("_id").lean<{ _id: Types.ObjectId }>();
    if (!user) {
      try {
        const created = await User.create({
          name: c.name,
          username: c.username,
          bio: c.bio,
          hasChannel: true,
          demo: { role: "cast", key: c.key, slot: c.slot, expiresAt: null },
          // Visitors can message and call them, and see their statuses (as friends).
          privacy: { findByPhone: "nobody", findByUsername: "everyone", whoCanMessage: "everyone", whoCanSeeLastSeen: "nobody", whoCanSeeStatus: "friends" },
        });
        user = { _id: created._id };
      } catch (err) {
        // Two first visitors at once: the other request made them.
        if ((err as { code?: number }).code !== 11000) throw err;
        user = await User.findOne({ "demo.role": "cast", "demo.key": c.key }).select("_id").lean<{ _id: Types.ObjectId }>();
        if (!user) throw new Error(`The username ${c.username} is taken by a real account. Rename the demo cast in server/demo/cast.ts.`);
      }
      const castId = user._id;
      await ChannelProfile.updateOne(
        { userId: castId },
        { $setOnInsert: { userId: castId, username: c.username, displayName: c.name, bio: c.bio } },
        { upsert: true }
      );
    }
    ids[c.key] = user._id;
  }
  await attachCastWallets(ids);
  return ids;
}

/** Gives each cast member their pool wallet, once its slot exists. */
async function attachCastWallets(ids: CastIds): Promise<void> {
  const slots = await DemoSlot.find({ kind: "cast" }).lean();
  if (slots.length === 0) return;
  const now = new Date();
  for (const c of CAST) {
    const slot = slots.find((s) => s.index === c.slot);
    if (!slot) continue;
    const userId = ids[c.key];
    await BeryvaAccount.updateOne(
      { userId },
      { $setOnInsert: { userId, openedAt: now, noticeVersion: TESTNET_NOTICE_VERSION, noticeAcceptedAt: now, walletCount: 0, sendByUsername: true } },
      { upsert: true }
    );
    await BeryvaWallet.updateOne(
      { userId },
      { $setOnInsert: { userId, addresses: slot.addresses, lockProofPublicKey: slot.lockProofPublicKey, phraseConfirmedAt: now, previous: [] } },
      { upsert: true }
    );
  }
}

export function castIdList(ids: CastIds): Types.ObjectId[] {
  return CAST.map((c) => ids[c.key]);
}
