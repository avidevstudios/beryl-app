import { Types } from "mongoose";
import { realmSeparatedPair } from "@/server/demo/realm";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { recordSecurityEvent } from "@/server/beryva/lock/alerts";
import { fail, oid, type KeyActor, type LockFailure } from "@/server/beryva/lock/lock.service";
import { sendLimited } from "@/server/beryva/send/rate";
import { addressForAsset, type WalletAssetKey } from "@/lib/beryva/networks";
import { familyOf } from "@/lib/beryva/recipient-address";

/**
 * Phase I-5: picking a Beryl user as the recipient. A @username gives
 * that person's Beryva address for the chosen network, only if they have
 * "Let people send to me by username" on (the default) and neither of you
 * has blocked the other. Anything else answers "not found", the same as a
 * username that doesn't exist, so the lookup can't be used to learn
 * whether someone turned the setting off or blocked you.
 */
export interface RecipientView {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  /** Null when they haven't set up a Beryva wallet yet. */
  address: string | null;
}

export type RecipientResult = { ok: true; recipient: RecipientView } | { ok: false; reason: "not_found" | "self" | "no_wallet"; recipient?: RecipientView } | LockFailure;

export async function isBlockedEitherWay(a: Types.ObjectId, b: Types.ObjectId): Promise<boolean> {
  // Phase DEMO: a demo account and a real account can't find or pay each other by @username.
  if (await realmSeparatedPair(a, b)) return true;
  return Boolean(await Block.exists({ $or: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] }));
}

/** Their Beryva address for this asset's network, or null (no wallet). */
export async function beryvaAddressOf(userId: Types.ObjectId, asset: WalletAssetKey): Promise<string | null> {
  const wallet = await BeryvaWallet.findOne({ userId }).select("addresses").lean();
  return wallet ? addressForAsset(wallet.addresses, asset) : null;
}

async function view(user: { _id: Types.ObjectId; name: string; username: string; avatarUrl?: string }, asset: WalletAssetKey): Promise<RecipientView> {
  return {
    userId: user._id.toString(),
    name: user.name,
    username: user.username,
    avatarUrl: user.avatarUrl ?? null,
    address: await beryvaAddressOf(user._id, asset),
  };
}

export async function lookupRecipientByUsername(actor: KeyActor, username: string, asset: WalletAssetKey): Promise<RecipientResult> {
  const denied = await sendLimited("recipient", actor.userId);
  if (denied) return denied;
  await connectToDatabase();
  const user = await User.findOne({ username: username.toLowerCase() }).select("name username avatarUrl").lean();
  if (!user) return { ok: false, reason: "not_found" };
  const me = oid(actor.userId);
  if (user._id.equals(me)) return { ok: false, reason: "self" };
  const [blocked, account] = await Promise.all([isBlockedEitherWay(me, user._id), BeryvaAccount.findOne({ userId: user._id }).select("sendByUsername").lean()]);
  if (blocked || account?.sendByUsername === false) return { ok: false, reason: "not_found" };
  const recipient = await view(user, asset);
  if (!recipient.address) return { ok: false, reason: "no_wallet", recipient };
  return { ok: true, recipient };
}

/** A chat partner or group member picked in a chat (membership is checked by the caller). */
export async function recipientForUser(userId: Types.ObjectId, asset: WalletAssetKey): Promise<RecipientView | null> {
  await connectToDatabase();
  const user = await User.findById(userId).select("name username avatarUrl").lean();
  return user ? view(user, asset) : null;
}

/**
 * The Beryl user behind an address, when it's someone's Beryva wallet.
 * Only used to file the recipient's "in" row and notify them; the name is
 * shown to the sender only when that person allows sends by username.
 */
export async function beryvaOwnerOf(asset: WalletAssetKey, address: string): Promise<{ userId: Types.ObjectId; showName: boolean } | null> {
  await connectToDatabase();
  const field = familyOf(asset) === "evm" ? "addresses.evm" : familyOf(asset) === "sol" ? "addresses.sol" : "addresses.btc";
  const value = familyOf(asset) === "evm" ? new RegExp(`^${address}$`, "i") : address;
  const wallet = await BeryvaWallet.findOne({ [field]: value }).select("userId").lean();
  if (!wallet && familyOf(asset) === "btc") {
    const byChange = await BeryvaWallet.findOne({ btcChange: address }).select("userId").lean();
    if (byChange) return { userId: byChange.userId, showName: false };
  }
  if (!wallet) return null;
  const account = await BeryvaAccount.findOne({ userId: wallet.userId }).select("sendByUsername").lean();
  return { userId: wallet.userId, showName: account?.sendByUsername !== false };
}

/** Every address that is this user's own on the asset's network (in-app wallet and linked wallets). */
export async function ownAddresses(userId: Types.ObjectId, asset: WalletAssetKey): Promise<string[]> {
  await connectToDatabase();
  const wallet = await BeryvaWallet.findOne({ userId }).select("addresses btcChange").lean();
  const out: string[] = [];
  if (wallet) {
    out.push(addressForAsset(wallet.addresses, asset));
    if (asset === "BTC" && wallet.btcChange) out.push(wallet.btcChange);
  }
  if (familyOf(asset) === "evm") {
    const linked = await LinkedWallet.find({ userId }).select("address").lean();
    out.push(...linked.map((l) => l.address));
  }
  return out;
}

// ---------------------------------------------------------------------------
// The setting

export async function getSendSettings(userId: string): Promise<{ sendByUsername: boolean }> {
  await connectToDatabase();
  const account = await BeryvaAccount.findOne({ userId: oid(userId) }).select("sendByUsername").lean();
  return { sendByUsername: account?.sendByUsername !== false };
}

export async function setSendByUsername(actor: KeyActor, value: boolean): Promise<{ ok: true; sendByUsername: boolean } | LockFailure> {
  const denied = await sendLimited("settings", actor.userId);
  if (denied) return denied;
  if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened");
  await BeryvaAccount.updateOne({ userId: oid(actor.userId) }, { $set: { sendByUsername: value } });
  await recordSecurityEvent({ userId: actor.userId, action: "send_by_username_changed", context: actor.context, detail: value ? "on" : "off" });
  return { ok: true, sendByUsername: value };
}
