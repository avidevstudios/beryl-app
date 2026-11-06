import { Types } from "mongoose";
import { realmSeparatedPair } from "@/server/demo/realm";
import { getAddress } from "viem";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaWallet, type IBeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaTransfer, type IBeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { sendChains, type EsploraTx } from "@/server/beryva/send/chains";
import { beryvaOwnerOf } from "@/server/beryva/send/recipients";
import { notifyArrival } from "@/server/beryva/send/notify";
import { evmIndexer, type EvmIndexer } from "@/server/beryva/indexer/alchemy";

/**
 * Phase I-5: reading each test network for transfers into (and out of)
 * the Beryva wallet that weren't made through Beryl. Read on the server
 * with the same endpoints as balances; no indexer service:
 *
 * - SOL (devnet RPC): the address's recent signatures, then each new
 *   transaction's System Program transfers.
 * - BTC (Esplora): the receive and change addresses' recent transactions;
 *   what moved is the outputs to the wallet minus the coins it spent.
 * - USDC (Sepolia RPC): Transfer logs to or from the address, read forward
 *   from a stored block in chunks (public RPCs only keep recent logs).
 * - ETH (Sepolia): plain RPC has no way to list incoming ETH transfers
 *   without an indexer. ETH sent through Beryl (to or from Beryva wallets)
 *   is in the history from the send itself.
 * - Phase I-6: with ALCHEMY_API_KEY set, the indexer
 *   (server/beryva/indexer/alchemy.ts) lists ETH and USDC both ways instead
 *   of the USDC log read, so ETH from outside Beryl shows and is notified too.
 *
 * Reads happen when the person opens history or the wallet, at most every
 * SCAN_EVERY_SECONDS. A network that doesn't answer is skipped and named
 * in the result; the others still count.
 */
export const SCAN_EVERY_SECONDS = 30;
const SOL_PAGE = 20;
const USDC_CHUNK = 5_000n;
const USDC_CHUNKS_PER_SCAN = 3;

export type ScanNetwork = "solana" | "bitcoin" | "sepolia";

interface FoundTransfer {
  network: IBeryvaTransfer["network"];
  asset: IBeryvaTransfer["asset"];
  direction: "in" | "out";
  hash: string;
  fromAddress: string;
  toAddress: string;
  amount: bigint;
  fee: bigint | null;
  status: "pending" | "confirmed" | "failed";
  confirmations: number;
  at: Date;
}

async function fileTransfer(userId: Types.ObjectId, t: FoundTransfer, notifyAfter: Date | null): Promise<void> {
  if (t.amount <= 0n) return;
  // Phase I-6: a row made by a send or swap through Beryl is kept up to date by its tracker (which
  // knows if it failed, and a swap's real amounts), never by a chain read.
  if (await BeryvaTransfer.exists({ userId, network: t.network, hash: t.hash, asset: t.asset, direction: t.direction, sendId: { $ne: null } })) return;
  const counterpartyAddress = t.direction === "in" ? t.fromAddress : t.toAddress;
  const owner = await beryvaOwnerOf(t.asset, counterpartyAddress);
  // Phase DEMO: a demo wallet and a real one never learn who the other is.
  const counterpartyUserId = owner && owner.showName && !owner.userId.equals(userId) && !(await realmSeparatedPair(userId, owner.userId)) ? owner.userId : null;
  const res = await BeryvaTransfer.findOneAndUpdate(
    { userId, network: t.network, hash: t.hash, asset: t.asset, direction: t.direction },
    {
      $setOnInsert: {
        userId,
        network: t.network,
        asset: t.asset,
        direction: t.direction,
        hash: t.hash,
        fromAddress: t.fromAddress,
        toAddress: t.toAddress,
        amount: t.amount.toString(),
        fee: t.fee === null ? null : t.fee.toString(),
        source: "chain",
        at: t.at,
        counterpartyUserId,
        // Arrivals from before the first read are listed, never announced.
        notifiedAt: notifyAfter && t.at > notifyAfter ? null : new Date(),
      },
      $set: { status: t.status, confirmations: t.confirmations },
    },
    { upsert: true, new: true }
  );
  if (res && res.direction === "in" && res.status === "confirmed" && !res.notifiedAt && !res.sendId) await notifyArrival(res);
}

// ---------------------------------------------------------------------------
// Bitcoin

export function btcTransferOf(tx: EsploraTx, mine: Set<string>, tip: number | null): FoundTransfer | null {
  let spent = 0n;
  let received = 0n;
  let from: string | null = null;
  for (const vin of tx.vin) {
    const a = vin.prevout?.scriptpubkey_address;
    if (a && mine.has(a)) spent += BigInt(vin.prevout!.value);
    else if (a && !from) from = a;
  }
  let to: string | null = null;
  let toOthers = 0n;
  let myOutput: string | null = null;
  for (const out of tx.vout) {
    const a = out.scriptpubkey_address;
    if (a && mine.has(a)) {
      received += BigInt(out.value);
      myOutput ??= a;
    } else {
      toOthers += BigInt(out.value);
      if (a && !to) to = a;
    }
  }
  const confirmed = tx.status.confirmed && tx.status.block_height !== undefined;
  const confirmations = confirmed && tip !== null ? Math.max(1, tip - tx.status.block_height! + 1) : 0;
  const at = tx.status.block_time ? new Date(tx.status.block_time * 1000) : new Date();
  const base = { network: "bitcoin-signet" as const, asset: "BTC" as const, hash: tx.txid, status: confirmed ? ("confirmed" as const) : ("pending" as const), confirmations, at };
  if (spent === 0n && received > 0n) {
    return { ...base, direction: "in", fromAddress: from ?? "unknown", toAddress: myOutput!, amount: received, fee: null };
  }
  if (spent > 0n) {
    return { ...base, direction: "out", fromAddress: [...mine][0]!, toAddress: to ?? myOutput ?? "unknown", amount: toOthers, fee: tx.fee !== undefined ? BigInt(tx.fee) : null };
  }
  return null;
}

async function scanBtc(userId: Types.ObjectId, wallet: IBeryvaWallet, notifyAfter: Date | null): Promise<void> {
  const btc = sendChains().btc;
  const addresses = [wallet.addresses.btc, ...(wallet.btcChange ? [wallet.btcChange] : [])];
  const mine = new Set(addresses);
  const lists = await Promise.all(addresses.map((a) => btc.addressTxs(a)));
  const byId = new Map<string, EsploraTx>();
  for (const list of lists) for (const tx of list) byId.set(tx.txid, tx);
  const tip = byId.size > 0 ? await btc.tipHeight() : null;
  for (const tx of byId.values()) {
    const t = btcTransferOf(tx, mine, tip);
    if (t) await fileTransfer(userId, t, notifyAfter);
  }
}

// ---------------------------------------------------------------------------
// Solana

async function scanSol(userId: Types.ObjectId, wallet: IBeryvaWallet, notifyAfter: Date | null): Promise<void> {
  const sol = sendChains().sol;
  const me = wallet.addresses.sol;
  const sigs = await sol.signatures(me, SOL_PAGE);
  const known = new Set(
    (await BeryvaTransfer.find({ userId, network: "solana-devnet", hash: { $in: sigs.map((s) => s.signature) } }).select("hash status").lean())
      .filter((r) => r.status !== "pending")
      .map((r) => r.hash)
  );
  for (const s of sigs) {
    if (known.has(s.signature)) continue;
    const tx = await sol.transfers(s.signature);
    if (!tx) continue;
    const at = tx.blockTime ? new Date(tx.blockTime * 1000) : s.blockTime ? new Date(s.blockTime * 1000) : new Date();
    const status = tx.failed ? ("failed" as const) : ("confirmed" as const);
    let incoming = 0n;
    let outgoing = 0n;
    let from: string | null = null;
    let to: string | null = null;
    for (const t of tx.transfers) {
      if (t.to === me && t.from !== me) {
        incoming += t.lamports;
        from ??= t.from;
      } else if (t.from === me && t.to !== me) {
        outgoing += t.lamports;
        to ??= t.to;
      }
    }
    const base = { network: "solana-devnet" as const, asset: "SOL" as const, hash: s.signature, status, confirmations: status === "confirmed" ? 32 : 0, at };
    if (incoming > 0n) await fileTransfer(userId, { ...base, direction: "in", fromAddress: from!, toAddress: me, amount: incoming, fee: null }, notifyAfter);
    if (outgoing > 0n) {
      await fileTransfer(userId, { ...base, direction: "out", fromAddress: me, toAddress: to!, amount: outgoing, fee: tx.feePayer === me ? tx.fee : null }, notifyAfter);
    }
  }
  if (sigs[0]) await BeryvaWallet.updateOne({ _id: wallet._id }, { $set: { "scan.solSignature": sigs[0].signature } });
}

// ---------------------------------------------------------------------------
// USDC (Sepolia)

async function scanUsdc(userId: Types.ObjectId, wallet: IBeryvaWallet, notifyAfter: Date | null): Promise<void> {
  const evm = sendChains().evm;
  const me = getAddress(wallet.addresses.evm);
  const tip = await evm.blockNumber();
  // First read: start a little before now (public RPCs prune older logs).
  let from = wallet.scan?.usdcBlock != null ? BigInt(wallet.scan.usdcBlock) + 1n : tip - USDC_CHUNK + 1n;
  if (tip - from > USDC_CHUNK * 20n) from = tip - USDC_CHUNK * 20n;
  let reached = from - 1n;
  for (let i = 0; i < USDC_CHUNKS_PER_SCAN && from <= tip; i++) {
    const to = from + USDC_CHUNK - 1n > tip ? tip : from + USDC_CHUNK - 1n;
    const logs = await evm.usdcTransfers(me, from, to);
    const times = new Map<bigint, Date>();
    for (const log of logs) {
      if (!times.has(log.blockNumber)) times.set(log.blockNumber, await evm.blockTime(log.blockNumber));
      const incoming = log.to.toLowerCase() === me.toLowerCase();
      const outgoing = log.from.toLowerCase() === me.toLowerCase();
      if (incoming === outgoing) continue;
      await fileTransfer(
        userId,
        {
          network: "sepolia",
          asset: "USDC",
          direction: incoming ? "in" : "out",
          hash: log.hash,
          fromAddress: log.from.toLowerCase(),
          toAddress: log.to.toLowerCase(),
          amount: log.amount,
          fee: null,
          status: "confirmed",
          confirmations: Math.max(1, Number(tip - log.blockNumber + 1n)),
          at: times.get(log.blockNumber)!,
        },
        notifyAfter
      );
    }
    reached = to;
    from = to + 1n;
  }
  await BeryvaWallet.updateOne({ _id: wallet._id }, { $set: { "scan.usdcBlock": Number(reached) } });
}

// ---------------------------------------------------------------------------
// Phase I-6: ETH and USDC (Sepolia) through the indexer

const INDEX_PAGES_PER_SCAN = 3;

async function scanIndexed(userId: Types.ObjectId, wallet: IBeryvaWallet, notifyAfter: Date | null, indexer: EvmIndexer): Promise<void> {
  const evm = sendChains().evm;
  const me = getAddress(wallet.addresses.evm).toLowerCase();
  const tip = await evm.blockNumber();
  const from = wallet.scan?.evmIndexBlock != null ? BigInt(wallet.scan.evmIndexBlock) + 1n : 0n;
  let reached = tip;
  for (const direction of ["in", "out"] as const) {
    let pageKey: string | null = null;
    for (let i = 0; i < INDEX_PAGES_PER_SCAN; i++) {
      const page = await indexer.transfers(me, direction, from, pageKey);
      for (const t of page.items) {
        await fileTransfer(
          userId,
          {
            network: "sepolia",
            asset: t.asset,
            direction,
            hash: t.hash,
            fromAddress: t.from,
            toAddress: t.to,
            amount: t.amount,
            fee: null,
            status: "confirmed",
            confirmations: Math.max(1, Number(tip - t.blockNumber + 1n)),
            at: t.at ?? new Date(),
          },
          notifyAfter
        );
      }
      pageKey = page.pageKey;
      if (!pageKey) break;
      // Pages left over: the next read starts again just before where this one stopped (rows are never added twice).
      if (i === INDEX_PAGES_PER_SCAN - 1 && page.lastBlock !== null && page.lastBlock - 1n < reached) reached = page.lastBlock - 1n;
    }
  }
  await BeryvaWallet.updateOne({ _id: wallet._id }, { $set: { "scan.evmIndexBlock": Number(reached) } });
}

/**
 * Reads the three networks for this wallet if the last read is older than
 * SCAN_EVERY_SECONDS. Returns the networks that didn't answer.
 */
export async function scanWallet(userId: Types.ObjectId, opts: { force?: boolean } = {}): Promise<{ unavailable: ScanNetwork[] }> {
  await connectToDatabase();
  const now = new Date();
  const due = new Date(now.getTime() - (opts.force ? 0 : SCAN_EVERY_SECONDS * 1000));
  const wallet = await BeryvaWallet.findOneAndUpdate(
    { userId, $or: [{ "scan.lastScanAt": { $exists: false } }, { "scan.lastScanAt": null }, { "scan.lastScanAt": { $lte: due } }, { scan: null }] },
    [{ $set: { scan: { $mergeObjects: [{ $ifNull: ["$scan", {}] }, { lastScanAt: now, startedAt: { $ifNull: ["$scan.startedAt", now] } }] } } }],
    { new: true }
  );
  if (!wallet) return { unavailable: [] };
  const notifyAfter = wallet.scan?.startedAt ?? now;
  const unavailable: ScanNetwork[] = [];
  const run = async (name: ScanNetwork, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      if (err instanceof ChainUnavailableError) unavailable.push(name);
      else {
        unavailable.push(name);
        // eslint-disable-next-line no-console
        console.error(`[beryva] history read failed (${name}).`, err instanceof Error ? err.message : err);
      }
    }
  };
  await Promise.all([run("solana", () => scanSol(userId, wallet, notifyAfter)), run("bitcoin", () => scanBtc(userId, wallet, notifyAfter)), run("sepolia", () => {
      const indexer = evmIndexer();
      return indexer ? scanIndexed(userId, wallet, notifyAfter, indexer) : scanUsdc(userId, wallet, notifyAfter);
    })]);
  return { unavailable };
}
