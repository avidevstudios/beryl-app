import { createHash, randomInt } from "node:crypto";
import { realmSeparatedPair } from "@/server/demo/realm";
import { Types } from "mongoose";
import { getAddress, type Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { Dispute, DisputeEvidence } from "@/models/admin/Dispute";
import { P2pAd } from "@/models/beryva/p2p/P2pAd";
import { P2pEvidence, P2pMessage, P2pOrder, P2P_OPEN_STATUSES, type IP2pOrder, type P2pOrderStatus } from "@/models/beryva/p2p/P2pOrder";
import { moneyBlock } from "@/server/beryva/controls";
import { kycStatus } from "@/server/beryva/naira/kyc.service";
import { draftTransfer } from "@/server/beryva/naira/transfer.service";
import { activeRestriction } from "@/server/services/account-restriction.service";
import { createPaymentNotification, type P2pNotificationEvent } from "@/server/services/notification.service";
import { realtimeProvider } from "@/server/services/realtime/realtime-provider";
import { userTopic } from "@/server/services/realtime/user-topic.service";
import { sendChains } from "@/server/beryva/send/chains";
import { sniff } from "@/server/admin/disputes.service";
import type { KeyActor } from "@/server/beryva/lock/lock.service";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";
import { p2pChain } from "@/server/beryva/p2p/chain";
import { autoPauseCheck, currentPrice, merchantStats, ownWallet } from "@/server/beryva/p2p/ads.service";
import { auditP2p, fail, fromChain, isFailure, nairaText, oid, p2pLimited, type P2pFailure } from "@/server/beryva/p2p/common";
import { buildEscrowMessage, decodeEscrowAccount, decodeEscrowConfig, escrowConfigPda, escrowEventsFromLogs, escrowPda, hexBytes, type EscrowIntent } from "@/lib/beryva/p2p/solana";
import { buildEscrowCall, decodeEscrowLog, escrowContract, evmEscrowKey, type EvmEscrowIntent } from "@/lib/beryva/p2p/evm";
import { usdcAta } from "@/lib/beryva/creator/solana";
import { encodeSolMessage } from "@/lib/beryva/tx/sol";
import { walletAsset } from "@/lib/beryva/networks";
import { txExplorerUrl } from "@/lib/beryva/creator/config";
import { formatUnitsDown } from "@/lib/beryva/creator/amounts";
import { DRAFT_TTL_MINUTES, SOL_SIGNATURE_FEE } from "@/lib/beryva/send-config";
import { EVIDENCE } from "@/lib/admin/config";
import {
  CHAT_MAX,
  DEADLINE_SLACK_MINUTES,
  FUND_WITHIN_MINUTES,
  MAX_OPEN_ORDERS,
  NEW_USER,
  P2P_LIMITS,
  TAKE_MIN_TIER,
  type P2pAsset,
  type PaymentMethod,
} from "@/lib/beryva/p2p/config";

/**
 * Phase I-8: P2P orders, from opening to the escrow's end.
 *
 * 1. Open (openOrder): the ad is live, nobody blocked anybody, neither side is
 *    suspended or banned, the P2P switch is off, the taker's tier and the
 *    limits (per order, per 24 hours, new accounts, open orders) allow it.
 * 2. The seller funds the escrow within FUND_WITHIN_MINUTES (or it expires).
 * 3. The buyer pays naira (a bank transfer outside the app to the seller's
 *    verified account, or the Beryva naira balance through the I-7 ledger)
 *    and marks it paid on chain before the deadline.
 * 4. The seller releases. Or: after the deadline with no "paid", the seller
 *    takes it back; before paying, the buyer can cancel; after "paid", either
 *    side opens a dispute, which becomes an A-1 case, and an admin's decision
 *    is signed by the arbiter key (arbiter.ts).
 *
 * Every escrow step is signed by that side's own wallet: the Beryva wallet
 * (a BeryvaSend of kind "p2p", the lock bound to it, the key worker reading
 * it back) or Phantom / MetaMask (the exact transaction, then its hash). The
 * order moves on only when the escrow's own event in that transaction says
 * so, for this exact escrow, seller, buyer, coin and amount.
 */
export type OrderAction = "fund" | "mark_paid" | "dispute" | "release" | "refund" | "cancel";
type Role = "buyer" | "seller";

export interface OrderView {
  orderId: string;
  ref: string;
  role: Role;
  status: P2pOrderStatus;
  chain: "solana" | "sepolia";
  asset: P2pAsset;
  amount: string;
  amountText: string;
  naira: number;
  nairaText: string;
  price: number;
  method: PaymentMethod;
  /** The seller's bank account: shown to the buyer once the crypto is in escrow (and to the seller). */
  bank: { bankName: string; accountNumber: string; accountName: string } | null;
  windowMinutes: number;
  terms: string;
  counterparty: { userId: string; name: string; username: string; stats: { orders: number; completionPercent: number | null } };
  myAddress: string;
  mySource: "beryva" | "external";
  fundBy: string;
  deadline: string | null;
  /** What the viewer can do now. */
  actions: (OrderAction | "pay_naira" | "cancel_unfunded" | "rate")[];
  nairaOpId: string | null;
  nairaPaid: boolean;
  disputeRef: string | null;
  txs: { step: string; hash: string; url: string; at: string }[];
  steps: { sendId: string; action: string; status: IBeryvaSend["status"] }[];
  rated: boolean;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Chat and notifications

async function publish(order: IP2pOrder, event: string, payload: Record<string, unknown>) {
  try {
    await realtimeProvider.publishMany([order.buyerId, order.sellerId].map((u) => ({ channel: userTopic(u), event, payload: { orderId: order._id.toString(), ...payload } })));
  } catch {
    // Live updates are a nicety; the page also polls.
  }
}

export async function systemMessage(order: IP2pOrder, text: string): Promise<void> {
  const m = await P2pMessage.create({ orderId: order._id, senderId: null, text: text.slice(0, CHAT_MAX) });
  await publish(order, "p2p:message", { messageId: m._id.toString(), system: true, text: m.text });
}

async function notify(order: IP2pOrder, to: Types.ObjectId, from: Types.ObjectId, event: P2pNotificationEvent) {
  await createPaymentNotification({ userId: to, actorId: from, event, detail: `${event}|${order.ref}|${order.asset}`, transferId: order._id, entityType: "p2p_order" });
}

// ---------------------------------------------------------------------------
// Limits

async function openCount(userId: Types.ObjectId): Promise<number> {
  return P2pOrder.countDocuments({ $or: [{ buyerId: userId }, { sellerId: userId }], status: { $in: P2P_OPEN_STATUSES } });
}

async function dailyVolume(userId: Types.ObjectId): Promise<number> {
  const since = new Date(Date.now() - 24 * 3600_000);
  const rows = await P2pOrder.find({ $or: [{ buyerId: userId }, { sellerId: userId }], createdAt: { $gte: since }, status: { $nin: ["expired", "cancelled"] } }).select("naira").lean();
  return rows.reduce((n, r) => n + r.naira, 0);
}

async function limitFor(userId: Types.ObjectId, naira: number, who: "you" | "they"): Promise<P2pFailure | null> {
  const status = await kycStatus(userId);
  const limits = P2P_LIMITS[status.tier];
  if (!limits || status.tier < TAKE_MIN_TIER) return fail("tier", who === "you" ? "P2P needs Tier 1 verification first (Wallet, Naira, Verify)." : "The other side can't trade this much right now.");
  if (naira > limits.perOrder) return fail("limit", who === "you" ? `Your tier allows up to ${nairaText(limits.perOrder)} per order.` : "That's more than the other side can trade in one order.");
  if ((await dailyVolume(userId)) + naira > limits.daily) return fail("limit", who === "you" ? `That would pass your 24-hour P2P limit of ${nairaText(limits.daily)}.` : "The other side has reached their 24-hour limit.");
  const u = await User.findById(userId).select("createdAt").lean();
  const stats = (await merchantStats([userId])).get(userId.toString())!;
  const young = !u || Date.now() - u.createdAt.getTime() < NEW_USER.accountDays * 24 * 3600_000;
  if ((young || stats.completed < NEW_USER.completedOrders) && naira > NEW_USER.perOrder) {
    return fail("limit", who === "you" ? `New P2P accounts trade up to ${nairaText(NEW_USER.perOrder)} per order for their first ${NEW_USER.completedOrders} orders.` : "The other side is new to P2P and can't trade this much yet.");
  }
  if ((await openCount(userId)) >= MAX_OPEN_ORDERS) return fail("too_many_open", who === "you" ? `You have ${MAX_OPEN_ORDERS} orders open. Finish one first.` : "The other side has too many open orders right now.");
  return null;
}

// ---------------------------------------------------------------------------
// 1. Open

export interface OpenInput {
  adId: string;
  /** Kobo. */
  naira: number;
  method: PaymentMethod;
  wallet: { source: "beryva" | "external"; address?: string };
  idempotencyKey: string;
}

export async function openOrder(actor: KeyActor, input: OpenInput): Promise<{ ok: true; order: OrderView; reused: boolean } | P2pFailure> {
  const limited = await p2pLimited("order", actor.userId);
  if (limited) return limited;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.idempotencyKey ?? "") || !Types.ObjectId.isValid(input.adId) || !Number.isInteger(input.naira) || input.naira <= 0) return fail("bad_input", "That order isn't valid.");
  await connectToDatabase();
  const me = oid(actor.userId);
  const idemKey = `${me.toString()}:${input.idempotencyKey}`;
  const again = await P2pOrder.findOne({ idemKey });
  if (again) return { ok: true, order: await toOrderView(again, me), reused: true };
  const blocked = await moneyBlock(me, "p2p");
  if (blocked) return fail(blocked.code, blocked.message);
  const ad = await P2pAd.findById(oid(input.adId));
  if (!ad || ad.status !== "active") return fail("ad_unavailable", "This ad isn't available any more.");
  if (ad.userId.equals(me)) return fail("self", "That's your own ad.");
  if (await Block.exists({ $or: [{ blockerId: me, blockedId: ad.userId }, { blockerId: ad.userId, blockedId: me }] })) return fail("blocked", "You can't trade with this person.");
  // Phase DEMO: the market isn't part of the demo (the ad list hides the other side too).
  if (await realmSeparatedPair(me, ad.userId)) return fail("ad_unavailable", "This ad isn't available any more.");
  const maker = await User.findById(ad.userId).select("restriction username").lean();
  if (!maker || activeRestriction(maker)) return fail("unavailable_user", "This merchant can't trade right now.");
  if (!ad.methods.includes(input.method)) return fail("bad_input", "This ad doesn't take that payment method.");
  if (input.naira < ad.minNgn || input.naira > ad.maxNgn) return fail("bad_input", `This ad takes orders from ${nairaText(ad.minNgn)} to ${nairaText(ad.maxNgn)}.`);
  const mine = await limitFor(me, input.naira, "you");
  if (mine) return mine;
  const theirs = await limitFor(ad.userId, input.naira, "they");
  if (theirs) return theirs;
  if (input.method === "bank" && ad.side === "buy") return fail("bad_input", "Bank transfer orders on buy ads aren't available yet. Pay with the BitKorra naira balance.");
  const price = await currentPrice(ad);
  if (!price) return fail("unavailable", "Couldn't get a price right now. Try again in a minute.");
  const decimals = walletAsset(ad.asset)!.decimals;
  const amount = (BigInt(input.naira) * 10n ** BigInt(decimals)) / BigInt(price);
  if (amount <= 0n) return fail("bad_input", "That's too little to trade.");
  const takerWallet = await ownWallet(actor, ad.chain, input.wallet);
  if (isFailure(takerWallet)) return takerWallet;
  const makerSells = ad.side === "sell";
  const seller = makerSells ? ad.wallet : takerWallet;
  const buyer = makerSells ? takerWallet : ad.wallet;
  if (seller.address === buyer.address) return fail("self", "The buyer's and the seller's wallets must be different.");
  const _id = new Types.ObjectId();
  const orderIdHex = createHash("sha256").update(`beryl:p2p:${_id.toString()}`).digest("hex");
  const escrowKey = ad.chain === "solana" ? await escrowPda(seller.address, hexBytes(orderIdHex)) : evmEscrowKey(seller.address, `0x${orderIdHex}`);
  const now = new Date();
  const order = await P2pOrder.create({
    _id,
    ref: `P-${randomInt(100000, 999999)}${randomInt(10, 99)}`,
    idemKey,
    adId: ad._id,
    makerId: ad.userId,
    buyerId: makerSells ? me : ad.userId,
    sellerId: makerSells ? ad.userId : me,
    chain: ad.chain,
    asset: ad.asset,
    amount: amount.toString(),
    naira: input.naira,
    price,
    method: input.method,
    bank: input.method === "bank" && ad.bank ? { bankName: ad.bank.bankName, accountNumber: ad.bank.accountNumber, accountName: ad.bank.accountName } : null,
    windowMinutes: ad.windowMinutes,
    terms: ad.terms,
    seller,
    buyer,
    orderId: orderIdHex,
    escrowKey,
    fundBy: new Date(now.getTime() + FUND_WITHIN_MINUTES * 60_000),
    status: "awaiting_escrow",
  });
  await systemMessage(order, `Order ${order.ref} opened: ${formatUnitsDown(amount, ad.asset)} ${ad.asset} for ${nairaText(input.naira)}. The seller locks the crypto in escrow within ${FUND_WITHIN_MINUTES} minutes.`);
  await notify(order, ad.userId, me, "p2p_order_opened");
  await auditP2p({ userId: me, action: "p2p_order_opened", context: actor.context, asset: ad.asset, amount: amount.toString(), detail: `order ${order.ref} on ad ${ad._id}, ${nairaText(input.naira)}` });
  return { ok: true, order: await toOrderView(order, me), reused: false };
}

// ---------------------------------------------------------------------------
// Reading

async function load(userId: Types.ObjectId, orderId: string): Promise<IP2pOrder | null> {
  if (!Types.ObjectId.isValid(orderId)) return null;
  return P2pOrder.findOne({ _id: oid(orderId), $or: [{ buyerId: userId }, { sellerId: userId }] });
}

const roleOf = (o: IP2pOrder, u: Types.ObjectId): Role => (o.buyerId.equals(u) ? "buyer" : "seller");

function actionsFor(o: IP2pOrder, role: Role): OrderView["actions"] {
  const now = Date.now();
  const deadline = o.deadline ? o.deadline * 1000 : null;
  const out: OrderView["actions"] = [];
  if (o.status === "awaiting_escrow") {
    if (role === "seller" && now < o.fundBy.getTime()) out.push("fund");
    out.push("cancel_unfunded");
  }
  if (o.status === "escrowed") {
    if (role === "buyer") {
      if (o.method === "naira_balance" && !o.nairaPaidAt) out.push("pay_naira");
      if (deadline && now <= deadline && (o.method === "bank" || o.nairaPaidAt)) out.push("mark_paid");
      if (!o.nairaPaidAt) out.push("cancel");
    }
    if (role === "seller") {
      out.push("release");
      if (deadline && now > deadline) out.push("refund");
    }
  }
  if (o.status === "paid") {
    out.push("dispute");
    if (role === "seller") out.push("release");
  }
  if (o.status === "disputed" && role === "seller") out.push("release");
  if (["released", "resolved_buyer", "resolved_seller", "refunded", "cancelled"].includes(o.status) && !(role === "buyer" ? o.ratings?.byBuyer : o.ratings?.bySeller)) out.push("rate");
  return out;
}

export async function toOrderView(o: IP2pOrder, viewer: Types.ObjectId): Promise<OrderView> {
  const role = roleOf(o, viewer);
  const other = role === "buyer" ? o.sellerId : o.buyerId;
  const [u, stats, sends, dispute] = await Promise.all([
    User.findById(other).select("name username").lean(),
    merchantStats([other]),
    o.sendIds.length ? BeryvaSend.find({ _id: { $in: o.sendIds }, userId: viewer }).select("status p2p").lean() : Promise.resolve([]),
    o.disputeId ? Dispute.findById(o.disputeId).select("ref").lean() : Promise.resolve(null),
  ]);
  const s = stats.get(other.toString())!;
  const showBank = o.method === "bank" && (role === "seller" || ["escrowed", "paid", "disputed"].includes(o.status));
  const mine = role === "buyer" ? o.buyer : o.seller;
  return {
    orderId: o._id.toString(),
    ref: o.ref,
    role,
    status: o.status,
    chain: o.chain,
    asset: o.asset,
    amount: o.amount,
    amountText: `${formatUnitsDown(BigInt(o.amount), o.asset)} ${o.asset}`,
    naira: o.naira,
    nairaText: nairaText(o.naira),
    price: o.price,
    method: o.method,
    bank: showBank ? (o.bank ?? null) : null,
    windowMinutes: o.windowMinutes,
    terms: o.terms,
    counterparty: { userId: other.toString(), name: u?.name ?? "Trader", username: u?.username ?? "", stats: { orders: s.orders, completionPercent: s.completionPercent } },
    myAddress: mine.address,
    mySource: mine.source,
    fundBy: o.fundBy.toISOString(),
    deadline: o.deadline ? new Date(o.deadline * 1000).toISOString() : null,
    actions: actionsFor(o, role),
    nairaOpId: o.nairaOpId?.toString() ?? null,
    nairaPaid: Boolean(o.nairaPaidAt),
    disputeRef: dispute?.ref ?? null,
    txs: o.txs.map((t) => ({ step: t.step, hash: t.hash, url: txExplorerUrl(o.chain, t.hash), at: t.at.toISOString() })),
    steps: sends.map((x) => ({ sendId: x._id.toString(), action: x.p2p?.action ?? "", status: x.status })),
    rated: Boolean(role === "buyer" ? o.ratings?.byBuyer : o.ratings?.bySeller),
    createdAt: o.createdAt.toISOString(),
  };
}

/** Orders still waiting for their escrow past the time allowed expire (unless the chain has it after all). */
async function expireIfDue(o: IP2pOrder): Promise<IP2pOrder> {
  if (o.status !== "awaiting_escrow" || o.fundBy.getTime() > Date.now()) return o;
  const funded = await fromChain(async () =>
    o.chain === "solana" ? Boolean(await p2pChain().sol.account(o.escrowKey)) : (await p2pChain().evm.escrow(o.escrowKey as Hex)).state !== 0
  );
  if (funded === true || isFailure(funded)) return o;
  const updated = await P2pOrder.findOneAndUpdate({ _id: o._id, status: "awaiting_escrow" }, { $set: { status: "expired", settledAt: new Date() } }, { new: true });
  if (!updated) return o;
  await systemMessage(updated, "The seller didn't lock the crypto in time, so this order expired. Nothing moved.");
  await notify(updated, updated.buyerId, updated.sellerId, "p2p_expired");
  await auditP2p({ userId: updated.sellerId, action: "p2p_expired", asset: updated.asset, detail: `order ${updated.ref} expired unfunded` });
  return updated;
}

/** A naira-balance payment counts once its I-7 transfer to the seller completed, for exactly the order's amount. */
async function checkNairaPaid(o: IP2pOrder): Promise<IP2pOrder> {
  if (!o.nairaOpId || o.nairaPaidAt) return o;
  const op = await NairaOperation.findById(o.nairaOpId).lean();
  if (!op || op.status !== "completed" || op.kind !== "transfer" || !op.userId.equals(o.buyerId) || !op.counterpartyUserId?.equals(o.sellerId) || op.amount !== o.naira) return o;
  const updated = await P2pOrder.findOneAndUpdate({ _id: o._id, nairaPaidAt: null }, { $set: { nairaPaidAt: new Date() } }, { new: true });
  if (!updated) return o;
  await systemMessage(updated, `${nairaText(updated.naira)} arrived in the seller's BitKorra naira balance. Buyer: mark the order paid now.`);
  await auditP2p({ userId: updated.buyerId, action: "p2p_naira_paid", detail: `order ${updated.ref}: ${nairaText(updated.naira)} through the naira ledger` });
  return updated;
}

export async function getOrder(userId: string, orderId: string): Promise<{ ok: true; order: OrderView } | P2pFailure> {
  const limited = await p2pLimited("read", userId);
  if (limited) return limited;
  await connectToDatabase();
  const me = oid(userId);
  let o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  o = await checkNairaPaid(await expireIfDue(o));
  return { ok: true, order: await toOrderView(o, me) };
}

export async function myOrders(userId: string): Promise<OrderView[]> {
  await connectToDatabase();
  const me = oid(userId);
  const rows = await P2pOrder.find({ $or: [{ buyerId: me }, { sellerId: me }] }).sort({ createdAt: -1 }).limit(50);
  const out: OrderView[] = [];
  for (const r of rows) out.push(await toOrderView(await expireIfDue(r), me));
  return out;
}

// ---------------------------------------------------------------------------
// 2 to 4. Escrow steps

const ROLE_OF: Record<OrderAction, Role | "either"> = { fund: "seller", mark_paid: "buyer", dispute: "either", release: "seller", refund: "seller", cancel: "buyer" };

async function solSettleExtras(o: IP2pOrder, toBuyer: boolean): Promise<{ treasury: string | null; createBuyerAta: boolean } | P2pFailure> {
  const r = await fromChain(async () => {
    const reader = p2pChain().sol;
    const [cfgData, escData] = await Promise.all([reader.account(await escrowConfigPda()), reader.account(o.escrowKey)]);
    if (!cfgData || !escData) return null;
    const cfg = decodeEscrowConfig(cfgData);
    const esc = decodeEscrowAccount(escData);
    const treasury = toBuyer && esc.feeBps > 0 ? cfg.treasury : null;
    const createBuyerAta = toBuyer && o.asset === "USDC" ? (await reader.tokenAmount(await usdcAta(o.buyer.address))) === null : false;
    return { treasury, createBuyerAta };
  });
  if (isFailure(r)) return r;
  if (!r) return fail("wrong_state", "The escrow isn't on chain yet. Reload the order.");
  return r;
}

/** The intent of a step for this order, signed by `signer`. */
export async function stepIntent(o: IP2pOrder, action: OrderAction | "resolve", signer: string, toBuyer?: boolean): Promise<{ chain: "solana"; intents: EscrowIntent[] } | { chain: "sepolia"; intents: EvmEscrowIntent[] } | P2pFailure> {
  if (o.chain === "solana") {
    const asset = o.asset as "SOL" | "USDC";
    if (action === "fund") {
      const deadline = Math.floor(Date.now() / 1000) + (o.windowMinutes + DEADLINE_SLACK_MINUTES) * 60;
      return { chain: "solana", intents: [{ action: "fund", asset, seller: o.seller.address, buyer: o.buyer.address, orderId: o.orderId, amount: o.amount, deadline }] };
    }
    if (action === "mark_paid" || action === "dispute") return { chain: "solana", intents: [{ action, signer, escrow: o.escrowKey }] };
    const pays = action === "release" || (action === "resolve" && toBuyer === true);
    const extras = await solSettleExtras(o, pays);
    if (isFailure(extras)) return extras;
    return { chain: "solana", intents: [{ action, asset, signer, escrow: o.escrowKey, seller: o.seller.address, buyer: o.buyer.address, treasury: extras.treasury, toBuyer: action === "resolve" ? Boolean(toBuyer) : undefined, createBuyerAta: extras.createBuyerAta }] };
  }
  const key = o.escrowKey as Hex;
  if (action === "fund") {
    const deadline = Math.floor(Date.now() / 1000) + (o.windowMinutes + DEADLINE_SLACK_MINUTES) * 60;
    const fund: EvmEscrowIntent = { action: "fund", asset: o.asset as "ETH" | "USDC", seller: o.seller.address, buyer: o.buyer.address, orderId: `0x${o.orderId}`, amount: o.amount, deadline };
    if (o.asset !== "USDC") return { chain: "sepolia", intents: [fund] };
    const allowance = await fromChain(() => sendChains().evm.allowance(walletAsset("USDC")!.tokenAddress!, o.seller.address, escrowContract()));
    if (isFailure(allowance)) return allowance;
    return { chain: "sepolia", intents: allowance >= BigInt(o.amount) ? [fund] : [{ action: "approve", seller: o.seller.address, amount: o.amount }, fund] };
  }
  if (action === "resolve") return { chain: "sepolia", intents: [{ action: "resolve", signer, key, toBuyer: Boolean(toBuyer) }] };
  return { chain: "sepolia", intents: [{ action, signer, key }] };
}

function allowed(o: IP2pOrder, role: Role, action: OrderAction): string | null {
  const need = ROLE_OF[action];
  if (need !== "either" && need !== role) return `Only the ${need} can do that.`;
  if (!actionsFor(o, role).includes(action)) {
    if (action === "mark_paid" && o.method === "naira_balance" && !o.nairaPaidAt) return "Pay with your naira balance first.";
    return "That step isn't available for this order right now.";
  }
  return null;
}

export interface StepResult {
  order: OrderView;
  /** The Beryva wallet: the steps to confirm on the key page, in order. */
  sendIds: string[];
  /** An outside wallet: what it must send. */
  external: { solMessage?: string; evmCalls?: { to: string; data: string; value: string }[] } | null;
}

export async function orderStep(actor: KeyActor, orderId: string, input: { action: OrderAction; idempotencyKey: string }): Promise<{ ok: true; step: StepResult } | P2pFailure> {
  const limited = await p2pLimited("step", actor.userId);
  if (limited) return limited;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(input.idempotencyKey ?? "")) return fail("bad_input", "That request isn't valid.");
  await connectToDatabase();
  const me = oid(actor.userId);
  let o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  o = await checkNairaPaid(await expireIfDue(o));
  const role = roleOf(o, me);
  const refused = allowed(o, role, input.action);
  if (refused) return fail("wrong_state", refused);
  // Opening a new escrow or a dispute stops while P2P is paused; ending one never does.
  if (input.action === "fund" || input.action === "mark_paid" || input.action === "dispute") {
    const blocked = await moneyBlock(me, "p2p");
    if (blocked) return fail(blocked.code, blocked.message);
  }
  const mine = role === "buyer" ? o.buyer : o.seller;
  const built = await stepIntent(o, input.action, mine.address);
  if (isFailure(built)) return built;
  if (mine.source === "external") {
    const external = await fromChain(async () =>
      built.chain === "solana"
        ? { solMessage: encodeSolMessage(await buildEscrowMessage(built.intents[0]!, await sendChains().sol.latestBlockhash())) }
        : { evmCalls: built.intents.map((i) => buildEscrowCall(i)).map((c) => ({ to: c.to, data: c.data, value: c.value.toString() })) }
    );
    if (isFailure(external)) return external;
    await auditP2p({ userId: me, action: "p2p_step", context: actor.context, asset: o.asset, detail: `order ${o.ref}: ${input.action} from an outside wallet` });
    return { ok: true, step: { order: await toOrderView(o, me), sendIds: [], external } };
  }
  const ids: Types.ObjectId[] = [];
  const intents = built.intents as (EscrowIntent | EvmEscrowIntent)[];
  for (const [n, intent] of intents.entries()) {
    const key = `${input.idempotencyKey.slice(0, 56)}-p${n}`;
    const existing = await BeryvaSend.findOne({ userId: me, idempotencyKey: key });
    if (existing) {
      ids.push(existing._id);
      continue;
    }
    const action = intent.action as "approve" | OrderAction;
    const send = await BeryvaSend.create({
      userId: me,
      idempotencyKey: key,
      kind: "p2p",
      p2p: { chain: o.chain, action, intent, orderId: o._id },
      source: "beryva",
      asset: o.chain === "solana" ? "SOL" : action === "approve" || (action === "fund" && o.asset === "USDC") ? "USDC" : "ETH",
      network: o.chain === "solana" ? "solana-devnet" : "sepolia",
      fromAddress: mine.address,
      toAddress: o.chain === "solana" ? o.escrowKey : escrowContract(),
      recipient: { via: "address", userId: role === "buyer" ? o.sellerId : o.buyerId },
      amount: action === "fund" ? o.amount : "0",
      max: false,
      fee: { estimated: SOL_SIGNATURE_FEE.toString(), max: SOL_SIGNATURE_FEE.toString(), speed: null, rate: null },
      unsigned: null,
      firstToAddress: false,
      status: "draft",
      confirmations: 0,
      chat: null,
      expiresAt: new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000),
    });
    ids.push(send._id);
  }
  await P2pOrder.updateOne({ _id: o._id }, { $addToSet: { sendIds: { $each: ids } } });
  await auditP2p({ userId: me, action: "p2p_step", context: actor.context, asset: o.asset, sendId: ids[ids.length - 1], detail: `order ${o.ref}: ${input.action} from the BitKorra wallet` });
  const fresh = (await P2pOrder.findById(o._id))!;
  return { ok: true, step: { order: await toOrderView(fresh, me), sendIds: ids.map((x) => x.toString()), external: null } };
}

/** Either side cancels an order whose crypto was never locked (nothing on chain moves). */
export async function cancelUnfunded(actor: KeyActor, orderId: string): Promise<{ ok: true; order: OrderView } | P2pFailure> {
  await connectToDatabase();
  const me = oid(actor.userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  if (o.status !== "awaiting_escrow") return fail("wrong_state", "The crypto is already in escrow: cancel it there.");
  const funded = await fromChain(async () => (o.chain === "solana" ? Boolean(await p2pChain().sol.account(o.escrowKey)) : (await p2pChain().evm.escrow(o.escrowKey as Hex)).state !== 0));
  if (isFailure(funded)) return funded;
  if (funded) return fail("wrong_state", "The escrow was just funded. Reload the order.");
  const updated = await P2pOrder.findOneAndUpdate({ _id: o._id, status: "awaiting_escrow" }, { $set: { status: "cancelled", settledAt: new Date() } }, { new: true });
  if (!updated) return fail("wrong_state", "This order changed. Reload it.");
  await systemMessage(updated, `${roleOf(updated, me) === "buyer" ? "The buyer" : "The seller"} cancelled the order before the crypto was locked. Nothing moved.`);
  await notify(updated, roleOf(updated, me) === "buyer" ? updated.sellerId : updated.buyerId, me, "p2p_cancelled");
  await auditP2p({ userId: me, action: "p2p_step", context: actor.context, detail: `order ${updated.ref} cancelled before funding` });
  return { ok: true, order: await toOrderView(updated, me) };
}

/** An outside wallet sent a step: its hash. */
export async function orderTxSubmitted(actor: { userId: string; context: BeryvaRequestContext }, orderId: string, hash: string): Promise<{ ok: true; order: OrderView; found: boolean } | P2pFailure> {
  const limited = await p2pLimited("step", actor.userId);
  if (limited) return limited;
  await connectToDatabase();
  const me = oid(actor.userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  const h = hash.trim();
  if (o.chain === "sepolia" ? !/^0x[0-9a-fA-F]{64}$/.test(h) : !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(h)) return fail("bad_hash", "That isn't a transaction hash.");
  const r = await syncFromTx(o, o.chain === "sepolia" ? h.toLowerCase() : h, actor.context);
  if (isFailure(r)) return r;
  return { ok: true, order: await toOrderView((await P2pOrder.findById(o._id))!, me), found: r };
}

// ---------------------------------------------------------------------------
// The escrow's own events move the order on

export type NormalEvent =
  | { kind: "funded"; seller: string; buyer: string; amount: bigint; native: boolean; deadline: number }
  | { kind: "paid" }
  | { kind: "dispute"; by: string }
  | { kind: "settled"; outcome: "released" | "refunded" | "cancelled" | "resolved_buyer" | "resolved_seller"; toBuyer: bigint; toSeller: bigint; fee: bigint };

async function eventsOf(o: IP2pOrder, hash: string): Promise<{ found: boolean; failed: boolean; events: NormalEvent[] } | P2pFailure> {
  return fromChain(async () => {
    if (o.chain === "solana") {
      const tx = await p2pChain().sol.transaction(hash);
      if (!tx) return { found: false, failed: false, events: [] };
      if (tx.failed) return { found: true, failed: true, events: [] };
      return { found: true, failed: false, events: escrowEventsFromLogs(tx.logs).filter((e) => e.escrow === o.escrowKey).map(normalSol) };
    }
    const r = await p2pChain().evm.receiptLogs(hash);
    if (!r) return { found: false, failed: false, events: [] };
    if (!r.success) return { found: true, failed: true, events: [] };
    const evs = r.logs.map(decodeEscrowLog).filter((e): e is NonNullable<typeof e> => Boolean(e) && "key" in e! && e!.key.toLowerCase() === o.escrowKey.toLowerCase());
    return { found: true, failed: false, events: evs.map(normalEvm).filter((e): e is NormalEvent => e !== null) };
  });
}

export function normalSol(e: ReturnType<typeof escrowEventsFromLogs>[number]): NormalEvent {
  switch (e.name) {
    case "EscrowFunded":
      return { kind: "funded", seller: e.seller, buyer: e.buyer, amount: e.amount, native: e.mint === null, deadline: e.deadline };
    case "MarkedPaid":
      return { kind: "paid" };
    case "DisputeOpened":
      return { kind: "dispute", by: e.by };
    case "EscrowSettled":
      return { kind: "settled", outcome: e.outcome, toBuyer: e.toBuyer, toSeller: e.toSeller, fee: e.fee };
  }
}

export function normalEvm(e: NonNullable<ReturnType<typeof decodeEscrowLog>>): NormalEvent | null {
  switch (e.name) {
    case "EscrowFunded":
      return { kind: "funded", seller: e.seller, buyer: e.buyer, amount: e.amount, native: e.token === "0x0000000000000000000000000000000000000000", deadline: e.deadline };
    case "MarkedPaid":
      return { kind: "paid" };
    case "DisputeOpened":
      return { kind: "dispute", by: e.by };
    case "EscrowSettled":
      return { kind: "settled", outcome: e.outcome, toBuyer: e.toBuyer, toSeller: e.toSeller, fee: e.fee };
    default:
      return null;
  }
}

const sameAddr = (chain: "solana" | "sepolia", a: string, b: string) => (chain === "sepolia" ? getAddress(a) === getAddress(b) : a === b);

/** Reads a transaction and applies the escrow's events in it to the order. Returns whether any applied. */
export async function syncFromTx(o: IP2pOrder, hash: string, context: BeryvaRequestContext | null): Promise<boolean | P2pFailure> {
  const r = await eventsOf(o, hash);
  if (isFailure(r)) return r;
  if (r.failed) {
    await systemMessage(o, "A step's transaction failed on the network. Nothing changed; you can try again.");
    return false;
  }
  let any = false;
  for (const e of r.events) any = (await applyEvent(o._id, e, hash, context)) || any;
  return any;
}

/** One event, applied once (each change is conditional on the status it comes from). */
export async function applyEvent(orderId: Types.ObjectId, e: NormalEvent, hash: string, context: BeryvaRequestContext | null): Promise<boolean> {
  const o = await P2pOrder.findById(orderId);
  if (!o) return false;
  const network = o.chain === "solana" ? "solana-devnet" : "sepolia";
  const tx = { step: e.kind, hash, at: new Date() };
  if (e.kind === "funded") {
    const native = o.asset === "SOL" || o.asset === "ETH";
    if (!sameAddr(o.chain, e.seller, o.seller.address) || !sameAddr(o.chain, e.buyer, o.buyer.address) || e.amount !== BigInt(o.amount) || e.native !== native) {
      await auditP2p({ userId: o.sellerId, action: "p2p_step_failed", hash, detail: `order ${o.ref}: an escrow funding that doesn't match the order was ignored` });
      return false;
    }
    const u = await P2pOrder.findOneAndUpdate({ _id: o._id, status: { $in: ["awaiting_escrow", "expired"] } }, { $set: { status: "escrowed", deadline: e.deadline, fundedAt: new Date() }, $push: { txs: tx } }, { new: true });
    if (!u) return false;
    await BeryvaTransfer.updateOne(
      { userId: u.sellerId, network, hash, asset: u.asset, direction: "out" },
      { $setOnInsert: { userId: u.sellerId, network, hash, asset: u.asset, direction: "out", fromAddress: u.seller.address, toAddress: u.escrowKey, at: new Date(), source: u.seller.source === "beryva" ? "beryva" : "linked" }, $set: { amount: u.amount, status: "confirmed", kind: "p2p", p2p: { orderId: u._id, ref: u.ref, label: "Locked in P2P escrow" }, notifiedAt: new Date() } },
      { upsert: true }
    );
    await systemMessage(u, `The seller locked ${formatUnitsDown(BigInt(u.amount), u.asset)} ${u.asset} in escrow. Buyer: pay ${nairaText(u.naira)} ${u.method === "bank" ? "by bank transfer to the account shown" : "from your BitKorra naira balance"}, then tap "I've paid" within ${u.windowMinutes} minutes.`);
    await notify(u, u.buyerId, u.sellerId, "p2p_escrow_funded");
    await auditP2p({ userId: u.sellerId, action: "p2p_step_confirmed", context, asset: u.asset, amount: u.amount, hash, detail: `order ${u.ref}: escrow funded` });
    return true;
  }
  if (e.kind === "paid") {
    const u = await P2pOrder.findOneAndUpdate({ _id: o._id, status: "escrowed" }, { $set: { status: "paid", paidAt: new Date() }, $push: { txs: tx } }, { new: true });
    if (!u) return false;
    await systemMessage(u, `The buyer says they paid. Seller: check your ${u.method === "bank" ? "bank account" : "BitKorra naira balance"} yourself, then release. Never release before the money is in your account.`);
    await notify(u, u.sellerId, u.buyerId, "p2p_marked_paid");
    await auditP2p({ userId: u.buyerId, action: "p2p_step_confirmed", context, hash, detail: `order ${u.ref}: marked paid` });
    return true;
  }
  if (e.kind === "dispute") {
    const u = await P2pOrder.findOneAndUpdate({ _id: o._id, status: "paid" }, { $set: { status: "disputed" }, $push: { txs: tx } }, { new: true });
    if (!u) return false;
    const by = sameAddr(u.chain, e.by, u.buyer.address) ? u.buyerId : u.sellerId;
    await openCase(u, by);
    await systemMessage(u, "A dispute is open. BitKorra will review the order, this chat and the proof, and decide. Keep everything here.");
    await notify(u, by.equals(u.buyerId) ? u.sellerId : u.buyerId, by, "p2p_dispute_opened");
    await auditP2p({ userId: by, action: "p2p_dispute", context, hash, detail: `order ${u.ref}: dispute opened` });
    return true;
  }
  const status = e.outcome as P2pOrderStatus;
  const u = await P2pOrder.findOneAndUpdate({ _id: o._id, status: { $in: P2P_OPEN_STATUSES } }, { $set: { status, settledAt: new Date() }, $push: { txs: tx } }, { new: true });
  if (!u) return false;
  const toBuyer = e.toBuyer > 0n;
  const who = toBuyer ? { userId: u.buyerId, address: u.buyer.address, amount: e.toBuyer, label: "From P2P escrow" } : { userId: u.sellerId, address: u.seller.address, amount: e.toSeller, label: "Back from P2P escrow" };
  await BeryvaTransfer.updateOne(
    { userId: who.userId, network, hash, asset: u.asset, direction: "in" },
    { $setOnInsert: { userId: who.userId, network, hash, asset: u.asset, direction: "in", fromAddress: u.escrowKey, toAddress: who.address, at: new Date(), source: "chain" }, $set: { amount: who.amount.toString(), status: "confirmed", kind: "p2p", p2p: { orderId: u._id, ref: u.ref, label: who.label }, notifiedAt: new Date() } },
    { upsert: true }
  );
  const TEXT: Record<string, string> = {
    released: `The seller released ${formatUnitsDown(e.toBuyer, u.asset)} ${u.asset} to the buyer. Order complete.`,
    refunded: "The payment window ended without payment, and the seller took the crypto back.",
    cancelled: "The buyer cancelled, and the crypto went back to the seller.",
    resolved_buyer: `BitKorra resolved the dispute for the buyer: ${formatUnitsDown(e.toBuyer, u.asset)} ${u.asset} released to them.`,
    resolved_seller: "BitKorra resolved the dispute for the seller: the crypto went back to them.",
  };
  await systemMessage(u, TEXT[e.outcome]!);
  const EVENT: Record<string, P2pNotificationEvent> = { released: "p2p_released", refunded: "p2p_refunded", cancelled: "p2p_cancelled", resolved_buyer: "p2p_resolved_buyer", resolved_seller: "p2p_resolved_seller" };
  if (e.outcome === "released") await notify(u, u.buyerId, u.sellerId, "p2p_released");
  else if (e.outcome === "refunded") await notify(u, u.buyerId, u.sellerId, "p2p_refunded");
  else if (e.outcome === "cancelled") await notify(u, u.sellerId, u.buyerId, "p2p_cancelled");
  else for (const x of [u.buyerId, u.sellerId]) await notify(u, x, x, EVENT[e.outcome]!);
  // The A-1 case follows the chain.
  if (u.disputeId) {
    const state = e.outcome === "resolved_seller" ? "resolved_seller" : e.outcome === "resolved_buyer" || e.outcome === "released" ? "resolved_buyer" : null;
    if (state) await Dispute.updateOne({ _id: u.disputeId, state: { $nin: ["resolved_buyer", "resolved_seller", "cancelled"] } }, { $set: { state, closedAt: new Date() }, $push: { timeline: { at: new Date(), by: u.sellerId, kind: "state", state, text: `Settled on chain (${e.outcome}).` } } });
  }
  await auditP2p({ userId: toBuyer ? u.buyerId : u.sellerId, action: "p2p_step_confirmed", context, asset: u.asset, amount: who.amount.toString(), hash, detail: `order ${u.ref}: ${e.outcome}` });
  await Promise.all([autoPauseCheck(u.buyerId), autoPauseCheck(u.sellerId)]);
  return true;
}

/** A dispute on chain becomes an A-1 case, with both sides' proof copied in. */
async function openCase(o: IP2pOrder, by: Types.ObjectId): Promise<void> {
  if (o.disputeId) return;
  const now = new Date();
  const d = await Dispute.create({
    ref: `D-${randomInt(100000, 999999)}`,
    subject: `P2P order ${o.ref}: ${formatUnitsDown(BigInt(o.amount), o.asset)} ${o.asset} for ${nairaText(o.naira)}`,
    state: "open",
    buyerId: o.buyerId,
    sellerId: o.sellerId,
    amount: formatUnitsDown(BigInt(o.amount), o.asset),
    asset: o.asset,
    orderRef: o.ref,
    openedBy: by,
    timeline: [{ at: now, by, kind: "opened", state: "open", text: `Opened on chain by the ${by.equals(o.buyerId) ? "buyer" : "seller"}.` }],
  });
  await P2pOrder.updateOne({ _id: o._id }, { $set: { disputeId: d._id } });
  const proofs = await P2pEvidence.find({ orderId: o._id }).select("+data");
  for (const p of proofs) {
    const ev = await DisputeEvidence.create({ disputeId: d._id, fileName: p.fileName, contentType: p.contentType, size: p.size, sha256: p.sha256, data: p.data, uploadedBy: p.uploadedBy, source: p.uploadedBy.equals(o.buyerId) ? "buyer" : "seller" });
    await Dispute.updateOne({ _id: d._id }, { $push: { timeline: { at: now, by: p.uploadedBy, kind: "evidence", text: `${p.fileName} (from the order)`, evidenceId: ev._id } } });
  }
}

/** Phase I-8: a Beryva-wallet step reached the network's answer (the send tracker calls this). */
export async function onP2pSendOutcome(send: IBeryvaSend): Promise<void> {
  if (!send.p2p) return;
  await connectToDatabase();
  const o = await P2pOrder.findById(send.p2p.orderId);
  if (!o) return;
  if (send.status === "failed") {
    await systemMessage(o, `A step (${send.p2p.action.replace("_", " ")}) failed on the network. Nothing changed; you can try again.`);
    await auditP2p({ userId: send.userId, action: "p2p_step_failed", hash: send.hash, sendId: send._id, detail: `order ${o.ref}: ${send.p2p.action} failed (${send.failureReason ?? "failed"})` });
    return;
  }
  if (send.status === "confirmed" && send.hash && send.p2p.action !== "approve") await syncFromTx(o, send.hash, null);
}

// ---------------------------------------------------------------------------
// Naira, chat, proof, ratings

/** The buyer pays from their Beryva naira balance: an I-7 transfer to the seller, confirmed with the Beryva lock. */
export async function payWithNaira(actor: KeyActor, orderId: string, idempotencyKey: string): Promise<{ ok: true; opId: string } | P2pFailure> {
  const limited = await p2pLimited("step", actor.userId);
  if (limited) return limited;
  await connectToDatabase();
  const me = oid(actor.userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  if (roleOf(o, me) !== "buyer" || o.method !== "naira_balance" || o.status !== "escrowed" || o.nairaPaidAt) return fail("wrong_state", "Paying with naira isn't available for this order now.");
  const seller = await User.findById(o.sellerId).select("username").lean();
  if (!seller) return fail("unavailable_user", "The seller isn't available.");
  const r = await draftTransfer(actor, { idempotencyKey, username: seller.username, amount: o.naira, note: `P2P order ${o.ref}` });
  if (!r.ok) return fail("bad_input", r.message);
  await P2pOrder.updateOne({ _id: o._id, nairaOpId: null }, { $set: { nairaOpId: oid(r.op.opId) } });
  return { ok: true, opId: r.op.opId };
}

export interface ChatView {
  messages: { id: string; mine: boolean; system: boolean; text: string; at: string }[];
}

export async function orderChat(userId: string, orderId: string): Promise<{ ok: true; chat: ChatView } | P2pFailure> {
  await connectToDatabase();
  const me = oid(userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  const rows = await P2pMessage.find({ orderId: o._id }).sort({ createdAt: 1 }).limit(500).lean();
  return { ok: true, chat: { messages: rows.map((m) => ({ id: m._id.toString(), mine: Boolean(m.senderId?.equals(me)), system: !m.senderId, text: m.text, at: m.createdAt.toISOString() })) } };
}

export async function postChat(actor: { userId: string }, orderId: string, text: string): Promise<{ ok: true } | P2pFailure> {
  const limited = await p2pLimited("chat", actor.userId);
  if (limited) return limited;
  const t = (text ?? "").trim();
  if (!t || t.length > CHAT_MAX) return fail("bad_input", `Write a message of up to ${CHAT_MAX} characters.`);
  await connectToDatabase();
  const me = oid(actor.userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  const m = await P2pMessage.create({ orderId: o._id, senderId: me, text: t });
  await publish(o, "p2p:message", { messageId: m._id.toString(), system: false });
  const other = roleOf(o, me) === "buyer" ? o.sellerId : o.buyerId;
  await notify(o, other, me, "p2p_message");
  return { ok: true };
}

export async function addProof(actor: KeyActor, orderId: string, input: { fileName: string; bytes: Buffer }): Promise<{ ok: true; proofId: string } | P2pFailure> {
  const limited = await p2pLimited("evidence", actor.userId);
  if (limited) return limited;
  if (input.bytes.length === 0 || input.bytes.length > EVIDENCE.maxBytes) return fail("bad_input", "Attach a file of up to 2 MB.");
  const type = sniff(input.bytes);
  if (!type) return fail("bad_input", "Attach a PNG, JPEG or WebP image, or a PDF.");
  await connectToDatabase();
  const me = oid(actor.userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  if (!P2P_OPEN_STATUSES.includes(o.status)) return fail("wrong_state", "This order is closed.");
  const fileName = input.fileName.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "proof";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const p = await P2pEvidence.create({ orderId: o._id, uploadedBy: me, fileName, contentType: type, size: input.bytes.length, sha256, data: input.bytes });
  if (o.disputeId) {
    const ev = await DisputeEvidence.create({ disputeId: o.disputeId, fileName, contentType: type, size: input.bytes.length, sha256, data: input.bytes, uploadedBy: me, source: roleOf(o, me) });
    await Dispute.updateOne({ _id: o.disputeId }, { $push: { timeline: { at: new Date(), by: me, kind: "evidence", text: `${fileName} (from the order)`, evidenceId: ev._id } } });
  }
  await systemMessage(o, `${roleOf(o, me) === "buyer" ? "The buyer" : "The seller"} added proof: ${fileName}.`);
  await auditP2p({ userId: me, action: "p2p_evidence", context: actor.context, detail: `order ${o.ref}: ${fileName}, ${type}, sha256 ${sha256.slice(0, 16)}` });
  return { ok: true, proofId: p._id.toString() };
}

/** Proof files: listed for the two sides; each file only to them. */
export async function listProof(userId: string, orderId: string): Promise<{ ok: true; items: { proofId: string; fileName: string; size: number; mine: boolean; at: string }[] } | P2pFailure> {
  await connectToDatabase();
  const me = oid(userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  const rows = await P2pEvidence.find({ orderId: o._id }).sort({ createdAt: 1 }).lean();
  return { ok: true, items: rows.map((r) => ({ proofId: r._id.toString(), fileName: r.fileName, size: r.size, mine: r.uploadedBy.equals(me), at: r.createdAt.toISOString() })) };
}

export async function getProof(userId: string, orderId: string, proofId: string): Promise<{ ok: true; fileName: string; contentType: string; bytes: Buffer } | P2pFailure> {
  if (!Types.ObjectId.isValid(proofId)) return fail("not_found", "Not found.");
  await connectToDatabase();
  const me = oid(userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "Not found.");
  const p = await P2pEvidence.findOne({ _id: oid(proofId), orderId: o._id }).select("+data");
  if (!p) return fail("not_found", "Not found.");
  return { ok: true, fileName: p.fileName, contentType: p.contentType, bytes: p.data };
}

export async function rateOrder(userId: string, orderId: string, good: boolean): Promise<{ ok: true } | P2pFailure> {
  await connectToDatabase();
  const me = oid(userId);
  const o = await load(me, orderId);
  if (!o) return fail("not_found", "That order isn't yours.");
  if (!actionsFor(o, roleOf(o, me)).includes("rate")) return fail("wrong_state", "You can rate once the order is over, once.");
  const field = roleOf(o, me) === "buyer" ? "ratings.byBuyer" : "ratings.bySeller";
  await P2pOrder.updateOne({ _id: o._id, [field]: null }, { $set: { [field]: { good: Boolean(good), at: new Date() } } });
  return { ok: true };
}

