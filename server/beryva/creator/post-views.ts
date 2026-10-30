import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { PaidPost, type IPaidPost } from "@/models/beryva/creator/PaidPost";
import { CreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { CreatorAccessCache } from "@/models/beryva/creator/CreatorChainEvent";
import { assetLabel, CHAIN_LABELS, type CreatorAsset, type CreatorChain } from "@/lib/beryva/creator/config";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";
import { gatewayUrl } from "@/server/services/ipfs/pinner";

/**
 * Phase W-2: how a paid post looks to one viewer, for the Channels and
 * Community feeds. Locked: the blurred preview and "Unlock for X", never a
 * media link. Unlocked (the creator, or someone whose purchase confirmed):
 * links to the gated media route, which checks the chain again before it
 * decrypts anything (access.service.ts). The feeds use Beryl's records here
 * so a page of posts never waits for the chains.
 */
export interface PaidPostView {
  paidPostId: string;
  chain: CreatorChain;
  chainLabel: string;
  asset: CreatorAsset;
  /** Base units, and the same for people ("0.05 SOL"). */
  price: string;
  priceText: string;
  open: boolean;
  status: IPaidPost["status"];
  isCreator: boolean;
  unlocked: boolean;
  previewUrl: string | null;
  /** The gated media links, in order; empty while locked. */
  mediaUrls: string[];
  kinds: ("photo" | "video")[];
  /** The encrypted copies on IPFS (anyone can fetch them; only Beryl can open them). */
  encryptedCids: { cid: string; url: string }[];
}

export function paidMediaUrl(paidPostId: string, index: number): string {
  return `/api/beryva/creator/paid/${paidPostId}/media/${index}`;
}

export function toPaidView(p: Pick<IPaidPost, "_id" | "chain" | "asset" | "price" | "open" | "status" | "creatorUserId" | "preview" | "media">, viewer: Types.ObjectId, unlocked: boolean): PaidPostView {
  const isCreator = p.creatorUserId.equals(viewer);
  const open = isCreator || unlocked;
  const id = p._id.toString();
  return {
    paidPostId: id,
    chain: p.chain,
    chainLabel: CHAIN_LABELS[p.chain],
    asset: p.asset,
    price: p.price,
    priceText: `${formatUnitsDown(BigInt(p.price), p.asset)} ${assetLabel(p.chain, p.asset)}`,
    open: p.open,
    status: p.status,
    isCreator,
    unlocked: open,
    previewUrl: p.preview?.url ?? null,
    mediaUrls: open ? p.media.map((_, i) => paidMediaUrl(id, i)) : [],
    kinds: p.media.map((m) => m.kind),
    encryptedCids: p.media.map((m) => ({ cid: m.cid, url: gatewayUrl(m.cid) })),
  };
}

/** The paid views of these posts for this viewer, by paid post id. Never throws (a feed still loads). */
export async function paidViewsFor(viewer: Types.ObjectId, paidPostIds: (Types.ObjectId | null | undefined)[]): Promise<Map<string, PaidPostView>> {
  const ids = paidPostIds.filter((x): x is Types.ObjectId => Boolean(x));
  const out = new Map<string, PaidPostView>();
  if (ids.length === 0) return out;
  try {
    await connectToDatabase();
    const [posts, bought, cached] = await Promise.all([
      PaidPost.find({ _id: { $in: ids } }).lean(),
      CreatorPayment.find({ paidPostId: { $in: ids }, payerUserId: viewer, kind: "purchase", status: "confirmed" }).select("paidPostId").lean(),
      CreatorAccessCache.find({ paidPostId: { $in: ids }, userId: viewer, hasAccess: true, expiresAt: { $gt: new Date() } }).select("paidPostId").lean(),
    ]);
    const has = new Set([...bought.map((b) => b.paidPostId!.toString()), ...cached.map((c) => c.paidPostId.toString())]);
    for (const p of posts) out.set(p._id.toString(), toPaidView(p, viewer, has.has(p._id.toString())));
  } catch (err) {
    console.error("[creator] paid views failed", err);
  }
  return out;
}
