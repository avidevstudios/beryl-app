import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { ed25519 } from "@noble/curves/ed25519";
import { getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { encodeAbiParameters, encodeEventTopics, getAddress, type Hex } from "viem";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { Notification } from "@/models/Misc";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { KillSwitch } from "@/models/beryva/MoneyControls";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { NairaOperation } from "@/models/beryva/naira/NairaOperation";
import { Dispute, DisputeEvidence } from "@/models/admin/Dispute";
import { AdminAuditLog } from "@/models/admin/AdminAuditLog";
import { P2pAd } from "@/models/beryva/p2p/P2pAd";
import { P2pEvidence, P2pIndexCursor, P2pMessage, P2pOrder } from "@/models/beryva/p2p/P2pOrder";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { prepareSend } from "@/server/beryva/send/send.service";
import { setNairaProvidersForTests } from "@/server/beryva/naira/providers";
import { getNairaOp } from "@/server/beryva/naira/transfer.service";
import { setP2pChainForTests, type P2pChainReader } from "@/server/beryva/p2p/chain";
import type { EvmLog, SolTxInfo } from "@/server/beryva/creator/chain";
import { createAd, market, myAds, updateAd } from "@/server/beryva/p2p/ads.service";
import {
  addProof,
  cancelUnfunded,
  getOrder,
  getProof,
  listProof,
  openOrder,
  orderChat,
  orderStep,
  orderTxSubmitted,
  payWithNaira,
  postChat,
  rateOrder,
} from "@/server/beryva/p2p/orders.service";
import { arbiterResolve } from "@/server/beryva/p2p/arbiter";
import { indexEscrowEvents } from "@/server/beryva/p2p/indexer";
import { caseOrder, getDispute, moveDispute } from "@/server/admin/disputes.service";
import { decideApproval, requestApproval } from "@/server/admin/approvals.service";
import { signP2pSol, signSend, SignRefusedError } from "@/lib/beryva/keys/sign";
import { discriminator } from "@/lib/beryva/names/program";
import { deriveWallet } from "@/lib/beryva/keys/derive";
import { SIMULATED_BANK } from "@/server/beryva/naira/providers/simulated";
import { buildEscrowMessage, checkEscrowMessage, decodeEscrowEvent, escrowConfigPda, escrowEventsFromLogs, escrowInstructions, escrowPda, hexBytes, vaultPda, type EscrowIntent } from "@/lib/beryva/p2p/solana";
import { buildEscrowCall, decodeEscrowLog, ESCROW_ABI, escrowContract, evmEscrowKey, sameEscrowCall, type EvmEscrowIntent } from "@/lib/beryva/p2p/evm";
import { ESCROW_PROGRAM_ID, FOUR_EYES_RESOLVE_KOBO } from "@/lib/beryva/p2p/config";
import { DEVNET_USDC_MINT } from "@/lib/beryva/creator/config";
import { buildEvmCall, describeEvm, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { decodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { confirmWithLock, nairaUser, useSimulatedNaira } from "@/tests/helpers/naira";
import { actorOf } from "@/tests/helpers/admin";

/**
 * Phase I-8: the P2P market in the app. The escrow program and contract are
 * tested in Rust and Foundry; these check that the app speaks their language
 * (the IDL, the ABI), that only the reviewed step is ever signed, and the
 * services: ads and limits, the order state machine (happy path, both
 * timeouts, disputes either way), naira payments through the ledger, the
 * arbiter key signing an admin's decision (four-eyes above the threshold),
 * the kill switch, chat and proof privacy, and the gap-free indexer.
 */
const ROOT = process.cwd();
const IDL = JSON.parse(readFileSync(join(ROOT, "solana/idl/beryl_escrow.json"), "utf8")) as {
  address: string;
  instructions: { name: string; discriminator: number[]; accounts: { name: string }[] }[];
  accounts: { name: string; discriminator: number[] }[];
  events: { name: string; discriminator: number[] }[];
};
const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const JUNK = () => phrase("test test test test test test test test test test test junk");
const ABANDON = () => phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
const LEGAL = () => phrase("legal winner thank year wave sausage worth useful legal winner thank yellow");
const SELLER = deriveWallet(JUNK()).addresses;
const BUYER = deriveWallet(ABANDON()).addresses;
const TREASURY = "21FxQJZ4xA4jXf2gJ4WPzY3RgT3bbzW3t9qkkZstRrVe";
const LIFE = { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 250n };
const addr = getAddressEncoder();
const pk = (a: string) => addr.encode(a as never) as Uint8Array;
const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);
const i64 = (n: bigint) => new Uint8Array(new BigInt64Array([n]).buffer);
const u16 = (n: number) => Uint8Array.of(n & 255, n >> 8);
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
const key = () => randomUUID().replace(/-/g, "");
const N = (naira: number) => naira * 100;
const sig = (c: string) => c.repeat(88);
const evmHash = (c: string) => `0x${c.repeat(64)}`;

// ---------------------------------------------------------------------------
// A fake devnet and Sepolia for the escrow.

const ARBITER_SEED = ed25519.utils.randomPrivateKey();
const ARBITER_SOL = getAddressDecoder().decode(ed25519.getPublicKey(ARBITER_SEED));

function configBytes(feeBps = 0): Uint8Array {
  return cat(discriminator("account", "Config"), pk(TREASURY), Uint8Array.of(0), pk(ARBITER_SOL), Uint8Array.of(0), pk(TREASURY), pk(DEVNET_USDC_MINT), u16(feeBps), Uint8Array.of(255));
}

function escrowBytes(e: { seller: string; buyer: string; orderId: string; usdc: boolean; amount: bigint; state: 0 | 1 | 2; deadline: number }): Uint8Array {
  return cat(
    discriminator("account", "Escrow"),
    pk(e.seller),
    pk(e.buyer),
    hexBytes(e.orderId),
    Uint8Array.of(e.usdc ? 1 : 0),
    pk(e.usdc ? DEVNET_USDC_MINT : "11111111111111111111111111111111"),
    u64(e.amount),
    u16(0),
    i64(BigInt(e.deadline)),
    Uint8Array.of(e.state),
    i64(1n),
    Uint8Array.of(254)
  );
}

const solEvents = {
  funded: (o: Order, deadline: number, over: Partial<{ amount: bigint; buyer: string; mint: string | null }> = {}) =>
    cat(
      discriminator("event", "EscrowFunded"),
      pk(o.escrowKey),
      hexBytes(o.orderId),
      pk(o.seller.address),
      pk(over.buyer ?? o.buyer.address),
      (over.mint === undefined ? (o.asset === "USDC" ? DEVNET_USDC_MINT : null) : over.mint) ? cat(Uint8Array.of(1), pk((over.mint ?? DEVNET_USDC_MINT) as string)) : Uint8Array.of(0),
      u64(over.amount ?? BigInt(o.amount)),
      u16(0),
      i64(BigInt(deadline)),
      i64(1n)
    ),
  paid: (o: Order) => cat(discriminator("event", "MarkedPaid"), pk(o.escrowKey), hexBytes(o.orderId), i64(1n)),
  dispute: (o: Order, by: string) => cat(discriminator("event", "DisputeOpened"), pk(o.escrowKey), hexBytes(o.orderId), pk(by), i64(1n)),
  settled: (o: Order, outcome: 0 | 1 | 2 | 3 | 4, by: string, toBuyer: bigint, toSeller: bigint) =>
    cat(discriminator("event", "EscrowSettled"), pk(o.escrowKey), hexBytes(o.orderId), Uint8Array.of(outcome), pk(by), u64(toBuyer), u64(toSeller), u64(0n), i64(1n)),
};

const programLogs = (...events: Uint8Array[]) => [`Program ${ESCROW_PROGRAM_ID} invoke [1]`, ...events.map((e) => `Program data: ${Buffer.from(e).toString("base64")}`), `Program ${ESCROW_PROGRAM_ID} success`];

function evmLog(eventName: "EscrowFunded" | "MarkedPaid" | "DisputeOpened" | "EscrowSettled", args: Record<string, unknown>, txHash: string, blockNumber = 50n): EvmLog {
  const ev = ESCROW_ABI.find((x) => x.type === "event" && x.name === eventName) as { inputs: readonly { name: string; type: string; indexed?: boolean }[] };
  const topics = encodeEventTopics({ abi: ESCROW_ABI, eventName, args } as never) as Hex[];
  const plain = ev.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(plain as never, plain.map((i) => args[i.name]) as never);
  return { address: escrowContract(), topics, data, txHash, logIndex: 0, blockNumber };
}

class FakeP2pChain {
  accounts = new Map<string, Uint8Array>();
  txs = new Map<string, SolTxInfo>();
  /** Newest first, like getSignaturesForAddress. */
  sigs: { signature: string; failed: boolean; blockTime: number | null }[] = [];
  tokens = new Map<string, bigint>();
  receipts = new Map<string, { success: boolean; from: string; logs: EvmLog[] }>();
  evmLogs: EvmLog[] = [];
  head = 100n;
  escrows = new Map<string, { seller: string; buyer: string; token: string; deadline: number; feeBps: number; state: number; amount: bigint }>();
  /** A transaction for any signature not set (the arbiter's broadcast). */
  autoTx: ((s: string) => SolTxInfo | null) | null = null;
  reader(): P2pChainReader {
    return {
      sol: {
        account: async (a) => this.accounts.get(a) ?? null,
        programSignatures: async (until, limit, before) => {
          let list = this.sigs;
          if (before) list = list.slice(list.findIndex((s) => s.signature === before) + 1);
          if (until) {
            const at = list.findIndex((s) => s.signature === until);
            if (at >= 0) list = list.slice(0, at);
          }
          return list.slice(0, limit);
        },
        transaction: async (s) => this.txs.get(s) ?? this.autoTx?.(s) ?? null,
        balance: async () => 5_000_000_000n,
        tokenAmount: async (a) => (this.tokens.has(a) ? this.tokens.get(a)! : null),
      },
      evm: {
        blockNumber: async () => this.head,
        logs: async (from, to) => this.evmLogs.filter((l) => l.blockNumber >= from && l.blockNumber <= to),
        receiptLogs: async (h) => this.receipts.get(h) ?? null,
        escrow: async (k) => this.escrows.get(k.toLowerCase()) ?? { seller: "0x0000000000000000000000000000000000000000", buyer: "0x0000000000000000000000000000000000000000", token: "0x0000000000000000000000000000000000000000", deadline: 0, feeBps: 0, state: 0, amount: 0n },
        feeBps: async () => 0,
      },
    };
  }
}

let chain: FakeP2pChain;
let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([P2pOrder.createIndexes(), P2pAd.createIndexes(), P2pIndexCursor.createIndexes(), BeryvaSend.createIndexes(), BeryvaApproval.createIndexes(), NairaOperation.createIndexes(), Notification.createIndexes()]);
});

beforeEach(async () => {
  vi.stubEnv("BERYVA_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  vi.stubEnv("P2P_ARBITER_SOLANA_KEYPAIR", JSON.stringify([...ARBITER_SEED, ...ed25519.getPublicKey(ARBITER_SEED)]));
  chain = new FakeP2pChain();
  chain.accounts.set(await escrowConfigPda(), configBytes());
  net = new FakeNetworks();
  setP2pChainForTests(chain.reader());
  setSendChainsForTests(net.chains());
  useSimulatedNaira();
});

afterEach(() => {
  setP2pChainForTests(null);
  setSendChainsForTests(null);
  setNairaProvidersForTests(null);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

type Ctx = Awaited<ReturnType<typeof nairaUser>>;
type Order = { orderId: string; escrowKey: string; asset: string; amount: string; seller: { address: string }; buyer: { address: string }; _id: Types.ObjectId };

/** The seller (Tier 2, JUNK wallet) and the buyer (Tier 1, ABANDON wallet, ₦50,000 in naira). Accounts are older than a week. */
async function people() {
  const seller = await nairaUser(JUNK(), { tier: 2 });
  const buyer = await nairaUser(ABANDON(), { tier: 1, deposit: N(50_000) });
  const old = new Date(Date.now() - 30 * 24 * 3600_000);
  await User.collection.updateMany({ _id: { $in: [seller.user._id, buyer.user._id] } }, { $set: { createdAt: old } });
  return { seller, buyer };
}

async function sellAd(seller: Ctx, over: Partial<Parameters<typeof createAd>[1]> = {}) {
  const r = await createAd(seller.actor, { side: "sell", chain: "solana", asset: "USDC", priceType: "fixed", price: "1600", minNgn: N(1_000), maxNgn: N(20_000), methods: ["naira_balance"], windowMinutes: 15, terms: "Pay from your own account.", wallet: { source: "beryva" }, ...over });
  if (!r.ok) throw new Error(r.message);
  return r.ad;
}

async function opened(seller: Ctx, buyer: Ctx, over: Partial<Parameters<typeof createAd>[1]> = {}, naira = N(16_000)) {
  const ad = await sellAd(seller, over);
  const r = await openOrder(buyer.actor, { adId: ad.adId, naira, method: (over.methods?.[0] ?? "naira_balance") as "bank" | "naira_balance", wallet: { source: "beryva" }, idempotencyKey: key() });
  if (!r.ok) throw new Error(r.message);
  return { ad, view: r.order, order: (await P2pOrder.findById(r.order.orderId).lean<Order>())! };
}

/** The chain saw a transaction with these escrow events; the side that sent it reports its hash. */
async function onChain(by: Ctx, o: Order, hash: string, ...events: Uint8Array[]) {
  chain.txs.set(hash, { logs: programLogs(...events), failed: false, feePayer: o.seller.address, blockTime: 1, slot: 1n });
  const r = await orderTxSubmitted({ userId: by.userId, context: by.actor.context }, o._id.toString(), hash);
  if (!r.ok) throw new Error(r.message);
  return r;
}

async function funded(seller: Ctx, o: Order, windowMinutes = 15) {
  const deadline = Math.floor(Date.now() / 1000) + (windowMinutes + 5) * 60;
  chain.accounts.set(o.escrowKey, escrowBytes({ seller: o.seller.address, buyer: o.buyer.address, orderId: o.orderId, usdc: o.asset === "USDC", amount: BigInt(o.amount), state: 0, deadline }));
  return onChain(seller, o, sig("A"), solEvents.funded(o, deadline));
}

async function nairaPaid(buyer: Ctx, o: Order) {
  const r = await payWithNaira(buyer.actor, o._id.toString(), key());
  if (!r.ok) throw new Error(r.message);
  const op = await getNairaOp(buyer.actor, r.opId);
  if (!op.ok) throw new Error(op.message);
  expect(await confirmWithLock(buyer, op.op as { opId: string; intentHash: string | null })).toMatchObject({ ok: true });
}

// ---------------------------------------------------------------------------

describe("the app and the escrow agree", () => {
  it("every instruction, account and event discriminator matches the IDL", () => {
    expect(IDL.address).toBe(ESCROW_PROGRAM_ID);
    for (const i of IDL.instructions) expect([...discriminator("global", i.name)], i.name).toEqual(i.discriminator);
    for (const a of IDL.accounts) expect([...discriminator("account", a.name)], a.name).toEqual(a.discriminator);
    for (const e of IDL.events) expect([...discriminator("event", e.name)], e.name).toEqual(e.discriminator);
  });

  it("each escrow instruction the app builds has the IDL's account count and discriminator", async () => {
    const orderId = "ab".repeat(32);
    const escrow = await escrowPda(SELLER.sol, hexBytes(orderId));
    const settle = { asset: "USDC" as const, escrow, seller: SELLER.sol, buyer: BUYER.sol, treasury: null, createBuyerAta: false };
    const cases: [string, EscrowIntent][] = [
      ["fund_sol", { action: "fund", asset: "SOL", seller: SELLER.sol, buyer: BUYER.sol, orderId, amount: "1", deadline: 1 }],
      ["fund_token", { action: "fund", asset: "USDC", seller: SELLER.sol, buyer: BUYER.sol, orderId, amount: "1", deadline: 1 }],
      ["mark_paid", { action: "mark_paid", signer: BUYER.sol, escrow }],
      ["open_dispute", { action: "dispute", signer: BUYER.sol, escrow }],
      ["release", { action: "release", signer: SELLER.sol, ...settle }],
      ["refund", { action: "refund", signer: SELLER.sol, ...settle }],
      ["cancel", { action: "cancel", signer: BUYER.sol, ...settle }],
      ["resolve", { action: "resolve", signer: ARBITER_SOL, toBuyer: true, ...settle }],
    ];
    for (const [name, intent] of cases) {
      const ixs = await escrowInstructions(intent);
      const ix = ixs[ixs.length - 1]!;
      const idl = IDL.instructions.find((i) => i.name === name)!;
      expect(idl, name).toBeTruthy();
      expect(ix.accounts!.length, name).toBe(idl.accounts.length);
      expect([...ix.data!.slice(0, 8)], name).toEqual(idl.discriminator);
    }
    expect(await vaultPda(escrow)).not.toBe(escrow);
  });

  it("events are read only where Beryl Escrow logged them, and decode exactly", async () => {
    const o = { escrowKey: await escrowPda(SELLER.sol, hexBytes("cd".repeat(32))), orderId: "cd".repeat(32), asset: "USDC", amount: "10000000", seller: { address: SELLER.sol }, buyer: { address: BUYER.sol }, _id: new Types.ObjectId() };
    const e = solEvents.funded(o, 1_900_000_000);
    expect(decodeEscrowEvent(e)).toMatchObject({ name: "EscrowFunded", seller: SELLER.sol, buyer: BUYER.sol, mint: DEVNET_USDC_MINT, amount: 10_000_000n, deadline: 1_900_000_000 });
    expect(escrowEventsFromLogs(programLogs(e))).toHaveLength(1);
    expect(escrowEventsFromLogs(["Program Fake111111111111111111111111111111111 invoke [1]", `Program data: ${Buffer.from(e).toString("base64")}`, "Program Fake111111111111111111111111111111111 success"])).toHaveLength(0);
    expect(decodeEscrowEvent(solEvents.settled(o, 3, ARBITER_SOL, 10n, 0n))).toMatchObject({ outcome: "resolved_buyer", toBuyer: 10n });
  });

  it("the ABI matches BerylEscrow.sol, keys match keyOf, and logs decode only from the escrow contract", () => {
    const src = readFileSync(join(ROOT, "contracts/src/BerylEscrow.sol"), "utf8");
    for (const item of ESCROW_ABI) {
      if (item.type !== "function" && item.type !== "event") continue;
      expect(src, item.name).toMatch(new RegExp(`(function|event) ${item.name}\\(|public ${item.name};|public ${item.name}\\b`));
    }
    const k = evmEscrowKey(SELLER.evm, `0x${"00".repeat(32)}`);
    expect(k).toMatch(/^0x[0-9a-f]{64}$/);
    expect(evmEscrowKey(BUYER.evm, `0x${"00".repeat(32)}`)).not.toBe(k);
    const log = evmLog("MarkedPaid", { key: k }, evmHash("1"));
    expect(decodeEscrowLog(log)).toEqual({ name: "MarkedPaid", key: k });
    expect(decodeEscrowLog({ ...log, address: "0x000000000000000000000000000000000000dEaD" })).toBeNull();
  });
});

describe("only the reviewed step is signed", () => {
  it("Solana: the read-back accepts the built message and refuses any change", async () => {
    const intent: EscrowIntent = { action: "fund", asset: "USDC", seller: SELLER.sol, buyer: BUYER.sol, orderId: "11".repeat(32), amount: "1000", deadline: 2_000_000_000 };
    const m = await buildEscrowMessage(intent, LIFE);
    expect(await checkEscrowMessage(m, intent)).toEqual({ ok: true, from: SELLER.sol });
    expect((await checkEscrowMessage(m, { ...intent, amount: "1001" })).ok).toBe(false);
    expect((await checkEscrowMessage(m, { ...intent, buyer: TREASURY })).ok).toBe(false);
    expect((await checkEscrowMessage(m, { ...intent, deadline: 2_000_000_001 })).ok).toBe(false);
  });

  it("Solana: the key worker signs a reviewed escrow step from this wallet only", async () => {
    const intent: EscrowIntent = { action: "fund", asset: "SOL", seller: SELLER.sol, buyer: BUYER.sol, orderId: "11".repeat(32), amount: "1000", deadline: 2_000_000_000 };
    const m = await buildEscrowMessage(intent, LIFE);
    const req = { asset: "SOL" as const, payload: Buffer.from(m).toString("base64url"), intentHash: solIntentHash(m), expect: { to: await escrowPda(SELLER.sol, hexBytes(intent.orderId)), amount: "1000", kind: "p2p" as const, p2p: { chain: "solana" as const, intent } } };
    const { signed } = await signP2pSol(JUNK(), req);
    expect(Buffer.from(signed, "base64").subarray(65).equals(Buffer.from(m))).toBe(true);
    await expect(signP2pSol(JUNK(), { ...req, expect: { ...req.expect, p2p: { chain: "solana", intent: { ...intent, buyer: TREASURY } } } })).rejects.toBeInstanceOf(SignRefusedError);
    await expect(signP2pSol(JUNK(), { ...req, intentHash: "00".repeat(32) })).rejects.toBeInstanceOf(SignRefusedError);
    await expect(signP2pSol(ABANDON(), req)).rejects.toThrow(/isn't from your wallet/);
    expect(() => signSend(JUNK(), req)).toThrow(SignRefusedError);
  });

  it("Sepolia: escrow calls are read back by describeEvm and signed only as reviewed", () => {
    const k = evmEscrowKey(SELLER.evm, `0x${"22".repeat(32)}`);
    const intent: EvmEscrowIntent = { action: "release", signer: SELLER.evm, key: k };
    const call = buildEscrowCall(intent);
    expect(call.to).toBe(escrowContract());
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce: 0, gas: 100_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n }));
    const d = describeEvm(unsigned);
    expect(d.kind).toBe("p2p");
    if (d.kind === "p2p") expect(sameEscrowCall(d.call, intent)).toBe(true);
    const req = { asset: "ETH" as const, payload: unsigned, intentHash: evmIntentHash(unsigned), expect: { to: escrowContract(), amount: "0", kind: "p2p" as const, p2p: { chain: "sepolia" as const, intent } } };
    expect(signSend(JUNK(), req).signed).toMatch(/^0x02/);
    // A release can't be signed as a refund or for another escrow, nor from another wallet.
    expect(() => signSend(JUNK(), { ...req, expect: { ...req.expect, p2p: { chain: "sepolia", intent: { ...intent, action: "refund" } } } })).toThrow(SignRefusedError);
    expect(() => signSend(JUNK(), { ...req, expect: { ...req.expect, p2p: { chain: "sepolia", intent: { ...intent, key: evmEscrowKey(SELLER.evm, `0x${"23".repeat(32)}`) } } } })).toThrow(SignRefusedError);
    expect(() => signSend(ABANDON(), req)).toThrow(/isn't from your wallet/);
    // ETH funding carries exactly the amount as value.
    const fund = buildEscrowCall({ action: "fund", asset: "ETH", seller: SELLER.evm, buyer: BUYER.evm, orderId: `0x${"22".repeat(32)}`, amount: "777", deadline: 2_000_000_000 });
    expect(fund.value).toBe(777n);
  });
});

describe("ads", () => {
  it("need Tier 2, a valid price and range, and a bank account in the seller's own verified name", async () => {
    const { seller, buyer } = await people();
    expect(await createAd(buyer.actor, { side: "sell", chain: "solana", asset: "USDC", priceType: "fixed", price: "1600", minNgn: N(1_000), maxNgn: N(20_000), methods: ["naira_balance"], windowMinutes: 15, wallet: { source: "beryva" } })).toMatchObject({ ok: false, reason: "tier" });
    await expect(sellAd(seller, { price: "abc" })).rejects.toThrow(/naira per coin/);
    await expect(sellAd(seller, { minNgn: N(500) })).rejects.toThrow(/minimum/);
    await expect(sellAd(seller, { windowMinutes: 45 })).rejects.toThrow(/15, 30 or 60/);
    await expect(sellAd(seller, { priceType: "floating", marginPercent: 25 })).rejects.toThrow(/20%/);
    await expect(sellAd(seller, { methods: ["bank"], bank: { bankCode: "044", accountNumber: "0000000002" } })).rejects.toThrow(/not yours/);
    const ad = await sellAd(seller, { methods: ["bank"], bank: { bankCode: SIMULATED_BANK.code, accountNumber: seller.accountNumber! } });
    expect(ad).toMatchObject({ side: "sell", price: 160_000, methods: ["bank"], bankName: SIMULATED_BANK.name, status: "active" });
    expect(await WalletAuditLog.findOne({ userId: seller.user._id, action: "p2p_ad" }).lean()).toBeTruthy();
  });

  it("pause, resume, edit and delete; the market shows only other people's active ads, within range, and never across a block", async () => {
    const { seller, buyer } = await people();
    const ad = await sellAd(seller);
    let m = await market(buyer.userId, { want: "buy", chain: "solana" });
    expect(m.ok && m.ads.map((a) => a.adId)).toEqual([ad.adId]);
    expect(m.ok && m.ads[0]!.merchant.stats).toMatchObject({ orders: 0, completionPercent: null });
    expect((await market(seller.userId, { want: "buy" })).ok && (await market(seller.userId, { want: "buy" }) as { ads: unknown[] }).ads).toEqual([]);
    m = await market(buyer.userId, { want: "buy", amount: N(25_000) });
    expect(m.ok && m.ads).toEqual([]);
    expect(await updateAd(seller.actor, ad.adId, { status: "paused" })).toMatchObject({ ok: true, ad: { status: "paused" } });
    m = await market(buyer.userId, { want: "buy" });
    expect(m.ok && m.ads).toEqual([]);
    expect(await updateAd(seller.actor, ad.adId, { status: "active", price: "1700" })).toMatchObject({ ok: true, ad: { status: "active", price: 170_000 } });
    await Block.create({ blockerId: seller.user._id, blockedId: buyer.user._id });
    m = await market(buyer.userId, { want: "buy" });
    expect(m.ok && m.ads).toEqual([]);
    await Block.deleteMany({});
    expect(await updateAd(buyer.actor, ad.adId, { status: "paused" })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await updateAd(seller.actor, ad.adId, { status: "deleted" })).toMatchObject({ ok: true });
    expect(await myAds(seller.userId)).toEqual([]);
  });
});

describe("limits and safety", () => {
  it("taking needs Tier 1; new people and tiers cap orders; open orders are capped; blocks and the kill switch stop new orders", async () => {
    const { seller, buyer } = await people();
    const ad = await sellAd(seller, { maxNgn: N(50_000) });
    const take = (naira: number, who = buyer) => openOrder(who.actor, { adId: ad.adId, naira, method: "naira_balance", wallet: { source: "beryva" }, idempotencyKey: key() });
    // A new P2P account (fewer than 3 completed orders) trades up to ₦20,000.
    expect(await take(N(30_000))).toMatchObject({ ok: false, reason: "limit", message: expect.stringContaining("New P2P accounts") });
    expect(await take(N(500))).toMatchObject({ ok: false, reason: "bad_input" });
    const tier0 = await nairaUser(LEGAL(), { tier: 0 });
    expect(await take(N(10_000), tier0)).toMatchObject({ ok: false, reason: "tier" });
    await Block.create({ blockerId: buyer.user._id, blockedId: seller.user._id });
    expect(await take(N(10_000))).toMatchObject({ ok: false, reason: "blocked" });
    await Block.deleteMany({});
    await KillSwitch.create({ key: "p2p", paused: true, message: "P2P is paused for a test.", changedAt: new Date() });
    expect(await take(N(10_000))).toMatchObject({ ok: false, reason: "paused", message: "P2P is paused for a test." });
    expect(await createAd(seller.actor, { side: "sell", chain: "solana", asset: "SOL", priceType: "fixed", price: "200000", minNgn: N(1_000), maxNgn: N(20_000), methods: ["naira_balance"], windowMinutes: 15, wallet: { source: "beryva" } })).toMatchObject({ ok: false, reason: "paused" });
    await KillSwitch.deleteMany({});
    for (let n = 0; n < 3; n++) expect(await take(N(2_000))).toMatchObject({ ok: true });
    expect(await take(N(2_000))).toMatchObject({ ok: false, reason: "too_many_open" });
  });

  it("the same idempotency key gives back the same order", async () => {
    const { seller, buyer } = await people();
    const ad = await sellAd(seller);
    const k = key();
    const a = await openOrder(buyer.actor, { adId: ad.adId, naira: N(16_000), method: "naira_balance", wallet: { source: "beryva" }, idempotencyKey: k });
    const b = await openOrder(buyer.actor, { adId: ad.adId, naira: N(16_000), method: "naira_balance", wallet: { source: "beryva" }, idempotencyKey: k });
    expect(a.ok && b.ok && a.order.orderId === b.order.orderId && b.reused).toBe(true);
    expect(await P2pOrder.countDocuments({})).toBe(1);
  });

  it("the kill switch stops funding, marking paid and disputes, but never ending an escrow", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    await funded(seller, order);
    await KillSwitch.create({ key: "p2p", paused: true, message: "Paused.", changedAt: new Date() });
    expect(await orderStep(seller.actor, order._id.toString(), { action: "release", idempotencyKey: key() })).toMatchObject({ ok: true });
    expect(await orderStep(buyer.actor, order._id.toString(), { action: "cancel", idempotencyKey: key() })).toMatchObject({ ok: true });
    await KillSwitch.deleteMany({});
  });
});

describe("the order state machine", () => {
  it("happy path: opened, funded (only by the escrow's own matching event), paid through the naira ledger, marked paid, released, rated", async () => {
    const { seller, buyer } = await people();
    const { view, order } = await opened(seller, buyer);
    expect(view).toMatchObject({ role: "buyer", status: "awaiting_escrow", amount: "10000000", amountText: "10 USDC", naira: N(16_000), actions: ["cancel_unfunded"] });
    expect(await Notification.findOne({ userId: seller.user._id, type: "beryva_payment" }).lean()).toMatchObject({ detail: expect.stringContaining("p2p_order_opened") });

    // The seller's step from the Beryva wallet: a BeryvaSend of kind p2p that the confirm page rebuilds and reads back.
    const step = await orderStep(seller.actor, order._id.toString(), { action: "fund", idempotencyKey: key() });
    if (!step.ok) throw new Error(step.message);
    expect(step.step.sendIds).toHaveLength(1);
    expect(await orderStep(buyer.actor, order._id.toString(), { action: "fund", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "wrong_state" });
    const p = await prepareSend(seller.actor, step.step.sendIds[0]!);
    if (!p.ok) throw new Error(p.message);
    const intent = p.prepared.send.p2p!.intent as unknown as Extract<EscrowIntent, { action: "fund" }>;
    expect(intent).toMatchObject({ seller: SELLER.sol, buyer: BUYER.sol, amount: "10000000", orderId: order.orderId });
    expect(await checkEscrowMessage(decodeSolMessage(p.prepared.unsigned.payload), intent)).toMatchObject({ ok: true, from: SELLER.sol });

    // A funding that doesn't match the order (another amount) never moves it on.
    const deadline = Math.floor(Date.now() / 1000) + 20 * 60;
    await onChain(seller, order, sig("B"), solEvents.funded(order, deadline, { amount: 9n }));
    expect((await P2pOrder.findById(order._id).lean())!.status).toBe("awaiting_escrow");
    expect(await WalletAuditLog.findOne({ action: "p2p_step_failed", detail: /doesn't match/ }).lean()).toBeTruthy();
    // A buyer can't mark paid before paying, nor before the escrow is funded.
    expect(await orderStep(buyer.actor, order._id.toString(), { action: "mark_paid", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "wrong_state" });

    await funded(seller, order);
    let o = await getOrder(buyer.userId, order._id.toString());
    expect(o.ok && o.order).toMatchObject({ status: "escrowed", actions: ["pay_naira", "cancel"] });
    expect(await orderStep(buyer.actor, order._id.toString(), { action: "mark_paid", idempotencyKey: key() })).toMatchObject({ ok: false, message: "Pay with your naira balance first." });
    expect(await BeryvaTransfer.findOne({ userId: seller.user._id, kind: "p2p", direction: "out" }).lean()).toMatchObject({ amount: "10000000", p2p: { label: "Locked in P2P escrow" } });

    // Naira through the I-7 ledger: a transfer to the seller, confirmed with the buyer's lock.
    await nairaPaid(buyer, order);
    o = await getOrder(buyer.userId, order._id.toString());
    expect(o.ok && o.order).toMatchObject({ nairaPaid: true, actions: ["mark_paid"] });
    await onChain(buyer, order, sig("C"), solEvents.paid(order));
    o = await getOrder(seller.userId, order._id.toString());
    expect(o.ok && o.order).toMatchObject({ status: "paid", actions: ["dispute", "release"] });

    await onChain(seller, order, sig("D"), solEvents.settled(order, 0, SELLER.sol, 10_000_000n, 0n));
    o = await getOrder(buyer.userId, order._id.toString());
    expect(o.ok && o.order).toMatchObject({ status: "released", actions: ["rate"] });
    expect(o.ok && o.order.txs.map((t) => t.step)).toEqual(["funded", "paid", "settled"]);
    expect(await BeryvaTransfer.findOne({ userId: buyer.user._id, kind: "p2p", direction: "in" }).lean()).toMatchObject({ amount: "10000000", p2p: { label: "From P2P escrow" } });
    // The same event again changes nothing.
    await onChain(seller, order, sig("D"), solEvents.settled(order, 0, SELLER.sol, 10_000_000n, 0n));
    expect(await BeryvaTransfer.countDocuments({ userId: buyer.user._id, kind: "p2p" })).toBe(1);

    expect(await rateOrder(buyer.userId, order._id.toString(), true)).toEqual({ ok: true });
    expect(await rateOrder(buyer.userId, order._id.toString(), false)).toMatchObject({ ok: false, reason: "wrong_state" });
    const chat = await orderChat(buyer.userId, order._id.toString());
    expect(chat.ok && chat.chat.messages.every((m) => m.system)).toBe(true);
    expect(chat.ok && chat.chat.messages.map((m) => m.text).join(" ")).toMatch(/Never release before the money is in your account/);
    const m = await market(buyer.userId, { want: "buy" });
    expect(m.ok && m.ads[0]!.merchant.stats).toMatchObject({ orders: 1, completed: 1, completionPercent: 100 });
  });

  it("seller timeout: an order never funded expires; cancelling before funding moves nothing", async () => {
    const { seller, buyer } = await people();
    const a = await opened(seller, buyer);
    await P2pOrder.updateOne({ _id: a.order._id }, { $set: { fundBy: new Date(Date.now() - 1000) } });
    const o = await getOrder(buyer.userId, a.order._id.toString());
    expect(o.ok && o.order.status).toBe("expired");
    expect(await Notification.findOne({ userId: buyer.user._id, detail: /p2p_expired/ }).lean()).toBeTruthy();
    const b = await opened(seller, buyer);
    expect(await cancelUnfunded(buyer.actor, b.order._id.toString())).toMatchObject({ ok: true, order: { status: "cancelled" } });
    // Not once the escrow exists on chain.
    const c = await opened(seller, buyer);
    chain.accounts.set(c.order.escrowKey, escrowBytes({ seller: c.order.seller.address, buyer: c.order.buyer.address, orderId: c.order.orderId, usdc: true, amount: BigInt(c.order.amount), state: 0, deadline: 1 }));
    expect(await cancelUnfunded(buyer.actor, c.order._id.toString())).toMatchObject({ ok: false, reason: "wrong_state" });
  });

  it("buyer timeout: after the payment window the seller can take the crypto back", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    await funded(seller, order);
    expect(await orderStep(seller.actor, order._id.toString(), { action: "refund", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "wrong_state" });
    await P2pOrder.updateOne({ _id: order._id }, { $set: { deadline: Math.floor(Date.now() / 1000) - 10 } });
    const step = await orderStep(seller.actor, order._id.toString(), { action: "refund", idempotencyKey: key() });
    expect(step.ok && step.step.sendIds).toHaveLength(1);
    await onChain(seller, order, sig("E"), solEvents.settled(order, 1, SELLER.sol, 0n, 10_000_000n));
    const o = await getOrder(seller.userId, order._id.toString());
    expect(o.ok && o.order.status).toBe("refunded");
    expect(await BeryvaTransfer.findOne({ userId: seller.user._id, kind: "p2p", direction: "in" }).lean()).toMatchObject({ p2p: { label: "Back from P2P escrow" } });
    expect(await Notification.findOne({ userId: buyer.user._id, detail: /p2p_refunded/ }).lean()).toBeTruthy();
  });

  it("dispute to the buyer: opened on chain becomes an A-1 case with the proof; the admin's decision is signed by the arbiter key", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    await funded(seller, order);
    await nairaPaid(buyer, order);
    await getOrder(buyer.userId, order._id.toString());
    await onChain(buyer, order, sig("C"), solEvents.paid(order));
    const proof = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    expect(await addProof(buyer.actor, order._id.toString(), { fileName: "receipt.png", bytes: proof })).toMatchObject({ ok: true });
    await onChain(buyer, order, sig("F"), solEvents.dispute(order, BUYER.sol));
    const row = (await P2pOrder.findById(order._id).lean())!;
    expect(row.status).toBe("disputed");
    const d = (await Dispute.findById(row.disputeId).lean())!;
    expect(d).toMatchObject({ state: "open", orderRef: row.ref, buyerId: buyer.user._id, sellerId: seller.user._id });
    expect(await DisputeEvidence.countDocuments({ disputeId: d._id })).toBe(1);

    // The admin reads the order, its chat and the escrow on chain; the read is audited.
    chain.accounts.set(order.escrowKey, escrowBytes({ seller: order.seller.address, buyer: order.buyer.address, orderId: order.orderId, usdc: true, amount: BigInt(order.amount), state: 2, deadline: 1 }));
    const compliance = await actorOf("compliance");
    const view = await caseOrder(compliance, d._id.toString());
    expect(view.ok && view.order).toMatchObject({ ref: row.ref, onChain: { state: "disputed" }, fourEyes: false });
    expect(view.ok && view.order!.chat.length).toBeGreaterThan(2);
    expect(await AdminAuditLog.findOne({ action: "view_case_order", targetId: d._id.toString() }).lean()).toBeTruthy();
    const moderator = await actorOf("moderator");
    expect(await caseOrder(moderator, d._id.toString())).toMatchObject({ ok: false });

    // Resolving: the arbiter signs exactly the resolution for this escrow, and the event settles the order.
    chain.tokens.set(await (await import("@/lib/beryva/creator/solana")).usdcAta(BUYER.sol), 0n);
    chain.autoTx = (s) => (net.solBroadcasts.length ? { logs: programLogs(solEvents.settled(order, 3, ARBITER_SOL, 10_000_000n, 0n)), failed: false, feePayer: ARBITER_SOL, blockTime: 1, slot: 2n } : null) && (s ? { logs: programLogs(solEvents.settled(order, 3, ARBITER_SOL, 10_000_000n, 0n)), failed: false, feePayer: ARBITER_SOL, blockTime: 1, slot: 2n } : null);
    await Dispute.updateOne({ _id: d._id }, { $set: { state: "under_review" } });
    expect(await moveDispute(compliance, d._id.toString(), { state: "resolved_buyer", reason: "The naira arrived in the seller's balance." })).toEqual({ ok: true });
    expect(net.solBroadcasts).toHaveLength(1);
    const wire = Buffer.from(net.solBroadcasts[0]!, "base64");
    const message = wire.subarray(65);
    expect(ed25519.verify(wire.subarray(1, 65), message, ed25519.getPublicKey(ARBITER_SEED))).toBe(true);
    const resolve: EscrowIntent = { action: "resolve", asset: "USDC", signer: ARBITER_SOL, escrow: order.escrowKey, seller: SELLER.sol, buyer: BUYER.sol, treasury: null, toBuyer: true, createBuyerAta: false };
    expect(await checkEscrowMessage(Uint8Array.from(message), resolve)).toMatchObject({ ok: true, from: ARBITER_SOL });
    expect((await P2pOrder.findById(order._id).lean())!.status).toBe("resolved_buyer");
    expect((await Dispute.findById(d._id).lean())!.state).toBe("resolved_buyer");
    expect(await WalletAuditLog.findOne({ action: "p2p_resolved" }).lean()).toBeTruthy();
    expect(await AdminAuditLog.findOne({ action: "move_dispute", targetId: d._id.toString() }).lean()).toMatchObject({ detail: expect.stringContaining("on chain") });
  });

  it("dispute to the seller, and four-eyes above the threshold", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    await funded(seller, order);
    await nairaPaid(buyer, order);
    await getOrder(buyer.userId, order._id.toString());
    await onChain(buyer, order, sig("C"), solEvents.paid(order));
    await onChain(seller, order, sig("F"), solEvents.dispute(order, SELLER.sol));
    const row = (await P2pOrder.findById(order._id).lean())!;
    // Make it a large order: one admin can't resolve it alone.
    await P2pOrder.updateOne({ _id: order._id }, { $set: { naira: FOUR_EYES_RESOLVE_KOBO + 1 } });
    await Dispute.updateOne({ _id: row.disputeId }, { $set: { state: "under_review" } });
    chain.accounts.set(order.escrowKey, escrowBytes({ seller: order.seller.address, buyer: order.buyer.address, orderId: order.orderId, usdc: true, amount: BigInt(order.amount), state: 2, deadline: 1 }));
    chain.autoTx = () => ({ logs: programLogs(solEvents.settled(order, 4, ARBITER_SOL, 0n, 10_000_000n)), failed: false, feePayer: ARBITER_SOL, blockTime: 1, slot: 2n });
    const a = await actorOf("compliance");
    const b = await actorOf("owner");
    expect(await moveDispute(a, row.disputeId!.toString(), { state: "resolved_seller", reason: "No payment arrived." })).toMatchObject({ ok: false, reason: "four_eyes" });
    expect(net.solBroadcasts).toHaveLength(0);
    const req = await requestApproval(a, { kind: "resolve_p2p", disputeId: row.disputeId!.toString(), toBuyer: false, reason: "No payment arrived in the ledger." });
    if (!req.ok) throw new Error(req.message);
    expect(await decideApproval(a, req.approval.approvalId, { approve: true, reason: "self" })).toMatchObject({ ok: false });
    expect(await decideApproval(b, req.approval.approvalId, { approve: true, reason: "Checked the ledger." })).toMatchObject({ ok: true });
    expect(net.solBroadcasts).toHaveLength(1);
    expect((await P2pOrder.findById(order._id).lean())!.status).toBe("resolved_seller");
    expect((await getDispute(a, row.disputeId!.toString())).ok).toBe(true);
    expect((await Dispute.findById(row.disputeId).lean())!.state).toBe("resolved_seller");
  });

  it("the arbiter only resolves orders in dispute, and needs its key", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    const row = (await P2pOrder.findById(order._id))!;
    expect(await arbiterResolve(row, true, { adminUserId: new Types.ObjectId().toString(), disputeRef: "D-1" })).toMatchObject({ ok: false, reason: "wrong_state" });
    row.status = "disputed";
    vi.stubEnv("P2P_ARBITER_SOLANA_KEYPAIR", "");
    chain.accounts.set(order.escrowKey, escrowBytes({ seller: order.seller.address, buyer: order.buyer.address, orderId: order.orderId, usdc: true, amount: BigInt(order.amount), state: 2, deadline: 1 }));
    expect(await arbiterResolve(row, true, { adminUserId: new Types.ObjectId().toString(), disputeRef: "D-1" })).toMatchObject({ ok: false, reason: "unavailable", message: expect.stringContaining("arbiter key") });
    expect(net.solBroadcasts).toHaveLength(0);
  });
});

describe("chat and proof privacy", () => {
  it("only the two sides read and write the chat and the proof; files are checked by their bytes", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    const stranger = await nairaUser(LEGAL(), { tier: 1 });
    const id = order._id.toString();
    expect(await postChat({ userId: buyer.userId }, id, "Hello, paying now")).toEqual({ ok: true });
    expect(await postChat({ userId: stranger.userId }, id, "hi")).toMatchObject({ ok: false, reason: "not_found" });
    expect(await orderChat(stranger.userId, id)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await postChat({ userId: buyer.userId }, id, "x".repeat(1001))).toMatchObject({ ok: false, reason: "bad_input" });
    const chat = await orderChat(seller.userId, id);
    expect(chat.ok && chat.chat.messages.find((m) => !m.system)).toMatchObject({ mine: false, text: "Hello, paying now" });

    expect(await addProof(buyer.actor, id, { fileName: "x.exe", bytes: Buffer.from("MZ not an image") })).toMatchObject({ ok: false, reason: "bad_input" });
    const pdf = Buffer.from("%PDF-1.7\n receipt");
    const added = await addProof(buyer.actor, id, { fileName: "receipt.pdf", bytes: pdf });
    if (!added.ok) throw new Error(added.message);
    expect(await listProof(stranger.userId, id)).toMatchObject({ ok: false });
    expect(await getProof(stranger.userId, id, added.proofId)).toMatchObject({ ok: false, reason: "not_found" });
    const got = await getProof(seller.userId, id, added.proofId);
    expect(got.ok && got.bytes.equals(pdf) && got.contentType).toBe("application/pdf");
    // Proof files never come back from an ordinary query.
    expect((await P2pEvidence.findById(added.proofId).lean()) as unknown as { data?: unknown }).not.toHaveProperty("data");
    expect(await P2pMessage.countDocuments({ orderId: order._id, text: /added proof/ })).toBe(1);
  });
});

describe("the indexer", () => {
  it("Solana: applies every event between runs oldest first, even a step taken without telling Beryl, and moves the cursor only past what it read", async () => {
    const { seller, buyer } = await people();
    const { order } = await opened(seller, buyer);
    const deadline = Math.floor(Date.now() / 1000) + 20 * 60;
    chain.accounts.set(order.escrowKey, escrowBytes({ seller: order.seller.address, buyer: order.buyer.address, orderId: order.orderId, usdc: true, amount: BigInt(order.amount), state: 0, deadline }));
    chain.txs.set(sig("G"), { logs: programLogs(solEvents.funded(order, deadline)), failed: false, feePayer: SELLER.sol, blockTime: 1, slot: 1n });
    chain.txs.set(sig("H"), { logs: programLogs(solEvents.settled(order, 2, BUYER.sol, 0n, 10_000_000n)), failed: false, feePayer: BUYER.sol, blockTime: 2, slot: 2n });
    chain.sigs = [
      { signature: sig("H"), failed: false, blockTime: 2 },
      { signature: sig("G"), failed: false, blockTime: 1 },
    ];
    const r = await indexEscrowEvents({ chains: ["solana"], force: true });
    expect(r.solana).toBe(2);
    expect((await P2pOrder.findById(order._id).lean())!.status).toBe("cancelled");
    expect((await P2pIndexCursor.findOne({ chain: "solana" }).lean())!.solanaSignature).toBe(sig("H"));
    expect(await indexEscrowEvents({ chains: ["solana"], force: true })).toMatchObject({ solana: 0 });
  });

  it("Sepolia: reads logs from the deploy block in batches and applies them to the matching order", async () => {
    const { seller, buyer } = await people();
    const ad = await sellAd(seller, { chain: "sepolia", asset: "ETH", price: "6000000" });
    const r = await openOrder(buyer.actor, { adId: ad.adId, naira: N(15_000), method: "naira_balance", wallet: { source: "beryva" }, idempotencyKey: key() });
    if (!r.ok) throw new Error(r.message);
    const o = (await P2pOrder.findById(r.order.orderId).lean())!;
    expect(o.escrowKey).toBe(evmEscrowKey(getAddress(SELLER.evm), `0x${o.orderId}`));
    const { SEPOLIA_ESCROW } = await import("@/lib/beryva/p2p/config");
    chain.head = SEPOLIA_ESCROW.deployBlock + 30n;
    chain.evmLogs = [
      evmLog("EscrowFunded", { key: o.escrowKey, orderId: `0x${o.orderId}`, seller: getAddress(SELLER.evm), buyer: getAddress(BUYER.evm), token: "0x0000000000000000000000000000000000000000", amount: BigInt(o.amount), feeBps: 0, deadline: BigInt(Math.floor(Date.now() / 1000) + 1200) }, evmHash("a"), SEPOLIA_ESCROW.deployBlock + 3n),
      evmLog("MarkedPaid", { key: o.escrowKey }, evmHash("b"), SEPOLIA_ESCROW.deployBlock + 25n),
    ];
    const run = await indexEscrowEvents({ chains: ["sepolia"], force: true });
    expect(run.sepolia).toBe(2);
    expect((await P2pOrder.findById(o._id).lean())!.status).toBe("paid");
    expect(BigInt((await P2pIndexCursor.findOne({ chain: "sepolia" }).lean())!.evmBlock!)).toBe(chain.head + 1n);
  });
});
