import { ed25519 } from "@noble/curves/ed25519";
import { getAddressDecoder } from "@solana/kit";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { connectToDatabase } from "@/lib/mongodb";
import { P2pOrder, type IP2pOrder } from "@/models/beryva/p2p/P2pOrder";
import { alchemySepoliaUrl, sepoliaRpcUrl } from "@/server/beryva/config";
import { sendChains } from "@/server/beryva/send/chains";
import { p2pChain } from "@/server/beryva/p2p/chain";
import { stepIntent, syncFromTx } from "@/server/beryva/p2p/orders.service";
import { auditP2p, fail, isFailure, type P2pFailure } from "@/server/beryva/p2p/common";
import { buildEscrowMessage, checkEscrowMessage, type EscrowIntent } from "@/lib/beryva/p2p/solana";
import { buildEscrowCall, sameEscrowCall, type EvmEscrowIntent } from "@/lib/beryva/p2p/evm";
import { solWireTransaction } from "@/lib/beryva/tx/sol";

/**
 * Phase I-8: the escrow arbiter, the only key the running server holds for
 * P2P. It can do exactly one thing: resolve an escrow that is in dispute, to
 * its buyer or back to its seller (the program and the contract refuse it
 * anything else, and never let it pay anyone but those two). Admins decide in
 * the A-1 Disputes screen; this signs that decision.
 *
 * Owner decision (2026-10-30): dedicated throwaway keys, never the deployer
 * (P2P_ARBITER_SOLANA_KEYPAIR, P2P_ARBITER_EVM_PRIVATE_KEY, server-only).
 * Mainnet needs a multisig arbiter (docs/contracts.md).
 */
export class ArbiterNotConfiguredError extends Error {}

function solanaKey(): { priv: Uint8Array; address: string } {
  const raw = process.env.P2P_ARBITER_SOLANA_KEYPAIR?.trim();
  if (!raw) throw new ArbiterNotConfiguredError("P2P_ARBITER_SOLANA_KEYPAIR isn't set.");
  const priv = Uint8Array.from(JSON.parse(raw) as number[]).slice(0, 32);
  return { priv, address: getAddressDecoder().decode(ed25519.getPublicKey(priv)) };
}

function evmKey(): Hex {
  const raw = process.env.P2P_ARBITER_EVM_PRIVATE_KEY?.trim();
  if (!raw || !/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new ArbiterNotConfiguredError("P2P_ARBITER_EVM_PRIVATE_KEY isn't set.");
  return raw as Hex;
}

export function arbiterAddresses(): { solana: string | null; sepolia: string | null } {
  let s: string | null = null;
  let e: string | null = null;
  try {
    s = solanaKey().address;
  } catch {
    // not set
  }
  try {
    e = privateKeyToAccount(evmKey()).address;
  } catch {
    // not set
  }
  return { solana: s, sepolia: e };
}

async function waitFor<T>(fn: () => Promise<T | null>, tries = 20, ms = 2_000): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, ms));
  }
  return null;
}

/**
 * Signs and sends the arbiter's resolution of a disputed order, then applies
 * the escrow's event. The transaction is built from the same intent rules
 * and read back before it's signed, like any wallet step.
 */
export async function arbiterResolve(o: IP2pOrder, toBuyer: boolean, by: { adminUserId: string; disputeRef: string }): Promise<{ ok: true; hash: string } | P2pFailure> {
  if (o.status !== "disputed") return fail("wrong_state", "Only an order in dispute can be resolved.");
  let hash: string;
  try {
    if (o.chain === "solana") {
      const key = solanaKey();
      const built = await stepIntent(o, "resolve", key.address, toBuyer);
      if (isFailure(built)) return built;
      const intent = built.intents[0] as EscrowIntent;
      const message = await buildEscrowMessage(intent, await sendChains().sol.latestBlockhash());
      const check = await checkEscrowMessage(message, intent);
      if (!check.ok) return fail("wrong_state", check.message);
      hash = await sendChains().sol.broadcast(solWireTransaction(message, ed25519.sign(message, key.priv)));
      await waitFor(async () => {
        const tx = await p2pChain().sol.transaction(hash);
        return tx ? true : null;
      });
    } else {
      const account = privateKeyToAccount(evmKey());
      const built = await stepIntent(o, "resolve", account.address, toBuyer);
      if (isFailure(built)) return built;
      const intent = built.intents[0] as EvmEscrowIntent;
      const call = buildEscrowCall(intent);
      if (!sameEscrowCall(call, intent)) return fail("wrong_state", "The resolution didn't build as reviewed.");
      const url = alchemySepoliaUrl() ?? sepoliaRpcUrl();
      if (!url) return fail("unavailable", "No Sepolia RPC is set up.");
      const transport = http(url);
      hash = await createWalletClient({ account, chain: sepolia, transport }).sendTransaction({ to: call.to, data: call.data, value: 0n });
      await createPublicClient({ chain: sepolia, transport }).waitForTransactionReceipt({ hash: hash as Hex, timeout: 120_000 });
    }
  } catch (err) {
    if (err instanceof ArbiterNotConfiguredError) return fail("unavailable", "The arbiter key isn't set up on this server.");
    console.error("[p2p] arbiter resolution failed", err);
    return fail("unavailable", "The network didn't take the resolution. Try again in a minute.");
  }
  await connectToDatabase();
  const applied = await syncFromTx(o, hash, null);
  await auditP2p({ userId: toBuyer ? o.buyerId : o.sellerId, action: "p2p_resolved", hash, detail: `order ${o.ref}, case ${by.disputeRef}: resolved for the ${toBuyer ? "buyer" : "seller"} by admin ${by.adminUserId}` });
  // The indexer applies the event later if the read-back above missed it.
  if (isFailure(applied)) console.error("[p2p] couldn't read the resolution back yet", hash);
  return { ok: true, hash };
}

/** The order behind a case (A-1 Disputes), if it's a P2P one. */
export async function orderOfCase(orderRef: string | null | undefined): Promise<IP2pOrder | null> {
  if (!orderRef || !orderRef.startsWith("P-")) return null;
  await connectToDatabase();
  return P2pOrder.findOne({ ref: orderRef });
}
