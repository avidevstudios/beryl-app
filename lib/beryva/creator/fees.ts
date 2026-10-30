import { MAX_FEE_BPS } from "@/lib/beryva/creator/config";

/**
 * Phase W-2: the protocol fee, the same maths as the Rust program
 * (fees::split) and the contracts (BerylFees.quote): basis points of the
 * amount, rounded down, so the creator gets any fraction. Both chains
 * start at 0. tests/beryva/creator-fees.test.ts uses the Rust vectors.
 */
export function splitFee(amount: bigint, feeBps: number): { toCreator: bigint; fee: bigint } {
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > MAX_FEE_BPS) throw new Error("Fee out of range.");
  const fee = (amount * BigInt(feeBps)) / 10_000n;
  return { toCreator: amount - fee, fee };
}
