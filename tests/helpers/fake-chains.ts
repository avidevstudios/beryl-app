import { keccak256, type Hex } from "viem";
import { Transaction } from "@scure/btc-signer";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { NetworkUnavailableError } from "@/server/beryva/multichain-reader";
import { BroadcastRejectedError, type EsploraTx, type RejectReason, type SendChains } from "@/server/beryva/send/chains";
import { fromB64, fromHex } from "@/lib/beryva/keys/bytes";
import { solSignatureId } from "@/lib/beryva/tx/sol";

/**
 * Phase I-5 tests: three in-memory test networks behind the same interface
 * the send code uses (server/beryva/send/chains.ts). Balances, nonces,
 * UTXOs, broadcasts, receipts and statuses are plain fields the tests set.
 */
const lc = (a: string) => a.toLowerCase();

export class FakeNetworks {
  // Sepolia
  eth = new Map<string, bigint>();
  usdc = new Map<string, bigint>();
  nonce = new Map<string, number>();
  fees = { maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, baseFeePerGas: 9_000_000_000n };
  usdcGas = 52_000n;
  /** A plain ETH transfer's estimate (Sepolia charges more for a new account or an address with code). */
  ethGas = 21_000n;
  evmBroadcasts: string[] = [];
  evmReceipts = new Map<string, { success: boolean; blockNumber: bigint; gasUsed: bigint; effectiveGasPrice: bigint; logs?: { address: string; topics: Hex[]; data: Hex }[] }>();
  evmTxs = new Map<string, { from: string; to: string | null; value: bigint; input: Hex; nonce: number; blockNumber: bigint | null }>();
  evmTip = 1_000n;
  usdcLogs: { hash: string; from: string; to: string; amount: bigint; blockNumber: bigint }[] = [];
  // Phase I-6: Beryva Swap (the router's address is set by the test; calls to it use swapGas).
  router: string | null = null;
  pool = { reserve0: 0n, reserve1: 0n, token0: "" };
  allowances = new Map<string, bigint>();
  swapGas = 120_000n;
  /** The network refuses to estimate a swap (it would revert). */
  swapReverts = false;
  // Solana devnet
  sol = new Map<string, bigint>();
  solPriority: bigint[] = [];
  solRent = 890_880n;
  solBroadcasts: string[] = [];
  solStatus = new Map<string, { confirmations: number | null; level: "processed" | "confirmed" | "finalized"; failed: boolean }>();
  solHeight = 100n;
  solBlockhash = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";
  solSignatures = new Map<string, { signature: string; blockTime: number | null; failed: boolean }[]>();
  solTransfers = new Map<string, { transfers: { from: string; to: string; lamports: bigint }[]; fee: bigint; feePayer: string; blockTime: number | null; failed: boolean }>();
  // Bitcoin signet
  utxos = new Map<string, { txid: string; vout: number; value: bigint; confirmed: boolean }[]>();
  feeRates: Record<string, number> = { "2": 5, "6": 3, "144": 1 };
  btcBroadcasts: string[] = [];
  btcTxs = new Map<string, EsploraTx>();
  btcTip = 200_000;
  btcAddressTxs = new Map<string, EsploraTx[]>();
  // Switches
  down = { evm: false, sol: false, btc: false };
  rejectNext: RejectReason | null = null;

  private reject() {
    if (this.rejectNext) {
      const reason = this.rejectNext;
      this.rejectNext = null;
      throw new BroadcastRejectedError(reason);
    }
  }
  private evmUp() {
    if (this.down.evm) throw new ChainUnavailableError();
  }
  private solUp() {
    if (this.down.sol) throw new NetworkUnavailableError("solana");
  }
  private btcUp() {
    if (this.down.btc) throw new NetworkUnavailableError("bitcoin");
  }

  chains(): SendChains {
    return {
      evm: {
        pendingNonce: async (a) => (this.evmUp(), this.nonce.get(lc(a)) ?? 0),
        latestNonce: async (a) => (this.evmUp(), this.nonce.get(lc(a)) ?? 0),
        fees: async () => (this.evmUp(), this.fees),
        estimateGas: async (p) => {
          this.evmUp();
          if (this.router && lc(p.to) === lc(this.router)) {
            if (this.swapReverts) throw new Error("execution reverted");
            return this.swapGas;
          }
          return p.data ? this.usdcGas : this.ethGas;
        },
        nativeBalance: async (a) => (this.evmUp(), this.eth.get(lc(a)) ?? 0n),
        tokenBalance: async (_t, o) => (this.evmUp(), this.usdc.get(lc(o)) ?? 0n),
        broadcast: async (raw) => {
          this.evmUp();
          this.reject();
          this.evmBroadcasts.push(raw);
          return keccak256(raw);
        },
        receipt: async (h) => (this.evmUp(), this.evmReceipts.get(h) ?? null),
        transaction: async (h) => (this.evmUp(), this.evmTxs.get(h) ?? (this.evmBroadcasts.some((r) => keccak256(r as Hex) === h) ? { from: "", to: null, value: 0n, input: "0x", nonce: 0, blockNumber: null } : null)),
        blockNumber: async () => (this.evmUp(), this.evmTip),
        blockTime: async () => (this.evmUp(), new Date()),
        pairReserves: async () => (this.evmUp(), this.pool),
        allowance: async (t, o, sp) => (this.evmUp(), this.allowances.get(`${lc(t)}|${lc(o)}|${lc(sp)}`) ?? 0n),
        usdcTransfers: async (a, from, to) => (this.evmUp(), this.usdcLogs.filter((l) => (lc(l.to) === lc(a) || lc(l.from) === lc(a)) && l.blockNumber >= from && l.blockNumber <= to)),
      },
      sol: {
        latestBlockhash: async () => (this.solUp(), { blockhash: this.solBlockhash, lastValidBlockHeight: this.solHeight + 150n }),
        recentPriorityFees: async () => (this.solUp(), this.solPriority),
        rentExemptMinimum: async () => (this.solUp(), this.solRent),
        balance: async (a) => (this.solUp(), this.sol.get(a) ?? 0n),
        broadcast: async (wire) => {
          this.solUp();
          this.reject();
          this.solBroadcasts.push(wire);
          return solSignatureId(fromB64(wire).slice(1, 65));
        },
        status: async (s) => (this.solUp(), this.solStatus.get(s) ?? null),
        blockHeight: async () => (this.solUp(), this.solHeight),
        signatures: async (a) => (this.solUp(), this.solSignatures.get(a) ?? []),
        transfers: async (s) => (this.solUp(), this.solTransfers.get(s) ?? null),
      },
      btc: {
        utxos: async (a) => (this.btcUp(), this.utxos.get(a) ?? []),
        feeRates: async () => (this.btcUp(), this.feeRates),
        broadcast: async (hex) => {
          this.btcUp();
          this.reject();
          this.btcBroadcasts.push(hex);
          return Transaction.fromRaw(fromHex(hex)).id;
        },
        tx: async (id) => (this.btcUp(), this.btcTxs.get(id) ?? null),
        tipHeight: async () => (this.btcUp(), this.btcTip),
        addressTxs: async (a) => (this.btcUp(), this.btcAddressTxs.get(a) ?? []),
      },
    };
  }
}
