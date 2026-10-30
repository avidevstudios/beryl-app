import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { parseEther, parseUnits } from "viem";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { Types } from "mongoose";
import { NextRequest } from "next/server";
import { Message } from "@/models/Message";
import { Notification } from "@/models/Misc";
import { Block, Follow } from "@/models/Relationship";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaTransfer } from "@/models/beryva/BeryvaTransfer";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { syncFriendship } from "@/server/services/relationship.service";
import { findOrCreateChat } from "@/server/services/chat.service";
import { createGroup } from "@/server/services/group.service";
import { getMessages } from "@/server/services/message.service";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { createDraft, prepareSend, submitSend, type DraftInput } from "@/server/beryva/send/send.service";
import { inviteToBeryva, INVITE_TEXT, paymentStatus, chatPaymentMembers } from "@/server/beryva/send/chat-payments";
import { btcTransferOf, scanWallet } from "@/server/beryva/send/scan";
import { getTransfer, listHistory } from "@/server/beryva/send/history.service";
import { lockSession } from "@/server/beryva/lock/lock.service";
import { signSend } from "@/lib/beryva/keys/sign";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { makeUser, walletUser } from "@/tests/helpers/beryva-browser";

vi.mock("@/server/lib/session", () => ({ getCurrentSession: vi.fn(), getCurrentUserId: vi.fn() }));
import { getCurrentSession } from "@/server/lib/session";
import { GET as historyRoute } from "@/app/api/beryva/history/route";
import { GET as recipientRoute } from "@/app/api/beryva/recipients/route";
import { POST as draftRoute } from "@/app/api/beryva/sends/route";

// Phase I-5: crypto in chat (the payment bubble and who may see it, the
// invite), history and receipts (chain reads, filters, names), and the
// routes' gates.

const phrase = (p: string) => mnemonicToEntropy(p, wordlist);
const ABANDON = () => phrase("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
const JUNK = () => phrase("test test test test test test test test test test test junk");
const A = { evm: "0x9858EfFD232B4033E47d90003D41EC34EcaEda94", sol: "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk", btc: "tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl" };
const B = { evm: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", sol: "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96" };
const OUTSIDE = { evm: "0x58A57ed9d8d624cBD12e2C467D34787555bB1b25", sol: "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX", btc: "tb1qjgx204hxfwuse548jc34fjzg6ffq8pvrqwlex4" };

let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaTransfer.createIndexes(), Notification.createIndexes()]);
});
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  vi.stubEnv("BERYVA_ENABLED", "true");
  net = new FakeNetworks();
  setSendChainsForTests(net.chains());
});
afterEach(() => {
  setSendChainsForTests(null);
  vi.unstubAllEnvs();
});

async function friends(a: Types.ObjectId, b: Types.ObjectId) {
  await Follow.create({ followerId: a, followingId: b });
  await Follow.create({ followerId: b, followingId: a });
  await syncFriendship(a, b);
}

const key = () => randomUUID().replace(/-/g, "");

async function confirmAndSubmit(ctx: Awaited<ReturnType<typeof walletUser>>, input: DraftInput) {
  const d = await createDraft(ctx.actor, input);
  if (!d.ok) throw new Error(`${d.reason}: ${d.message}`);
  const p = await prepareSend(ctx.actor, d.send.sendId);
  if (!p.ok) throw new Error(p.reason);
  await ctx.browser.confirmWithPin("482913", d.send.sendId, p.prepared.unsigned.intentHash);
  const { signed } = signSend(ctx.browser.entropy, { asset: input.asset, payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: p.prepared.send.to, amount: p.prepared.send.amount } });
  const r = await submitSend(ctx.actor, d.send.sendId, signed);
  if (!r.ok) throw new Error(r.reason);
  return r.send;
}

describe("crypto in a 1:1 chat", () => {
  it("sends to the chat partner's BitKorra address and posts a payment bubble both sides see", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    await friends(sender.user._id, bob.user._id);
    const chat = await findOrCreateChat(sender.user._id, bob.user._id);
    if (!chat.ok) throw new Error("chat");
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(A.sol, 1n);
    const send = await confirmAndSubmit(sender, { idempotencyKey: key(), asset: "SOL", to: { kind: "user", userId: bob.userId }, amount: "0.5", chat: { chatId: chat.chatId } });
    expect(send).toMatchObject({ status: "pending", to: A.sol, recipient: { userId: bob.userId } });

    const msg = await Message.findOne({ chatId: new Types.ObjectId(chat.chatId), type: "payment" }).lean();
    expect(msg).toMatchObject({ text: "Sent 0.5 SOL", payment: { asset: "SOL", amount: "500000000" } });
    expect(msg!.payment!.recipientId.equals(bob.user._id)).toBe(true);
    // The recipient's history sees it, and the message view carries the payment pointer.
    const page = await getMessages(chat.chatId, bob.user._id);
    if (!page.ok) throw new Error("messages");
    expect(page.page.items[0]).toMatchObject({ type: "payment", payment: { paymentId: send.sendId, asset: "SOL", amount: "500000000" } });

    const forBob = await paymentStatus(bob.user._id, send.sendId);
    expect(forBob).toMatchObject({ status: "pending", isRecipient: true, isSender: false, transferId: expect.any(String) });
    const outsider = await makeUser();
    expect(await paymentStatus(outsider._id, send.sendId)).toBeNull();
  });

  it("refuses someone who isn't in the chat, and a chat you can't write in", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    const carol = await makeUser();
    await friends(sender.user._id, bob.user._id);
    const chat = await findOrCreateChat(sender.user._id, bob.user._id);
    if (!chat.ok) throw new Error("chat");
    net.sol.set(B.sol, 5_000_000_000n);
    expect(await createDraft(sender.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "user", userId: carol._id.toString() }, amount: "0.1", chat: { chatId: chat.chatId } })).toMatchObject({
      ok: false,
      reason: "not_in_chat",
    });
    await Block.create({ blockerId: bob.user._id, blockedId: sender.user._id });
    expect(await createDraft(sender.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "user", userId: bob.userId }, amount: "0.1", chat: { chatId: chat.chatId } })).toMatchObject({
      ok: false,
      reason: "cannot_message",
    });
  });

  it("says when the other person has no BitKorra wallet, and the invite goes in as a normal message", async () => {
    const sender = await walletUser(JUNK());
    const dana = await makeUser();
    await friends(sender.user._id, dana._id);
    const chat = await findOrCreateChat(sender.user._id, dana._id);
    if (!chat.ok) throw new Error("chat");
    net.sol.set(B.sol, 5_000_000_000n);
    const res = await createDraft(sender.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "user", userId: dana._id.toString() }, amount: "0.1", chat: { chatId: chat.chatId } });
    expect(res).toMatchObject({ ok: false, reason: "recipient_no_wallet", recipient: { userId: dana._id.toString() } });
    const members = await chatPaymentMembers(sender.user._id, { chatId: chat.chatId });
    expect(members).toMatchObject({ ok: true, members: [{ userId: dana._id.toString(), hasWallet: false }] });
    expect(await inviteToBeryva(sender.user._id, { chatId: chat.chatId })).toEqual({ ok: true });
    expect(await Message.findOne({ chatId: new Types.ObjectId(chat.chatId), text: INVITE_TEXT }).lean()).toBeTruthy();
  });
});

describe("crypto in a group", () => {
  it("pays the picked member; every member sees the bubble, only the two sides get a receipt", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    const eve = await makeUser();
    const group = await createGroup(sender.user._id, { name: "Trip", memberIds: [bob.user._id, eve._id] });
    if (!group.ok) throw new Error("group");
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(A.sol, 1n);
    const members = await chatPaymentMembers(sender.user._id, { groupId: group.groupId });
    expect(members.ok && members.members.map((m) => [m.userId, m.hasWallet])).toEqual(
      expect.arrayContaining([
        [bob.userId, true],
        [eve._id.toString(), false],
      ])
    );
    const send = await confirmAndSubmit(sender, { idempotencyKey: key(), asset: "SOL", to: { kind: "user", userId: bob.userId }, amount: "0.2", chat: { groupId: group.groupId } });
    expect(await Message.countDocuments({ groupId: new Types.ObjectId(group.groupId), type: "payment" })).toBe(1);
    expect(await paymentStatus(eve._id, send.sendId)).toMatchObject({ isSender: false, isRecipient: false, transferId: null });
    expect(await paymentStatus(bob.user._id, send.sendId)).toMatchObject({ isRecipient: true, transferId: expect.any(String) });
  });
});

describe("history from the chains", () => {
  it("reads Bitcoin transactions into in and out (change is not a send)", () => {
    const mine = new Set([A.btc, "tb1q9u62588spffmq4dzjxsr5l297znf3z6j5p2688"]);
    const incoming = btcTransferOf(
      { txid: "11".repeat(32), status: { confirmed: true, block_height: 99, block_time: 1_700_000_000 }, vin: [{ txid: "x", vout: 0, prevout: { scriptpubkey_address: OUTSIDE.btc, value: 50_000 } }], vout: [{ scriptpubkey_address: A.btc, value: 20_000 }, { scriptpubkey_address: OUTSIDE.btc, value: 29_000 }] },
      mine,
      100
    );
    expect(incoming).toMatchObject({ direction: "in", amount: 20_000n, fromAddress: OUTSIDE.btc, toAddress: A.btc, status: "confirmed", confirmations: 2 });
    const outgoing = btcTransferOf(
      {
        txid: "22".repeat(32),
        status: { confirmed: false },
        fee: 300,
        vin: [{ txid: "y", vout: 1, prevout: { scriptpubkey_address: A.btc, value: 100_000 } }],
        vout: [{ scriptpubkey_address: OUTSIDE.btc, value: 30_000 }, { scriptpubkey_address: "tb1q9u62588spffmq4dzjxsr5l297znf3z6j5p2688", value: 69_700 }],
      },
      mine,
      100
    );
    expect(outgoing).toMatchObject({ direction: "out", amount: 30_000n, toAddress: OUTSIDE.btc, fee: 300n, status: "pending" });
  });

  it("files SOL, BTC and USDC transfers from outside Beryl once, and announces only arrivals after the first read", async () => {
    const ctx = await walletUser(ABANDON());
    const evm = A.evm.toLowerCase();
    // Old arrivals (before the first read) are listed but not announced.
    const old = Math.floor(Date.now() / 1000) - 3600;
    net.solSignatures.set(A.sol, [{ signature: "sigOld", blockTime: old, failed: false }]);
    net.solTransfers.set("sigOld", { transfers: [{ from: OUTSIDE.sol, to: A.sol, lamports: 1_000_000n }], fee: 5000n, feePayer: OUTSIDE.sol, blockTime: old, failed: false });
    await scanWallet(ctx.user._id, { force: true });
    expect(await BeryvaTransfer.countDocuments({ userId: ctx.user._id, asset: "SOL", direction: "in" })).toBe(1);
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment" })).toBe(0);

    const now = Math.floor(Date.now() / 1000) + 5;
    net.solSignatures.set(A.sol, [{ signature: "sigNew", blockTime: now, failed: false }, { signature: "sigOld", blockTime: old, failed: false }]);
    net.solTransfers.set("sigNew", { transfers: [{ from: OUTSIDE.sol, to: A.sol, lamports: 2_000_000n }], fee: 5000n, feePayer: OUTSIDE.sol, blockTime: now, failed: false });
    net.btcAddressTxs.set(A.btc, [
      { txid: "33".repeat(32), status: { confirmed: true, block_height: net.btcTip, block_time: now }, vin: [{ txid: "z", vout: 0, prevout: { scriptpubkey_address: OUTSIDE.btc, value: 90_000 } }], vout: [{ scriptpubkey_address: A.btc, value: 40_000 }] },
    ]);
    const wallet = await BeryvaWallet.findOne({ userId: ctx.user._id }).lean();
    net.usdcLogs.push({ hash: `0x${"44".repeat(32)}`, from: OUTSIDE.evm, to: evm, amount: parseUnits("12.5", 6), blockNumber: BigInt((wallet?.scan?.usdcBlock ?? 0) + 1) });
    net.evmTip = BigInt((wallet?.scan?.usdcBlock ?? 0) + 2);
    await scanWallet(ctx.user._id, { force: true });
    await scanWallet(ctx.user._id, { force: true });
    const rows = await BeryvaTransfer.find({ userId: ctx.user._id }).lean();
    expect(rows.map((r) => `${r.asset}:${r.direction}:${r.amount}`).sort()).toEqual(["BTC:in:40000", "SOL:in:1000000", "SOL:in:2000000", "USDC:in:12500000"]);
    expect(await Notification.countDocuments({ userId: ctx.user._id, type: "beryva_payment", detail: /^received\|/ })).toBe(2 + 1);
  });

  it("lists newest first with asset and direction filters and pages; the receipt names Beryl people (never across a block)", async () => {
    const sender = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    net.eth.set(B.evm.toLowerCase(), parseEther("2"));
    net.sol.set(B.sol, 5_000_000_000n);
    net.sol.set(A.sol, 1n);
    await confirmAndSubmit(sender, { idempotencyKey: key(), asset: "ETH", to: { kind: "address", value: OUTSIDE.evm }, amount: "0.1" });
    await confirmAndSubmit(sender, { idempotencyKey: key(), asset: "SOL", to: { kind: "username", value: bob.user.username }, amount: "0.3" });
    const all = await listHistory(sender.actor, {});
    if (!all.ok) throw new Error(all.reason);
    expect(all.items.map((i) => i.asset)).toEqual(["SOL", "ETH"]);
    expect(all.items[0]).toMatchObject({ direction: "out", counterparty: { userId: bob.userId }, status: "pending" });
    const onlyEth = await listHistory(sender.actor, { asset: "ETH" });
    expect(onlyEth.ok && onlyEth.items.map((i) => i.asset)).toEqual(["ETH"]);
    const received = await listHistory(sender.actor, { direction: "in" });
    expect(received.ok && received.items).toEqual([]);
    const first = await listHistory(sender.actor, { limit: 1 });
    if (!first.ok || !first.nextCursor) throw new Error("expected a second page");
    const second = await listHistory(sender.actor, { limit: 1, cursor: first.nextCursor });
    expect(second.ok && second.items.map((i) => i.asset)).toEqual(["ETH"]);

    const bobsHistory = await listHistory(bob.actor, {});
    if (!bobsHistory.ok) throw new Error(bobsHistory.reason);
    const receipt = await getTransfer(bob.actor, bobsHistory.items[0]!.transferId);
    expect(receipt).toMatchObject({ ok: true, transfer: { direction: "in", amountFormatted: "0.3", counterparty: { userId: sender.userId }, explorerUrl: expect.stringContaining("explorer.solana.com/tx/") } });
    await Block.create({ blockerId: bob.user._id, blockedId: sender.user._id });
    expect(await getTransfer(bob.actor, bobsHistory.items[0]!.transferId)).toMatchObject({ ok: true, transfer: { counterparty: null } });
    // Someone else's row is "not found".
    expect(await getTransfer(sender.actor, bobsHistory.items[0]!.transferId)).toEqual({ ok: false, reason: "not_found" });
  });

  it("needs the Wallet area unlocked", async () => {
    const ctx = await walletUser(JUNK());
    await lockSession(ctx.userId, ctx.sessionId);
    expect(await listHistory(ctx.actor, {})).toEqual({ ok: false, reason: "locked" });
  });
});

describe("routes", () => {
  const asSession = (userId: string, sessionId: string) => vi.mocked(getCurrentSession).mockResolvedValue({ userId, sessionId } as never);

  it("answer 404 when BitKorra is off, and validate input", async () => {
    const ctx = await walletUser(JUNK());
    asSession(ctx.userId, ctx.sessionId);
    vi.stubEnv("BERYVA_ENABLED", "false");
    expect((await historyRoute(new NextRequest("https://beryl.example/api/beryva/history"))).status).toBe(404);
    vi.stubEnv("BERYVA_ENABLED", "true");
    expect((await historyRoute(new NextRequest("https://beryl.example/api/beryva/history?asset=DOGE"))).status).toBe(400);
    const bad = await draftRoute(new NextRequest("https://beryl.example/api/beryva/sends", { method: "POST", body: JSON.stringify({ asset: "ETH", amount: "1", to: { kind: "address", value: "x" }, idempotencyKey: "short", extra: 1 }) }));
    expect(bad.status).toBe(400);
  });

  it("history answers 423 while locked; the username lookup is rate-limited", async () => {
    const ctx = await walletUser(JUNK());
    const bob = await walletUser(ABANDON());
    asSession(ctx.userId, ctx.sessionId);
    await lockSession(ctx.userId, ctx.sessionId);
    expect((await historyRoute(new NextRequest("https://beryl.example/api/beryva/history"))).status).toBe(423);
    let last = 200;
    for (let i = 0; i < 31; i++) {
      last = (await recipientRoute(new NextRequest(`https://beryl.example/api/beryva/recipients?username=${bob.user.username}&asset=ETH`))).status;
    }
    expect(last).toBe(429);
  });
});
