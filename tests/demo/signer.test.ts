import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { DemoSlot } from "@/models/demo/DemoSlot";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { createDraft, submitSend } from "@/server/beryva/send/send.service";
import { demoConfirmSend, demoPolicy } from "@/server/demo/signer.service";
import { startDemo } from "@/server/demo/account.service";
import { ensureSlotRecords } from "@/server/demo/pool.service";
import { isDemoBlockedMoneyWrite } from "@/server/demo/guard";
import { DEMO_ACTIONS_PER_ACCOUNT_PER_DAY } from "@/server/demo/config";
import { CAST } from "@/server/demo/cast";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { actorFor, makeSession, walletUser } from "@/tests/helpers/beryva-browser";
import { actorFromToken, TEST_DEMO_SEED } from "@/tests/demo/helpers";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";

// Phase DEMO: a demo account's money actions are signed by the server for its pool wallet, tiny and capped,
// with the key worker's read-back checks, and only ever for demo visitors.

const OUTSIDE_SOL = "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX";
const OUTSIDE_EVM = "0x58A57ed9d8d624cBD12e2C467D34787555bB1b25";
const key = () => randomUUID().replace(/-/g, "");

let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaTransfer.createIndexes(), BeryvaApproval.createIndexes(), BeryvaWallet.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://bitkorra.example");
  vi.stubEnv("BERYVA_ENABLED", "true");
  vi.stubEnv("DEMO_WALLET_SEED", TEST_DEMO_SEED);
  net = new FakeNetworks();
  setSendChainsForTests(net.chains());
});

afterEach(() => {
  setSendChainsForTests(null);
  vi.unstubAllEnvs();
});

async function demoVisitor() {
  await ensureSlotRecords([0, 1, ...CAST.map((c) => c.slot)]);
  await DemoSlot.updateMany({ kind: "visitor" }, { $set: { ready: true } });
  const res = await startDemo({ userAgent: "Chrome", ip: `198.51.100.${Math.floor(Math.random() * 200)}` });
  if (!res.ok || !res.hasWallet) throw new Error("no demo wallet");
  const slot = (await DemoSlot.findOne({ leasedTo: res.userId }).lean())!;
  net.sol.set(slot.addresses.sol, 1_000_000_000n);
  net.eth.set(slot.addresses.evm.toLowerCase(), 10n ** 17n);
  return { actor: await actorFromToken(res.token), slot };
}

describe("what the demo may sign", () => {
  it("tiny sends of ETH, USDC and SOL; no BTC, no naira, no P2P, no giving the pool's name away", () => {
    expect(demoPolicy({ kind: "transfer", asset: "SOL", amount: "2000000", names: null, creator: null, naira: null })).toMatchObject({ ok: true });
    expect(demoPolicy({ kind: "transfer", asset: "SOL", amount: "2000001", names: null, creator: null, naira: null })).toMatchObject({ ok: false });
    expect(demoPolicy({ kind: "transfer", asset: "ETH", amount: "100000000000000", names: null, creator: null, naira: null })).toMatchObject({ ok: true });
    expect(demoPolicy({ kind: "transfer", asset: "ETH", amount: "100000000000001", names: null, creator: null, naira: null })).toMatchObject({ ok: false });
    expect(demoPolicy({ kind: "transfer", asset: "BTC", amount: "1", names: null, creator: null, naira: null })).toMatchObject({ ok: false });
    expect(demoPolicy({ kind: "p2p", asset: "SOL", amount: "1", names: null, creator: null, naira: null })).toMatchObject({ ok: false });
    expect(demoPolicy({ kind: "transfer", asset: "USDC", amount: "1", names: null, creator: null, naira: { opId: new Types.ObjectId(), role: "sell" } as never })).toMatchObject({ ok: false });
    const name = (action: string) => ({ kind: "name" as const, asset: "SOL" as const, amount: "0", names: { action, name: "demo-1", owner: "x" } as never, creator: null, naira: null });
    expect(demoPolicy(name("set_primary"))).toMatchObject({ ok: true });
    expect(demoPolicy(name("update_records"))).toMatchObject({ ok: true });
    expect(demoPolicy(name("transfer_name"))).toMatchObject({ ok: false });
    expect(demoPolicy(name("release"))).toMatchObject({ ok: false });
    expect(demoPolicy(name("register"))).toMatchObject({ ok: false });
    const creator = (action: string, amount: string) => ({ kind: "creator" as const, asset: "SOL" as const, amount, names: null, creator: { action } as never, naira: null });
    expect(demoPolicy(creator("tip", "1000000"))).toMatchObject({ ok: true });
    expect(demoPolicy(creator("buy", "1000000"))).toMatchObject({ ok: true });
    expect(demoPolicy(creator("register", "0"))).toMatchObject({ ok: false });
    expect(demoPolicy(creator("set_price", "0"))).toMatchObject({ ok: false });
  });

  it("the money routes a demo account can't use", () => {
    expect(isDemoBlockedMoneyWrite("/api/beryva/naira/transfers", "POST")).toBe(true);
    expect(isDemoBlockedMoneyWrite("/api/beryva/naira", "GET")).toBe(false);
    expect(isDemoBlockedMoneyWrite("/api/beryva/p2p/orders", "POST")).toBe(true);
    expect(isDemoBlockedMoneyWrite("/api/beryva/wallets/nonce", "POST")).toBe(true);
    expect(isDemoBlockedMoneyWrite("/api/beryva/keys/setup", "POST")).toBe(true);
    expect(isDemoBlockedMoneyWrite("/api/beryva/keys/lock", "POST")).toBe(false);
    expect(isDemoBlockedMoneyWrite("/api/beryva/sends/0123456789abcdef01234567/submit", "POST")).toBe(true);
    expect(isDemoBlockedMoneyWrite("/api/beryva/sends", "POST")).toBe(false);
    expect(isDemoBlockedMoneyWrite("/api/beryva/creator/paid-posts", "POST")).toBe(true);
    expect(isDemoBlockedMoneyWrite("/api/beryva/creator/payments", "POST")).toBe(false);
  });
});

describe("a demo send, end to end on fake networks", () => {
  it("review, then the server signs for the pool wallet and relays it, with a one-time demo approval", async () => {
    const { actor, slot } = await demoVisitor();
    const d = await createDraft(actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.001" });
    if (!d.ok) throw new Error(`${d.reason} ${d.message}`);
    expect(d.send.from).toBe(slot.addresses.sol);
    const res = await demoConfirmSend(actor, d.send.sendId);
    if (!res.ok) throw new Error(`${res.reason} ${res.message}`);
    expect(res.send.status).toBe("pending");
    expect(net.solBroadcasts).toHaveLength(1);
    const approval = await BeryvaApproval.findOne({ sendId: d.send.sendId }).lean();
    expect(approval).toMatchObject({ method: "demo" });
    expect(approval?.usedAt).toBeTruthy();
    // A double click: the same send back, nothing sent twice.
    const again = await demoConfirmSend(actor, d.send.sendId);
    expect(again).toMatchObject({ ok: true });
    expect(net.solBroadcasts).toHaveLength(1);
  });

  it("refuses more than the demo cap at review and at signing", async () => {
    const { actor } = await demoVisitor();
    const big = await createDraft(actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.5" });
    expect(big).toMatchObject({ ok: false, reason: "limit_per_send" });
    expect((big as { message: string }).message).toMatch(/0\.002 SOL/);
    const max = await createDraft(actor, { idempotencyKey: key(), asset: "ETH", to: { kind: "address", value: OUTSIDE_EVM }, amount: "max" });
    expect(max).toMatchObject({ ok: false, reason: "limit_per_send" });
    // A draft that got past review some other way is still refused when signing.
    const ok = await createDraft(actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.001" });
    if (!ok.ok) throw new Error("draft refused");
    await BeryvaSend.updateOne({ _id: ok.send.sendId }, { $set: { amount: "900000000" } });
    expect(await demoConfirmSend(actor, ok.send.sendId)).toMatchObject({ ok: false, reason: "limit_per_send" });
    expect(net.solBroadcasts).toHaveLength(0);
  });

  it("stops after the day's actions", async () => {
    const { actor } = await demoVisitor();
    for (let i = 0; i < DEMO_ACTIONS_PER_ACCOUNT_PER_DAY; i++) {
      const d = await createDraft(actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.001" });
      if (!d.ok) throw new Error(`draft ${i}: ${d.reason}`);
      expect(await demoConfirmSend(actor, d.send.sendId)).toMatchObject({ ok: true });
    }
    const d = await createDraft(actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.001" });
    if (!d.ok) throw new Error(`draft: ${d.reason}`);
    expect(await demoConfirmSend(actor, d.send.sendId)).toMatchObject({ ok: false, reason: "limit_daily" });
  });

  it("the normal submit still needs an approval: nothing a demo account sends can skip the signer", async () => {
    const { actor } = await demoVisitor();
    const d = await createDraft(actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.001" });
    if (!d.ok) throw new Error("draft refused");
    expect(await submitSend(actor, d.send.sendId, "AAAA")).toMatchObject({ ok: false });
    expect(net.solBroadcasts).toHaveLength(0);
  });

  it("never signs for a real account", async () => {
    const entropy = mnemonicToEntropy("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", wordlist);
    const ctx = await walletUser(entropy);
    const wallet = (await BeryvaWallet.findOne({ userId: ctx.userId }).lean())!;
    net.sol.set(wallet.addresses.sol, 1_000_000_000n);
    const d = await createDraft(ctx.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "address", value: OUTSIDE_SOL }, amount: "0.001" });
    if (!d.ok) throw new Error(`${d.reason}`);
    expect(await demoConfirmSend(ctx.actor, d.send.sendId)).toMatchObject({ ok: false, reason: "not_found" });
    const other = actorFor(ctx.actor.userId, await makeSession(ctx.actor.userId));
    expect(await demoConfirmSend(other, d.send.sendId)).toMatchObject({ ok: false, reason: "not_found" });
    expect(net.solBroadcasts).toHaveLength(0);
  });
});
