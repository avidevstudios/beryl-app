import type { Types } from "mongoose";
import type { Hex } from "viem";
import type { IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { sendChains } from "@/server/beryva/send/chains";
import { nextNonce } from "@/server/beryva/send/quote";
import { buildEvmCall, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { encodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { buildEscrowMessage, type EscrowIntent } from "@/lib/beryva/p2p/solana";
import { buildEscrowCall, escrowContract, evmEscrowSignerOf, type EvmEscrowIntent } from "@/lib/beryva/p2p/evm";
import { walletAsset } from "@/lib/beryva/networks";
import { GAS_PADDING_PERCENT, SOL_SIGNATURE_FEE } from "@/lib/beryva/send-config";
import { APPROVE_GAS_ESTIMATE } from "@/lib/beryva/swap-config";
import { fail, type P2pFailure } from "@/server/beryva/p2p/common";

/**
 * Phase I-8: the unsigned transactions of escrow steps, built on the server
 * from the reviewed intent and checked against it again by the key worker
 * and at submit. Solana: a fresh blockhash every time. Sepolia: fresh fees,
 * nonce and gas every time; a USDC funding only once its exact approval has
 * landed, and never with a guessed gas limit.
 */
export type Unsigned = NonNullable<IBeryvaSend["unsigned"]>;

export async function buildSolEscrowUnsigned(intent: EscrowIntent): Promise<Unsigned> {
  const life = await sendChains().sol.latestBlockhash();
  const message = await buildEscrowMessage(intent, life);
  return { payload: encodeSolMessage(message), intentHash: solIntentHash(message), preparedAt: new Date(), lastValidBlockHeight: life.lastValidBlockHeight.toString() };
}

export async function buildEvmEscrowUnsigned(userId: Types.ObjectId, intent: EvmEscrowIntent, excludeSendId?: Types.ObjectId): Promise<{ ok: true; unsigned: Unsigned; fee: { estimated: bigint; max: bigint } } | P2pFailure> {
  const evm = sendChains().evm;
  const from = evmEscrowSignerOf(intent);
  const call = buildEscrowCall(intent);
  if (intent.action === "fund" && intent.asset === "USDC") {
    const allowance = await evm.allowance(walletAsset("USDC")!.tokenAddress!, from, escrowContract());
    if (allowance < BigInt(intent.amount)) return fail("wrong_state", "Wait for the USDC approval to confirm, then try again.");
  }
  let estimate: bigint;
  try {
    estimate = await evm.estimateGas({ from, to: call.to, data: call.data, value: call.value });
  } catch {
    if (intent.action !== "approve") return fail("wrong_state", "The network says this step would fail right now. Reload the order and check its state.");
    estimate = APPROVE_GAS_ESTIMATE;
  }
  const fees = await evm.fees();
  const gas = (estimate * (100n + GAS_PADDING_PERCENT)) / 100n;
  const max = gas * fees.maxFeePerGas;
  const likely = estimate * (fees.baseFeePerGas + fees.maxPriorityFeePerGas);
  if (call.value + max > (await evm.nativeBalance(from))) return fail("needs_gas", "This wallet doesn't have enough Sepolia ETH for this step and its network fee.");
  const nonce = await nextNonce(userId, from, excludeSendId);
  const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas }));
  return { ok: true, unsigned: { payload: unsigned, intentHash: evmIntentHash(unsigned as Hex), preparedAt: new Date(), nonce, lastValidBlockHeight: null }, fee: { estimated: likely < max ? likely : max, max } };
}

/** The confirm page's fresh transaction for an escrow step: the same reviewed intent. */
export async function rebuildP2pStep(send: IBeryvaSend): Promise<{ ok: true; unsigned: Unsigned; fee: { estimated: string; max: string } } | P2pFailure> {
  const p = send.p2p!;
  if (p.chain === "solana") {
    return { ok: true, unsigned: await buildSolEscrowUnsigned(p.intent as unknown as EscrowIntent), fee: { estimated: SOL_SIGNATURE_FEE.toString(), max: SOL_SIGNATURE_FEE.toString() } };
  }
  const r = await buildEvmEscrowUnsigned(send.userId, p.intent as unknown as EvmEscrowIntent, send._id);
  if (!r.ok) return r;
  return { ok: true, unsigned: r.unsigned, fee: { estimated: r.fee.estimated.toString(), max: r.fee.max.toString() } };
}
