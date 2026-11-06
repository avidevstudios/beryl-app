import { moneyBlock, type MoneyFeature } from "@/server/beryva/controls";
import { isDemoVisitor } from "@/server/demo/realm";
import { DEMO_PER_ACTION, DEMO_TEXT } from "@/server/demo/config";
import { realmSeparatedPair } from "@/server/demo/realm";
import { resolveNameForAsset, type NameAsset } from "@/server/beryva/names/names.service";
import { fullName, nameFromRecipient } from "@/lib/beryva/names/rules";
import { Types } from "mongoose";
import { parseUnits, type Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { checkGrant, getWallet, oid, type KeyActor } from "@/server/beryva/lock/lock.service";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { BroadcastRejectedError } from "@/server/beryva/send/chains";
import { auditSend, broadcastRaw } from "@/server/beryva/send/broadcast";
import { refreshSend } from "@/server/beryva/send/tracker";
import { quoteSend, type QuoteFailureReason } from "@/server/beryva/send/quote";
import { sendLimited } from "@/server/beryva/send/rate";
import { beryvaOwnerOf, lookupRecipientByUsername, ownAddresses, recipientForUser, type RecipientView } from "@/server/beryva/send/recipients";
import { checkChatPayment, postPaymentMessage, publishPaymentUpdate, type ChatContext } from "@/server/beryva/send/chat-payments";
import { notifyPayment } from "@/server/beryva/send/notify";
import { toSendView, type PersonView, type SendView } from "@/server/beryva/send/views";
import { checkRecipientAddress, familyOf, sameAddress } from "@/lib/beryva/recipient-address";
import { parseAssetAmount } from "@/lib/beryva/units";
import { checkSignedEvm } from "@/lib/beryva/tx/evm";
import { checkSignedSol, decodeSolMessage } from "@/lib/beryva/tx/sol";
import { checkSignedBtc } from "@/lib/beryva/tx/btc";
import { addressForAsset, walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";
import { APPROVAL_TTL_SECONDS, DAILY_WINDOW_HOURS, DRAFT_TTL_MINUTES, PREPARE_FRESH_SECONDS, SEND_LIMITS, type BtcSpeed } from "@/lib/beryva/send-config";
import { rebuildSwapStep, swapLimitMessage, swapLimitsFor, swappedToday } from "@/server/beryva/swap/swap.service";

/**
 * Phase I-5: sending from the Beryva wallet (and from linked outside
 * wallets), docs/beryva-key-design.md 6.3:
 *
 * 1. createDraft: the review. The server checks the recipient (address
 *    rules per network, or a Beryl user), refuses sending to your own
 *    address, checks the balance, the per-send and daily limits, works out
 *    the fee and builds the unsigned transaction. The send screen's
 *    idempotency key makes a repeated request return the same draft.
 * 2. prepareSend: on the confirm page, the transaction is rebuilt when
 *    it's stale (gas price, Solana's short-lived blockhash).
 * 3. The Beryva lock check covers that transaction's hash and leaves an
 *    approval (lock.service / passkey.service / gate.service).
 * 4. submitSend: the signed transaction must be exactly the approved one,
 *    signed by the wallet's key. The approval is used up and the send
 *    claimed in atomic updates, so a double submit can't send twice. The
 *    server keeps the signed transaction and its hash before handing it
 *    to the network, so a dropped connection never loses track of it.
 *
 * Every step is in the audit log.
 */
export type SendReason =
  | "rate_limited"
  | "not_opened"
  | "no_wallet"
  | "locked"
  | "bad_input"
  | "invalid_address"
  | "self_send"
  | "recipient_not_found"
  | "recipient_no_wallet"
  | "not_in_chat"
  | "cannot_message"
  | "limit_per_send"
  | "limit_daily"
  | "linked_unknown"
  | "not_found"
  | "expired"
  | "not_draft"
  | "approval_required"
  | "tx_changed"
  | "wrong_signer"
  | "malformed"
  | "chain_unavailable"
  // Phase I-6: swaps.
  | "swap_unavailable"
  | "approval_needed"
  | "impact_too_high"
  | "price_moved"
  | "limit_per_swap"
  | "limit_daily_swap"
  | "no_liquidity"
  // Phase A-1: a kill switch is on, or this person's money is frozen.
  | "paused"
  | "frozen"
  // Phase W-2: a tip, purchase or paid-post step can't be built right now (the message says why).
  | "creator_step"
  | QuoteFailureReason;

export type SendFailure = { ok: false; reason: SendReason; message: string; resetAt?: Date; recipient?: PersonView | null };

const MESSAGES: Partial<Record<SendReason, string>> = {
  not_opened: "Open your BitKorra wallet first.",
  no_wallet: "Create your BitKorra wallet first.",
  locked: "BitKorra is locked. Unlock it to continue.",
  bad_input: "That send isn't valid. Check it and try again.",
  self_send: "That's your own address. Pick someone else to send to.",
  recipient_not_found: "No one with that username can be sent to. Check the spelling, or use their address.",
  not_in_chat: "That person isn't in this chat.",
  cannot_message: "You can't send messages in this chat right now, so you can't send crypto here either.",
  linked_unknown: "That wallet isn't linked to your account.",
  not_found: "That send doesn't exist.",
  expired: "This review expired. Start the send again.",
  not_draft: "This send was already confirmed or cancelled.",
  approval_required: "Confirm with your BitKorra lock first.",
  tx_changed: "The transaction changed after your lock check. Start again.",
  wrong_signer: "That wasn't signed by your BitKorra wallet. Nothing was sent.",
  malformed: "That signed transaction isn't valid. Nothing was sent.",
  chain_unavailable: "Couldn't reach the network. Check your connection and try again in a minute.",
  swap_unavailable: "BitKorra Swap isn't set up on this server yet.",
  approval_needed: "Allow BitKorra Swap to use this USDC first. It's a separate step with its own network fee.",
  impact_too_high: "This swap would move the pool's price too much. Swap a smaller amount.",
  price_moved: "The pool's price moved past your slippage setting, so this swap would fail. Get a new quote and try again.",
  no_liquidity: "The swap pool is empty right now, so nothing can be swapped.",
};

const failSend = (reason: SendReason, message?: string, extra: Partial<SendFailure> = {}): SendFailure => ({
  ok: false,
  reason,
  message: message ?? MESSAGES[reason] ?? "That didn't work. Try again.",
  ...extra,
});

/** Phase A-1: the kill switches a send answers to (a sell's crypto leg also answers to "trades"). */
function sendFeatures(send: IBeryvaSend): MoneyFeature[] {
  // Phase W-2: tips, purchases and paid-post steps have their own switch.
  if (send.kind === "creator") return ["creator"];
  // Phase I-8: a P2P escrow step. Release, refund and cancel stay possible while P2P is paused (they only end an escrow).
  if (send.kind === "p2p") return send.p2p && ["release", "refund", "cancel"].includes(send.p2p.action) ? [] : ["p2p"];
  const features: MoneyFeature[] = [send.kind === "swap" || send.kind === "approve" ? "swaps" : "sends"];
  if (send.naira) features.push("trades");
  return features;
}

function networkOf(asset: WalletAssetKey): IBeryvaSend["network"] {
  return walletAsset(asset)!.network;
}

// ---------------------------------------------------------------------------
// Limits

/** What this user sent of this asset in the last 24 hours (everything that didn't fail or get cancelled). */
export async function sentToday(userId: Types.ObjectId, asset: WalletAssetKey, excludeId?: Types.ObjectId): Promise<bigint> {
  await connectToDatabase();
  const since = new Date(Date.now() - DAILY_WINDOW_HOURS * 60 * 60 * 1000);
  const rows = await BeryvaSend.find({
    userId,
    asset,
    // Phase I-6: swaps have their own limits, and an approval moves nothing.
    kind: { $nin: ["swap", "approve", "name"] },
    status: { $in: ["broadcasting", "pending", "confirmed"] },
    broadcastAt: { $gte: since },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .select("amount")
    .lean();
  return rows.reduce((sum, r) => sum + BigInt(r.amount), 0n);
}

export function limitsFor(asset: WalletAssetKey): { perSend: bigint; daily: bigint } {
  const d = walletAsset(asset)!.decimals;
  return { perSend: parseUnits(SEND_LIMITS[asset].perSend, d), daily: parseUnits(SEND_LIMITS[asset].daily, d) };
}

function limitMessage(asset: WalletAssetKey, kind: "perSend" | "daily", used?: bigint): string {
  const symbol = walletAsset(asset)!.symbol;
  if (kind === "perSend") return `You can send up to ${SEND_LIMITS[asset].perSend} ${symbol} at a time. Send less, or split it into more than one send.`;
  const left = limitsFor(asset).daily - (used ?? 0n);
  const leftText = left > 0n ? ` You can still send ${formatLeft(asset, left)} ${symbol} today.` : " Try again tomorrow.";
  return `That goes over your daily limit of ${SEND_LIMITS[asset].daily} ${symbol} (any 24 hours).${leftText}`;
}

function formatLeft(asset: WalletAssetKey, amount: bigint): string {
  const d = walletAsset(asset)!.decimals;
  const s = amount.toString().padStart(d + 1, "0");
  const whole = s.slice(0, s.length - d);
  const frac = s.slice(s.length - d).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

// ---------------------------------------------------------------------------
// 1. The review

export interface DraftInput {
  idempotencyKey: string;
  asset: WalletAssetKey;
  /** Omitted = the Beryva wallet; otherwise a linked outside wallet (ETH and USDC only). */
  linkedWalletId?: string;
  to: { kind: "address"; value: string } | { kind: "username"; value: string } | { kind: "user"; userId: string } | { kind: "name"; value: string };
  amount: string | "max";
  btcSpeed?: BtcSpeed;
  chat?: ChatContext;
}

export type DraftResult = { ok: true; send: SendView; reused: boolean } | SendFailure;

export async function createDraft(actor: KeyActor, input: DraftInput): Promise<DraftResult> {
  const denied = await sendLimited("draft", actor.userId);
  if (denied) return failSend("rate_limited", undefined, { resetAt: denied.resetAt });
  if (!(await hasOpenedBeryva(actor.userId))) return failSend("not_opened");
  const me = oid(actor.userId);
  const wallet = await getWallet(actor.userId);
  if (wallet && !(await checkGrant(actor.userId, actor.sessionId))) return failSend("locked");
  // Phase A-1: kill switches and frozen accounts.
  const blocked = await moneyBlock(me, "sends");
  if (blocked) return failSend(blocked.code, blocked.message);

  const existing = await BeryvaSend.findOne({ userId: me, idempotencyKey: input.idempotencyKey });
  if (existing) return { ok: true, send: await toSendView(existing), reused: true };

  const asset = input.asset;
  const meta = walletAsset(asset);
  if (!meta) return failSend("bad_input");

  // From: the Beryva wallet, or a linked wallet (EVM only, signed in that wallet).
  let fromAddress: string;
  let linkedWalletId: Types.ObjectId | null = null;
  if (input.linkedWalletId) {
    if (familyOf(asset) !== "evm" || !Types.ObjectId.isValid(input.linkedWalletId)) return failSend("linked_unknown");
    const linked = await LinkedWallet.findOne({ _id: oid(input.linkedWalletId), userId: me }).lean();
    if (!linked) return failSend("linked_unknown");
    fromAddress = linked.address;
    linkedWalletId = linked._id;
  } else {
    if (!wallet) return failSend("no_wallet");
    fromAddress = addressForAsset(wallet.addresses, asset);
  }

  // To: an address, a @username, or a member of the chat it started from.
  let toAddress: string;
  let recipient: RecipientView | null = null;
  let via: "address" | "username" | "chat" | "name" = "address";
  let viaName: string | null = null;
  if (input.to.kind === "name") {
    // Phase W-1: a name.beryl, read fresh from Solana devnet: its record for this asset's network.
    const name = nameFromRecipient(input.to.value);
    if (!name) return failSend("invalid_address", `Enter a name like ${fullName("avidevstudios")}.`);
    const resolved = await resolveNameForAsset(name, asset as NameAsset);
    if (!resolved.ok) return failSend(resolved.reason === "unavailable" ? "chain_unavailable" : "recipient_not_found", resolved.message);
    const check = checkRecipientAddress(asset, resolved.address);
    if (!check.ok) return failSend("invalid_address", `${fullName(name)} points to an address that can't receive ${asset} here. ${check.message}`);
    toAddress = check.address;
    via = "name";
    viaName = name;
  } else if (input.to.kind === "address") {
    const check = checkRecipientAddress(asset, input.to.value);
    if (!check.ok) return failSend("invalid_address", check.message);
    toAddress = check.address;
  } else if (input.to.kind === "username") {
    const found = await lookupRecipientByUsername(actor, input.to.value.trim().replace(/^@/, ""), asset);
    if (!found.ok) {
      if (found.reason === "rate_limited") return failSend("rate_limited", undefined, { resetAt: found.resetAt });
      if (found.reason === "self") return failSend("self_send");
      if (found.reason === "no_wallet" && "recipient" in found) {
        return failSend("recipient_no_wallet", `@${found.recipient?.username ?? input.to.value} hasn't set up a BitKorra wallet yet.`, {
          recipient: found.recipient ? strip(found.recipient) : null,
        });
      }
      return failSend("recipient_not_found");
    }
    recipient = found.recipient;
    toAddress = found.recipient.address!;
    via = "username";
  } else {
    if (!Types.ObjectId.isValid(input.to.userId) || !input.chat) return failSend("not_in_chat");
    const target = oid(input.to.userId);
    const chatCheck = await checkChatPayment(me, target, input.chat);
    if (!chatCheck.ok) return failSend(chatCheck.reason);
    const person = await recipientForUser(target, asset);
    if (!person) return failSend("not_in_chat");
    if (!person.address) return failSend("recipient_no_wallet", `${person.name} hasn't set up a BitKorra wallet yet.`, { recipient: strip(person) });
    recipient = person;
    toAddress = person.address;
    via = "chat";
  }

  const mine = await ownAddresses(me, asset);
  if (mine.some((a) => sameAddress(asset, a, toAddress)) || sameAddress(asset, fromAddress, toAddress)) return failSend("self_send");

  // The amount, and the per-send limit before asking any network.
  let amount: bigint | "max";
  if (input.amount === "max") amount = "max";
  else {
    const parsed = parseAssetAmount(input.amount, meta.decimals);
    if (!parsed.ok) return failSend("bad_input", parsed.message);
    amount = parsed.amount;
  }
  const limits = limitsFor(asset);
  if (amount !== "max" && amount > limits.perSend) return failSend("limit_per_send", limitMessage(asset, "perSend"));
  // Phase DEMO: a demo account's sends are tiny (checked again when the server signs: server/demo/signer.service.ts).
  if (!linkedWalletId && (await isDemoVisitor(me))) {
    if (amount === "max" || amount > DEMO_PER_ACTION[asset]) return failSend("limit_per_send", DEMO_TEXT.limitAction(asset));
  }
  const used = await sentToday(me, asset);
  if (amount !== "max" && used + amount > limits.daily) return failSend("limit_daily", limitMessage(asset, "daily", used));

  let quote;
  try {
    quote = await quoteSend({
      userId: me,
      asset,
      from: fromAddress,
      to: toAddress,
      amount,
      btcSpeed: input.btcSpeed,
      btcAddresses: asset === "BTC" && wallet ? { receive: wallet.addresses.btc, change: wallet.btcChange ?? null } : undefined,
      build: !linkedWalletId,
    });
  } catch (err) {
    if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
    throw err;
  }
  if (!quote.ok) return failSend(quote.reason, quote.message);
  // Max can come out above the limits: say so instead of quietly sending less.
  if (quote.amount > limits.perSend) return failSend("limit_per_send", limitMessage(asset, "perSend"));
  if (used + quote.amount > limits.daily) return failSend("limit_daily", limitMessage(asset, "daily", used));

  const chatIds =
    input.chat && via === "chat"
      ? { chatId: input.chat.chatId ? oid(input.chat.chatId) : null, groupId: input.chat.groupId ? oid(input.chat.groupId) : null, messageId: null }
      : null;
  const firstToAddress = !(await BeryvaSend.exists({
    userId: me,
    network: networkOf(asset),
    toAddress,
    status: { $in: ["pending", "confirmed"] },
  }));

  let send: IBeryvaSend;
  try {
    send = await BeryvaSend.create({
      userId: me,
      idempotencyKey: input.idempotencyKey,
      source: linkedWalletId ? "linked" : "beryva",
      linkedWalletId,
      asset,
      network: networkOf(asset),
      fromAddress,
      toAddress,
      recipient: { via, userId: recipient ? oid(recipient.userId) : null, name: viaName },
      amount: quote.amount.toString(),
      max: amount === "max",
      fee: { estimated: quote.fee.estimated.toString(), max: quote.fee.max.toString(), speed: quote.fee.speed, rate: quote.fee.rate },
      unsigned: quote.unsigned ? { ...quote.unsigned, preparedAt: new Date() } : null,
      firstToAddress,
      status: "draft",
      confirmations: 0,
      chat: chatIds,
      expiresAt: new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000),
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      const again = await BeryvaSend.findOne({ userId: me, idempotencyKey: input.idempotencyKey });
      if (again) return { ok: true, send: await toSendView(again), reused: true };
    }
    throw err;
  }
  return { ok: true, send: await toSendView(send, { recipient: recipient ? strip(recipient) : null, transfer: null }), reused: false };
}

function strip(r: RecipientView): PersonView {
  return { userId: r.userId, name: r.name, username: r.username, avatarUrl: r.avatarUrl };
}

export async function loadOwnSend(userId: string, sendId: string): Promise<IBeryvaSend | null> {
  if (!Types.ObjectId.isValid(sendId)) return null;
  await connectToDatabase();
  return BeryvaSend.findOne({ _id: oid(sendId), userId: oid(userId) });
}

export async function getSend(actor: KeyActor, sendId: string): Promise<{ ok: true; send: SendView } | SendFailure> {
  const denied = await sendLimited("receipt", actor.userId);
  if (denied) return failSend("rate_limited", undefined, { resetAt: denied.resetAt });
  // The same rule as history: a send's addresses and amounts are part of the Wallet area.
  if ((await getWallet(actor.userId)) && !(await checkGrant(actor.userId, actor.sessionId))) return failSend("locked");
  const send = await loadOwnSend(actor.userId, sendId);
  if (!send) return failSend("not_found");
  if (send.status === "pending" || send.status === "broadcasting" || send.status === "confirmed") {
    const fresh = await refreshSend(send);
    return { ok: true, send: await toSendView(fresh) };
  }
  return { ok: true, send: await toSendView(send) };
}

// ---------------------------------------------------------------------------
// 2. The confirm page: a fresh unsigned transaction

export interface PreparedSend {
  send: SendView;
  unsigned: { payload: string; intentHash: string };
  /** BTC: the wallet's own addresses the PSBT may spend from and send change to. */
  ownBtc: string[] | null;
}

export async function prepareSend(actor: KeyActor, sendId: string): Promise<{ ok: true; prepared: PreparedSend } | SendFailure> {
  const denied = await sendLimited("prepare", actor.userId);
  if (denied) return failSend("rate_limited", undefined, { resetAt: denied.resetAt });
  const send = await loadOwnSend(actor.userId, sendId);
  if (!send || send.source !== "beryva") return failSend("not_found");
  if (send.status !== "draft") return failSend("not_draft");
  if (send.expiresAt.getTime() <= Date.now()) return failSend("expired");
  const wallet = await getWallet(actor.userId);
  if (!wallet) return failSend("no_wallet");

  const stale = !send.unsigned || send.asset === "SOL" || Date.now() - send.unsigned.preparedAt.getTime() > PREPARE_FRESH_SECONDS * 1000;
  // Phase W-2: a creator step is always built fresh from its reviewed intent (fresh blockhash, or fresh nonce and fees).
  // Phase I-8: a P2P step, the same way.
  if (send.kind === "p2p") {
    for (const feature of sendFeatures(send)) {
      const blocked = await moneyBlock(send.userId, feature);
      if (blocked) return failSend(blocked.code, blocked.message);
    }
    const { rebuildP2pStep } = await import("@/server/beryva/p2p/build");
    let rebuilt;
    try {
      rebuilt = await rebuildP2pStep(send);
    } catch (err) {
      if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
      throw err;
    }
    if (!rebuilt.ok) return failSend("creator_step", rebuilt.message);
    const updated = await BeryvaSend.findOneAndUpdate(
      { _id: send._id, status: "draft" },
      { $set: { unsigned: rebuilt.unsigned, "fee.estimated": rebuilt.fee.estimated, "fee.max": rebuilt.fee.max } },
      { new: true }
    );
    if (!updated) return failSend("not_draft");
    return { ok: true, prepared: await preparedView(updated, wallet.addresses.btc, wallet.btcChange ?? null) };
  }
  if (send.kind === "creator") {
    const blocked = await moneyBlock(send.userId, "creator");
    if (blocked) return failSend(blocked.code, blocked.message);
    const { rebuildCreatorStep } = await import("@/server/beryva/creator/build");
    let rebuilt;
    try {
      rebuilt = await rebuildCreatorStep(send);
    } catch (err) {
      if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
      throw err;
    }
    if (!rebuilt.ok) return failSend("creator_step", rebuilt.message);
    const updated = await BeryvaSend.findOneAndUpdate(
      { _id: send._id, status: "draft" },
      { $set: { unsigned: rebuilt.unsigned, "fee.estimated": rebuilt.fee.estimated, "fee.max": rebuilt.fee.max } },
      { new: true }
    );
    if (!updated) return failSend("not_draft");
    return { ok: true, prepared: await preparedView(updated, wallet.addresses.btc, wallet.btcChange ?? null) };
  }
  // Phase W-1: a Beryl Names action gets a fresh blockhash; the action stays as reviewed.
  if (stale && send.kind === "name") {
    const { rebuildNameStep } = await import("@/server/beryva/names/actions.service");
    let rebuilt;
    try {
      rebuilt = await rebuildNameStep(send);
    } catch (err) {
      if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
      throw err;
    }
    const updated = await BeryvaSend.findOneAndUpdate({ _id: send._id, status: "draft" }, { $set: { unsigned: rebuilt } }, { new: true });
    if (!updated) return failSend("not_draft");
    return { ok: true, prepared: await preparedView(updated, wallet.addresses.btc, wallet.btcChange ?? null) };
  }
  // Phase I-6: a swap or its approval gets fresh fees, nonce and deadline; its amounts stay as reviewed.
  if (stale && (send.kind === "swap" || send.kind === "approve")) {
    let rebuilt;
    try {
      rebuilt = await rebuildSwapStep(send);
    } catch (err) {
      if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
      throw err;
    }
    if (!rebuilt.ok) return rebuilt;
    const updated = await BeryvaSend.findOneAndUpdate(
      { _id: send._id, status: "draft" },
      { $set: { "fee.estimated": rebuilt.fee.estimated, "fee.max": rebuilt.fee.max, unsigned: rebuilt.unsigned } },
      { new: true }
    );
    if (!updated) return failSend("not_draft");
    return { ok: true, prepared: await preparedView(updated, wallet.addresses.btc, wallet.btcChange ?? null) };
  }
  if (stale) {
    let quote;
    try {
      quote = await quoteSend({
        userId: send.userId,
        asset: send.asset,
        from: send.fromAddress,
        to: send.toAddress,
        amount: send.max ? "max" : BigInt(send.amount),
        btcSpeed: send.fee.speed ?? undefined,
        btcAddresses: send.asset === "BTC" ? { receive: wallet.addresses.btc, change: wallet.btcChange ?? null } : undefined,
        build: true,
        excludeSendId: send._id,
      });
    } catch (err) {
      if (err instanceof ChainUnavailableError) return failSend("chain_unavailable", err.message);
      throw err;
    }
    if (!quote.ok) return failSend(quote.reason, quote.message);
    const limits = limitsFor(send.asset);
    if (quote.amount > limits.perSend) return failSend("limit_per_send", limitMessage(send.asset, "perSend"));
    const updated = await BeryvaSend.findOneAndUpdate(
      { _id: send._id, status: "draft" },
      {
        $set: {
          amount: quote.amount.toString(),
          fee: { estimated: quote.fee.estimated.toString(), max: quote.fee.max.toString(), speed: quote.fee.speed, rate: quote.fee.rate },
          unsigned: { ...quote.unsigned!, preparedAt: new Date() },
        },
      },
      { new: true }
    );
    if (!updated) return failSend("not_draft");
    return { ok: true, prepared: await preparedView(updated, wallet.addresses.btc, wallet.btcChange ?? null) };
  }
  return { ok: true, prepared: await preparedView(send, wallet.addresses.btc, wallet.btcChange ?? null) };
}

async function preparedView(send: IBeryvaSend, btcReceive: string, btcChange: string | null): Promise<PreparedSend> {
  return {
    send: await toSendView(send),
    unsigned: { payload: send.unsigned!.payload, intentHash: send.unsigned!.intentHash },
    ownBtc: send.asset === "BTC" ? [btcReceive, ...(btcChange ? [btcChange] : [])] : null,
  };
}

// ---------------------------------------------------------------------------
// 3. Approvals (made by the lock check)

/**
 * The current unsigned transaction's hash of a draft the user may approve, or null.
 * Phase I-7: or a reviewed naira operation's intent (server/beryva/naira/approval.ts):
 * the Beryva lock confirms naira movements the same way.
 */
export async function approvableIntent(userId: string, sendId: string | undefined): Promise<{ sendId: Types.ObjectId; intentHash: string } | null> {
  if (!sendId) return null;
  const send = await loadOwnSend(userId, sendId);
  if (!send) {
    const { nairaApprovableIntent } = await import("@/server/beryva/naira/approval");
    return nairaApprovableIntent(userId, sendId);
  }
  if (send.status !== "draft" || send.source !== "beryva" || !send.unsigned || send.expiresAt.getTime() <= Date.now()) return null;
  return { sendId: send._id, intentHash: send.unsigned.intentHash };
}

export async function createApproval(
  actor: KeyActor,
  p: { sendId: Types.ObjectId; intentHash: string; method: "pin" | "passkey" | "gate" | "demo"; deviceId?: string | null }
): Promise<void> {
  await connectToDatabase();
  const send = await BeryvaSend.findOne({ _id: p.sendId, userId: oid(actor.userId) }).lean();
  await BeryvaApproval.create({
    userId: oid(actor.userId),
    sessionId: oid(actor.sessionId),
    sendId: p.sendId,
    intentHash: p.intentHash,
    method: p.method,
    deviceId: p.deviceId ?? null,
    expiresAt: new Date(Date.now() + APPROVAL_TTL_SECONDS * 1000),
  });
  if (send) await auditSend({ userId: actor.userId, action: "send_approved", context: actor.context, send, detail: p.method });
  else {
    const { auditNairaApproval } = await import("@/server/beryva/naira/approval");
    await auditNairaApproval(actor, p.sendId, p.method);
  }
}

// ---------------------------------------------------------------------------
// 4. Submit

type Verified = { ok: true; hash: string; raw: string } | { ok: false; reason: "malformed" | "tx_changed" | "wrong_signer" };

async function verifySigned(send: IBeryvaSend, signed: string): Promise<Verified> {
  const u = send.unsigned!;
  if (send.asset === "ETH" || send.asset === "USDC") {
    const r = await checkSignedEvm(signed, u.payload as Hex, send.fromAddress);
    return r.ok ? { ok: true, hash: r.hash, raw: signed } : { ok: false, reason: r.reason === "changed" ? "tx_changed" : r.reason };
  }
  if (send.asset === "SOL") {
    const r = checkSignedSol(signed, decodeSolMessage(u.payload), send.fromAddress);
    return r.ok ? { ok: true, hash: r.signature, raw: r.wire } : { ok: false, reason: r.reason === "changed" ? "tx_changed" : r.reason };
  }
  const r = checkSignedBtc(signed, u.intentHash);
  return r.ok ? { ok: true, hash: r.txid, raw: signed } : { ok: false, reason: r.reason === "changed" ? "tx_changed" : r.reason };
}

export async function submitSend(actor: KeyActor, sendId: string, signed: string): Promise<{ ok: true; send: SendView } | SendFailure> {
  const denied = await sendLimited("submit", actor.userId);
  if (denied) return failSend("rate_limited", undefined, { resetAt: denied.resetAt });
  const send = await loadOwnSend(actor.userId, sendId);
  if (!send || send.source !== "beryva") return failSend("not_found");
  // A repeat of a submit that already went through answers with that send.
  if (send.status !== "draft") {
    if (send.status === "cancelled") return failSend("not_draft");
    return { ok: true, send: await toSendView(send) };
  }
  if (send.expiresAt.getTime() <= Date.now()) return failSend("expired");
  if (!send.unsigned) return failSend("not_draft");
  // Phase A-1: checked again at submit, so a switch turned on after the review still stops it.
  for (const feature of sendFeatures(send)) {
    const blocked = await moneyBlock(send.userId, feature);
    if (blocked) return failSend(blocked.code, blocked.message);
  }

  const verified = await verifySigned(send, signed);
  if (!verified.ok) {
    await auditSend({ userId: actor.userId, action: "send_rejected", context: actor.context, send, detail: verified.reason });
    return failSend(verified.reason);
  }

  const now = new Date();
  const approval = await BeryvaApproval.findOneAndUpdate(
    { userId: oid(actor.userId), sessionId: oid(actor.sessionId), sendId: send._id, intentHash: send.unsigned.intentHash, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { new: true }
  );
  if (!approval) {
    await auditSend({ userId: actor.userId, action: "send_rejected", context: actor.context, send, detail: "no approval" });
    return failSend("approval_required");
  }

  // Claim it: only one submit moves a draft on, and the hash is kept before anything leaves the server.
  const claimed = await BeryvaSend.findOneAndUpdate(
    { _id: send._id, status: "draft", "unsigned.intentHash": send.unsigned.intentHash },
    { $set: { status: "broadcasting", hash: verified.hash, signed: verified.raw, broadcastAt: now, lastCheckedAt: now } },
    { new: true }
  );
  if (!claimed) {
    const current = await BeryvaSend.findById(send._id);
    return current && current.status !== "draft" && current.status !== "cancelled" ? { ok: true, send: await toSendView(current) } : failSend("not_draft");
  }

  // The daily limit, checked again now that this send counts (two sends at once can't both slip under it).
  // Phase I-6: a swap against the swap limit; an approval moves nothing.
  if (claimed.kind === "swap") {
    const from = claimed.asset as "ETH" | "USDC";
    const swapped = await swappedToday(claimed.userId, from, claimed._id);
    if (swapped + BigInt(claimed.amount) > swapLimitsFor(from).daily) {
      await BeryvaSend.updateOne({ _id: claimed._id }, { $set: { status: "failed", failureReason: "limit_daily" } });
      await auditSend({ userId: actor.userId, action: "send_failed", context: actor.context, send: claimed, detail: "limit_daily" });
      return failSend("limit_daily_swap", swapLimitMessage(from, "daily", swapped));
    }
  } else if (claimed.kind !== "approve" && claimed.kind !== "name" && claimed.kind !== "creator" && claimed.kind !== "p2p") {
    const used = await sentToday(claimed.userId, claimed.asset, claimed._id);
    if (used + BigInt(claimed.amount) > limitsFor(claimed.asset).daily) {
      await BeryvaSend.updateOne({ _id: claimed._id }, { $set: { status: "failed", failureReason: "limit_daily" } });
      await auditSend({ userId: actor.userId, action: "send_failed", context: actor.context, send: claimed, detail: "limit_daily" });
      return failSend("limit_daily", limitMessage(claimed.asset, "daily", used));
    }
  }

  let final: IBeryvaSend = claimed;
  try {
    await broadcastRaw(claimed.network, verified.raw);
    final = (await BeryvaSend.findOneAndUpdate({ _id: claimed._id, status: "broadcasting" }, { $set: { status: "pending" } }, { new: true })) ?? claimed;
    await auditSend({ userId: actor.userId, action: "send_broadcast", context: actor.context, send: final });
  } catch (err) {
    if (err instanceof BroadcastRejectedError) {
      final = (await BeryvaSend.findOneAndUpdate({ _id: claimed._id }, { $set: { status: "failed", failureReason: err.reason } }, { new: true })) ?? claimed;
      await auditSend({ userId: actor.userId, action: "send_failed", context: actor.context, send: final, detail: err.reason });
    } else {
      // The network didn't answer. The send stays pending with its signed transaction; the tracker hands it over again.
      final = (await BeryvaSend.findOneAndUpdate({ _id: claimed._id, status: "broadcasting" }, { $set: { status: "pending" } }, { new: true })) ?? claimed;
      await auditSend({ userId: actor.userId, action: "send_broadcast", context: actor.context, send: final, detail: "network did not answer; retrying" });
    }
  }

  if (final.status !== "failed") {
    await recordSendTransfers(final);
    await postPaymentMessage(final);
    const refreshed = (await BeryvaSend.findById(final._id)) ?? final;
    await notifyPayment(refreshed, "sent");
    await publishPaymentUpdate(refreshed);
    return { ok: true, send: await toSendView(refreshed) };
  }
  return { ok: true, send: await toSendView(final) };
}

/**
 * The history rows of a send: the sender's "out", and the recipient's
 * "in" when the address is another person's Beryva wallet.
 */
export async function recordSendTransfers(send: IBeryvaSend): Promise<void> {
  if (!send.hash) return;
  await connectToDatabase();
  const at = send.broadcastAt ?? new Date();
  const status = send.status === "confirmed" ? "confirmed" : send.status === "failed" ? "failed" : "pending";
  if (send.kind === "swap" || send.kind === "approve") return recordSwapTransfers(send, at, status);
  // Phase W-1: a name action moves no coins, so it has no history row (the Names screen lists it).
  if (send.kind === "name") return;
  // Phase W-2: a tip or purchase gets its rows when the program's event confirms it (creator/payments.service.ts).
  if (send.kind === "creator") return;
  // Phase I-8: P2P rows come from the escrow's own events (server/beryva/p2p).
  if (send.kind === "p2p") return;
  const base = { network: send.network, asset: send.asset, hash: send.hash, fromAddress: send.fromAddress, toAddress: send.toAddress, amount: send.amount, sendId: send._id };
  const owner = await beryvaOwnerOf(send.asset, send.toAddress);
  // Phase DEMO: coins can reach a real wallet from a demo one (it's an address on a test network), but neither side learns who the other is.
  const separated = owner ? await realmSeparatedPair(send.userId, owner.userId) : false;
  const counterparty = send.recipient.userId ?? (owner?.showName && !separated ? owner.userId : null);
  await BeryvaTransfer.updateOne(
    { userId: send.userId, network: send.network, hash: send.hash, asset: send.asset, direction: "out" },
    {
      $setOnInsert: { ...base, userId: send.userId, direction: "out", source: send.source, at },
      $set: { status, fee: send.fee.estimated, counterpartyUserId: counterparty, confirmations: send.confirmations },
    },
    { upsert: true }
  );
  if (owner && !owner.userId.equals(send.userId)) {
    await BeryvaTransfer.updateOne(
      { userId: owner.userId, network: send.network, hash: send.hash, asset: send.asset, direction: "in" },
      {
        $setOnInsert: { ...base, userId: owner.userId, direction: "in", source: send.source, at, counterpartyUserId: separated ? null : send.userId },
        $set: { status, confirmations: send.confirmations },
      },
      { upsert: true }
    );
  }
}

/**
 * Phase I-6: a swap's history rows, one per side (what went out, what came
 * in: the quote until the receipt says what the pool paid), or an
 * approval's single row (nothing moves; the amount is the allowance).
 */
async function recordSwapTransfers(send: IBeryvaSend, at: Date, status: "pending" | "confirmed" | "failed"): Promise<void> {
  const base = { userId: send.userId, network: send.network, hash: send.hash!, sendId: send._id, source: send.source, at, counterpartyUserId: null };
  if (send.kind === "approve") {
    await BeryvaTransfer.updateOne(
      { userId: send.userId, network: send.network, hash: send.hash!, asset: "USDC", direction: "out" },
      {
        $setOnInsert: { ...base, asset: "USDC", direction: "out", fromAddress: send.fromAddress, toAddress: send.toAddress, amount: send.amount, kind: "approve" },
        $set: { status, fee: send.fee.estimated, confirmations: send.confirmations },
      },
      { upsert: true }
    );
    return;
  }
  const s = send.swap!;
  const amountOut = s.actualOut ?? s.quotedOut;
  const swap = { from: s.from, to: s.to, amountIn: s.amountIn, amountOut, final: Boolean(s.actualOut) };
  await BeryvaTransfer.updateOne(
    { userId: send.userId, network: send.network, hash: send.hash!, asset: s.from, direction: "out" },
    {
      $setOnInsert: { ...base, asset: s.from, direction: "out", fromAddress: send.fromAddress, toAddress: send.toAddress, amount: s.amountIn, kind: "swap" },
      $set: { status, fee: send.fee.estimated, confirmations: send.confirmations, swap },
    },
    { upsert: true }
  );
  // The swap's own payout is never announced as an arrival.
  await BeryvaTransfer.updateOne(
    { userId: send.userId, network: send.network, hash: send.hash!, asset: s.to, direction: "in" },
    {
      $setOnInsert: { ...base, asset: s.to, direction: "in", fromAddress: send.toAddress, toAddress: send.fromAddress, kind: "swap", notifiedAt: new Date() },
      $set: { status, confirmations: send.confirmations, amount: amountOut, swap },
    },
    { upsert: true }
  );
}

// ---------------------------------------------------------------------------
// Linked outside wallets: the wallet signs and broadcasts; Beryl checks the hash on chain.

export async function submitExternal(actor: KeyActor, sendId: string, hash: string): Promise<{ ok: true; send: SendView } | SendFailure> {
  const denied = await sendLimited("external", actor.userId);
  if (denied) return failSend("rate_limited", undefined, { resetAt: denied.resetAt });
  const send = await loadOwnSend(actor.userId, sendId);
  if (!send || send.source !== "linked") return failSend("not_found");
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) return failSend("malformed");
  if (send.status !== "draft") {
    if (send.hash?.toLowerCase() === hash.toLowerCase()) return { ok: true, send: await toSendView(send) };
    return failSend("not_draft");
  }
  const now = new Date();
  const claimed = await BeryvaSend.findOneAndUpdate(
    { _id: send._id, status: "draft" },
    { $set: { status: "pending", hash: hash.toLowerCase(), broadcastAt: now } },
    { new: true }
  );
  if (!claimed) return failSend("not_draft");
  await auditSend({ userId: actor.userId, action: "send_external", context: actor.context, send: claimed, detail: "signed in the linked wallet" });
  await recordSendTransfers(claimed);
  await postPaymentMessage(claimed);
  await notifyPayment(claimed, "sent");
  return { ok: true, send: await toSendView((await BeryvaSend.findById(claimed._id)) ?? claimed) };
}

export async function cancelSend(actor: KeyActor, sendId: string): Promise<{ ok: true } | SendFailure> {
  const denied = await sendLimited("cancel", actor.userId);
  if (denied) return failSend("rate_limited", undefined, { resetAt: denied.resetAt });
  const send = await loadOwnSend(actor.userId, sendId);
  if (!send) return failSend("not_found");
  const res = await BeryvaSend.updateOne({ _id: send._id, status: "draft" }, { $set: { status: "cancelled" } });
  if (res.modifiedCount === 0) return failSend("not_draft");
  return { ok: true };
}

/** The limits, shown before anyone hits them (DESIGN_SPEC.md section 9, rule 8), with what's left today. */
export async function sendLimitsView(userId: string): Promise<{ asset: WalletAssetKey; perSend: string; daily: string; usedToday: string; leftToday: string }[]> {
  const me = oid(userId);
  return Promise.all(
    (Object.keys(SEND_LIMITS) as WalletAssetKey[]).map(async (asset) => {
      const used = await sentToday(me, asset);
      const left = limitsFor(asset).daily - used;
      return { asset, perSend: SEND_LIMITS[asset].perSend, daily: SEND_LIMITS[asset].daily, usedToday: formatLeft(asset, used), leftToday: formatLeft(asset, left > 0n ? left : 0n) };
    })
  );
}

export { failSend };
