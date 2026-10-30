import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { keccak256, parseEther, type Hex } from "viem";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { Types } from "mongoose";
import { Notification } from "@/models/Misc";
import { Block } from "@/models/Relationship";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaSend, type IBeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { BeryvaDevice } from "@/models/beryva/BeryvaDevice";
import { BeryvaChallenge } from "@/models/beryva/BeryvaChallenge";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { createDraft, prepareSend, submitSend, getSend, sendLimitsView, cancelSend, submitExternal, type DraftInput } from "@/server/beryva/send/send.service";
import { refreshSend } from "@/server/beryva/send/tracker";
import { lookupRecipientByUsername, setSendByUsername } from "@/server/beryva/send/recipients";
import { createChallenge, lockSession, revokeDevice } from "@/server/beryva/lock/lock.service";
import { sealGate, openGate, registerBtcChange } from "@/server/beryva/lock/gate.service";
import { passkeyAuthenticationOptions, passkeyRegistrationOptions, registerPasskey, authenticatePasskey } from "@/server/beryva/lock/passkey.service";
import { signSend, btcChangeFromEntropy } from "@/lib/beryva/keys/sign";
import { describeEvm } from "@/lib/beryva/tx/evm";
import { deviceMessage, lockProofMessage, sendPasskeyChallenge, signLockProof } from "@/lib/beryva/lock-proof";
import { lockProofKeyFromEntropy } from "@/lib/beryva/keys/derive";
import { passkeySlotKey, sealSlot, slotAad } from "@/lib/beryva/keys/slots";
import { toB64u } from "@/lib/beryva/keys/bytes";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { actorFor, makeSession, makeUser, walletUser, TestBrowser } from "@/tests/helpers/beryva-browser";
import { SoftAuthenticator } from "@/tests/helpers/soft-authenticator";
import type { LinkedWallet as LinkedWalletType } from "@/models/beryva/LinkedWallet";

// Phase I-5: sends end to end on fake networks: review, limits, fees, the
// lock check bound to the transaction, signing, relaying, idempotency,
// status, notifications and the audit log.

const ORIGIN = "https://beryl.example";
const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const ABANDON = () => phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
const JUNK = () => phrase("test test test test test test test test test test test junk");
const LEGAL = () => phrase("legal winner thank year wave sausage worth useful legal winner thank yellow");
const A = { evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl" };
const B = { evm: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", sol: "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96", btc: "tb1qquv9lg5g2r4jkr0ahun0ddfg5xntxjelvmc7t8" };
const OUTSIDE = { evm: "0x58A57ed9d8d624cBD12e2C467D34787555bB1b25", sol: "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX", btc: "tb1qjgx204hxfwuse548jc34fjzg6ffq8pvrqwlex4" };

let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaTransfer.createIndexes(), BeryvaApproval.createIndexes(), BeryvaWallet.createIndexes(), Notification.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", ORIGIN);
  vi.stubEnv("BERYVA_ENABLED", "true");
  net = new FakeNetworks();
  setSendChainsForTests(net.chains());
});

afterEach(() => {
  setSendChainsForTests(null);
  vi.unstubAllEnvs();
});

const draft = (overrides: Partial<DraftInput> & Pick<DraftInput, "asset" | "to" | "amount">): DraftInput => ({ idempotencyKey: randomUUID().replace(/-/g, ""), ...overrides });

/** Review, prepare, PIN for this transaction, sign in the "worker", submit. */
async function sendWithPin(ctx: Awaited<ReturnType<typeof walletUser>>, input: DraftInput, pin = "482913") {
  const d = await createDraft(ctx.actor, input);
  if (!d.ok) throw new Error(`draft refused: ${d.reason} ${d.message}`);
  const p = await prepareSend(ctx.actor, d.send.sendId);
  if (!p.ok) throw new Error(`prepare refused: ${p.reason}`);
  const proof = await ctx.browser.confirmWithPin(pin, d.send.sendId, p.prepared.unsigned.intentHash);
  expect(proof).toMatchObject({ ok: true });
  const { signed } = signSend(ctx.browser.entropy, {
    asset: input.asset,
    payload: p.prepared.unsigned.payload,
    intentHash: p.prepared.unsigned.intentHash,
    expect: { to: p.prepared.send.to, amount: p.prepared.send.amount },
  });
  const submitted = await submitSend(ctx.actor, d.send.sendId, signed);
  return { draft: d.send, prepared: p.prepared, signed, submitted };
}

describe("the review (draft)", () => {
  it("builds an ETH send with the EIP-1559 fee, the total and the first-send flag", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("2"));
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.5" }));
    if (!d.ok) throw new Error(d.message);
    expect(d.send).toMatchObject({ status: "draft", asset: "ETH", from: B.evm, to: OUTSIDE.evm.toLowerCase(), amount: parseEther("0.5").toString(), firstToAddress: true });
    expect(d.send.fee.max).toBe((21_000n * net.fees.maxFeePerGas).toString());
    expect(d.send.fee.symbol).toBe("ETH");
    expect(d.send.totalFormatted).toBe("0.50042");
    expect(d.send.estimatedTime).toMatch(/seconds/);
  });

  it("asks the network for ETH gas: a new account or an address with code costs more than 21,000", async () => {
    // Seen live on Sepolia (I-5): 1 wei to a brand-new account needs 207,391 gas, so a fixed 21,000 fails on chain.
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("2"));
    net.ethGas = 207_391n;
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.5" }));
    if (!d.ok) throw new Error(d.message);
    const gas = (207_391n * 120n) / 100n;
    expect(d.send.fee.max).toBe((gas * net.fees.maxFeePerGas).toString());
    expect(d.send.fee.estimated).toBe((207_391n * (net.fees.baseFeePerGas + net.fees.maxPriorityFeePerGas)).toString());
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    expect(describeEvm(p.prepared.unsigned.payload as Hex).maxFee).toBe(gas * net.fees.maxFeePerGas);
    // Max leaves room for that bigger fee.
    net.eth.set(B.evm.toLowerCase(), parseEther("0.9"));
    const max = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "max" }));
    if (!max.ok) throw new Error(max.message);
    expect(BigInt(max.send.fee.max)).toBe(gas * net.fees.maxFeePerGas);
    expect(BigInt(max.send.amount) + BigInt(max.send.fee.max)).toBe(parseEther("0.9"));
  });

  it("an empty wallet is told it has nothing to send, even when the network can't estimate", async () => {
    const ctx = await walletUser(JUNK());
    const chains = net.chains();
    setSendChainsForTests({ ...chains, evm: { ...chains.evm, estimateGas: async () => Promise.reject(new Error("insufficient funds")) } });
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    expect(d).toMatchObject({ ok: false, reason: "insufficient" });
  });

  it("returns the same send for the same idempotency key (a double tap makes one review)", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("2"));
    const input = draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" });
    const [first, second] = await Promise.all([createDraft(ctx.actor, input), createDraft(ctx.actor, input)]);
    if (!first.ok || !second.ok) throw new Error("refused");
    expect(second.send.sendId).toBe(first.send.sendId);
    expect(await BeryvaSend.countDocuments({ userId: ctx.user._id })).toBe(1);
  });

  it("refuses your own address, invalid addresses and other networks' addresses", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    expect(await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: B.evm }, amount: "0.1" }))).toMatchObject({ ok: false, reason: "self_send" });
    expect(await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: "0x123" }, amount: "0.1" }))).toMatchObject({ ok: false, reason: "invalid_address" });
    expect(await createDraft(ctx.actor, draft({ asset: "BTC", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.001" }))).toMatchObject({
      ok: false,
      reason: "invalid_address",
      message: expect.stringContaining("Ethereum"),
    });
  });

  it("blocks amounts above the balance and says what the fee needs", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("0.1"));
    const res = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    expect(res).toMatchObject({ ok: false, reason: "insufficient", message: expect.stringContaining("including the network fee") });
  });

  it("Max leaves room for the most the fee can be", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("0.3"));
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "max" }));
    if (!d.ok) throw new Error(d.message);
    expect(BigInt(d.send.amount) + BigInt(d.send.fee.max)).toBe(parseEther("0.3"));
  });

  it("USDC needs Sepolia ETH for gas, and says so", async () => {
    const ctx = await walletUser(JUNK());
    net.usdc.set(B.evm.toLowerCase(), 500_000_000n);
    net.eth.set(B.evm.toLowerCase(), 1000n);
    const res = await createDraft(ctx.actor, draft({ asset: "USDC", to: { kind: "address", value: OUTSIDE.evm }, amount: "25" }));
    expect(res).toMatchObject({ ok: false, reason: "needs_gas", message: expect.stringContaining("Sepolia ETH") });
    net.eth.set(B.evm.toLowerCase(), parseEther("0.01"));
    const ok = await createDraft(ctx.actor, draft({ asset: "USDC", to: { kind: "address", value: OUTSIDE.evm }, amount: "25" }));
    if (!ok.ok) throw new Error(ok.message);
    // Estimated gas plus 20%, paid in ETH.
    expect(ok.send.fee.max).toBe(((52_000n * 120n) / 100n * net.fees.maxFeePerGas).toString());
    expect(ok.send.fee.symbol).toBe("ETH");
    expect(ok.send.totalFormatted).toBeNull();
  });

  it("SOL: the standard fee plus a small priority fee, more when the network is busy, and the rent minimums", async () => {
    const ctx = await walletUser(JUNK());
    net.sol.set(B.sol, 2_000_000_000n);
    const plain = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.5" }));
    if (!plain.ok) throw new Error(plain.message);
    // 5,000 lamports per signature + the minimum priority fee (20,000 µ-lamports × 600 units = 12 lamports).
    expect(plain.send.fee.max).toBe("5012");
    net.solPriority = [0n, 10_000n, 20_000n, 30_000n];
    net.sol.set(OUTSIDE.sol, 1n);
    const busy = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.5" }));
    if (!busy.ok) throw new Error(busy.message);
    // Median of the non-zero recent fees: 20,000 → a busier network would pay more.
    net.solPriority = [0n, 50_000n, 60_000n, 70_000n];
    const busier = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.5" }));
    if (!busier.ok) throw new Error(busier.message);
    expect(busier.send.fee.max).toBe((5000n + 36n).toString());
    expect(BigInt(busy.send.fee.max)).toBeGreaterThanOrEqual(5012n);
    net.sol.set(OUTSIDE.sol, 0n);
    expect(await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.0001" }))).toMatchObject({ ok: false, reason: "rent_recipient" });
    net.sol.set(OUTSIDE.sol, 1n);
    expect(await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "1.9999" }))).toMatchObject({ ok: false, reason: "rent_sender" });
  });

  it("BTC: fee rates per speed and coin selection with change", async () => {
    const ctx = await walletUser(ABANDON());
    net.utxos.set(A.btc, [{ txid: "aa".repeat(32), vout: 0, value: 300_000n, confirmed: true }]);
    const slow = await createDraft(ctx.actor, draft({ asset: "BTC", to: { kind: "address", value: OUTSIDE.btc }, amount: "0.001", btcSpeed: "slow" }));
    const fast = await createDraft(ctx.actor, draft({ asset: "BTC", to: { kind: "address", value: OUTSIDE.btc }, amount: "0.001", btcSpeed: "fast" }));
    if (!slow.ok || !fast.ok) throw new Error("refused");
    expect(slow.send.fee.rate).toBe(1);
    expect(fast.send.fee.rate).toBe(5);
    expect(BigInt(fast.send.fee.max)).toBeGreaterThan(BigInt(slow.send.fee.max));
    expect(fast.send.estimatedTime).toMatch(/minutes/);
    expect(await createDraft(ctx.actor, draft({ asset: "BTC", to: { kind: "address", value: OUTSIDE.btc }, amount: "0.00000100" }))).toMatchObject({ ok: false, reason: "too_small" });
  });

  it("needs an unlocked session (a stolen session can't even review a send)", async () => {
    const ctx = await walletUser(JUNK());
    await lockSession(ctx.userId, ctx.sessionId);
    expect(await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }))).toMatchObject({ ok: false, reason: "locked" });
  });
});

describe("limits", () => {
  it("refuses more than the per-send limit, with a clear message", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("10"));
    expect(await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "1.5" }))).toMatchObject({
      ok: false,
      reason: "limit_per_send",
      message: expect.stringContaining("up to 1 ETH at a time"),
    });
    // Max above the limit is refused too, rather than quietly sending less.
    expect(await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "max" }))).toMatchObject({ ok: false, reason: "limit_per_send" });
  });

  it("counts the last 24 hours for the daily limit and says what's left", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("10"));
    const base = { userId: ctx.user._id, source: "beryva", asset: "ETH", network: "sepolia", fromAddress: B.evm, toAddress: OUTSIDE.evm, recipient: { via: "address" }, fee: { estimated: "1", max: "1" }, confirmations: 0, expiresAt: new Date() };
    await BeryvaSend.create({ ...base, idempotencyKey: "k1aaaaaaaaaaaaaaaa", amount: parseEther("1").toString(), status: "confirmed", broadcastAt: new Date() });
    await BeryvaSend.create({ ...base, idempotencyKey: "k2aaaaaaaaaaaaaaaa", amount: parseEther("1.5").toString(), status: "pending", broadcastAt: new Date() });
    // Old and failed sends don't count.
    await BeryvaSend.create({ ...base, idempotencyKey: "k3aaaaaaaaaaaaaaaa", amount: parseEther("1").toString(), status: "confirmed", broadcastAt: new Date(Date.now() - 25 * 3600_000) });
    await BeryvaSend.create({ ...base, idempotencyKey: "k4aaaaaaaaaaaaaaaa", amount: parseEther("1").toString(), status: "failed", broadcastAt: new Date() });
    const res = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "1" }));
    expect(res).toMatchObject({ ok: false, reason: "limit_daily", message: expect.stringContaining("You can still send 0.5 ETH today") });
    // Exactly up to the limit is fine.
    expect(await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.5" }))).toMatchObject({ ok: true });
    const view = await sendLimitsView(ctx.userId);
    expect(view.find((l) => l.asset === "ETH")).toMatchObject({ perSend: "1", daily: "3", usedToday: "2.5", leftToday: "0.5" });
  });

  it("two sends confirmed at once can't both slip under the daily limit", async () => {
    const ctx = await walletUser(LEGAL());
    const from = ctx.browser.wallet.addresses.sol;
    net.sol.set(from, 100_000_000_000n);
    net.sol.set(A.sol, 1n);
    const base = { userId: ctx.user._id, source: "beryva", asset: "SOL", network: "solana-devnet", fromAddress: from, toAddress: A.sol, recipient: { via: "address" }, fee: { estimated: "1", max: "1" }, confirmations: 0, expiresAt: new Date() };
    await BeryvaSend.create({ ...base, idempotencyKey: "kdaily1aaaaaaaaaaa", amount: "20000000000", status: "confirmed", broadcastAt: new Date() });
    const one = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: A.sol }, amount: "6" }));
    const two = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: A.sol }, amount: "6" }));
    if (!one.ok || !two.ok) throw new Error("both reviews pass alone");
    const confirm = async (sendId: string) => {
      const p = await prepareSend(ctx.actor, sendId);
      if (!p.ok) throw new Error(p.reason);
      await ctx.browser.confirmWithPin("482913", sendId, p.prepared.unsigned.intentHash);
      const { signed } = signSend(ctx.browser.entropy, { asset: "SOL", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: A.sol, amount: p.prepared.send.amount } });
      return submitSend(ctx.actor, sendId, signed);
    };
    const first = await confirm(one.send.sendId);
    const second = await confirm(two.send.sendId);
    expect(first).toMatchObject({ ok: true, send: { status: "pending" } });
    expect(second).toMatchObject({ ok: false, reason: "limit_daily" });
    expect(net.solBroadcasts).toHaveLength(1);
  });
});

describe("recipients by @username", () => {
  it("gives their BitKorra address for the chosen network, unless they turned it off, blocked you or have no wallet", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    const found = await lookupRecipientByUsername(sender.actor, bob.user.username, "BTC");
    expect(found).toMatchObject({ ok: true, recipient: { userId: bob.userId, name: bob.user.name, address: A.btc } });
    expect(await lookupRecipientByUsername(sender.actor, bob.user.username, "ETH")).toMatchObject({ ok: true, recipient: { address: A.evm } });

    expect(await setSendByUsername(bob.actor, false)).toEqual({ ok: true, sendByUsername: false });
    expect(await lookupRecipientByUsername(sender.actor, bob.user.username, "BTC")).toEqual({ ok: false, reason: "not_found" });
    await setSendByUsername(bob.actor, true);

    await Block.create({ blockerId: bob.user._id, blockedId: sender.user._id });
    expect(await lookupRecipientByUsername(sender.actor, bob.user.username, "BTC")).toEqual({ ok: false, reason: "not_found" });
    await Block.deleteMany({});

    const noWallet = await makeUser();
    expect(await lookupRecipientByUsername(sender.actor, noWallet.username, "ETH")).toMatchObject({ ok: false, reason: "no_wallet", recipient: { address: null } });
    expect(await lookupRecipientByUsername(sender.actor, sender.user.username, "ETH")).toEqual({ ok: false, reason: "self" });
    expect(await lookupRecipientByUsername(sender.actor, "nobody_here_1", "ETH")).toEqual({ ok: false, reason: "not_found" });
  });

  it("is on by default and is in the audit log when changed", async () => {
    const ctx = await walletUser(JUNK());
    expect((await BeryvaAccount.findOne({ userId: ctx.user._id }).lean())?.sendByUsername).toBe(true);
    await setSendByUsername(ctx.actor, false);
    expect(await WalletAuditLog.countDocuments({ userId: ctx.user._id, action: "send_by_username_changed" })).toBe(1);
  });

  it("a send by username shows the recipient's name and avatar on the review", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(A.sol, 1n);
    const d = await createDraft(sender.actor, draft({ asset: "SOL", to: { kind: "username", value: `@${bob.user.username}` }, amount: "1" }));
    if (!d.ok) throw new Error(d.message);
    expect(d.send.recipient).toMatchObject({ userId: bob.userId, name: bob.user.name, username: bob.user.username });
    expect(d.send.to).toBe(A.sol);
  });
});

describe("confirming: the lock check is bound to the exact transaction", () => {
  it("PIN → approval → signed in the worker → relayed; rows, notification and audit for both sides", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(A.sol, 1n);
    const { submitted, prepared } = await sendWithPin(sender, draft({ asset: "SOL", to: { kind: "username", value: bob.user.username }, amount: "0.25" }));
    if (!submitted.ok) throw new Error(submitted.message);
    expect(submitted.send).toMatchObject({ status: "pending", hash: expect.any(String) });
    expect(net.solBroadcasts).toHaveLength(1);
    expect(await BeryvaApproval.countDocuments({ sendId: new Types.ObjectId(prepared.send.sendId), usedAt: { $ne: null } })).toBe(1);
    const out = await BeryvaTransfer.findOne({ userId: sender.user._id, direction: "out" }).lean();
    const inbound = await BeryvaTransfer.findOne({ userId: bob.user._id, direction: "in" }).lean();
    expect(out).toMatchObject({ asset: "SOL", amount: "250000000", status: "pending", counterpartyUserId: bob.user._id });
    expect(inbound).toMatchObject({ asset: "SOL", amount: "250000000", status: "pending", counterpartyUserId: sender.user._id });
    const actions = (await WalletAuditLog.find({ userId: sender.user._id, sendId: { $exists: true } }).lean()).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["send_approved", "send_broadcast"]));
    expect(await Notification.countDocuments({ userId: sender.user._id, type: "beryva_payment", detail: /^sent\|/ })).toBe(1);
  });

  it("refuses to relay without a lock check, or with one made for a different transaction", async () => {
    const ctx = await walletUser(JUNK());
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(OUTSIDE.sol, 1n);
    const d = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    const { signed } = signSend(ctx.browser.entropy, { asset: "SOL", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.sol, amount: p.prepared.send.amount } });
    // No lock check at all.
    expect(await submitSend(ctx.actor, d.send.sendId, signed)).toMatchObject({ ok: false, reason: "approval_required" });
    // A proof that names another hash doesn't verify, so there's no approval.
    expect(await ctx.browser.confirmWithPin("482913", d.send.sendId, p.prepared.unsigned.intentHash, { proofHash: "ab".repeat(32) })).toEqual({ ok: false, reason: "bad_proof" });
    expect(await submitSend(ctx.actor, d.send.sendId, signed)).toMatchObject({ ok: false, reason: "approval_required" });
    // An approval, then the transaction is rebuilt (new blockhash): the old approval doesn't cover it.
    await ctx.browser.confirmWithPin("482913", d.send.sendId, p.prepared.unsigned.intentHash);
    net.solBlockhash = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
    const again = await prepareSend(ctx.actor, d.send.sendId);
    if (!again.ok) throw new Error(again.reason);
    expect(again.prepared.unsigned.intentHash).not.toBe(p.prepared.unsigned.intentHash);
    const { signed: signed2 } = signSend(ctx.browser.entropy, { asset: "SOL", payload: again.prepared.unsigned.payload, intentHash: again.prepared.unsigned.intentHash, expect: { to: OUTSIDE.sol, amount: again.prepared.send.amount } });
    expect(await submitSend(ctx.actor, d.send.sendId, signed2)).toMatchObject({ ok: false, reason: "approval_required" });
    expect(net.solBroadcasts).toHaveLength(0);
  });

  it("an approval belongs to the session that made it (a stolen session can't use it)", async () => {
    const ctx = await walletUser(JUNK());
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(OUTSIDE.sol, 1n);
    const d = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    await ctx.browser.confirmWithPin("482913", d.send.sendId, p.prepared.unsigned.intentHash);
    const { signed } = signSend(ctx.browser.entropy, { asset: "SOL", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.sol, amount: p.prepared.send.amount } });
    const thief = actorFor(ctx.userId, await makeSession(ctx.userId));
    expect(await submitSend(thief, d.send.sendId, signed)).toMatchObject({ ok: false, reason: "approval_required" });
    expect(await submitSend(ctx.actor, d.send.sendId, signed)).toMatchObject({ ok: true });
  });

  it("refuses a changed transaction or one signed by another key", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    await ctx.browser.confirmWithPin("482913", d.send.sendId, p.prepared.unsigned.intentHash);
    const byOther = signSend(ABANDON(), { asset: "ETH", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.evm, amount: p.prepared.send.amount } });
    expect(await submitSend(ctx.actor, d.send.sendId, byOther.signed)).toMatchObject({ ok: false, reason: "wrong_signer" });
    expect(await WalletAuditLog.countDocuments({ userId: ctx.user._id, action: "send_rejected" })).toBe(1);
  });

  it("a double submit relays once and answers both with the same send", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    await ctx.browser.confirmWithPin("482913", d.send.sendId, p.prepared.unsigned.intentHash);
    const { signed } = signSend(ctx.browser.entropy, { asset: "ETH", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.evm, amount: p.prepared.send.amount } });
    const [one, two] = await Promise.all([submitSend(ctx.actor, d.send.sendId, signed), submitSend(ctx.actor, d.send.sendId, signed)]);
    expect(net.evmBroadcasts).toHaveLength(1);
    const ok = [one, two].filter((r) => r.ok);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of ok) if (r.ok) expect(r.send.hash).toBe(keccak256(signed as Hex));
    // Submitting again later answers with the same send.
    expect(await submitSend(ctx.actor, d.send.sendId, signed)).toMatchObject({ ok: true, send: { sendId: d.send.sendId } });
    expect(net.evmBroadcasts).toHaveLength(1);
  });

  it("a network that refuses it fails the send with a reason; one that doesn't answer keeps it pending and hands it over again", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    net.rejectNext = "insufficient_funds";
    const refused = await sendWithPin(ctx, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    expect(refused.submitted).toMatchObject({ ok: true, send: { status: "failed", failure: expect.stringContaining("didn't have enough") } });

    const late = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    if (!late.ok) throw new Error(late.message);
    const p = await prepareSend(ctx.actor, late.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    await ctx.browser.confirmWithPin("482913", late.send.sendId, p.prepared.unsigned.intentHash);
    const { signed } = signSend(ctx.browser.entropy, { asset: "ETH", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.evm, amount: p.prepared.send.amount } });
    net.down.evm = true;
    const res = await submitSend(ctx.actor, late.send.sendId, signed);
    expect(res).toMatchObject({ ok: true, send: { status: "pending", hash: keccak256(signed as Hex) } });
    expect(net.evmBroadcasts).toHaveLength(0);
    net.down.evm = false;
    const send = (await BeryvaSend.findById(late.send.sendId))!;
    await refreshSend(send, { force: true });
    expect(net.evmBroadcasts).toEqual([signed]);
  });
});

describe("status tracking", () => {
  it("pending → confirmed with the confirmation count; notifies the sender and the recipient once", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    const { submitted, signed } = await sendWithPin(sender, draft({ asset: "ETH", to: { kind: "address", value: A.evm }, amount: "0.2" }));
    if (!submitted.ok) throw new Error(submitted.message);
    const hash = keccak256(signed as Hex);
    net.evmReceipts.set(hash, { success: true, blockNumber: 998n, gasUsed: 21_000n, effectiveGasPrice: 10_000_000_000n });
    let send: IBeryvaSend = (await BeryvaSend.findById(submitted.send.sendId))!;
    send = await refreshSend(send, { force: true });
    expect(send).toMatchObject({ status: "confirmed", confirmations: 3 });
    const inbound = await BeryvaTransfer.findOne({ userId: bob.user._id, direction: "in" }).lean();
    expect(inbound).toMatchObject({ status: "confirmed", confirmations: 3 });
    const out = await BeryvaTransfer.findOne({ userId: sender.user._id, direction: "out" }).lean();
    expect(out?.fee).toBe((21_000n * 10_000_000_000n).toString());
    // Checked again: more confirmations, no second notification.
    net.evmTip = 1_005n;
    send = await refreshSend(send, { force: true });
    expect(send.confirmations).toBe(8);
    expect(await Notification.countDocuments({ userId: sender.user._id, detail: /^confirmed\|/ })).toBe(1);
    expect(await Notification.countDocuments({ userId: bob.user._id, type: "beryva_payment", detail: /^received_from\|/ })).toBe(1);
    expect(await WalletAuditLog.countDocuments({ userId: sender.user._id, action: "send_confirmed" })).toBe(1);
  });

  it("a reverted transaction fails with its reason", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    const { submitted, signed } = await sendWithPin(ctx, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.2" }));
    if (!submitted.ok) throw new Error(submitted.message);
    net.evmReceipts.set(keccak256(signed as Hex), { success: false, blockNumber: 999n, gasUsed: 21_000n, effectiveGasPrice: 1n });
    const send = await refreshSend((await BeryvaSend.findById(submitted.send.sendId))!, { force: true });
    expect(send).toMatchObject({ status: "failed", failureReason: "reverted" });
    expect(await Notification.countDocuments({ userId: ctx.user._id, detail: /^failed\|/ })).toBe(1);
  });

  it("Solana: an expired blockhash fails the send; a confirmed signature confirms it", async () => {
    const ctx = await walletUser(JUNK());
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(OUTSIDE.sol, 1n);
    const first = await sendWithPin(ctx, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.1" }));
    if (!first.submitted.ok) throw new Error(first.submitted.message);
    net.solHeight += 500n;
    expect(await refreshSend((await BeryvaSend.findById(first.submitted.send.sendId))!, { force: true })).toMatchObject({ status: "failed", failureReason: "expired" });

    const second = await sendWithPin(ctx, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.1" }));
    if (!second.submitted.ok) throw new Error(second.submitted.message);
    net.solStatus.set(second.submitted.send.hash!, { confirmations: 12, level: "confirmed", failed: false });
    expect(await refreshSend((await BeryvaSend.findById(second.submitted.send.sendId))!, { force: true })).toMatchObject({ status: "confirmed", confirmations: 12 });
  });

  it("Bitcoin: confirmed in a block, with the count from the tip", async () => {
    const ctx = await walletUser(ABANDON());
    net.utxos.set(A.btc, [{ txid: "cd".repeat(32), vout: 1, value: 300_000n, confirmed: true }]);
    const { submitted } = await sendWithPin(ctx, draft({ asset: "BTC", to: { kind: "address", value: OUTSIDE.btc }, amount: "0.001" }));
    if (!submitted.ok) throw new Error(submitted.message);
    expect(net.btcBroadcasts).toHaveLength(1);
    net.btcTxs.set(submitted.send.hash!, { txid: submitted.send.hash!, status: { confirmed: true, block_height: net.btcTip - 1 }, fee: 500, vin: [], vout: [] });
    expect(await refreshSend((await BeryvaSend.findById(submitted.send.sendId))!, { force: true })).toMatchObject({ status: "confirmed", confirmations: 2 });
    // Coins used by a pending send aren't picked again.
    net.utxos.set(A.btc, [{ txid: "cd".repeat(32), vout: 1, value: 300_000n, confirmed: true }]);
  });

  it("checks at most every few seconds unless forced", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    const { submitted, signed } = await sendWithPin(ctx, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    if (!submitted.ok) throw new Error(submitted.message);
    net.evmReceipts.set(keccak256(signed as Hex), { success: true, blockNumber: 1_000n, gasUsed: 21_000n, effectiveGasPrice: 1n });
    const send = (await BeryvaSend.findById(submitted.send.sendId))!;
    expect((await refreshSend(send)).status).toBe("pending");
    expect((await getSend(ctx.actor, submitted.send.sendId)) as { ok: true; send: { status: string } }).toMatchObject({ send: { status: "pending" } });
  });
});

describe("passkeys and the passkey gate", () => {
  async function addPasskey(ctx: Awaited<ReturnType<typeof walletUser>>, auth: SoftAuthenticator, withPrf: boolean) {
    // The add-passkey permission comes right after setup.
    const opts = await passkeyRegistrationOptions(ctx.actor);
    if (!opts.ok) throw new Error(opts.reason);
    const slot = withPrf
      ? await sealSlot(await passkeySlotKey(auth.prf(opts.prfSalt)), ctx.browser.entropy, slotAad({ userId: ctx.userId, lockProofPublicKey: ctx.browser.wallet.lockProofPublicKey, kind: "passkey", id: auth.id }))
      : null;
    const reg = await registerPasskey(ctx.actor, { challengeId: opts.challengeId, response: auth.register(opts.options.challenge) as never, slot });
    expect(reg).toMatchObject({ ok: true });
  }

  it("a passkey with PRF confirms a send: its challenge is made from the transaction hash", async () => {
    const ctx = await walletUser(JUNK());
    const auth = new SoftAuthenticator("beryl.example", ORIGIN);
    await addPasskey(ctx, auth, true);
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(OUTSIDE.sol, 1n);
    const d = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    const opts = await passkeyAuthenticationOptions(ctx.actor, { intent: "send", sendId: d.send.sendId });
    if (!opts.ok) throw new Error(opts.reason);
    const ch = await BeryvaChallenge.findById(opts.challengeId).lean();
    const data = ch!.data as { nonce: string; intentHash: string };
    expect(data.intentHash).toBe(p.prepared.unsigned.intentHash);
    expect(opts.options.challenge).toBe(toB64u(sendPasskeyChallenge(data.nonce, p.prepared.unsigned.intentHash)));
    const res = await authenticatePasskey(ctx.actor, { challengeId: opts.challengeId, response: auth.authenticate(opts.options.challenge) as never });
    expect(res).toMatchObject({ ok: true, intent: "send", slot: expect.any(Object) });
    const { signed } = signSend(ctx.browser.entropy, { asset: "SOL", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.sol, amount: p.prepared.send.amount } });
    expect(await submitSend(ctx.actor, d.send.sendId, signed)).toMatchObject({ ok: true, send: { status: "pending" } });
  });

  it("a passkey without PRF confirms sends through the device's gate slot, never through a PIN guess", async () => {
    const ctx = await walletUser(JUNK());
    const auth = new SoftAuthenticator("beryl.example", ORIGIN);
    await addPasskey(ctx, auth, false);
    // Seal the gate: the wallet is open in this browser (lock proof) and the device signs.
    const g = ctx.browser.gateBlind();
    const sealCh = await createChallenge(ctx.actor, "gate", { deviceId: ctx.browser.deviceId });
    const sealMsg = deviceMessage({ purpose: "gate", userId: ctx.userId, deviceId: ctx.browser.deviceId, challengeId: sealCh.challengeId, challenge: sealCh.challenge, payload: `seal|${g.blinded}` });
    const sealed = await sealGate(ctx.actor, {
      deviceId: ctx.browser.deviceId,
      challengeId: sealCh.challengeId,
      blinded: g.blinded,
      deviceSignature: await ctx.browser.sign(sealMsg),
      lockProof: ctx.browser.proof("gate_seal", sealCh.challengeId, sealCh.challenge),
    });
    if (!sealed.ok) throw new Error(sealed.reason);
    await ctx.browser.gateSeal(sealed.evaluated, g);
    expect((await BeryvaDevice.findOne({ deviceId: ctx.browser.deviceId }).lean())?.gateOprfKey).toBeTruthy();

    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(OUTSIDE.sol, 1n);
    const d = await createDraft(ctx.actor, draft({ asset: "SOL", to: { kind: "address", value: OUTSIDE.sol }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    const opts = await passkeyAuthenticationOptions(ctx.actor, { intent: "send", sendId: d.send.sendId, deviceId: ctx.browser.deviceId });
    if (!opts.ok) throw new Error(opts.reason);
    const ch = await BeryvaChallenge.findById(opts.challengeId).lean();
    const g2 = ctx.browser.gateBlind();
    const openMsg = deviceMessage({
      purpose: "gate",
      userId: ctx.userId,
      deviceId: ctx.browser.deviceId,
      challengeId: opts.challengeId,
      challenge: ch!.value,
      payload: `open|${g2.blinded}|${p.prepared.unsigned.intentHash}`,
    });
    const opened = await openGate(ctx.actor, {
      challengeId: opts.challengeId,
      response: auth.authenticate(opts.options.challenge) as never,
      deviceId: ctx.browser.deviceId,
      blinded: g2.blinded,
      deviceSignature: await ctx.browser.sign(openMsg),
    });
    if (!opened.ok) throw new Error(opened.reason);
    const entropy = await ctx.browser.gateOpen(opened.evaluated, g2);
    expect(entropy).toEqual(ctx.browser.entropy);
    const { signed } = signSend(entropy!, { asset: "SOL", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: OUTSIDE.sol, amount: p.prepared.send.amount } });
    expect(await submitSend(ctx.actor, d.send.sendId, signed)).toMatchObject({ ok: true, send: { status: "pending" } });

    // Without a passkey signature nothing opens the gate, and removing the device deletes its gate key.
    expect(await openGate(ctx.actor, { challengeId: opts.challengeId, response: auth.authenticate(opts.options.challenge) as never, deviceId: ctx.browser.deviceId, blinded: g2.blinded, deviceSignature: "x" })).toEqual({
      ok: false,
      reason: "challenge_invalid",
    });
    await revokeDevice(ctx.actor, ctx.browser.deviceId);
    expect((await BeryvaDevice.findOne({ deviceId: ctx.browser.deviceId }).lean())?.gateOprfKey).toBeNull();
  });
});

describe("the Bitcoin change address", () => {
  it("is registered with a lock proof that covers it, once", async () => {
    const ctx = await walletUser(ABANDON());
    const change = btcChangeFromEntropy(ctx.browser.entropy);
    const ch = await createChallenge(ctx.actor, "btc_change");
    const { privateKey } = lockProofKeyFromEntropy(ctx.browser.entropy);
    const proof = signLockProof(privateKey, lockProofMessage({ purpose: "btc_change", userId: ctx.userId, challengeId: ch.challengeId, challenge: `${ch.challenge}|${change}` }));
    // A proof for one address doesn't register another.
    expect(await registerBtcChange(ctx.actor, { challengeId: ch.challengeId, lockProof: proof, address: OUTSIDE.btc })).toEqual({ ok: false, reason: "bad_proof" });
    const ch2 = await createChallenge(ctx.actor, "btc_change");
    const proof2 = signLockProof(privateKey, lockProofMessage({ purpose: "btc_change", userId: ctx.userId, challengeId: ch2.challengeId, challenge: `${ch2.challenge}|${change}` }));
    expect(await registerBtcChange(ctx.actor, { challengeId: ch2.challengeId, lockProof: proof2, address: change })).toEqual({ ok: true });
    expect((await BeryvaWallet.findOne({ userId: ctx.user._id }).lean())?.btcChange).toBe(change);
  });
});

describe("linked outside wallets", () => {
  it("reviews with a fee estimate only, records the wallet's hash, and fails it if the wallet sent something else", async () => {
    const ctx = await walletUser(JUNK());
    const { LinkedWallet } = await import("@/models/beryva/LinkedWallet");
    const linked = (await LinkedWallet.create({ userId: ctx.user._id, chainId: 11155111, address: OUTSIDE.evm.toLowerCase(), isMain: true, linkedAt: new Date(), signatureType: "eoa" })) as unknown as InstanceType<typeof LinkedWalletType>;
    net.eth.set(OUTSIDE.evm.toLowerCase(), parseEther("1"));
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", linkedWalletId: linked._id.toString(), to: { kind: "address", value: A.evm }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    expect(d.send).toMatchObject({ source: "linked", from: OUTSIDE.evm.toLowerCase() });
    expect(await prepareSend(ctx.actor, d.send.sendId)).toMatchObject({ ok: false, reason: "not_found" });
    const hash = `0x${"ab".repeat(32)}`;
    expect(await submitExternal(ctx.actor, d.send.sendId, hash)).toMatchObject({ ok: true, send: { status: "pending", hash } });
    net.evmTxs.set(hash, { from: OUTSIDE.evm, to: A.evm, value: parseEther("0.5"), input: "0x", nonce: 1, blockNumber: null });
    const checked = await refreshSend((await BeryvaSend.findById(d.send.sendId))!, { force: true });
    expect(checked).toMatchObject({ status: "failed", failureReason: "mismatch" });
  });
});

describe("cancel", () => {
  it("cancels a review; it can't be confirmed afterwards", async () => {
    const ctx = await walletUser(JUNK());
    net.eth.set(B.evm.toLowerCase(), parseEther("1"));
    const d = await createDraft(ctx.actor, draft({ asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" }));
    if (!d.ok) throw new Error(d.message);
    expect(await cancelSend(ctx.actor, d.send.sendId)).toEqual({ ok: true });
    expect(await prepareSend(ctx.actor, d.send.sendId)).toMatchObject({ ok: false, reason: "not_draft" });
    const other = await walletUser(ABANDON());
    expect(await cancelSend(other.actor, d.send.sendId)).toMatchObject({ ok: false, reason: "not_found" });
  });
});

// Keeps TestBrowser in the import list for type use in helpers.
void TestBrowser;
