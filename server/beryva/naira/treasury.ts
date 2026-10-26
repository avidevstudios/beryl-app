import { Types } from "mongoose";
import type { Hex } from "viem";
import { mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaLock } from "@/models/beryva/naira/BeryvaLock";
import { deriveWallet } from "@/lib/beryva/keys/derive";
import { btcChangeFromEntropy, signSend } from "@/lib/beryva/keys/sign";
import { checkSignedEvm } from "@/lib/beryva/tx/evm";
import { checkSignedBtc } from "@/lib/beryva/tx/btc";
import { walletAsset, type WalletAddresses } from "@/lib/beryva/networks";
import { quoteSend } from "@/server/beryva/send/quote";
import { BroadcastRejectedError, sendChains } from "@/server/beryva/send/chains";
import { auditSend, broadcastRaw } from "@/server/beryva/send/broadcast";
import { recordSendTransfers } from "@/server/beryva/send/send.service";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { SYSTEM_CONTEXT } from "@/server/beryva/naira/common";
import type { TradeAsset } from "@/lib/beryva/naira/config";

/**
 * Phase I-7: Beryva's test-network treasury (owner decision, 2026-10-23).
 * The crypto desk is simulated and couldn't send coins on test networks
 * anyway, so the on-chain part of a trade uses this wallet:
 *
 * - Buy: the treasury sends the bought USDC (Sepolia) or BTC (signet) to
 *   the person's Beryva wallet.
 * - Sell: the person sends the coins to the treasury's address with their
 *   own wallet and Beryva lock; naira is credited once it confirms.
 *
 * Its 12 words are BERYVA_TREASURY_MNEMONIC (server-only, a secret, test
 * networks only, never a mainnet wallet). Unlike people's Beryva wallets,
 * this one is custodial by design: it's Beryva's own float. Its sends are
 * BeryvaSend rows owned by TREASURY_OWNER_ID, so the I-5 tracker checks
 * them like any send, and the buyer gets the usual "in" history row.
 * Sends are made one at a time per network (a shared lock), so two
 * deliveries never use the same nonce or the same coins.
 */
export const TREASURY_OWNER_ID = new Types.ObjectId("626572797661747265617375");

export function isTreasury(userId: Types.ObjectId | string): boolean {
  return TREASURY_OWNER_ID.equals(typeof userId === "string" ? userId : userId);
}

let testEntropy: Uint8Array | null | undefined;

export function setTreasuryForTests(entropy: Uint8Array | null | undefined): void {
  testEntropy = entropy;
}

function treasuryEntropy(): Uint8Array | null {
  if (testEntropy !== undefined) return testEntropy;
  const words = process.env.BERYVA_TREASURY_MNEMONIC?.trim().toLowerCase().replace(/\s+/g, " ");
  if (!words || !validateMnemonic(words, wordlist)) return null;
  return mnemonicToEntropy(words, wordlist);
}

export function treasuryReady(): boolean {
  return treasuryEntropy() !== null;
}

let cached: { key: string; addresses: WalletAddresses & { btcChange: string } } | null = null;

export function treasuryAddresses(): (WalletAddresses & { btcChange: string }) | null {
  const entropy = treasuryEntropy();
  if (!entropy) return null;
  const key = Buffer.from(entropy).toString("hex");
  if (cached?.key === key) return cached.addresses;
  const wallet = deriveWallet(entropy);
  cached = { key, addresses: { ...wallet.addresses, btcChange: btcChangeFromEntropy(entropy) } };
  return cached.addresses;
}

export function treasuryAddressFor(asset: TradeAsset): string | null {
  const a = treasuryAddresses();
  if (!a) return null;
  return asset === "BTC" ? a.btc : a.evm;
}

/** What the treasury holds of an asset (base units), or null when the network doesn't answer. */
export async function treasuryBalance(asset: TradeAsset): Promise<bigint | null> {
  const a = treasuryAddresses();
  if (!a) return null;
  try {
    const chains = sendChains();
    if (asset === "USDC") return await chains.evm.tokenBalance(walletAsset("USDC")!.tokenAddress!, a.evm);
    const [r, c] = await Promise.all([chains.btc.utxos(a.btc), chains.btc.utxos(a.btcChange)]);
    return [...r, ...c].reduce((sum, u) => sum + u.value, 0n);
  } catch (err) {
    if (err instanceof ChainUnavailableError || (err as Error).name === "NetworkUnavailableError") return null;
    throw err;
  }
}

export class TreasuryError extends Error {
  constructor(public reason: "not_configured" | "low" | "busy" | "network" | "rejected") {
    super(`treasury: ${reason}`);
    this.name = "TreasuryError";
  }
}

const LOCK_SECONDS = 60;

async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  await connectToDatabase();
  const holder = new Types.ObjectId().toString();
  for (let i = 0; i < 40; i++) {
    const now = new Date();
    try {
      const got = await BeryvaLock.findOneAndUpdate(
        { _id: name, lockedUntil: { $lte: now } },
        { $set: { holder, lockedUntil: new Date(now.getTime() + LOCK_SECONDS * 1000) } },
        { upsert: true, new: true }
      );
      if (got?.holder === holder) {
        try {
          return await fn();
        } finally {
          await BeryvaLock.updateOne({ _id: name, holder }, { $set: { lockedUntil: new Date(0) } });
        }
      }
    } catch (err) {
      // The upsert lost to a held lock (duplicate _id): wait and try again.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new TreasuryError("busy");
}

/**
 * Sends `amount` of `asset` from the treasury to a Beryva wallet, for one
 * naira buy. Returns the send (pending, or failed if the network refused
 * it). Throws TreasuryError when it can't even be built.
 */
export async function deliverFromTreasury(p: { opId: Types.ObjectId; buyerId: Types.ObjectId; asset: TradeAsset; to: string; amount: bigint }): Promise<IBeryvaSend> {
  const entropy = treasuryEntropy();
  const a = treasuryAddresses();
  if (!entropy || !a) throw new TreasuryError("not_configured");
  const meta = walletAsset(p.asset)!;
  const from = p.asset === "BTC" ? a.btc : a.evm;
  const idempotencyKey = `naira-buy:${p.opId.toString()}`;

  return withLock(`treasury:${meta.network}`, async () => {
    const existing = await BeryvaSend.findOne({ userId: TREASURY_OWNER_ID, idempotencyKey });
    if (existing) return existing;
    let quote;
    try {
      quote = await quoteSend({
        userId: TREASURY_OWNER_ID,
        asset: p.asset,
        from,
        to: p.to,
        amount: p.amount,
        btcSpeed: "normal",
        btcAddresses: p.asset === "BTC" ? { receive: a.btc, change: a.btcChange } : undefined,
        build: true,
      });
    } catch (err) {
      if (err instanceof ChainUnavailableError || (err as Error).name === "NetworkUnavailableError") throw new TreasuryError("network");
      throw err;
    }
    if (!quote.ok) throw new TreasuryError(quote.reason === "chain_unavailable" ? "network" : "low");
    const u = quote.unsigned!;
    const { signed } = signSend(entropy, { asset: p.asset, payload: u.payload, intentHash: u.intentHash, expect: { to: p.to, amount: quote.amount.toString() } });
    let hash: string;
    if (p.asset === "BTC") {
      const r = checkSignedBtc(signed, u.intentHash);
      if (!r.ok) throw new TreasuryError("rejected");
      hash = r.txid;
    } else {
      const r = await checkSignedEvm(signed, u.payload as Hex, from);
      if (!r.ok) throw new TreasuryError("rejected");
      hash = r.hash;
    }
    const now = new Date();
    let send = await BeryvaSend.create({
      userId: TREASURY_OWNER_ID,
      idempotencyKey,
      kind: "transfer",
      source: "beryva",
      asset: p.asset,
      network: meta.network,
      fromAddress: from,
      toAddress: p.to,
      recipient: { via: "address", userId: p.buyerId },
      amount: quote.amount.toString(),
      max: false,
      fee: { estimated: quote.fee.estimated.toString(), max: quote.fee.max.toString(), speed: quote.fee.speed, rate: quote.fee.rate },
      unsigned: { ...u, preparedAt: now },
      firstToAddress: false,
      status: "broadcasting",
      hash,
      signed,
      confirmations: 0,
      naira: { opId: p.opId, role: "buy" },
      expiresAt: new Date(now.getTime() + 15 * 60_000),
      broadcastAt: now,
      lastCheckedAt: now,
    });
    try {
      await broadcastRaw(send.network, signed);
      send = (await BeryvaSend.findOneAndUpdate({ _id: send._id, status: "broadcasting" }, { $set: { status: "pending" } }, { new: true })) ?? send;
      await auditSend({ userId: TREASURY_OWNER_ID, action: "send_broadcast", context: SYSTEM_CONTEXT, send, detail: "naira buy delivery" });
    } catch (err) {
      if (err instanceof BroadcastRejectedError) {
        send = (await BeryvaSend.findOneAndUpdate({ _id: send._id }, { $set: { status: "failed", failureReason: err.reason } }, { new: true })) ?? send;
        await auditSend({ userId: TREASURY_OWNER_ID, action: "send_failed", context: SYSTEM_CONTEXT, send, detail: `naira buy delivery: ${err.reason}` });
        return send;
      }
      // The network didn't answer: it stays pending with its signed transaction, and the tracker hands it over again.
      send = (await BeryvaSend.findOneAndUpdate({ _id: send._id, status: "broadcasting" }, { $set: { status: "pending" } }, { new: true })) ?? send;
    }
    await recordSendTransfers(send);
    // The naira buy has its own notification; the delivery isn't announced again as an arrival.
    await BeryvaTransfer.updateMany({ sendId: send._id, direction: "in" }, { $set: { notifiedAt: new Date() } });
    return send;
  });
}
