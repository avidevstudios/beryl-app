import { createSolanaRpc, address, getBase58Decoder, type Address, type Base58EncodedBytes } from "@solana/kit";
import { solanaRpcUrls } from "@/server/beryva/config";
import { withFailover } from "@/server/beryva/failover";
import { NetworkUnavailableError } from "@/server/beryva/multichain-reader";
import { PROGRAM, discriminator } from "@/lib/beryva/names/program";

/**
 * Phase W-1: reading Beryl Names accounts from Solana devnet (server only),
 * through the same devnet RPC endpoints and failover as the rest of
 * Beryva (I-6). Swappable in tests.
 */
export interface NamesChain {
  /** The account's data, or null when it doesn't exist. */
  account(addr: Address): Promise<Uint8Array | null>;
  /** Every NameRecord this wallet owns (data of each). */
  namesOwnedBy(owner: Address): Promise<{ address: Address; data: Uint8Array }[]>;
  /** Every NameRecord of the program (the admin console's read-only list). */
  allNames(): Promise<{ address: Address; data: Uint8Array }[]>;
  balance(addr: Address): Promise<bigint>;
}

const b58 = getBase58Decoder();

function liveChain(): NamesChain {
  const call = async <T>(fn: (rpc: ReturnType<typeof createSolanaRpc>, signal: AbortSignal) => Promise<T>): Promise<T> => {
    const urls = solanaRpcUrls();
    if (urls.length === 0) throw new NetworkUnavailableError("solana");
    try {
      return await withFailover(urls, async (url) => {
        const signal = AbortSignal.timeout(8_000);
        return fn(createSolanaRpc(url), signal);
      });
    } catch {
      throw new NetworkUnavailableError("solana");
    }
  };
  type Filter = { memcmp: { offset: bigint; bytes: Base58EncodedBytes; encoding: "base58" } };
  /** NameRecord accounts (by their discriminator), with any extra filters. */
  const records = (extra: Filter[]) =>
    call(async (rpc, signal) => {
      const rows = await rpc
        .getProgramAccounts(PROGRAM, {
          encoding: "base64",
          commitment: "confirmed",
          filters: [{ memcmp: { offset: 0n, bytes: b58.decode(discriminator("account", "NameRecord")) as Base58EncodedBytes, encoding: "base58" } }, ...extra],
        })
        .send({ abortSignal: signal });
      return rows.map((r) => ({ address: r.pubkey, data: Uint8Array.from(Buffer.from(r.account.data[0], "base64")) }));
    });
  return {
    account: (addr) =>
      call(async (rpc, signal) => {
        const { value } = await rpc.getAccountInfo(addr, { encoding: "base64", commitment: "confirmed" }).send({ abortSignal: signal });
        if (!value) return null;
        return Uint8Array.from(Buffer.from(value.data[0], "base64"));
      }),
    namesOwnedBy: (owner) => records([{ memcmp: { offset: 8n, bytes: owner as unknown as Base58EncodedBytes, encoding: "base58" } }]),
    allNames: () => records([]),
    balance: (addr) =>
      call(async (rpc, signal) => {
        const { value } = await rpc.getBalance(addr, { commitment: "confirmed" }).send({ abortSignal: signal });
        return BigInt(value);
      }),
  };
}

let override: NamesChain | null = null;

export function namesChain(): NamesChain {
  return override ?? liveChain();
}

export function setNamesChainForTests(fake: NamesChain | null) {
  override = fake;
}

export { address };
