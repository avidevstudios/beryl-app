/**
 * Shared by the devnet scripts: sign a legacy transaction with one key, send it,
 * wait for "confirmed", backing off when the public devnet RPC rate-limits (429) or drops the connection.
 * A refused transaction is simulated so the error says why. Never prints a key.
 */
import { ed25519 } from "@noble/curves/ed25519";
import { createSolanaRpc, getAddressDecoder, type Instruction } from "@solana/kit";
import { compileMessage } from "@/lib/beryva/creator/solana";
import { concatBytes, toB64 } from "@/lib/beryva/keys/bytes";
import { solanaRpcUrls } from "@/server/beryva/config";

const rpc = () => createSolanaRpc(solanaRpcUrls()[0]!);

export async function calm<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      // Rate limits (429) and dropped connections ("fetch failed", seen on public devnet) are worth another try.
      const limited = /429|Too Many Requests|fetch failed/.test(String((err as Error)?.message ?? err)) || (err as { context?: { statusCode?: number } })?.context?.statusCode === 429;
      if (!limited || i >= 8) throw err;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
}

export async function latestLife() {
  const { value } = await calm(() => rpc().getLatestBlockhash({ commitment: "confirmed" }).send());
  return { blockhash: value.blockhash as string, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) };
}

/** Sends an already-built message signed by `priv` (32 bytes). Returns the signature. */
export async function sendSignedMessage(label: string, message: Uint8Array, priv: Uint8Array): Promise<string> {
  const wire = toB64(concatBytes(Uint8Array.of(1), ed25519.sign(message, priv), message));
  return broadcastWire(label, wire);
}

/** Sends an already-signed wire transaction (base64) and waits for it. */
export async function broadcastWire(label: string, wire: string): Promise<string> {
  let sig: string;
  try {
    sig = await calm(() => rpc().sendTransaction(wire as never, { encoding: "base64", preflightCommitment: "confirmed" }).send());
  } catch (err) {
    const { value } = await calm(() => rpc().simulateTransaction(wire as never, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }).send());
    throw new Error(`${label} refused: ${JSON.stringify(value.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}\n${(value.logs ?? []).join("\n")}`, { cause: err });
  }
  for (let i = 0; i < 60; i++) {
    const { value } = await calm(() => rpc().getSignatureStatuses([sig as never]).send());
    const s = value[0];
    if (s?.err) throw new Error(`${label} failed on chain: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return sig;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return sig;
}

export async function sendSolanaTx(label: string, instructions: Instruction[], priv: Uint8Array): Promise<string> {
  const payer = getAddressDecoder().decode(ed25519.getPublicKey(priv));
  return sendSignedMessage(label, compileMessage(payer, instructions, await latestLife()), priv);
}
