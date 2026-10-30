import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { getAddressEncoder } from "@solana/kit";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import type { Hex } from "viem";
import { User } from "@/models/User";
import { Block } from "@/models/Relationship";
import { Notification } from "@/models/Misc";
import { ChannelVideo } from "@/models/ChannelVideo";
import { SignInWallet } from "@/models/SignInWallet";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { KillSwitch } from "@/models/beryva/MoneyControls";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { CreatorPayment } from "@/models/beryva/creator/CreatorPayment";
import { PaidPost } from "@/models/beryva/creator/PaidPost";
import { CreatorAccessCache, CreatorChainEvent, CreatorIndexCursor } from "@/models/beryva/creator/CreatorChainEvent";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { prepareSend, submitSend } from "@/server/beryva/send/send.service";
import { setCreatorChainForTests, type CreatorChainReader, type SolTxInfo } from "@/server/beryva/creator/chain";
import { externalSubmitted, onPaymentSendOutcome, reviewPayment } from "@/server/beryva/creator/payments.service";
import { paidMediaFor, setIpfsFetchForTests } from "@/server/beryva/creator/access.service";
import { paidViewsFor } from "@/server/beryva/creator/post-views";
import { indexCreatorEvents } from "@/server/beryva/creator/indexer";
import { encryptMedia } from "@/server/services/ipfs/content-crypto";
import { signCreatorSol, signSend, SignRefusedError } from "@/lib/beryva/keys/sign";
import { discriminator } from "@/lib/beryva/names/program";
import {
  accessPda,
  buildTipsMessage,
  checkTipsMessage,
  decodeTipsEvent,
  eventsFromLogs,
  postPda,
  tipsConfigPda,
  tipsInstructions,
  TIPS_PROGRAM,
  usdcAta,
  type TipsIntent,
} from "@/lib/beryva/creator/solana";
import { buildCreatorCall, decodeCreatorLog, evmPostKey, postsContract, POSTS_ABI, sameCreatorCall, TIPS_ABI, tipsContract, type EvmCreatorIntent } from "@/lib/beryva/creator/evm";
import { splitFee } from "@/lib/beryva/creator/fees";
import { checkCreatorAmount, formatUnitsDown } from "@/lib/beryva/creator/amounts";
import { hex32, paidPostId, tipReference } from "@/lib/beryva/creator/reference";
import { DEVNET_USDC_MINT, TIPS_PROGRAM_ID } from "@/lib/beryva/creator/config";
import { buildEvmCall, describeEvm, evmIntentHash, serializeUnsignedEvm } from "@/lib/beryva/tx/evm";
import { decodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { actorFor, makeSession, makeUser, walletUser } from "@/tests/helpers/beryva-browser";

/**
 * Phase W-2: creator tips and paid posts in the app. The program and the
 * contracts are tested in Rust and Foundry; these check that the app speaks
 * their language (the IDL, the Solidity ABI), that only the reviewed action
 * is ever signed or relayed, and the services: blocks, bans, the kill
 * switch, settling from the chain's own event, notifications, history, the
 * audit log, the Beryva lock bound to each transaction, and access gating.
 */
const ROOT = process.cwd();
const IDL = JSON.parse(readFileSync(join(ROOT, "solana/idl/beryl_tips.json"), "utf8")) as {
  address: string;
  instructions: { name: string; discriminator: number[]; accounts: { name: string; optional?: boolean }[] }[];
  accounts: { name: string; discriminator: number[] }[];
  events: { name: string; discriminator: number[] }[];
};
const JUNK = () => mnemonicToEntropy("test test test test test test test test test test test junk", wordlist);
/** The junk phrase's Beryva addresses (MetaMask and Phantom agree). */
const B = { evm: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", sol: "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96" };
const CREATOR_SOL = "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX";
const FAN_SOL = "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk";
const TREASURY = "21FxQJZ4xA4jXf2gJ4WPzY3RgT3bbzW3t9qkkZstRrVe";
const CREATOR_EVM = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const LIFE = { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 250n };
const addr = getAddressEncoder();
const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);
const key = () => randomUUID().replace(/-/g, "");
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));

// ---------------------------------------------------------------------------
// A fake devnet and Sepolia for the creator programs.

function configBytes(feeBps = 0): Uint8Array {
  return cat(discriminator("account", "Config"), addr.encode(TREASURY as never) as Uint8Array, Uint8Array.of(0), addr.encode(TREASURY as never) as Uint8Array, addr.encode(DEVNET_USDC_MINT as never) as Uint8Array, Uint8Array.of(feeBps & 255, feeBps >> 8), Uint8Array.of(255));
}

function tipSentBytes(e: { tipper: string; creator: string; mint: string | null; amount: bigint; fee: bigint; reference: string }): Uint8Array {
  return cat(
    discriminator("event", "TipSent"),
    addr.encode(e.tipper as never) as Uint8Array,
    addr.encode(e.creator as never) as Uint8Array,
    e.mint ? cat(Uint8Array.of(1), addr.encode(e.mint as never) as Uint8Array) : Uint8Array.of(0),
    u64(e.amount),
    u64(e.fee),
    Uint8Array.from(Buffer.from(e.reference, "hex")),
    u64(1_700_000_000n)
  );
}

const programLogs = (...events: Uint8Array[]) => [`Program ${TIPS_PROGRAM_ID} invoke [1]`, ...events.map((e) => `Program data: ${Buffer.from(e).toString("base64")}`), `Program ${TIPS_PROGRAM_ID} success`];

class FakeCreatorChain {
  accounts = new Map<string, Uint8Array>();
  balances = new Map<string, bigint>();
  tokens = new Map<string, bigint>();
  txs = new Map<string, SolTxInfo>();
  sigs: { signature: string; failed: boolean; blockTime: number | null }[] = [];
  access = new Set<string>();
  down = false;
  reader(): CreatorChainReader {
    const guard = <T>(v: T) => {
      if (this.down) throw new (class extends Error {})();
      return Promise.resolve(v);
    };
    return {
      sol: {
        account: async (a) => guard(this.accounts.get(a) ?? null),
        programSignatures: async () => guard(this.sigs),
        transaction: async (s) => guard(this.txs.get(s) ?? null),
        balance: async (a) => guard(this.balances.get(a) ?? 0n),
        tokenAmount: async (a) => guard(this.tokens.has(a) ? this.tokens.get(a)! : null),
      },
      evm: {
        blockNumber: async () => 100n,
        logs: async () => [],
        receiptLogs: async () => null,
        hasAccess: async (k, b) => this.access.has(`${k}:${b}`),
        post: async () => null,
        feeBps: async () => 0,
      },
    };
  }
}

let chain: FakeCreatorChain;
let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaApproval.createIndexes(), BeryvaWallet.createIndexes(), SignInWallet.createIndexes(), CreatorPayment.createIndexes(), PaidPost.createIndexes(), CreatorChainEvent.createIndexes(), CreatorAccessCache.createIndexes(), CreatorIndexCursor.createIndexes()]);
});

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  vi.stubEnv("BERYVA_ENABLED", "true");
  chain = new FakeCreatorChain();
  chain.accounts.set(await tipsConfigPda(), configBytes());
  net = new FakeNetworks();
  setCreatorChainForTests(chain.reader());
  setSendChainsForTests(net.chains());
});

afterEach(() => {
  setCreatorChainForTests(null);
  setSendChainsForTests(null);
  setIpfsFetchForTests(null);
  vi.unstubAllEnvs();
});

async function creatorWithPost(sol = CREATOR_SOL) {
  const creator = await makeUser("creator");
  await SignInWallet.create({ userId: creator._id, chain: "solana", address: sol, addedAt: new Date() });
  const post = await ChannelVideo.create({ authorId: creator._id, kind: "photos", photos: [{ url: "https://res.cloudinary.com/x/image/upload/a.jpg", publicId: "a" }] });
  return { creator, post };
}

async function fan() {
  const u = await makeUser("fan");
  await SignInWallet.create({ userId: u._id, chain: "solana", address: FAN_SOL, addedAt: new Date() });
  chain.balances.set(FAN_SOL, 5_000_000_000n);
  const sessionId = await makeSession(u._id.toString());
  return { user: u, actor: actorFor(u._id.toString(), sessionId) };
}

// ---------------------------------------------------------------------------

describe("the app and the program agree", () => {
  it("every instruction, account and event discriminator matches the IDL", () => {
    expect(IDL.address).toBe(TIPS_PROGRAM_ID);
    for (const i of IDL.instructions) expect([...discriminator("global", i.name)], i.name).toEqual(i.discriminator);
    for (const a of IDL.accounts) expect([...discriminator("account", a.name)], a.name).toEqual(a.discriminator);
    for (const e of IDL.events) expect([...discriminator("event", e.name)], e.name).toEqual(e.discriminator);
  });

  it("each instruction has the IDL's accounts in the IDL's order", async () => {
    const base = { payer: FAN_SOL, creator: CREATOR_SOL, treasury: TREASURY, withTreasuryToken: false, createCreatorAta: false };
    const post = await postPda(CREATOR_SOL, new Uint8Array(32));
    const config = await tipsConfigPda();
    const cases: [string, TipsIntent, string[]][] = [
      ["tip_sol", { action: "tip", asset: "SOL", ...base, amount: "1", reference: "00".repeat(32) }, [FAN_SOL, CREATOR_SOL, config, TREASURY, "11111111111111111111111111111111"]],
      ["tip_token", { action: "tip", asset: "USDC", ...base, amount: "1", reference: "00".repeat(32) }, [FAN_SOL, config, DEVNET_USDC_MINT, await usdcAta(FAN_SOL), CREATOR_SOL, await usdcAta(CREATOR_SOL), TIPS_PROGRAM_ID, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"]],
      ["register_post", { action: "register", asset: "SOL", creator: CREATOR_SOL, postId: "00".repeat(32), price: "5" }, [post, CREATOR_SOL, config, "11111111111111111111111111111111"]],
      ["update_price", { action: "set_price", creator: CREATOR_SOL, post, price: "5" }, [post, CREATOR_SOL]],
      ["set_sales_open", { action: "set_open", creator: CREATOR_SOL, post, open: false }, [post, CREATOR_SOL]],
      ["buy_sol", { action: "buy", asset: "SOL", ...base, post, maxPrice: "5" }, [FAN_SOL, post, CREATOR_SOL, await accessPda(post, FAN_SOL), config, TREASURY, "11111111111111111111111111111111"]],
      ["buy_token", { action: "buy", asset: "USDC", ...base, post, maxPrice: "5" }, [FAN_SOL, post, config, DEVNET_USDC_MINT, await usdcAta(FAN_SOL), CREATOR_SOL, await usdcAta(CREATOR_SOL), await accessPda(post, FAN_SOL), TIPS_PROGRAM_ID, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "11111111111111111111111111111111"]],
    ];
    for (const [name, intent, keys] of cases) {
      const [ix] = await tipsInstructions(intent);
      expect(ix!.accounts!.length, name).toBe(IDL.instructions.find((i) => i.name === name)!.accounts.length);
      expect(ix!.accounts!.map((a) => a.address), name).toEqual(keys);
      expect([...ix!.data!.slice(0, 8)], name).toEqual(IDL.instructions.find((i) => i.name === name)!.discriminator);
    }
  });

  it("USDC accounts are derived exactly like the chain does (a real devnet account as the vector)", async () => {
    // The W-2 deployer's devnet USDC account, read from devnet on 2026-10-30.
    expect(await usdcAta(TREASURY)).toBe("HeGxh7PCSs7KqzYeHS4yATvKRybSpimNRMXZhp6h3CJ5");
  });

  it("the fee maths matches the Rust vectors, and amounts are read within the limits", () => {
    expect(splitFee(999n, 250)).toEqual({ toCreator: 975n, fee: 24n });
    expect(splitFee(1_000_003n, 250)).toEqual({ toCreator: 975_003n, fee: 25_000n });
    expect(splitFee(1n, 500)).toEqual({ toCreator: 1n, fee: 0n });
    expect(() => splitFee(1n, 501)).toThrow();
    expect(checkCreatorAmount("0.05", "SOL")).toEqual({ ok: true, amount: 50_000_000n });
    expect(checkCreatorAmount("0.0001", "SOL")).toMatchObject({ ok: false });
    expect(checkCreatorAmount("2000", "USDC")).toMatchObject({ ok: false });
    expect(formatUnitsDown(1_234_567n, "USDC")).toBe("1.234567");
  });

  it("references are hashes of Beryl's ids, kept apart by kind", () => {
    expect(hex32(tipReference("channel_post", "a"))).not.toBe(hex32(tipReference("community_post", "a")));
    expect(hex32(tipReference("channel_post", "a"))).not.toBe(hex32(paidPostId("channel_post", "a")));
    expect(hex32(paidPostId("channel_post", "a"))).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("events are read only where Beryl Tips itself logged them", () => {
    const e = tipSentBytes({ tipper: FAN_SOL, creator: CREATOR_SOL, mint: null, amount: 7n, fee: 0n, reference: "ab".repeat(32) });
    expect(decodeTipsEvent(e)).toMatchObject({ name: "TipSent", tipper: FAN_SOL, creator: CREATOR_SOL, mint: null, amount: 7n, reference: "ab".repeat(32) });
    expect(eventsFromLogs(programLogs(e))).toHaveLength(1);
    // The same bytes logged by another program don't count.
    const other = ["Program Fake111111111111111111111111111111111 invoke [1]", `Program data: ${Buffer.from(e).toString("base64")}`, "Program Fake111111111111111111111111111111111 success"];
    expect(eventsFromLogs(other)).toHaveLength(0);
  });
});

describe("only the reviewed action is signed", () => {
  it("Solana: the read-back accepts the built message and refuses any change", async () => {
    const intent: TipsIntent = { action: "tip", asset: "SOL", payer: FAN_SOL, creator: CREATOR_SOL, treasury: TREASURY, withTreasuryToken: false, createCreatorAta: false, amount: "1000", reference: "11".repeat(32) };
    const m = await buildTipsMessage(intent, LIFE);
    expect(await checkTipsMessage(m, intent)).toEqual({ ok: true, from: FAN_SOL });
    expect((await checkTipsMessage(m, { ...intent, amount: "1001" })).ok).toBe(false);
    expect((await checkTipsMessage(m, { ...intent, creator: TREASURY })).ok).toBe(false);
    expect((await checkTipsMessage(await buildTipsMessage({ ...intent, createCreatorAta: true, asset: "USDC" }, LIFE), { ...intent, asset: "USDC" })).ok).toBe(false);
    expect((await checkTipsMessage(m, { ...intent, payer: CREATOR_SOL })).ok).toBe(false);
  });

  it("Solana: the key worker signs the reviewed tip from this wallet only", async () => {
    const intent: TipsIntent = { action: "tip", asset: "SOL", payer: B.sol, creator: CREATOR_SOL, treasury: TREASURY, withTreasuryToken: false, createCreatorAta: false, amount: "1000", reference: "11".repeat(32) };
    const m = await buildTipsMessage(intent, LIFE);
    const req = { asset: "SOL" as const, payload: Buffer.from(m).toString("base64url"), intentHash: solIntentHash(m), expect: { to: CREATOR_SOL, amount: "1000", kind: "creator" as const, creator: { chain: "solana" as const, intent } } };
    const { signed } = await signCreatorSol(JUNK(), req);
    expect(Buffer.from(signed, "base64").subarray(65).equals(Buffer.from(m))).toBe(true);
    await expect(signCreatorSol(JUNK(), { ...req, expect: { ...req.expect, creator: { chain: "solana", intent: { ...intent, amount: "999" } } } })).rejects.toBeInstanceOf(SignRefusedError);
    await expect(signCreatorSol(JUNK(), { ...req, intentHash: "00".repeat(32) })).rejects.toBeInstanceOf(SignRefusedError);
    const theirs = { ...intent, payer: FAN_SOL };
    const m2 = await buildTipsMessage(theirs, LIFE);
    await expect(signCreatorSol(JUNK(), { ...req, payload: Buffer.from(m2).toString("base64url"), intentHash: solIntentHash(m2), expect: { ...req.expect, creator: { chain: "solana", intent: theirs } } })).rejects.toThrow(/isn't from your wallet/);
    // A creator step can't take the plain send path.
    expect(() => signSend(JUNK(), req)).toThrow(SignRefusedError);
  });

  it("Sepolia: the contracts' calls, read back by describeEvm and signed only as reviewed", () => {
    const intent: EvmCreatorIntent = { action: "tip", asset: "ETH", payer: B.evm, creator: CREATOR_EVM, amount: "1000", reference: `0x${"22".repeat(32)}` as Hex };
    const call = buildCreatorCall(intent);
    expect(call.to).toBe(tipsContract());
    const unsigned = serializeUnsignedEvm(buildEvmCall({ call, nonce: 0, gas: 100_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n }));
    const d = describeEvm(unsigned);
    expect(d.kind).toBe("creator");
    if (d.kind === "creator") expect(sameCreatorCall(d.call, intent)).toBe(true);
    const req = { asset: "ETH" as const, payload: unsigned, intentHash: evmIntentHash(unsigned), expect: { to: CREATOR_EVM, amount: "1000", kind: "creator" as const, creator: { chain: "sepolia" as const, intent } } };
    expect(signSend(JUNK(), req).signed).toMatch(/^0x02/);
    expect(() => signSend(JUNK(), { ...req, expect: { ...req.expect, creator: { chain: "sepolia", intent: { ...intent, creator: B.evm } } } })).toThrow(SignRefusedError);
    expect(() => signSend(JUNK(), { ...req, expect: { ...req.expect, creator: { chain: "sepolia", intent: { ...intent, payer: CREATOR_EVM } } } })).toThrow(SignRefusedError);
    // An approval for the creator contracts is a creator call, never a swap step.
    const approve = buildCreatorCall({ action: "approve", payer: B.evm, spender: "paidPosts", amount: "5" });
    const a = describeEvm(serializeUnsignedEvm(buildEvmCall({ call: approve, nonce: 1, gas: 60_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n })));
    expect(a.kind).toBe("creator");
  });

  it("the ABIs match the Solidity sources, and post keys match the contract's formula", () => {
    const src = readFileSync(join(ROOT, "contracts/src/BerylTips.sol"), "utf8") + readFileSync(join(ROOT, "contracts/src/BerylPaidPosts.sol"), "utf8") + readFileSync(join(ROOT, "contracts/src/BerylFees.sol"), "utf8");
    for (const item of [...TIPS_ABI, ...POSTS_ABI]) {
      if (item.type !== "function" && item.type !== "event") continue;
      if (item.name === "posts" || item.name === "hasAccess") {
        expect(src).toContain(`) public ${item.name};`);
        continue;
      }
      expect(src, item.name).toMatch(new RegExp(`(function|event) ${item.name}\\(|public ${item.name};`));
    }
    const k = evmPostKey(CREATOR_EVM, `0x${"00".repeat(32)}`);
    expect(k).toMatch(/^0x[0-9a-f]{64}$/);
    expect(evmPostKey(B.evm, `0x${"00".repeat(32)}`)).not.toBe(k);
    expect(decodeCreatorLog({ address: postsContract(), topics: [], data: "0x" })).toBeNull();
  });
});

describe("tipping", () => {
  it("from an outside wallet: reviewed, then confirmed only by the program's own event, with history, notifications and the audit log", async () => {
    const { creator, post } = await creatorWithPost();
    const { user, actor } = await fan();
    const r = await reviewPayment(actor, { kind: "tip", target: { type: "channel_post", id: post._id.toString() }, chain: "solana", asset: "SOL", amount: "0.05", note: "Great post", method: "external", wallet: FAN_SOL, idempotencyKey: key() });
    if (!r.ok) throw new Error(r.message);
    expect(r.payment).toMatchObject({ status: "draft", payerAddress: FAN_SOL, creatorAddress: CREATOR_SOL, amount: "50000000" });
    const intent: TipsIntent = { action: "tip", asset: "SOL", payer: FAN_SOL, creator: CREATOR_SOL, treasury: TREASURY, withTreasuryToken: false, createCreatorAta: false, amount: "50000000", reference: hex32(tipReference("channel_post", post._id.toString())).slice(2) };
    expect(await checkTipsMessage(decodeSolMessage(r.payment.external!.solMessage!), intent)).toMatchObject({ ok: true });

    const sig = "5".repeat(88);
    chain.txs.set(sig, { logs: programLogs(tipSentBytes({ tipper: FAN_SOL, creator: CREATOR_SOL, mint: null, amount: 50_000_000n, fee: 0n, reference: intent.reference })), failed: false, feePayer: FAN_SOL, blockTime: 1, slot: 1n });
    const done = await externalSubmitted({ userId: actor.userId, context: actor.context }, r.payment.paymentId, sig);
    if (!done.ok) throw new Error(done.message);
    expect(done.payment.status).toBe("confirmed");
    expect(await BeryvaTransfer.findOne({ userId: creator._id, kind: "tip", direction: "in" }).lean()).toMatchObject({ amount: "50000000", hash: sig });
    expect(await BeryvaTransfer.findOne({ userId: user._id, kind: "tip", direction: "out" }).lean()).toBeTruthy();
    expect(await Notification.findOne({ userId: creator._id, type: "beryva_payment" }).lean()).toMatchObject({ detail: expect.stringContaining("tip_received") });
    expect(await WalletAuditLog.findOne({ userId: user._id, action: "creator_tip" }).lean()).toBeTruthy();
    // The same transaction can't pay for a second payment.
    const again = await reviewPayment(actor, { kind: "tip", target: { type: "channel_post", id: post._id.toString() }, chain: "solana", asset: "SOL", amount: "0.05", method: "external", wallet: FAN_SOL, idempotencyKey: key() });
    if (!again.ok) throw new Error(again.message);
    expect(await externalSubmitted({ userId: actor.userId, context: actor.context }, again.payment.paymentId, sig)).toMatchObject({ ok: false, reason: "hash_used" });
  });

  it("a transaction whose event doesn't match the review is never counted", async () => {
    const { post } = await creatorWithPost();
    const { actor } = await fan();
    const r = await reviewPayment(actor, { kind: "tip", target: { type: "channel_post", id: post._id.toString() }, chain: "solana", asset: "SOL", amount: "0.05", method: "external", wallet: FAN_SOL, idempotencyKey: key() });
    if (!r.ok) throw new Error(r.message);
    const sig = "6".repeat(88);
    chain.txs.set(sig, { logs: programLogs(tipSentBytes({ tipper: FAN_SOL, creator: CREATOR_SOL, mint: null, amount: 1n, fee: 0n, reference: "00".repeat(32) })), failed: false, feePayer: FAN_SOL, blockTime: 1, slot: 1n });
    const done = await externalSubmitted({ userId: actor.userId, context: actor.context }, r.payment.paymentId, sig);
    expect(done).toMatchObject({ ok: true, payment: { status: "failed", failureReason: "mismatch" } });
    expect(await WalletAuditLog.findOne({ action: "creator_payment_failed" }).lean()).toBeTruthy();
  });

  it("refuses blocks either way, banned creators, the kill switch, yourself and wallets that aren't yours", async () => {
    const { creator, post } = await creatorWithPost();
    const { user, actor } = await fan();
    const input = { kind: "tip" as const, target: { type: "channel_post" as const, id: post._id.toString() }, chain: "solana" as const, asset: "SOL" as const, amount: "0.05", method: "external" as const, wallet: FAN_SOL };
    await Block.create({ blockerId: creator._id, blockedId: user._id });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "blocked" });
    await Block.deleteMany({});
    await Block.create({ blockerId: user._id, blockedId: creator._id });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "blocked" });
    await Block.deleteMany({});
    await User.updateOne({ _id: creator._id }, { $set: { restriction: { kind: "banned", until: null, at: new Date() } } });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "creator_unavailable" });
    await User.updateOne({ _id: creator._id }, { $set: { restriction: null } });
    await KillSwitch.create({ key: "creator", paused: true, message: "Paused for a test.", changedAt: new Date() });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "paused", message: "Paused for a test." });
    await KillSwitch.deleteMany({});
    expect(await reviewPayment(actor, { ...input, wallet: TREASURY, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "not_your_wallet" });
    const own = await creatorWithPost(TREASURY);
    const ownActor = actorFor(own.creator._id.toString(), await makeSession(own.creator._id.toString()));
    expect(await reviewPayment(ownActor, { ...input, target: { type: "channel_post", id: own.post._id.toString() }, wallet: TREASURY, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "self" });
    expect(await reviewPayment(actor, { ...input, amount: "100", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "bad_input" });
  });

  it("from the BitKorra wallet: the lock is bound to the exact transaction, and the payment settles from the event", async () => {
    const ctx = await walletUser(JUNK());
    const { creator, post } = await creatorWithPost();
    chain.balances.set(B.sol, 5_000_000_000n);
    const r = await reviewPayment(ctx.actor, { kind: "tip", target: { type: "channel_post", id: post._id.toString() }, chain: "solana", asset: "SOL", amount: "0.01", method: "beryva", idempotencyKey: key() });
    if (!r.ok) throw new Error(r.message);
    expect(r.payment.steps).toHaveLength(1);
    const sendId = r.payment.steps[0]!.sendId;
    const p = await prepareSend(ctx.actor, sendId);
    if (!p.ok) throw new Error(p.message);
    const intent = p.prepared.send.creator!.intent as unknown as Extract<TipsIntent, { action: "tip" }>;
    const req = { asset: "SOL" as const, payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: CREATOR_SOL, amount: "10000000", kind: "creator" as const, creator: { chain: "solana" as const, intent } } };
    // Signed but never approved with the lock: the server won't relay it.
    const unapproved = await signCreatorSol(ctx.browser.entropy, req);
    expect(await submitSend(ctx.actor, sendId, unapproved.signed)).toMatchObject({ ok: false, reason: "approval_required" });
    expect(await ctx.browser.confirmWithPin("482913", sendId, p.prepared.unsigned.intentHash)).toMatchObject({ ok: true });
    const { signed } = await signCreatorSol(ctx.browser.entropy, req);
    const submitted = await submitSend(ctx.actor, sendId, signed);
    if (!submitted.ok) throw new Error(submitted.reason);
    expect(submitted.send).toMatchObject({ kind: "creator", status: "pending" });
    // No send-style history row: the tip's rows come from its event.
    expect(await BeryvaTransfer.countDocuments({ sendId: new Types.ObjectId(sendId) })).toBe(0);
    const send = (await BeryvaSend.findById(sendId))!;
    send.status = "confirmed";
    chain.txs.set(send.hash!, { logs: programLogs(tipSentBytes({ tipper: B.sol, creator: CREATOR_SOL, mint: null, amount: 10_000_000n, fee: 0n, reference: intent.reference })), failed: false, feePayer: B.sol, blockTime: 1, slot: 1n });
    await onPaymentSendOutcome(send);
    expect(await CreatorPayment.findById(r.payment.paymentId).lean()).toMatchObject({ status: "confirmed", txHash: send.hash });
    expect(await BeryvaTransfer.findOne({ userId: creator._id, kind: "tip" }).lean()).toBeTruthy();
  });
});

describe("paid posts", () => {
  async function paidSetup() {
    const { creator, post } = await creatorWithPost();
    const { user, actor } = await fan();
    const plain = Buffer.from("the full photo");
    const onchainKey = await postPda(CREATOR_SOL, new Uint8Array(32));
    const paid = await PaidPost.create({
      postType: "channel_post",
      postId: post._id,
      creatorUserId: creator._id,
      chain: "solana",
      asset: "SOL",
      price: "20000000",
      open: true,
      creatorAddress: CREATOR_SOL,
      onchainId: "00".repeat(32),
      onchainKey,
      status: "active",
      media: [],
      preview: { url: "https://res.cloudinary.com/x/image/upload/blur.jpg", publicId: "blur" },
    });
    const sealed = encryptMedia(plain, paid._id.toString(), 0);
    paid.media = [{ cid: "bafycipher", pinId: "pin1", iv: sealed.iv, wrappedKey: sealed.wrappedKey, mime: "image/jpeg", size: plain.length, kind: "photo" }];
    await paid.save();
    await ChannelVideo.updateOne({ _id: post._id }, { $set: { paidPostId: paid._id } });
    setIpfsFetchForTests(async () => sealed.ciphertext);
    return { creator, post, user, actor, paid, plain, onchainKey };
  }

  it("only the creator and wallets with an on-chain access record get the decrypted media", async () => {
    const { creator, user, paid, plain, onchainKey } = await paidSetup();
    expect(await paidMediaFor(user._id.toString(), paid._id.toString(), 0)).toMatchObject({ ok: false, reason: "not_found" });
    const mine = await paidMediaFor(creator._id.toString(), paid._id.toString(), 0);
    expect(mine.ok && mine.bytes.equals(plain)).toBe(true);
    // The buyer's access record on chain (cached for a minute, so clear the "no" first).
    chain.accounts.set(await accessPda(onchainKey, FAN_SOL), cat(discriminator("account", "Access"), new Uint8Array(80)));
    await CreatorAccessCache.deleteMany({});
    const theirs = await paidMediaFor(user._id.toString(), paid._id.toString(), 0);
    expect(theirs.ok && theirs.bytes.equals(plain)).toBe(true);
    // Never across a block.
    await CreatorAccessCache.deleteMany({});
    await Block.create({ blockerId: creator._id, blockedId: user._id });
    expect(await paidMediaFor(user._id.toString(), paid._id.toString(), 0)).toMatchObject({ ok: false });
  });

  it("feeds show only the blurred preview until it's unlocked", async () => {
    const { creator, user, paid } = await paidSetup();
    const locked = (await paidViewsFor(user._id, [paid._id])).get(paid._id.toString())!;
    expect(locked).toMatchObject({ unlocked: false, mediaUrls: [], previewUrl: expect.stringContaining("blur"), priceText: "0.02 SOL" });
    const own = (await paidViewsFor(creator._id, [paid._id])).get(paid._id.toString())!;
    expect(own).toMatchObject({ unlocked: true, isCreator: true, mediaUrls: [`/api/beryva/creator/paid/${paid._id}/media/0`] });
  });

  it("purchases: not for a closed or unregistered post, or a banned creator's", async () => {
    const { creator, post, actor, paid } = await paidSetup();
    const input = { kind: "purchase" as const, target: { type: "channel_post" as const, id: post._id.toString() }, method: "external" as const, wallet: FAN_SOL };
    const ok = await reviewPayment(actor, { ...input, idempotencyKey: key() });
    if (!ok.ok) throw new Error(ok.message);
    expect(ok.payment).toMatchObject({ kind: "purchase", amount: "20000000", creatorAddress: CREATOR_SOL });
    await PaidPost.updateOne({ _id: paid._id }, { $set: { open: false } });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "not_for_sale" });
    await PaidPost.updateOne({ _id: paid._id }, { $set: { open: true, status: "registering" } });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "not_for_sale" });
    await PaidPost.updateOne({ _id: paid._id }, { $set: { status: "active" } });
    await User.updateOne({ _id: creator._id }, { $set: { restriction: { kind: "banned", until: null, at: new Date() } } });
    expect(await reviewPayment(actor, { ...input, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "creator_unavailable" });
  });
});

describe("the event index", () => {
  it("reads the program's events once, and keeps paid posts in step", async () => {
    chain.sigs = [{ signature: "7".repeat(88), failed: false, blockTime: 1 }];
    chain.txs.set("7".repeat(88), { logs: programLogs(tipSentBytes({ tipper: FAN_SOL, creator: CREATOR_SOL, mint: DEVNET_USDC_MINT, amount: 500_000n, fee: 0n, reference: "aa".repeat(32) })), failed: false, feePayer: FAN_SOL, blockTime: 1_700_000_000, slot: 2n });
    await indexCreatorEvents({ chains: ["solana"], force: true });
    await indexCreatorEvents({ chains: ["solana"], force: true });
    const rows = await CreatorChainEvent.find({ chain: "solana" }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "TipSent", payer: FAN_SOL, creator: CREATOR_SOL, asset: "USDC", amount: "500000" });
    // Within 30 seconds a second run is skipped.
    expect(await indexCreatorEvents({ chains: ["solana"] })).toEqual({ solana: null, sepolia: null });
  });

  it("Sepolia: works within a provider's 10-block log limit and moves the cursor only as far as it read", async () => {
    const { encodeAbiParameters, encodeEventTopics, getAddress } = await import("viem");
    const deploy = 12_021_003n;
    const at = deploy + 1_234n;
    const tip = {
      address: tipsContract(),
      topics: encodeEventTopics({ abi: TIPS_ABI, eventName: "TipSent", args: { tipper: B.evm as Hex, creator: CREATOR_EVM as Hex, token: "0x0000000000000000000000000000000000000000" } }) as Hex[],
      data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "bytes32" }], [500n, 0n, `0x${"cc".repeat(32)}`]),
      txHash: `0x${"ab".repeat(32)}`,
      logIndex: 3,
      blockNumber: at,
    };
    let calls = 0;
    const reader = chain.reader();
    reader.evm.blockNumber = async () => deploy + 5_000n;
    reader.evm.logs = async (a, b) => {
      calls++;
      if (b - a + 1n > 10n) throw new Error("range too large");
      return a <= at && at <= b ? [tip] : [];
    };
    setCreatorChainForTests(reader);
    await indexCreatorEvents({ chains: ["sepolia"], force: true });
    expect(await CreatorChainEvent.findOne({ chain: "sepolia" }).lean()).toMatchObject({ name: "TipSent", payer: getAddress(B.evm), creator: CREATOR_EVM, asset: "ETH", amount: "500", index: 3 });
    // 300 reads of 10 blocks: 3,000 blocks this run, the rest next run.
    expect((await CreatorIndexCursor.findOne({ chain: "sepolia" }).lean())!.evmBlock).toBe((deploy + 3_000n).toString());
    expect(calls).toBeLessThanOrEqual(303);
    await indexCreatorEvents({ chains: ["sepolia"], force: true });
    expect((await CreatorIndexCursor.findOne({ chain: "sepolia" }).lean())!.evmBlock).toBe((deploy + 5_001n).toString());
    expect(await CreatorChainEvent.countDocuments({ chain: "sepolia" })).toBe(1);
  });

  it("never skips a transaction: oldest first, a capped batch per run, the next run carries on", async () => {
    // 45 tips, newest first like the RPC returns them; the fake honours `until` and `before`.
    const all = Array.from({ length: 45 }, (_, i) => ({ signature: `${String(45 - i).padStart(3, "0")}${"8".repeat(85)}`, failed: false, blockTime: 1 }));
    for (const [i, s] of all.entries()) {
      chain.txs.set(s.signature, { logs: programLogs(tipSentBytes({ tipper: FAN_SOL, creator: CREATOR_SOL, mint: null, amount: BigInt(1_000 + i), fee: 0n, reference: "aa".repeat(32) })), failed: false, feePayer: FAN_SOL, blockTime: 1, slot: 1n });
    }
    const reader = chain.reader();
    reader.sol.programSignatures = async (until, limit, before) => {
      let rows = all;
      if (before) rows = rows.slice(rows.findIndex((r) => r.signature === before) + 1);
      if (until) rows = rows.slice(0, Math.max(0, rows.findIndex((r) => r.signature === until)));
      return rows.slice(0, limit);
    };
    setCreatorChainForTests(reader);
    expect(await indexCreatorEvents({ chains: ["solana"], force: true })).toMatchObject({ solana: 40 });
    expect(await indexCreatorEvents({ chains: ["solana"], force: true })).toMatchObject({ solana: 5 });
    expect(await CreatorChainEvent.countDocuments({ chain: "solana", name: "TipSent" })).toBe(45);
    expect(await indexCreatorEvents({ chains: ["solana"], force: true })).toMatchObject({ solana: 0 });
  });
});
