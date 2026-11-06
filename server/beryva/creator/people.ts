import { Types } from "mongoose";
import { realmSeparatedPair } from "@/server/demo/realm";
import { getAddress } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { ChannelVideo } from "@/models/ChannelVideo";
import { CommunityPost } from "@/models/Community";
import { SignInWallet } from "@/models/SignInWallet";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { activeRestriction } from "@/server/services/account-restriction.service";
import { loadCommunity, canRead } from "@/server/services/community-permission.service";
import type { CreatorChain } from "@/lib/beryva/creator/config";
import type { TipTargetType } from "@/lib/beryva/creator/reference";

/**
 * Phase W-2: who a tip or purchase is for, and which wallets are whose.
 *
 * - The target (a Channels post, a Community post or a profile) must exist
 *   and be visible to the payer (a Community post only to people who can
 *   read its community).
 * - Blocks either way stop it ("you can't tip or buy from someone who
 *   blocked you", and not from someone you blocked either).
 * - A suspended or banned creator can't be tipped, and their paid posts
 *   can't be bought.
 * - The creator is paid at their own wallet on that chain: the Beryva
 *   wallet first, then a sign-in wallet, then (Sepolia) a linked wallet.
 * - A payer paying from an outside wallet must use one Beryl knows is
 *   theirs (a sign-in or linked wallet), so purchases and supporters can
 *   be tied to the right person.
 */
export type TargetFailure = { ok: false; reason: "not_found" | "blocked" | "creator_unavailable" | "self"; message: string };

const oid = (id: string | Types.ObjectId) => (typeof id === "string" ? new Types.ObjectId(id) : id);

export async function blockedEitherWay(a: Types.ObjectId, b: Types.ObjectId): Promise<boolean> {
  // Phase DEMO: a demo account and a real account can't tip or pay each other.
  if (await realmSeparatedPair(a, b)) return true;
  return Boolean(await Block.exists({ $or: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] }));
}

export async function creatorUnavailable(userId: Types.ObjectId): Promise<boolean> {
  const u = await User.findById(userId).select("restriction").lean();
  return !u || Boolean(activeRestriction(u));
}

/** The creator behind a target, checked for visibility, blocks and restrictions. */
export async function resolveTarget(
  payer: Types.ObjectId,
  target: { type: TipTargetType; id: string }
): Promise<{ ok: true; creatorUserId: Types.ObjectId; paidPostId: Types.ObjectId | null } | TargetFailure> {
  await connectToDatabase();
  const notFound: TargetFailure = { ok: false, reason: "not_found", message: "That post or profile isn't available." };
  if (!Types.ObjectId.isValid(target.id)) return notFound;
  const id = oid(target.id);
  let creatorUserId: Types.ObjectId;
  let paidPostId: Types.ObjectId | null = null;
  if (target.type === "channel_post") {
    const p = await ChannelVideo.findById(id).select("authorId paidPostId").lean();
    if (!p) return notFound;
    creatorUserId = p.authorId;
    paidPostId = p.paidPostId ?? null;
  } else if (target.type === "community_post") {
    const p = await CommunityPost.findById(id).select("authorId communityId kind deletedAt paidPostId").lean();
    if (!p || p.deletedAt || p.kind !== "post") return notFound;
    const access = await loadCommunity(p.communityId, payer);
    if (!access || !canRead(access.community, access.membership)) return notFound;
    creatorUserId = p.authorId;
    paidPostId = p.paidPostId ?? null;
  } else {
    const u = await User.findById(id).select("_id").lean();
    if (!u) return notFound;
    creatorUserId = u._id;
  }
  if (creatorUserId.equals(payer)) return { ok: false, reason: "self", message: "That's your own post." };
  if (await blockedEitherWay(payer, creatorUserId)) return { ok: false, reason: "blocked", message: "You can't send to this person." };
  if (await creatorUnavailable(creatorUserId)) return { ok: false, reason: "creator_unavailable", message: "This creator can't receive tips or sales right now." };
  return { ok: true, creatorUserId, paidPostId };
}

/** Where a creator is paid on this chain, or null when they have no wallet there. */
export async function payoutAddress(userId: Types.ObjectId, chain: CreatorChain): Promise<string | null> {
  await connectToDatabase();
  const [wallet, signins, linked] = await Promise.all([
    BeryvaWallet.findOne({ userId }).select("addresses").lean(),
    SignInWallet.find({ userId, chain: chain === "solana" ? "solana" : "ethereum" }).sort({ createdAt: 1 }).select("address").lean(),
    chain === "sepolia" ? LinkedWallet.find({ userId }).sort({ isMain: -1, createdAt: 1 }).select("address").lean() : Promise.resolve([]),
  ]);
  if (chain === "solana") return wallet?.addresses?.sol ?? signins[0]?.address ?? null;
  const evm = wallet?.addresses?.evm ?? signins[0]?.address ?? linked[0]?.address ?? null;
  return evm ? getAddress(evm) : null;
}

/** Every address on this chain that belongs to this person (Beryva, sign-in and linked wallets). */
export async function addressesOf(userId: Types.ObjectId, chain: CreatorChain): Promise<{ address: string; source: "beryva" | "signin" | "linked" }[]> {
  await connectToDatabase();
  const [wallet, signins, linked] = await Promise.all([
    BeryvaWallet.findOne({ userId }).select("addresses").lean(),
    SignInWallet.find({ userId, chain: chain === "solana" ? "solana" : "ethereum" }).select("address").lean(),
    chain === "sepolia" ? LinkedWallet.find({ userId }).select("address").lean() : Promise.resolve([]),
  ]);
  const out: { address: string; source: "beryva" | "signin" | "linked" }[] = [];
  const norm = (a: string) => (chain === "sepolia" ? getAddress(a) : a);
  const add = (a: string | undefined | null, source: "beryva" | "signin" | "linked") => {
    if (!a) return;
    const n = norm(a);
    if (!out.some((o) => o.address === n)) out.push({ address: n, source });
  };
  add(chain === "solana" ? wallet?.addresses?.sol : wallet?.addresses?.evm, "beryva");
  for (const s of signins) add(s.address, "signin");
  for (const l of linked) add(l.address, "linked");
  return out;
}

/** The Beryl person behind an address on this chain, if any (for supporters and history). */
export async function userOfAddress(chain: CreatorChain, address: string): Promise<Types.ObjectId | null> {
  await connectToDatabase();
  if (chain === "solana") {
    const [w, s] = await Promise.all([BeryvaWallet.findOne({ "addresses.sol": address }).select("userId").lean(), SignInWallet.findOne({ chain: "solana", address }).select("userId").lean()]);
    return w?.userId ?? s?.userId ?? null;
  }
  const lower = address.toLowerCase();
  const re = new RegExp(`^${lower}$`, "i");
  const [w, s, l] = await Promise.all([
    BeryvaWallet.findOne({ "addresses.evm": re }).select("userId").lean(),
    SignInWallet.findOne({ chain: "ethereum", address: re }).select("userId").lean(),
    LinkedWallet.findOne({ address: lower }).select("userId").lean(),
  ]);
  return w?.userId ?? s?.userId ?? l?.userId ?? null;
}
