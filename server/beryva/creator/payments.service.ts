import { Types } from "mongoose";
import { getAddress, isHex, type Hex } from "viem";
import { isAddress as isSolAddress } from "@solana/kit";
import { connectToDatabase } from "@/lib/mongodb";
import { User } from "@/models/User";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { CreatorPayment, type ICreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { PaidPost } from "@/models/beryva/creator/PaidPost";
import { CreatorAccessCache } from "@/models/beryva/creator/CreatorChainEvent";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { checkGrant, getWallet, type KeyActor } from "@/server/beryva/lock/lock.service";
import { moneyBlock } from "@/server/beryva/controls";
import { sendChains } from "@/server/beryva/send/chains";
import { createPaymentNotification } from "@/server/services/notification.service";
import { creatorChain } from "@/server/beryva/creator/chain";
import { addressesOf, payoutAddress, resolveTarget } from "@/server/beryva/creator/people";
import { paidViewsFor, type PaidPostView } from "@/server/beryva/creator/post-views";
import { buildEvmUnsigned, buildSolUnsigned, evmFeeQuote, CREATOR_GAS_ESTIMATE, SOL_CREATOR_FEE } from "@/server/beryva/creator/build";
import {
  amountText,
  auditCreator,
  chainFees,
  creatorLimited,
  fail,
  fromChain,
  isFailure,
  NotInitializedError,
  oid,
  type CreatorFailure,
} from "@/server/beryva/creator/common";
import { ACCESS_CACHE_SECONDS, assetLabel, CHAIN_ASSETS, NOTE_MAX, txExplorerUrl, type CreatorAsset, type CreatorChain } from "@/lib/beryva/creator/config";
import { checkCreatorAmount } from "@/lib/beryva/creator/amounts";
import { hex32, tipReference, type TipTargetType } from "@/lib/beryva/creator/reference";
import { encodeSolMessage } from "@/lib/beryva/tx/sol";
import { buildTipsMessage, eventsFromLogs, usdcAta, type TipsIntent } from "@/lib/beryva/creator/solana";
import { buildCreatorCall, decodeCreatorLog, postsContract, tipsContract, type EvmCreatorIntent } from "@/lib/beryva/creator/evm";
import { walletAsset } from "@/lib/beryva/networks";
import { DRAFT_TTL_MINUTES } from "@/lib/beryva/send-config";
import { DEVNET_USDC_MINT } from "@/lib/beryva/creator/config";
import type { BeryvaRequestContext } from "@/server/beryva/request-context";

/**
 * Phase W-2: tipping a creator and buying a paid post.
 *
 * 1. Review (reviewPayment): the target is visible, nobody blocked anybody,
 *    the creator isn't suspended or banned, the kill switch is off, the
 *    payer isn't frozen, the amount is within the limits and the payer can
 *    afford it. A CreatorPayment holds what was reviewed.
 * 2. Pay, one of two ways:
 *    - the Beryva wallet: BeryvaSend steps of kind "creator" (on Sepolia
 *      a USDC payment first approves exactly its amount), each confirmed on
 *      the key page with the Beryva lock bound to that transaction; the key
 *      worker checks it against the intent before signing;
 *    - Phantom or MetaMask: the exact transaction (Solana) or calls
 *      (Sepolia) for the person's own wallet, then its hash (externalSubmitted).
 * 3. Settle (settlePayment): confirmed only when the program's or
 *    contract's own event in that transaction names these parties and this
 *    amount. Then: history rows, notifications, the audit log and, for a
 *    purchase, the access cache.
 *
 * The money moves from the payer's wallet to the creator's in that one
 * transaction; Beryl never holds it.
 */
export interface PaymentInput {
  kind: "tip" | "purchase";
  target: { type: TipTargetType; id: string };
  chain?: CreatorChain;
  asset?: CreatorAsset;
  amount?: string;
  note?: string;
  method: "beryva" | "external";
  /** External: the address paying (one of the person's sign-in or linked wallets). */
  wallet?: string;
  idempotencyKey: string;
}

export interface PaymentStepView {
  sendId: string;
  action: "approve" | "tip" | "buy";
  status: IBeryvaSend["status"];
}

export interface PaymentView {
  paymentId: string;
  kind: "tip" | "purchase";
  status: ICreatorPayment["status"];
  chain: CreatorChain;
  asset: CreatorAsset;
  assetLabel: string;
  amount: string;
  amountText: string;
  fee: string | null;
  note: string | null;
  method: "beryva" | "external";
  payerAddress: string;
  creatorAddress: string;
  creator: { userId: string; name: string; username: string; avatarUrl: string | null };
  target: { type: TipTargetType; id: string };
  paidPostId: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  failureReason: string | null;
  steps: PaymentStepView[];
  /** External, while it's a draft: what the person's own wallet must send. */
  external: { solMessage?: string; evmCalls?: { to: string; data: string; value: string }[] } | null;
  createdAt: string;
}

const payKind = (p: Pick<ICreatorPayment, "kind">) => (p.kind === "tip" ? "tip" : "buy");

export async function toPaymentView(p: ICreatorPayment, external: PaymentView["external"] = null): Promise<PaymentView> {
  const [creator, sends] = await Promise.all([
    User.findById(p.creatorUserId).select("name username avatarUrl").lean(),
    p.sendIds.length ? BeryvaSend.find({ _id: { $in: p.sendIds } }).select("status creator").lean() : Promise.resolve([]),
  ]);
  const byId = new Map(sends.map((s) => [s._id.toString(), s]));
  return {
    paymentId: p._id.toString(),
    kind: p.kind,
    status: p.status,
    chain: p.chain,
    asset: p.asset,
    assetLabel: assetLabel(p.chain, p.asset),
    amount: p.amount,
    amountText: `${amountText(p.amount, p.asset).split(" ")[0]} ${assetLabel(p.chain, p.asset)}`,
    fee: p.fee ?? null,
    note: p.note ?? null,
    method: p.method,
    payerAddress: p.payerAddress,
    creatorAddress: p.creatorAddress,
    creator: { userId: p.creatorUserId.toString(), name: creator?.name ?? "Creator", username: creator?.username ?? "", avatarUrl: creator?.avatarUrl ?? null },
    target: p.target,
    paidPostId: p.paidPostId?.toString() ?? null,
    txHash: p.txHash ?? null,
    explorerUrl: p.txHash ? txExplorerUrl(p.chain, p.txHash) : null,
    failureReason: p.failureReason ?? null,
    steps: p.sendIds
      .map((id) => byId.get(id.toString()))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => ({ sendId: s._id.toString(), action: (s.creator?.action ?? "tip") as PaymentStepView["action"], status: s.status })),
    external,
    createdAt: p.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 1. Review

type Plan = {
  creatorUserId: Types.ObjectId;
  paidPostId: Types.ObjectId | null;
  chain: CreatorChain;
  asset: CreatorAsset;
  amount: bigint;
  creatorAddress: string;
  reference: string;
};

async function planFor(payer: Types.ObjectId, input: PaymentInput): Promise<Plan | CreatorFailure> {
  const target = await resolveTarget(payer, input.target);
  if (!target.ok) return fail(target.reason, target.message);
  if (input.kind === "purchase") {
    if (!target.paidPostId) return fail("not_for_sale", "This post isn't for sale.");
    const post = await PaidPost.findById(target.paidPostId).lean();
    if (!post || post.status !== "active") return fail("not_for_sale", "This post isn't for sale yet.");
    if (!post.open) return fail("not_for_sale", "The creator closed sales of this post.");
    const owned = await CreatorPayment.exists({ paidPostId: post._id, payerUserId: payer, kind: "purchase", status: "confirmed" });
    if (owned) return fail("already_bought", "You already bought this post.");
    return { creatorUserId: target.creatorUserId, paidPostId: post._id, chain: post.chain, asset: post.asset, amount: BigInt(post.price), creatorAddress: post.creatorAddress, reference: post.onchainKey };
  }
  const chain = input.chain;
  const asset = input.asset;
  if (!chain || !asset || !CHAIN_ASSETS[chain]?.includes(asset)) return fail("bad_input", "Pick a network and a coin.");
  const parsed = checkCreatorAmount(input.amount ?? "", asset);
  if (!parsed.ok) return fail("bad_input", parsed.message);
  const creatorAddress = await payoutAddress(target.creatorUserId, chain);
  if (!creatorAddress) return fail("creator_no_wallet", `This creator can't receive tips on ${chain === "solana" ? "Solana" : "Ethereum"} yet.`);
  const ref = tipReference(input.target.type, input.target.id);
  return { creatorUserId: target.creatorUserId, paidPostId: null, chain, asset, amount: parsed.amount, creatorAddress, reference: hex32(ref).slice(2) };
}

/** Which wallet pays: the Beryva wallet (unlocked), or one of the person's own outside wallets. */
async function payerFor(actor: KeyActor, chain: CreatorChain, input: PaymentInput): Promise<string | CreatorFailure> {
  if (input.method === "beryva") {
    if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened", "Open your BitKorra wallet first.");
    const wallet = await getWallet(actor.userId);
    if (!wallet) return fail("no_wallet", "Create your BitKorra wallet first.");
    if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked", "BitKorra is locked. Unlock it to continue.");
    return chain === "solana" ? wallet.addresses.sol : getAddress(wallet.addresses.evm);
  }
  const w = (input.wallet ?? "").trim();
  const valid = chain === "solana" ? isSolAddress(w) : /^0x[0-9a-fA-F]{40}$/.test(w);
  if (!valid) return fail("bad_input", "Connect the wallet you'll pay with.");
  const normalized = chain === "solana" ? w : getAddress(w);
  const mine = await addressesOf(oid(actor.userId), chain);
  if (!mine.some((m) => m.address === normalized && m.source !== "beryva")) {
    return fail("not_your_wallet", "Add this wallet to your account first (Settings, Sign-in, or Wallet, Link a wallet), so BitKorra knows it's yours.");
  }
  return normalized;
}

interface Built {
  solIntent?: TipsIntent;
  evmIntents?: EvmCreatorIntent[];
  feeShown: { estimated: bigint; max: bigint };
}

/** Builds the intent(s) and checks the payer can afford them. */
async function buildIntents(plan: Plan, kind: "tip" | "purchase", payer: string, method: "beryva" | "external"): Promise<Built | CreatorFailure> {
  const reader = creatorChain();
  if (plan.chain === "solana") {
    const fees = await chainFees("solana", "tips");
    if (!fees.treasuryTokenReady) return fail("unavailable", "Token payments are being set up. Try SOL, or try again later.");
    const token = plan.asset === "USDC";
    const creatorAtaMissing = token ? (await reader.sol.tokenAmount(await usdcAta(plan.creatorAddress))) === null : false;
    const base = { asset: plan.asset as "SOL" | "USDC", payer, creator: plan.creatorAddress, treasury: fees.treasury!, withTreasuryToken: fees.feeBps > 0 && token, createCreatorAta: creatorAtaMissing };
    const intent: TipsIntent =
      kind === "tip" ? { action: "tip", ...base, amount: plan.amount.toString(), reference: plan.reference } : { action: "buy", ...base, post: plan.reference, maxPrice: plan.amount.toString() };
    // What the payer needs: the amount (SOL), rent for the access account and a new token account, and the fee.
    const rent = (kind === "purchase" ? 1_900_000n : 0n) + (creatorAtaMissing ? 2_100_000n : 0n);
    const solNeeded = (token ? 0n : plan.amount) + rent + SOL_CREATOR_FEE;
    const balance = await reader.sol.balance(payer);
    if (balance < solNeeded) return fail("insufficient", `You need about ${amountText(solNeeded, "SOL")} of devnet SOL for this (with fees). Get free test SOL from the faucet.`, { faucetUrl: "https://faucet.solana.com" });
    if (token) {
      const have = (await reader.sol.tokenAmount(await usdcAta(payer))) ?? 0n;
      if (have < plan.amount) return fail("insufficient", `You have ${amountText(have, "USDC")} of devnet USDC. Get some from Circle's faucet (Solana Devnet).`, { faucetUrl: "https://faucet.circle.com" });
    }
    return { solIntent: intent, feeShown: { estimated: SOL_CREATOR_FEE, max: SOL_CREATOR_FEE } };
  }
  const evm = sendChains().evm;
  const token = plan.asset === "USDC";
  const intents: EvmCreatorIntent[] = [];
  if (token) {
    const usdc = walletAsset("USDC")!.tokenAddress!;
    const spender = kind === "tip" ? tipsContract() : postsContract();
    const [have, allowance] = await Promise.all([evm.tokenBalance(usdc, payer), evm.allowance(usdc, payer, spender)]);
    if (have < plan.amount) return fail("insufficient", `You have ${amountText(have, "USDC")} of test USDC. Get some from Circle's faucet (Ethereum Sepolia).`, { faucetUrl: "https://faucet.circle.com" });
    if (allowance < plan.amount) intents.push({ action: "approve", payer, spender: kind === "tip" ? "tips" : "paidPosts", amount: plan.amount.toString() });
  }
  const asset = plan.asset as "ETH" | "USDC";
  intents.push(
    kind === "tip"
      ? { action: "tip", asset, payer, creator: plan.creatorAddress, amount: plan.amount.toString(), reference: `0x${plan.reference}` as Hex }
      : { action: "buy", asset, payer, key: plan.reference as Hex, price: plan.amount.toString() }
  );
  const fee = await evmFeeQuote(CREATOR_GAS_ESTIMATE * BigInt(intents.length));
  const eth = await evm.nativeBalance(payer);
  const ethNeeded = (token ? 0n : plan.amount) + fee.max;
  if (eth < ethNeeded) return fail("needs_gas", `You need up to ${amountText(ethNeeded, "ETH")} of Sepolia ETH for this (with the network fee).`, { faucetUrl: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia" });
  void method;
  return { evmIntents: intents, feeShown: fee };
}

export async function reviewPayment(actor: KeyActor, input: PaymentInput): Promise<{ ok: true; payment: PaymentView; reused: boolean } | CreatorFailure> {
  const limited = await creatorLimited("review", actor.userId);
  if (limited) return limited;
  if (typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(input.idempotencyKey)) return fail("bad_input", "That request isn't valid. Start again.");
  if (input.kind !== "tip" && input.kind !== "purchase") return fail("bad_input", "That request isn't valid.");
  if (input.method !== "beryva" && input.method !== "external") return fail("bad_input", "Pick how to pay.");
  const note = input.kind === "tip" ? (input.note ?? "").trim() : "";
  if (note.length > NOTE_MAX) return fail("bad_input", `A note has up to ${NOTE_MAX} characters.`);
  await connectToDatabase();
  const payer = oid(actor.userId);
  const again = await CreatorPayment.findOne({ payerUserId: payer, idempotencyKey: input.idempotencyKey });
  if (again) return { ok: true, payment: await toPaymentView(again), reused: true };
  const blocked = await moneyBlock(payer, "creator");
  if (blocked) return fail(blocked.code, blocked.message);

  const plan = await planFor(payer, input);
  if (isFailure(plan)) return plan;
  const from = await payerFor(actor, plan.chain, input);
  if (isFailure(from)) return from;
  if (from === plan.creatorAddress) return fail("self", "That's the creator's own wallet.");

  let built: Built | CreatorFailure;
  try {
    built = (await fromChain(() => buildIntents(plan, input.kind, from, input.method))) as Built | CreatorFailure;
  } catch (err) {
    if (err instanceof NotInitializedError) return fail("unavailable", err.message);
    throw err;
  }
  if (isFailure(built)) return built;

  const expiresAt = new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000);
  const payment = await CreatorPayment.create({
    kind: input.kind,
    payerUserId: payer,
    creatorUserId: plan.creatorUserId,
    target: input.target,
    paidPostId: plan.paidPostId,
    chain: plan.chain,
    asset: plan.asset,
    amount: plan.amount.toString(),
    note: note || null,
    reference: plan.reference,
    method: input.method,
    payerAddress: from,
    creatorAddress: plan.creatorAddress,
    sendIds: [],
    idempotencyKey: input.idempotencyKey,
    status: "draft",
    expiresAt,
  });

  if (input.method === "external") {
    const external = await fromChain(async () =>
      built.solIntent
        ? { solMessage: encodeSolMessage(await buildTipsMessage(built.solIntent, await sendChains().sol.latestBlockhash())) }
        : { evmCalls: built.evmIntents!.map((i) => buildCreatorCall(i)).map((c) => ({ to: c.to, data: c.data, value: c.value.toString() })) }
    );
    if (isFailure(external)) return external;
    return { ok: true, payment: await toPaymentView(payment, external), reused: false };
  }

  // The Beryva wallet: one send step per transaction (the unsigned transaction is built when the key page opens).
  const steps = built.solIntent ? [{ chain: "solana" as const, intent: built.solIntent }] : built.evmIntents!.map((intent) => ({ chain: "sepolia" as const, intent }));
  const ids: Types.ObjectId[] = [];
  for (const [n, step] of steps.entries()) {
    const action = step.intent.action as "approve" | "tip" | "buy";
    const send = await BeryvaSend.create({
      userId: payer,
      idempotencyKey: `${input.idempotencyKey.slice(0, 56)}-c${n}`,
      kind: "creator",
      creator: { chain: plan.chain, action, intent: step.intent, paymentId: payment._id, paidPostId: plan.paidPostId },
      source: "beryva",
      asset: plan.chain === "solana" ? "SOL" : action === "approve" ? "USDC" : plan.asset,
      network: plan.chain === "solana" ? "solana-devnet" : "sepolia",
      fromAddress: from,
      toAddress: plan.chain === "solana" ? plan.creatorAddress : action === "approve" ? (input.kind === "tip" ? tipsContract() : postsContract()) : action === "tip" ? plan.creatorAddress : postsContract(),
      recipient: { via: "address", userId: plan.creatorUserId },
      amount: action === "approve" ? "0" : plan.amount.toString(),
      max: false,
      fee: { estimated: (built.feeShown.estimated / BigInt(steps.length)).toString(), max: (built.feeShown.max / BigInt(steps.length)).toString(), speed: null, rate: null },
      unsigned: null,
      firstToAddress: false,
      status: "draft",
      confirmations: 0,
      chat: null,
      expiresAt,
    });
    ids.push(send._id);
  }
  payment.sendIds = ids;
  await payment.save();
  return { ok: true, payment: await toPaymentView(payment), reused: false };
}

// ---------------------------------------------------------------------------
// 2. External wallets: the hash

export async function externalSubmitted(actor: { userId: string; context: BeryvaRequestContext }, paymentId: string, hash: string): Promise<{ ok: true; payment: PaymentView } | CreatorFailure> {
  const limited = await creatorLimited("external", actor.userId);
  if (limited) return limited;
  if (!Types.ObjectId.isValid(paymentId)) return fail("not_found", "That payment isn't available.");
  await connectToDatabase();
  const payment = await CreatorPayment.findOne({ _id: oid(paymentId), payerUserId: oid(actor.userId), method: "external" });
  if (!payment) return fail("not_found", "That payment isn't available.");
  if (payment.status !== "draft") return { ok: true, payment: await toPaymentView(payment) };
  const h = hash.trim();
  const valid = payment.chain === "sepolia" ? isHex(h) && h.length === 66 : /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(h);
  if (!valid) return fail("bad_hash", "That isn't a transaction hash.");
  try {
    const claimed = await CreatorPayment.findOneAndUpdate({ _id: payment._id, status: "draft" }, { $set: { txHash: payment.chain === "sepolia" ? h.toLowerCase() : h, status: "pending", lastCheckedAt: null } }, { new: true });
    if (!claimed) return { ok: true, payment: await toPaymentView((await CreatorPayment.findById(payment._id))!) };
    const settled = await settlePayment(claimed, actor.context);
    return { ok: true, payment: await toPaymentView(settled) };
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) return fail("hash_used", "That transaction is already recorded for another payment.");
    throw err;
  }
}

/** A person's own payment (or one paid to them), checked against the chain when it's still moving. */
export async function getPayment(userId: string, paymentId: string): Promise<PaymentView | null> {
  if (!Types.ObjectId.isValid(paymentId)) return null;
  await connectToDatabase();
  const me = oid(userId);
  const p = await CreatorPayment.findOne({ _id: oid(paymentId), $or: [{ payerUserId: me }, { creatorUserId: me }] });
  if (!p) return null;
  const fresh = p.status === "pending" && (!p.lastCheckedAt || Date.now() - p.lastCheckedAt.getTime() > 10_000) ? await settlePayment(p, null) : p;
  return toPaymentView(fresh);
}

// ---------------------------------------------------------------------------
// 3. Settle from the chain's own event

const PENDING_GIVE_UP_MINUTES = 30;

type Found = { ok: true; fee: bigint; amount: bigint; at: Date } | { ok: false; why: "pending" | "failed" | "mismatch" };

async function findOnSolana(p: ICreatorPayment): Promise<Found> {
  const tx = await creatorChain().sol.transaction(p.txHash!);
  if (!tx) return { ok: false, why: "pending" };
  if (tx.failed) return { ok: false, why: "failed" };
  const mint = p.asset === "USDC" ? DEVNET_USDC_MINT : null;
  for (const e of eventsFromLogs(tx.logs)) {
    if (p.kind === "tip" && e.name === "TipSent" && e.tipper === p.payerAddress && e.creator === p.creatorAddress && e.amount === BigInt(p.amount) && e.reference === p.reference && e.mint === mint) {
      return { ok: true, fee: e.fee, amount: e.amount, at: new Date(e.at * 1000) };
    }
    if (p.kind === "purchase" && e.name === "PostPurchased" && e.buyer === p.payerAddress && e.creator === p.creatorAddress && e.post === p.reference && e.price <= BigInt(p.amount) && e.mint === mint) {
      return { ok: true, fee: e.fee, amount: e.price, at: new Date(e.at * 1000) };
    }
  }
  return { ok: false, why: "mismatch" };
}

async function findOnSepolia(p: ICreatorPayment): Promise<Found> {
  const r = await creatorChain().evm.receiptLogs(p.txHash!);
  if (!r) return { ok: false, why: "pending" };
  if (!r.success) return { ok: false, why: "failed" };
  const token = p.asset === "USDC" ? getAddress(walletAsset("USDC")!.tokenAddress!) : "0x0000000000000000000000000000000000000000";
  for (const log of r.logs) {
    const e = decodeCreatorLog(log);
    if (!e) continue;
    if (p.kind === "tip" && e.name === "TipSent" && e.tipper === getAddress(p.payerAddress) && e.creator === getAddress(p.creatorAddress) && e.amount === BigInt(p.amount) && e.ref.toLowerCase() === `0x${p.reference}` && e.token === token) {
      return { ok: true, fee: e.fee, amount: e.amount, at: new Date() };
    }
    if (p.kind === "purchase" && e.name === "PostPurchased" && e.buyer === getAddress(p.payerAddress) && e.creator === getAddress(p.creatorAddress) && e.key.toLowerCase() === p.reference.toLowerCase() && e.price <= BigInt(p.amount) && e.token === token) {
      return { ok: true, fee: e.fee, amount: e.price, at: new Date() };
    }
  }
  return { ok: false, why: "mismatch" };
}

/**
 * Checks a payment's transaction on its chain and moves it to confirmed or
 * failed. Safe to call again (every write is conditional on the status).
 */
export async function settlePayment(p: ICreatorPayment, context: BeryvaRequestContext | null): Promise<ICreatorPayment> {
  if (p.status !== "pending" || !p.txHash) return p;
  await connectToDatabase();
  let found: Found;
  try {
    found = p.chain === "solana" ? await findOnSolana(p) : await findOnSepolia(p);
  } catch {
    await CreatorPayment.updateOne({ _id: p._id }, { $set: { lastCheckedAt: new Date() } });
    return p;
  }
  if (!found.ok) {
    const age = (Date.now() - p.updatedAt.getTime()) / 60_000;
    if (found.why === "pending" && age < PENDING_GIVE_UP_MINUTES) {
      await CreatorPayment.updateOne({ _id: p._id }, { $set: { lastCheckedAt: new Date() } });
      return p;
    }
    const reason = found.why === "pending" ? "not_found" : found.why === "failed" ? "reverted" : "mismatch";
    const failed = await CreatorPayment.findOneAndUpdate({ _id: p._id, status: "pending" }, { $set: { status: "failed", failureReason: reason, lastCheckedAt: new Date() } }, { new: true });
    if (failed) {
      await auditCreator({ userId: p.payerUserId, action: "creator_payment_failed", context, asset: p.asset, amount: p.amount, toAddress: p.creatorAddress, hash: p.txHash, detail: `${p.kind} ${p._id} ${reason}` });
    }
    return failed ?? p;
  }
  const done = await CreatorPayment.findOneAndUpdate(
    { _id: p._id, status: "pending" },
    { $set: { status: "confirmed", fee: found.fee.toString(), amount: found.amount.toString(), confirmedAt: new Date(), lastCheckedAt: new Date() } },
    { new: true }
  );
  if (!done) return (await CreatorPayment.findById(p._id)) ?? p;
  await afterConfirmed(done, context);
  return done;
}

async function afterConfirmed(p: ICreatorPayment, context: BeryvaRequestContext | null): Promise<void> {
  const network = p.chain === "solana" ? "solana-devnet" : "sepolia";
  const net = (BigInt(p.amount) - BigInt(p.fee ?? "0")).toString();
  const label = p.kind === "tip" ? "Tip" : "Paid post";
  const at = p.confirmedAt ?? new Date();
  // History rows on both sides (merged with any row the history scan already made for this transaction).
  const payerRow = await BeryvaTransfer.findOneAndUpdate(
    { userId: p.payerUserId, network, hash: p.txHash!, asset: p.asset, direction: "out" },
    {
      $setOnInsert: { userId: p.payerUserId, network, hash: p.txHash!, asset: p.asset, direction: "out", fromAddress: p.payerAddress, toAddress: p.creatorAddress, at, source: p.method === "beryva" ? "beryva" : "linked" },
      $set: { amount: p.amount, status: "confirmed", kind: p.kind, creator: { paymentId: p._id, label }, counterpartyUserId: p.creatorUserId, notifiedAt: new Date() },
    },
    { upsert: true, new: true }
  );
  const creatorRow = await BeryvaTransfer.findOneAndUpdate(
    { userId: p.creatorUserId, network, hash: p.txHash!, asset: p.asset, direction: "in" },
    {
      $setOnInsert: { userId: p.creatorUserId, network, hash: p.txHash!, asset: p.asset, direction: "in", fromAddress: p.payerAddress, toAddress: p.creatorAddress, at, source: "chain" },
      $set: { amount: net, status: "confirmed", kind: p.kind, creator: { paymentId: p._id, label }, counterpartyUserId: p.payerUserId, notifiedAt: new Date() },
    },
    { upsert: true, new: true }
  );
  const what = `${amountText(p.amount, p.asset).split(" ")[0]}|${assetLabel(p.chain, p.asset)}`;
  await createPaymentNotification({ userId: p.creatorUserId, actorId: p.payerUserId, event: p.kind === "tip" ? "tip_received" : "sale_received", detail: `${p.kind === "tip" ? "tip_received" : "sale_received"}|${what}`, transferId: creatorRow!._id });
  await createPaymentNotification({ userId: p.payerUserId, actorId: p.creatorUserId, event: p.kind === "tip" ? "tip_sent" : "purchase_done", detail: `${p.kind === "tip" ? "tip_sent" : "purchase_done"}|${what}`, transferId: payerRow!._id });
  await auditCreator({
    userId: p.payerUserId,
    action: p.kind === "tip" ? "creator_tip" : "creator_purchase",
    context,
    asset: p.asset,
    amount: p.amount,
    toAddress: p.creatorAddress,
    hash: p.txHash,
    detail: `${p.kind} ${p._id} on ${p.chain} to user ${p.creatorUserId}${p.paidPostId ? ` post ${p.paidPostId}` : ""}`,
  });
  if (p.kind === "purchase" && p.paidPostId) {
    await CreatorAccessCache.updateOne(
      { paidPostId: p.paidPostId, userId: p.payerUserId },
      { $set: { hasAccess: true, address: p.payerAddress, expiresAt: new Date(Date.now() + ACCESS_CACHE_SECONDS * 1000) } },
      { upsert: true }
    );
    await PaidPost.updateOne({ _id: p.paidPostId }, { $inc: { sales: 1 } });
  }
}

/** Phase W-2: a Beryva-wallet step of a payment reached the network's answer (called by the send tracker). */
export async function onPaymentSendOutcome(send: IBeryvaSend): Promise<void> {
  const c = send.creator;
  if (!c?.paymentId) return;
  await connectToDatabase();
  const p = await CreatorPayment.findById(c.paymentId);
  if (!p || p.status === "confirmed" || p.status === "failed") return;
  if (send.status === "failed") {
    await CreatorPayment.updateOne({ _id: p._id, status: { $in: ["draft", "pending"] } }, { $set: { status: "failed", failureReason: c.action === "approve" ? "approval_failed" : (send.failureReason ?? "failed") } });
    await auditCreator({ userId: p.payerUserId, action: "creator_payment_failed", asset: p.asset, amount: p.amount, toAddress: p.creatorAddress, hash: send.hash, sendId: send._id, detail: `${p.kind} ${p._id} ${send.failureReason ?? "failed"}` });
    return;
  }
  if (send.status !== "confirmed" || c.action === "approve" || !send.hash) return;
  const claimed = await CreatorPayment.findOneAndUpdate({ _id: p._id, status: "draft" }, { $set: { status: "pending", txHash: send.hash } }, { new: true });
  if (claimed) await settlePayment(claimed, null);
}

/** Drafts that were never paid are cancelled after they expire (called when a person's payments are read). */
export async function expireDrafts(userId: Types.ObjectId): Promise<void> {
  await CreatorPayment.updateMany({ payerUserId: userId, status: "draft", expiresAt: { $lte: new Date() } }, { $set: { status: "cancelled" } });
}

export interface PaymentOptionsView {
  creator: { userId: string; name: string; username: string; avatarUrl: string | null };
  /** Networks the creator can be paid on. */
  chains: CreatorChain[];
  /** The payer's wallets: the Beryva wallet (when set up) and their own outside wallets per network. */
  beryva: boolean;
  wallets: { chain: CreatorChain; address: string; source: "signin" | "linked" }[];
  /** Phase S-1: the post's paid view for this payer, when it's a paid post (BitKorra's unlock page shows it). */
  paid: PaidPostView | null;
}

/** What the tip sheet offers for this target, or why it can't be tipped. */
export async function paymentOptions(userId: string, target: { type: TipTargetType; id: string }): Promise<{ ok: true; options: PaymentOptionsView } | CreatorFailure> {
  await connectToDatabase();
  const me = oid(userId);
  const t = await resolveTarget(me, target);
  if (!t.ok) return fail(t.reason, t.message);
  const [creator, sol, evm, solMine, evmMine, opened, wallet, paidViews] = await Promise.all([
    User.findById(t.creatorUserId).select("name username avatarUrl").lean(),
    payoutAddress(t.creatorUserId, "solana"),
    payoutAddress(t.creatorUserId, "sepolia"),
    addressesOf(me, "solana"),
    addressesOf(me, "sepolia"),
    hasOpenedBeryva(userId),
    getWallet(userId),
    paidViewsFor(me, [t.paidPostId]),
  ]);
  return {
    ok: true,
    options: {
      creator: { userId: t.creatorUserId.toString(), name: creator?.name ?? "Creator", username: creator?.username ?? "", avatarUrl: creator?.avatarUrl ?? null },
      chains: [...(sol ? (["solana"] as const) : []), ...(evm ? (["sepolia"] as const) : [])],
      beryva: opened && Boolean(wallet),
      wallets: [
        ...solMine.filter((w) => w.source !== "beryva").map((w) => ({ chain: "solana" as const, address: w.address, source: w.source as "signin" | "linked" })),
        ...evmMine.filter((w) => w.source !== "beryva").map((w) => ({ chain: "sepolia" as const, address: w.address, source: w.source as "signin" | "linked" })),
      ],
      paid: t.paidPostId ? (paidViews.get(t.paidPostId.toString()) ?? null) : null,
    },
  };
}

/** The person's own wallets for paying or receiving (the Beryva wallet when set up, and their outside wallets). */
export async function myCreatorWallets(userId: string): Promise<{ beryva: boolean; wallets: PaymentOptionsView["wallets"] }> {
  await connectToDatabase();
  const me = oid(userId);
  const [solMine, evmMine, opened, wallet] = await Promise.all([addressesOf(me, "solana"), addressesOf(me, "sepolia"), hasOpenedBeryva(userId), getWallet(userId)]);
  return {
    beryva: opened && Boolean(wallet),
    wallets: [
      ...solMine.filter((w) => w.source !== "beryva").map((w) => ({ chain: "solana" as const, address: w.address, source: w.source as "signin" | "linked" })),
      ...evmMine.filter((w) => w.source !== "beryva").map((w) => ({ chain: "sepolia" as const, address: w.address, source: w.source as "signin" | "linked" })),
    ],
  };
}
