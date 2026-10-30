import type { Types } from "mongoose";
import type { Hex } from "viem";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { sendChains } from "@/server/beryva/send/chains";
import { nextNonce } from "@/server/beryva/send/quote";
import { buildEvmCall, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { encodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { buildTipsMessage, type TipsIntent } from "@/lib/beryva/creator/solana";
import { buildCreatorCall, postsContract, tipsContract, type EvmCreatorIntent } from "@/lib/beryva/creator/evm";
import { GAS_PADDING_PERCENT, SOL_SIGNATURE_FEE } from "@/lib/beryva/send-config";
import { APPROVE_GAS_ESTIMATE } from "@/lib/beryva/swap-config";
import { walletAsset } from "@/lib/beryva/networks";
import { amountText, fail, type CreatorFailure } from "@/server/beryva/creator/common";

/**
 * Phase W-2: the unsigned transactions of creator steps, built on the
 * server from the reviewed intent (and checked against it again by the key
 * worker and at submit).
 *
 * - Solana: a fresh blockhash every time the confirm page opens.
 * - Sepolia: fresh fees, nonce and gas every time. A token payment is only
 *   built once its USDC approval has landed (the network can't estimate it
 *   before), and never with a guessed gas limit: a call the network says
 *   would fail is never signed.
 */
export type Unsigned = NonNullable<IBeryvaSend["unsigned"]>;

/** Gas for a creator call that can't be estimated yet (shown on the review only; the real build always estimates). */
export const CREATOR_GAS_ESTIMATE = 160_000n;

export async function buildSolUnsigned(intent: TipsIntent): Promise<Unsigned> {
  const life = await sendChains().sol.latestBlockhash();
  const message = await buildTipsMessage(intent, life);
  return { payload: encodeSolMessage(message), intentHash: solIntentHash(message), preparedAt: new Date(), lastValidBlockHeight: life.lastValidBlockHeight.toString() };
}

export const SOL_CREATOR_FEE = SOL_SIGNATURE_FEE;

/** What a Sepolia step costs at most, for the review (no nonce, no build). */
export async function evmFeeQuote(gasEstimate: bigint): Promise<{ estimated: bigint; max: bigint }> {
  const fees = await sendChains().evm.fees();
  const gas = (gasEstimate * (100n + GAS_PADDING_PERCENT)) / 100n;
  const max = gas * fees.maxFeePerGas;
  const likely = gasEstimate * (fees.baseFeePerGas + fees.maxPriorityFeePerGas);
  return { estimated: likely < max ? likely : max, max };
}

const needsAllowance = (i: EvmCreatorIntent) => (i.action === "tip" || i.action === "buy") && i.asset === "USDC";

export async function buildEvmUnsigned(
  userId: Types.ObjectId,
  intent: EvmCreatorIntent,
  excludeSendId?: Types.ObjectId
): Promise<{ ok: true; unsigned: Unsigned; fee: { estimated: bigint; max: bigint } } | CreatorFailure> {
  const evm = sendChains().evm;
  const from = intent.action === "tip" || intent.action === "buy" || intent.action === "approve" ? intent.payer : intent.creator;
  const call = buildCreatorCall(intent);
  if (needsAllowance(intent)) {
    const spender = intent.action === "tip" ? tipsContract() : postsContract();
    const amount = BigInt(intent.action === "tip" ? intent.amount : (intent as { price: string }).price);
    const allowance = await evm.allowance(walletAsset("USDC")!.tokenAddress!, from, spender);
    if (allowance < amount) return fail("not_draft", "Wait for the USDC approval to confirm, then try again.");
  }
  let estimate: bigint;
  try {
    estimate = await evm.estimateGas({ from, to: call.to, data: call.data, value: call.value });
  } catch {
    if (intent.action !== "approve") return fail("not_for_sale", "The network says this would fail. Check the price and your balance, then try again.");
    estimate = APPROVE_GAS_ESTIMATE;
  }
  const fees = await evm.fees();
  const gas = (estimate * (100n + GAS_PADDING_PERCENT)) / 100n;
  const max = gas * fees.maxFeePerGas;
  const likely = estimate * (fees.baseFeePerGas + fees.maxPriorityFeePerGas);
  const balance = await evm.nativeBalance(from);
  if (call.value + max > balance) return fail("needs_gas", `This needs up to ${amountText(call.value + max, "ETH")} with the network fee. Get Sepolia ETH from a faucet first.`);
  const nonce = await nextNonce(userId, from, excludeSendId);
  const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }));
  return {
    ok: true,
    unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex), preparedAt: new Date(), nonce, lastValidBlockHeight: null },
    fee: { estimated: likely < max ? likely : max, max },
  };
}

/** The confirm page's fresh transaction for a creator step: the same reviewed intent. */
export async function rebuildCreatorStep(send: IBeryvaSend): Promise<{ ok: true; unsigned: Unsigned; fee: { estimated: string; max: string } } | CreatorFailure> {
  const c = send.creator!;
  if (c.chain === "solana") {
    const unsigned = await buildSolUnsigned(c.intent as unknown as TipsIntent);
    return { ok: true, unsigned, fee: { estimated: SOL_CREATOR_FEE.toString(), max: SOL_CREATOR_FEE.toString() } };
  }
  const r = await buildEvmUnsigned(send.userId, c.intent as unknown as EvmCreatorIntent, send._id);
  if (!r.ok) return r;
  return { ok: true, unsigned: r.unsigned, fee: { estimated: r.fee.estimated.toString(), max: r.fee.max.toString() } };
}
