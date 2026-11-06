import { Types } from "mongoose";
import { realmSeparatedFrom } from "@/server/demo/realm";
import { getAddress } from "viem";
import { isAddress as isSolAddress } from "@solana/kit";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { P2pAd, type IP2pAd } from "@/models/beryva/p2p/P2pAd";
import { P2pOrder, P2P_DONE_STATUSES } from "@/models/beryva/p2p/P2pOrder";
import { Dispute } from "@/models/admin/Dispute";
import { moneyBlock } from "@/server/beryva/controls";
import { getWallet, checkGrant, type KeyActor } from "@/server/beryva/lock/lock.service";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { kycStatus } from "@/server/beryva/naira/kyc.service";
import { resolveBankAccount } from "@/server/beryva/naira/transfer.service";
import { readPrices } from "@/server/beryva/prices/prices.service";
import { activeRestriction } from "@/server/services/account-restriction.service";
import { addressesOf } from "@/server/beryva/creator/people";
import { auditP2p, fail, isFailure, oid, p2pLimited, type P2pFailure } from "@/server/beryva/p2p/common";
import {
  AD_MIN_TIER,
  AUTO_PAUSE,
  FLOAT_MARGIN_MAX_PERCENT,
  MAX_ACTIVE_ADS,
  P2P_ASSETS,
  P2P_LIMITS,
  PAYMENT_WINDOWS,
  TERMS_MAX,
  type P2pAsset,
  type P2pChain,
  type PaymentMethod,
} from "@/lib/beryva/p2p/config";

/**
 * Phase I-8: P2P ads and the market.
 *
 * - Only Tier 2 (or 3) people post ads. A sell ad's bank account is looked up
 *   at the bank and must be in the seller's verified name.
 * - The ad's wallet is the advertiser's own: the Beryva wallet, or one of
 *   their sign-in or linked wallets on that chain.
 * - Prices are fixed (naira per coin) or floating (a margin on CoinGecko's
 *   NGN price, at most 20% either way), worked out when an order opens.
 * - Ads of someone with a low completion rate or repeated lost disputes pause
 *   themselves (AUTO_PAUSE); the market never shows ads across a block or of
 *   a suspended or banned person.
 */
export interface AdInput {
  side: "sell" | "buy";
  chain: P2pChain;
  asset: P2pAsset;
  priceType: "fixed" | "floating";
  /** Fixed: naira per coin (text). */
  price?: string;
  /** Floating: percent over (or under) the market price. */
  marginPercent?: number;
  minNgn: number;
  maxNgn: number;
  methods: PaymentMethod[];
  bank?: { bankCode: string; accountNumber: string };
  windowMinutes: number;
  terms?: string;
  wallet: { source: "beryva" | "external"; address?: string };
}

export interface MerchantStats {
  orders: number;
  completed: number;
  completionPercent: number | null;
  avgReleaseSeconds: number | null;
}

export interface AdView {
  adId: string;
  side: "sell" | "buy";
  chain: P2pChain;
  asset: P2pAsset;
  priceType: "fixed" | "floating";
  /** Kobo per coin now. */
  price: number | null;
  marginPercent: number | null;
  minNgn: number;
  maxNgn: number;
  methods: PaymentMethod[];
  bankName: string | null;
  windowMinutes: number;
  terms: string;
  status: IP2pAd["status"];
  pausedReason: string | null;
  mine: boolean;
  merchant: { userId: string; name: string; username: string; avatarUrl: string | null; stats: MerchantStats };
}

const nairaToKobo = (text: string): number | null => {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
};

/** The person's wallet on a chain for P2P: the unlocked Beryva wallet, or one of their own outside wallets. */
export async function ownWallet(actor: KeyActor, chain: P2pChain, wallet: { source: "beryva" | "external"; address?: string }): Promise<{ source: "beryva" | "external"; address: string } | P2pFailure> {
  if (wallet.source === "beryva") {
    if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened", "Open your BitKorra wallet first.");
    const w = await getWallet(actor.userId);
    if (!w) return fail("no_wallet", "Create your BitKorra wallet first.");
    if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked", "BitKorra is locked. Unlock it to continue.");
    return { source: "beryva", address: chain === "solana" ? w.addresses.sol : getAddress(w.addresses.evm) };
  }
  const a = (wallet.address ?? "").trim();
  const valid = chain === "solana" ? isSolAddress(a) : /^0x[0-9a-fA-F]{40}$/.test(a);
  if (!valid) return fail("bad_input", "Pick one of your wallets.");
  const n = chain === "solana" ? a : getAddress(a);
  const mine = await addressesOf(oid(actor.userId), chain);
  if (!mine.some((m) => m.address === n && m.source !== "beryva")) return fail("not_your_wallet", "Add this wallet to your account first, so BitKorra knows it's yours.");
  return { source: "external", address: n };
}

/** Kobo per whole coin for an ad right now. */
export async function currentPrice(ad: Pick<IP2pAd, "priceType" | "price" | "marginBps" | "asset">): Promise<number | null> {
  if (ad.priceType === "fixed") return ad.price ?? null;
  try {
    const prices = await readPrices();
    const ngn = prices.prices.find((p) => p.asset === ad.asset)?.ngn;
    if (!ngn) return null;
    return Math.round(ngn * 100 * (1 + (ad.marginBps ?? 0) / 10_000));
  } catch {
    return null;
  }
}

export async function merchantStats(userIds: Types.ObjectId[]): Promise<Map<string, MerchantStats>> {
  const out = new Map<string, MerchantStats>();
  if (userIds.length === 0) return out;
  const closed = ["released", "refunded", "cancelled", "resolved_buyer", "resolved_seller", "expired"];
  const rows = await P2pOrder.find({ $or: [{ buyerId: { $in: userIds } }, { sellerId: { $in: userIds } }], status: { $in: closed } }).select("buyerId sellerId status paidAt settledAt").lean();
  for (const id of userIds) {
    const mine = rows.filter((r) => r.buyerId.equals(id) || r.sellerId.equals(id));
    const completed = mine.filter((r) => P2P_DONE_STATUSES.includes(r.status)).length;
    const releases = mine.filter((r) => r.sellerId.equals(id) && r.status === "released" && r.paidAt && r.settledAt).map((r) => (r.settledAt!.getTime() - r.paidAt!.getTime()) / 1000);
    out.set(id.toString(), {
      orders: mine.length,
      completed,
      completionPercent: mine.length ? Math.round((completed / mine.length) * 100) : null,
      avgReleaseSeconds: releases.length ? Math.round(releases.reduce((a, b) => a + b, 0) / releases.length) : null,
    });
  }
  return out;
}

async function toAdViews(ads: IP2pAd[], viewer: Types.ObjectId): Promise<AdView[]> {
  const ids = [...new Map(ads.map((a) => [a.userId.toString(), a.userId])).values()];
  const [users, stats] = await Promise.all([User.find({ _id: { $in: ids } }).select("name username avatarUrl").lean(), merchantStats(ids)]);
  const userBy = new Map(users.map((u) => [u._id.toString(), u]));
  return Promise.all(
    ads.map(async (a) => {
      const u = userBy.get(a.userId.toString());
      return {
        adId: a._id.toString(),
        side: a.side,
        chain: a.chain,
        asset: a.asset,
        priceType: a.priceType,
        price: await currentPrice(a),
        marginPercent: a.priceType === "floating" ? (a.marginBps ?? 0) / 100 : null,
        minNgn: a.minNgn,
        maxNgn: a.maxNgn,
        methods: a.methods,
        bankName: a.bank?.bankName ?? null,
        windowMinutes: a.windowMinutes,
        terms: a.terms,
        status: a.status,
        pausedReason: a.pausedReason ?? null,
        mine: a.userId.equals(viewer),
        merchant: { userId: a.userId.toString(), name: u?.name ?? "Merchant", username: u?.username ?? "", avatarUrl: u?.avatarUrl ?? null, stats: stats.get(a.userId.toString())! },
      };
    })
  );
}

async function checkAd(actor: KeyActor, input: AdInput): Promise<Partial<IP2pAd> | P2pFailure> {
  if (input.side !== "sell" && input.side !== "buy") return fail("bad_input", "Pick buy or sell.");
  if (!P2P_ASSETS[input.chain]?.includes(input.asset)) return fail("bad_input", "Pick a network and a coin.");
  let price: number | null = null;
  let marginBps: number | null = null;
  if (input.priceType === "fixed") {
    price = nairaToKobo(input.price ?? "");
    if (!price || price <= 0) return fail("bad_input", "Write the price in naira per coin, like 1500 or 2450000.");
  } else if (input.priceType === "floating") {
    const m = Number(input.marginPercent);
    if (!Number.isFinite(m) || Math.abs(m) > FLOAT_MARGIN_MAX_PERCENT) return fail("bad_input", `A floating price can be at most ${FLOAT_MARGIN_MAX_PERCENT}% above or below the market price.`);
    marginBps = Math.round(m * 100);
  } else return fail("bad_input", "Pick a fixed or floating price.");
  const status = await kycStatus(actor.userId);
  if (status.tier < AD_MIN_TIER) return fail("tier", "Posting ads needs Tier 2 verification (Wallet, Naira, Verify).");
  const limits = P2P_LIMITS[status.tier]!;
  if (!Number.isInteger(input.minNgn) || !Number.isInteger(input.maxNgn) || input.minNgn < 1_000_00 || input.maxNgn < input.minNgn) return fail("bad_input", "Set a minimum of at least ₦1,000 and a maximum at least as high.");
  if (input.maxNgn > limits.perOrder) return fail("limit", `Your verification tier allows orders up to ₦${(limits.perOrder / 100).toLocaleString("en-NG")}.`);
  const methods = [...new Set(input.methods)].filter((m): m is PaymentMethod => m === "bank" || m === "naira_balance");
  if (methods.length === 0) return fail("bad_input", "Pick at least one payment method.");
  if (!(PAYMENT_WINDOWS as readonly number[]).includes(input.windowMinutes)) return fail("bad_input", "The payment window is 15, 30 or 60 minutes.");
  const terms = (input.terms ?? "").trim();
  if (terms.length > TERMS_MAX) return fail("bad_input", `Terms are up to ${TERMS_MAX} characters.`);
  let bank: IP2pAd["bank"] = null;
  if (input.side === "sell" && methods.includes("bank")) {
    if (!input.bank) return fail("bad_input", "Add the bank account buyers pay into.");
    const r = await resolveBankAccount(actor, input.bank.bankCode, input.bank.accountNumber);
    if (!r.ok) return fail("bad_input", r.message);
    if (!r.account.ownName) return fail("bank_name", `That account is in the name ${r.account.accountName}, not yours. Use an account in your own verified name.`);
    bank = { bankCode: r.account.bankCode, bankName: r.account.bankName, accountNumber: r.account.accountNumber, accountName: r.account.accountName };
  }
  const wallet = await ownWallet(actor, input.chain, input.wallet);
  if (isFailure(wallet)) return wallet;
  return { side: input.side, chain: input.chain, asset: input.asset, priceType: input.priceType, price, marginBps, minNgn: input.minNgn, maxNgn: input.maxNgn, methods, bank, windowMinutes: input.windowMinutes as 15 | 30 | 60, terms, wallet };
}

export async function createAd(actor: KeyActor, input: AdInput): Promise<{ ok: true; ad: AdView } | P2pFailure> {
  const limited = await p2pLimited("ad", actor.userId);
  if (limited) return limited;
  await connectToDatabase();
  const me = oid(actor.userId);
  const blocked = await moneyBlock(me, "p2p");
  if (blocked) return fail(blocked.code, blocked.message);
  if ((await P2pAd.countDocuments({ userId: me, status: { $in: ["active", "paused", "auto_paused"] } })) >= MAX_ACTIVE_ADS) return fail("limit", `You can have up to ${MAX_ACTIVE_ADS} ads. Delete one first.`);
  const checked = await checkAd(actor, input);
  if (isFailure(checked)) return checked;
  const ad = await P2pAd.create({ ...checked, userId: me, status: "active" });
  await auditP2p({ userId: me, action: "p2p_ad", context: actor.context, asset: ad.asset, detail: `ad ${ad._id} ${ad.side} ${ad.asset} on ${ad.chain} created` });
  return { ok: true, ad: (await toAdViews([ad], me))[0]! };
}

export async function updateAd(actor: KeyActor, adId: string, input: Partial<AdInput> & { status?: "active" | "paused" | "deleted" }): Promise<{ ok: true; ad: AdView } | P2pFailure> {
  const limited = await p2pLimited("ad", actor.userId);
  if (limited) return limited;
  if (!Types.ObjectId.isValid(adId)) return fail("not_found", "That ad isn't yours.");
  await connectToDatabase();
  const me = oid(actor.userId);
  const ad = await P2pAd.findOne({ _id: oid(adId), userId: me, status: { $ne: "deleted" } });
  if (!ad) return fail("not_found", "That ad isn't yours.");
  if (input.status) {
    if (input.status === "active" && ad.status === "auto_paused") {
      const stats = (await merchantStats([me])).get(me.toString())!;
      if (await shouldAutoPause(me, stats)) return fail("forbidden", ad.pausedReason ?? "Your ads are paused while your completion rate is low.");
    }
    if (input.status === "active") {
      const blocked = await moneyBlock(me, "p2p");
      if (blocked) return fail(blocked.code, blocked.message);
    }
    ad.status = input.status;
    ad.pausedReason = input.status === "active" ? null : ad.pausedReason;
  }
  const edits = Object.keys(input).filter((k) => k !== "status");
  if (edits.length) {
    const merged: AdInput = {
      side: ad.side,
      chain: ad.chain,
      asset: ad.asset,
      priceType: input.priceType ?? ad.priceType,
      price: input.price ?? (ad.price ? String(ad.price / 100) : undefined),
      marginPercent: input.marginPercent ?? (ad.marginBps ?? 0) / 100,
      minNgn: input.minNgn ?? ad.minNgn,
      maxNgn: input.maxNgn ?? ad.maxNgn,
      methods: input.methods ?? ad.methods,
      bank: input.bank,
      windowMinutes: input.windowMinutes ?? ad.windowMinutes,
      terms: input.terms ?? ad.terms,
      wallet: input.wallet ?? { source: ad.wallet.source, address: ad.wallet.address },
    };
    if (!input.bank && ad.bank && merged.methods.includes("bank")) merged.bank = { bankCode: ad.bank.bankCode, accountNumber: ad.bank.accountNumber };
    const checked = await checkAd(actor, merged);
    if (isFailure(checked)) return checked;
    Object.assign(ad, checked);
  }
  await ad.save();
  await auditP2p({ userId: me, action: "p2p_ad", context: actor.context, detail: `ad ${ad._id} ${input.status ? `set ${input.status}` : "edited"}` });
  return { ok: true, ad: (await toAdViews([ad], me))[0]! };
}

export async function myAds(userId: string): Promise<AdView[]> {
  await connectToDatabase();
  const me = oid(userId);
  return toAdViews(await P2pAd.find({ userId: me, status: { $ne: "deleted" } }).sort({ createdAt: -1 }), me);
}

export interface MarketFilter {
  /** What the viewer wants to do: "buy" lists sell ads, "sell" lists buy ads. */
  want: "buy" | "sell";
  chain?: P2pChain;
  asset?: P2pAsset;
  /** Naira (kobo) the viewer wants to trade: only ads whose range covers it. */
  amount?: number;
  method?: PaymentMethod;
}

export async function market(userId: string, f: MarketFilter): Promise<{ ok: true; ads: AdView[] } | P2pFailure> {
  const limited = await p2pLimited("read", userId);
  if (limited) return limited;
  await connectToDatabase();
  const me = oid(userId);
  const q: Record<string, unknown> = { status: "active", side: f.want === "buy" ? "sell" : "buy", userId: { $ne: me } };
  if (f.chain) q.chain = f.chain;
  if (f.asset) q.asset = f.asset;
  if (f.method) q.methods = f.method;
  if (f.amount) Object.assign(q, { minNgn: { $lte: f.amount }, maxNgn: { $gte: f.amount } });
  const ads = await P2pAd.find(q).limit(200);
  const owners = [...new Set(ads.map((a) => a.userId.toString()))].map((id) => oid(id));
  const [blocks, users] = await Promise.all([
    Block.find({ $or: [{ blockerId: me, blockedId: { $in: owners } }, { blockedId: me, blockerId: { $in: owners } }] }).lean(),
    User.find({ _id: { $in: owners } }).select("restriction").lean(),
  ]);
  // Phase DEMO: ads from the other side of demo mode are hidden like blocked ones.
  const separated = await realmSeparatedFrom(me, owners);
  const hidden = new Set([...blocks.map((b) => (b.blockerId.equals(me) ? b.blockedId : b.blockerId).toString()), ...users.filter((u) => activeRestriction(u)).map((u) => u._id.toString()), ...separated]);
  const views = (await toAdViews(ads.filter((a) => !hidden.has(a.userId.toString())), me)).filter((v) => v.price !== null);
  // Buying: the cheapest first. Selling: who pays the most first.
  views.sort((a, b) => (f.want === "buy" ? a.price! - b.price! : b.price! - a.price!));
  return { ok: true, ads: views };
}

async function shouldAutoPause(userId: Types.ObjectId, stats: MerchantStats): Promise<string | null> {
  if (stats.orders >= AUTO_PAUSE.minOrders && (stats.completionPercent ?? 100) < AUTO_PAUSE.minCompletionPercent) return `Your ads paused themselves: your completion rate is ${stats.completionPercent}%, below ${AUTO_PAUSE.minCompletionPercent}%.`;
  const since = new Date(Date.now() - 30 * 24 * 3600_000);
  const lost = await Dispute.countDocuments({
    $or: [
      { buyerId: userId, state: "resolved_seller" },
      { sellerId: userId, state: "resolved_buyer" },
    ],
    closedAt: { $gte: since },
  });
  if (lost >= AUTO_PAUSE.disputesLost30d) return `Your ads paused themselves: ${lost} disputes went against you in the last 30 days.`;
  return null;
}

/** After an order ends: pause this person's ads if their record calls for it. Never throws. */
export async function autoPauseCheck(userId: Types.ObjectId): Promise<void> {
  try {
    const stats = (await merchantStats([userId])).get(userId.toString())!;
    const reason = await shouldAutoPause(userId, stats);
    if (reason) await P2pAd.updateMany({ userId, status: "active" }, { $set: { status: "auto_paused", pausedReason: reason } });
  } catch (err) {
    console.error("[p2p] auto-pause check failed", err);
  }
}
