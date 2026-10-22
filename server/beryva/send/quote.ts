import { encodeFunctionData, erc20Abi, getAddress, type Hex } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { sendChains } from "@/server/beryva/send/chains";
import { buildEvmTransaction, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { buildSolMessage, encodeSolMessage, solIntentHash, solPriorityFee } from "@/lib/beryva/tx/sol";
import { buildBtcSend, type BtcUtxo } from "@/lib/beryva/tx/btc";
import { formatAmount } from "@/lib/beryva/units";
import { walletAsset, type WalletAssetKey } from "@/lib/beryva/networks";
import {
  BTC_DUST_SATS,
  BTC_MIN_FEE_RATE,
  BTC_SPEEDS,
  ETH_TRANSFER_GAS,
  GAS_PADDING_PERCENT,
  SOL_COMPUTE_UNIT_LIMIT,
  SOL_MIN_PRIORITY_PRICE,
  SOL_SIGNATURE_FEE,
  type BtcSpeed,
} from "@/lib/beryva/send-config";
import type { Types } from "mongoose";

/**
 * Phase I-5: fees, balances and the unsigned transaction for one send.
 *
 * - ETH and USDC: EIP-1559 fees from the network (max fee and priority
 *   fee); gas is 21,000 for ETH and estimated (plus 20%) for USDC. USDC's
 *   fee is paid in ETH, so the ETH balance must cover it.
 * - SOL: the 5,000-lamport signature fee, plus a priority fee when recent
 *   transactions needed one (the median of what they paid). Solana won't
 *   create an account with less than its rent minimum, or leave one between
 *   zero and that minimum, so both are checked.
 * - BTC: the fee rate for the chosen speed (slow, normal, fast), with the
 *   coins picked by @scure/btc-signer (lib/beryva/tx/btc.ts).
 *
 * "Max" sends the whole balance minus the most the fee can be.
 */
export type QuoteFailureReason = "insufficient" | "needs_gas" | "rent_recipient" | "rent_sender" | "too_small" | "chain_unavailable";
export type QuoteFailure = { ok: false; reason: QuoteFailureReason; message: string };

export interface Quote {
  ok: true;
  amount: bigint;
  /** The most likely fee, and the most it can be (base units of the network's coin). */
  fee: { estimated: bigint; max: bigint; rate: number | null; speed: BtcSpeed | null };
  unsigned: { payload: string; intentHash: string; nonce: number | null; lastValidBlockHeight: string | null; btcInputs: { txid: string; vout: number }[] | null } | null;
}

export interface QuoteInput {
  userId: Types.ObjectId;
  asset: WalletAssetKey;
  from: string;
  to: string;
  amount: bigint | "max";
  btcSpeed?: BtcSpeed;
  /** BTC: the wallet's change address (receive 0 when none is registered yet). */
  btcAddresses?: { receive: string; change: string | null };
  /** Linked outside wallets only get a fee estimate: they build and sign the transaction themselves. */
  build: boolean;
  /** Ignore this send's own reserved coins (re-preparing it). */
  excludeSendId?: Types.ObjectId;
}

const fmt = (asset: WalletAssetKey | "ETH", amount: bigint) => `${formatAmount(amount, asset === "ETH" ? 18 : walletAsset(asset)!.decimals, 8)} ${asset === "USDC" ? "USDC" : asset}`;

const insufficient = (asset: WalletAssetKey, balance: bigint, needed: bigint): QuoteFailure => ({
  ok: false,
  reason: "insufficient",
  message:
    needed > balance
      ? `That's more than you have. You have ${fmt(asset, balance)} and this needs ${fmt(asset, needed)} including the network fee.`
      : "That's more than you have.",
});

export async function quoteSend(input: QuoteInput): Promise<Quote | QuoteFailure> {
  if (input.asset === "ETH" || input.asset === "USDC") return quoteEvm(input);
  if (input.asset === "SOL") return quoteSol(input);
  return quoteBtc(input);
}

/** The next nonce: the network's pending count, or past our own sends the network hasn't shown yet. */
export async function nextNonce(userId: Types.ObjectId, from: string, excludeSendId?: Types.ObjectId): Promise<number> {
  await connectToDatabase();
  const chainNonce = await sendChains().evm.pendingNonce(from);
  const ours = await BeryvaSend.findOne({
    userId,
    network: "sepolia",
    source: "beryva",
    status: { $in: ["broadcasting", "pending"] },
    "unsigned.nonce": { $ne: null },
    ...(excludeSendId ? { _id: { $ne: excludeSendId } } : {}),
  })
    .sort({ "unsigned.nonce": -1 })
    .select("unsigned.nonce")
    .lean();
  const next = ours?.unsigned?.nonce != null ? ours.unsigned.nonce + 1 : 0;
  return Math.max(chainNonce, next);
}

async function quoteEvm(input: QuoteInput): Promise<Quote | QuoteFailure> {
  const evm = sendChains().evm;
  const usdc = walletAsset("USDC")!.tokenAddress!;
  const [fees, ethBalance, tokenBalance] = await Promise.all([
    evm.fees(),
    evm.nativeBalance(input.from),
    input.asset === "USDC" ? evm.tokenBalance(usdc, input.from) : Promise.resolve(0n),
  ]);
  // Never offer less than the base fee plus the tip: the max fee keeps room for the base fee doubling.
  const maxFeePerGas = fees.maxFeePerGas;
  const priority = fees.maxPriorityFeePerGas;

  let gas: bigint;
  let estimated: bigint;
  if (input.asset === "USDC") {
    const probeAmount = input.amount === "max" ? tokenBalance : input.amount;
    const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [getAddress(input.to), probeAmount > 0n ? probeAmount : 1n] });
    try {
      estimated = await evm.estimateGas({ from: input.from, to: usdc, data });
    } catch {
      // Estimation fails when the balance is too low to simulate; a USDC transfer stays under 65,000.
      estimated = 65_000n;
    }
    gas = (estimated * (100n + GAS_PADDING_PERCENT)) / 100n;
  } else {
    // Never assume 21,000: Sepolia charges far more to send value to a brand-new account (seen in
    // the I-5 live tests: 207,391), and an address with code (EIP-7702) runs it. Any non-zero value
    // costs the same, so 1 wei is probed. Only an empty wallet skips the network's answer: it can't
    // send anyway, and the balance check below says so.
    try {
      estimated = await evm.estimateGas({ from: input.from, to: getAddress(input.to), value: 1n });
    } catch (err) {
      if (ethBalance > 0n) throw err;
      estimated = ETH_TRANSFER_GAS;
    }
    if (estimated < ETH_TRANSFER_GAS) estimated = ETH_TRANSFER_GAS;
    // A plain transfer to an existing account is exactly 21,000; anything more gets room to spare.
    gas = estimated === ETH_TRANSFER_GAS ? estimated : (estimated * (100n + GAS_PADDING_PERCENT)) / 100n;
  }
  const maxFee = gas * maxFeePerGas;
  // Unused gas isn't charged: the likely fee is the estimate's, the most it can be is the limit's.
  const estimatedFee = estimated * (fees.baseFeePerGas + priority);
  const fee = { estimated: estimatedFee < maxFee ? estimatedFee : maxFee, max: maxFee, rate: null, speed: null };

  let amount: bigint;
  if (input.asset === "ETH") {
    amount = input.amount === "max" ? ethBalance - maxFee : input.amount;
    if (amount <= 0n) return insufficient("ETH", ethBalance, maxFee + 1n);
    if (amount + maxFee > ethBalance) return insufficient("ETH", ethBalance, amount + maxFee);
  } else {
    if (ethBalance < maxFee) {
      return {
        ok: false,
        reason: "needs_gas",
        message: `Sending USDC costs a network fee in Sepolia ETH, up to ${fmt("ETH", maxFee)}. You have ${fmt("ETH", ethBalance)}. Get test ETH from a faucet, then try again.`,
      };
    }
    amount = input.amount === "max" ? tokenBalance : input.amount;
    if (amount <= 0n) return { ok: false, reason: "insufficient", message: "You don't have any test USDC to send." };
    if (amount > tokenBalance) return { ok: false, reason: "insufficient", message: `That's more than you have. You have ${fmt("USDC", tokenBalance)}.` };
  }

  if (!input.build) return { ok: true, amount, fee, unsigned: null };
  const nonce = await nextNonce(input.userId, input.from, input.excludeSendId);
  const unsigned = serializeUnsignedEvm(
    buildEvmTransaction({ asset: input.asset as "ETH" | "USDC", from: input.from, to: input.to, amount, nonce, gas, maxFeePerGas, maxPriorityFeePerGas: priority })
  );
  return { ok: true, amount, fee, unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex), nonce, lastValidBlockHeight: null, btcInputs: null } };
}

function median(values: bigint[]): bigint {
  if (values.length === 0) return 0n;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function quoteSol(input: QuoteInput): Promise<Quote | QuoteFailure> {
  const sol = sendChains().sol;
  const [balance, recipientBalance, rentMin, recentFees] = await Promise.all([
    sol.balance(input.from),
    sol.balance(input.to),
    sol.rentExemptMinimum(),
    sol.recentPriorityFees([input.from, input.to]),
  ]);
  const busy = median(recentFees.filter((f) => f > 0n));
  const price = busy > SOL_MIN_PRIORITY_PRICE ? busy : SOL_MIN_PRIORITY_PRICE;
  const fee = SOL_SIGNATURE_FEE + solPriorityFee(price, BigInt(SOL_COMPUTE_UNIT_LIMIT));
  const amount = input.amount === "max" ? balance - fee : input.amount;
  if (amount <= 0n) return insufficient("SOL", balance, fee + 1n);
  if (amount + fee > balance) return insufficient("SOL", balance, amount + fee);
  if (recipientBalance === 0n && amount < rentMin) {
    return {
      ok: false,
      reason: "rent_recipient",
      message: `That address has no SOL yet, and Solana needs at least ${fmt("SOL", rentMin)} to open it. Send at least that much.`,
    };
  }
  const left = balance - amount - fee;
  if (left > 0n && left < rentMin) {
    return {
      ok: false,
      reason: "rent_sender",
      message: `Solana needs your wallet to keep at least ${fmt("SOL", rentMin)}, or nothing at all. Send a little less, or use Max to send everything.`,
    };
  }
  const quoteFee = { estimated: fee, max: fee, rate: Number(price), speed: null };
  if (!input.build) return { ok: true, amount, fee: quoteFee, unsigned: null };
  const { blockhash, lastValidBlockHeight } = await sol.latestBlockhash();
  const message = buildSolMessage({ from: input.from, to: input.to, lamports: amount, blockhash, lastValidBlockHeight, microLamportsPerUnit: price });
  return {
    ok: true,
    amount,
    fee: quoteFee,
    unsigned: { payload: encodeSolMessage(message), intentHash: solIntentHash(message), nonce: null, lastValidBlockHeight: lastValidBlockHeight.toString(), btcInputs: null },
  };
}

/** Sat/vB for a speed, from Esplora's estimates (target in blocks → rate), never below 1. */
export function btcRateFor(rates: Record<string, number>, speed: BtcSpeed): number {
  const target = BTC_SPEEDS[speed].targetBlocks;
  const targets = Object.keys(rates)
    .map(Number)
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b);
  // The estimate for the closest target that isn't slower than the one asked for.
  const pick = [...targets].reverse().find((t) => t <= target) ?? targets[0];
  const rate = pick === undefined ? BTC_MIN_FEE_RATE : rates[String(pick)] ?? BTC_MIN_FEE_RATE;
  return Math.max(BTC_MIN_FEE_RATE, Math.ceil(rate * 100) / 100);
}

async function quoteBtc(input: QuoteInput): Promise<Quote | QuoteFailure> {
  const btc = sendChains().btc;
  const speed = input.btcSpeed ?? "normal";
  const addresses = input.btcAddresses ?? { receive: input.from, change: null };
  await connectToDatabase();
  const [receiveCoins, changeCoins, rates, reserved] = await Promise.all([
    btc.utxos(addresses.receive),
    addresses.change ? btc.utxos(addresses.change) : Promise.resolve([]),
    btc.feeRates(),
    BeryvaSend.find({
      userId: input.userId,
      network: "bitcoin-signet",
      status: { $in: ["broadcasting", "pending"] },
      ...(input.excludeSendId ? { _id: { $ne: input.excludeSendId } } : {}),
    })
      .select("unsigned.btcInputs")
      .lean(),
  ]);
  const taken = new Set(reserved.flatMap((s) => (s.unsigned?.btcInputs ?? []).map((i) => `${i.txid}:${i.vout}`)));
  const utxos: BtcUtxo[] = [
    ...receiveCoins.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value, address: addresses.receive })),
    ...changeCoins.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value, address: addresses.change! })),
  ].filter((u) => !taken.has(`${u.txid}:${u.vout}`));
  const feeRate = btcRateFor(rates, speed);
  const built = buildBtcSend({ utxos, to: input.to, amount: input.amount, feeRate, changeAddress: addresses.change ?? addresses.receive });
  if (!built.ok) {
    if (built.reason === "dust") return { ok: false, reason: "too_small", message: `Bitcoin can't send less than ${BTC_DUST_SATS.toString()} satoshis (0.00000546 BTC).` };
    const balance = built.available;
    return balance === 0n
      ? { ok: false, reason: "insufficient", message: taken.size > 0 ? "Your BTC is waiting for an earlier send to confirm. Try again after it does." : "You don't have any test BTC to send." }
      : insufficient("BTC", balance, (input.amount === "max" ? 0n : input.amount) + built.fee);
  }
  return {
    ok: true,
    amount: built.amount,
    fee: { estimated: built.fee, max: built.fee, rate: feeRate, speed },
    unsigned: input.build ? { payload: built.psbt, intentHash: built.txid, nonce: null, lastValidBlockHeight: null, btcInputs: built.inputs } : null,
  };
}
