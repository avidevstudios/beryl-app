import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";

vi.mock("@/server/lib/session", () => ({ getCurrentSession: vi.fn() }));

import { User } from "@/models/User";
import { Notification, Session } from "@/models/Misc";
import { BeryvaAccount } from "@/models/beryva/BeryvaAccount";
import { LinkedWallet } from "@/models/beryva/LinkedWallet";
import { WalletLinkNonce } from "@/models/beryva/WalletLinkNonce";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import { getCurrentSession } from "@/server/lib/session";
import { getBeryvaAccount, openBeryva } from "@/server/beryva/account.service";
import { clearBalanceCacheForTests, linkWallet, listWallets, requestLinkMessage, unlinkWallet, updateWallet, walletBalances } from "@/server/beryva/wallet.service";
import { buildLinkMessage, LINK_STATEMENT } from "@/server/beryva/siwe";
import { ChainUnavailableError, setChainReaderForTests, type ChainReader } from "@/server/beryva/chain-reader";
import { getLastCapturedEmail } from "@/server/services/email/email-provider";
import { clearCapturedRealtimeEvents, getCapturedRealtimeEvents } from "@/server/services/realtime/realtime-provider";
import { listNotifications } from "@/server/services/notification.service";
import { GET as accountRoute } from "@/app/api/beryva/account/route";
import { POST as openRoute } from "@/app/api/beryva/account/open/route";
import { POST as nonceRoute } from "@/app/api/beryva/wallets/nonce/route";
import { GET as listRoute, POST as linkRoute } from "@/app/api/beryva/wallets/route";
import { DELETE as unlinkRoute } from "@/app/api/beryva/wallets/[walletId]/route";
import { GET as balancesRoute } from "@/app/api/beryva/wallets/balances/route";
import { NextRequest } from "next/server";
import { MAX_LINKED_WALLETS, TESTNET_NOTICE_VERSION } from "@/lib/beryva/limits";

const ctx = { sessionId: new Types.ObjectId().toString(), device: "Chrome on Windows", ip: "203.0.113.7" };
const USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";

let n = 0;
async function makeUser(open = true) {
  n += 1;
  const user = await User.create({ email: `w${n}@example.test`, name: `Wallet User ${n}`, username: `walletuser${n}` });
  if (open) await openBeryva(user._id);
  return user._id.toString();
}

/** Asks Beryl for the message, signs it with the account, links it. */
async function linkWith(userId: string, account = privateKeyToAccount(generatePrivateKey()), extra: { nickname?: string } = {}) {
  const issued = await requestLinkMessage(userId, account.address);
  if (!issued.ok) throw new Error(`nonce refused: ${issued.reason}`);
  const signature = await account.signMessage({ message: issued.message });
  return { account, message: issued.message, signature, result: await linkWallet(userId, { message: issued.message, signature, ...extra }, ctx) };
}

/** A fake chain: balances per address, and which contract wallets accept which signatures. */
function fakeChain(opts: { eth?: bigint; usdc?: bigint; contractSigs?: Map<string, string>; down?: boolean } = {}) {
  const calls = { native: 0, token: 0, sig: 0 };
  const reader: ChainReader = {
    async nativeBalance() {
      calls.native++;
      if (opts.down) throw new ChainUnavailableError();
      return opts.eth ?? 0n;
    },
    async tokenBalance(token) {
      calls.token++;
      if (opts.down) throw new ChainUnavailableError();
      expect(token).toBe(USDC);
      return opts.usdc ?? 0n;
    },
    async isValidSignature(address, _message, signature) {
      calls.sig++;
      if (opts.down) throw new ChainUnavailableError();
      return opts.contractSigs?.get(address.toLowerCase()) === signature;
    },
  };
  setChainReaderForTests(reader);
  return calls;
}

beforeAll(async () => {
  await Promise.all([LinkedWallet.createIndexes(), WalletLinkNonce.createIndexes(), BeryvaAccount.createIndexes(), Notification.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  fakeChain();
  clearBalanceCacheForTests();
  clearCapturedRealtimeEvents();
});

afterEach(() => {
  vi.unstubAllEnvs();
  setChainReaderForTests(null);
  vi.mocked(getCurrentSession).mockReset();
});

describe("opening BitKorra", () => {
  it("records that they agreed to the test network notice, and when; the first opening is kept", async () => {
    const me = await makeUser(false);
    expect(await getBeryvaAccount(me)).toMatchObject({ opened: false, openedAt: null });
    const first = await openBeryva(me);
    expect(first.ok && first.account.opened).toBe(true);
    const row = await BeryvaAccount.findOne({ userId: me }).lean();
    expect(row).toMatchObject({ noticeVersion: TESTNET_NOTICE_VERSION, walletCount: 0 });
    await openBeryva(me);
    const again = await BeryvaAccount.findOne({ userId: me }).lean();
    expect(again!.openedAt.getTime()).toBe(row!.openedAt.getTime());
  });

  it("an older notice counts as not opened (they agree again)", async () => {
    const me = await makeUser();
    await BeryvaAccount.updateOne({ userId: me }, { $set: { noticeVersion: "older" } });
    expect(await getBeryvaAccount(me)).toMatchObject({ opened: false, noticeOutdated: true });
    expect(await requestLinkMessage(me, privateKeyToAccount(generatePrivateKey()).address)).toEqual({ ok: false, reason: "not_opened" });
  });
});

describe("Sign-In with Ethereum link", () => {
  it("links with a genuine signature: first wallet is main, audit log, in-app alert and email", async () => {
    const me = await makeUser();
    const { account, message, result } = await linkWith(me, undefined, { nickname: "Savings" });
    expect(result).toMatchObject({ ok: true, alreadyLinked: false, wallet: { address: account.address, nickname: "Savings", isMain: true, signatureType: "eoa" } });

    // The message is a real EIP-4361 message for this site, Sepolia, with a 10-minute expiry.
    expect(message).toContain("beryl.example wants you to sign in with your Ethereum account:");
    expect(message).toContain(LINK_STATEMENT);
    expect(message).toContain("URI: https://beryl.example");
    expect(message).toContain("Chain ID: 11155111");
    expect(message).toMatch(/Expiration Time: /);

    const audit = await WalletAuditLog.find({ userId: me }).lean();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "link", address: account.address.toLowerCase(), device: "Chrome on Windows", ip: "203.0.113.7", chainId: 11155111 });
    expect(audit[0]!.sessionId?.toString()).toBe(ctx.sessionId);

    const notes = await listNotifications(me);
    expect(notes.items[0]).toMatchObject({ type: "beryva_wallet_linked", read: false, href: "/wallet" });
    expect(notes.items[0]!.detail).toBe(`${account.address.slice(0, 6)}…${account.address.slice(-4)}`);
    expect(getCapturedRealtimeEvents().some((e) => e.channel === `user:${me}` && e.event === "notification:new")).toBe(true);

    const user = await User.findById(me).lean();
    const email = getLastCapturedEmail(user!.email!)!;
    expect(email.subject).toBe("A wallet was linked to your BitKorra account");
    expect(email.text).toContain(account.address);
    expect(email.text).toContain("If this wasn't you");
    expect(email.text).toContain("Chrome on Windows");
    expect(email.text).toContain("will never ask for your recovery phrase or private key");
    expect(email.text).not.toContain("—");
  });

  it("rejects a message made for another domain or URI", async () => {
    const me = await makeUser();
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await requestLinkMessage(me, account.address);
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const forged = issued.message.replace("beryl.example wants you", "evil.example wants you");
    expect(await linkWallet(me, { message: forged, signature: await account.signMessage({ message: forged }) }, ctx)).toEqual({ ok: false, reason: "wrong_domain" });
    const otherUri = issued.message.replace("URI: https://beryl.example", "URI: https://evil.example");
    expect(await linkWallet(me, { message: otherUri, signature: await account.signMessage({ message: otherUri }) }, ctx)).toEqual({ ok: false, reason: "wrong_uri" });
  });

  it("rejects another chain (mainnet)", async () => {
    const me = await makeUser();
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await requestLinkMessage(me, account.address);
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const mainnet = issued.message.replace("Chain ID: 11155111", "Chain ID: 1");
    expect(await linkWallet(me, { message: mainnet, signature: await account.signMessage({ message: mainnet }) }, ctx)).toEqual({ ok: false, reason: "wrong_chain" });
  });

  it("rejects an expired message, even when correctly signed", async () => {
    const me = await makeUser();
    const account = privateKeyToAccount(generatePrivateKey());
    const issuedAt = new Date(Date.now() - 11 * 60_000);
    const { message, expiresAt } = buildLinkMessage({ address: account.address, nonce: "expiredNonce12345", issuedAt });
    await WalletLinkNonce.create({ nonce: "expiredNonce12345", userId: me, address: account.address.toLowerCase(), chainId: 11155111, message, expiresAt });
    expect(await linkWallet(me, { message, signature: await account.signMessage({ message }) }, ctx)).toEqual({ ok: false, reason: "expired" });
    expect(await LinkedWallet.countDocuments()).toBe(0);
  });

  it("a nonce works once: the same signed message can't be used again", async () => {
    const me = await makeUser();
    const { message, signature, result } = await linkWith(me);
    expect(result.ok).toBe(true);
    await LinkedWallet.deleteMany({}); // even after unlinking, the old signature stays dead
    expect(await linkWallet(me, { message, signature }, ctx)).toEqual({ ok: false, reason: "nonce_used" });
  });

  it("a failed attempt also uses up the nonce", async () => {
    const me = await makeUser();
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await requestLinkMessage(me, account.address);
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const wrongSigner = privateKeyToAccount(generatePrivateKey());
    expect(await linkWallet(me, { message: issued.message, signature: await wrongSigner.signMessage({ message: issued.message }) }, ctx)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await linkWallet(me, { message: issued.message, signature: await account.signMessage({ message: issued.message }) }, ctx)).toEqual({
      ok: false,
      reason: "nonce_used",
    });
  });

  it("rejects a bad signature, a changed message and a nonce issued to someone else", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const account = privateKeyToAccount(generatePrivateKey());

    const one = await requestLinkMessage(me, account.address);
    if (!one.ok) throw new Error(JSON.stringify(one));
    expect(await linkWallet(me, { message: one.message, signature: `0x${"ab".repeat(65)}` }, ctx)).toEqual({ ok: false, reason: "bad_signature" });

    const two = await requestLinkMessage(me, account.address);
    if (!two.ok) throw new Error(JSON.stringify(two));
    const changed = two.message.replace(LINK_STATEMENT, "Sign to claim free tokens.");
    expect(await linkWallet(me, { message: changed, signature: await account.signMessage({ message: changed }) }, ctx)).toEqual({
      ok: false,
      reason: "message_mismatch",
    });

    const three = await requestLinkMessage(other, account.address);
    if (!three.ok) throw new Error(JSON.stringify(three));
    expect(await linkWallet(me, { message: three.message, signature: await account.signMessage({ message: three.message }) }, ctx)).toEqual({
      ok: false,
      reason: "nonce_unknown",
    });

    const madeUp = createSiweMessage({
      scheme: "https",
      domain: "beryl.example",
      uri: "https://beryl.example",
      address: account.address,
      chainId: 11155111,
      nonce: "neverIssued123",
      version: "1",
      issuedAt: new Date(),
      expirationTime: new Date(Date.now() + 60_000),
    });
    expect(await linkWallet(me, { message: madeUp, signature: await account.signMessage({ message: madeUp }) }, ctx)).toEqual({ ok: false, reason: "nonce_unknown" });
    expect(await linkWallet(me, { message: "not a sign-in message", signature: "0x00" }, ctx)).toEqual({ ok: false, reason: "malformed" });
    expect(await LinkedWallet.countDocuments()).toBe(0);
  });

  it("supports smart-contract wallets (EIP-1271), checked through the chain", async () => {
    const me = await makeUser();
    const contract = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const issued = await requestLinkMessage(me, contract);
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const contractSignature = `0x${"12".repeat(100)}`;
    const calls = fakeChain({ contractSigs: new Map([[contract.toLowerCase(), contractSignature]]) });
    const result = await linkWallet(me, { message: issued.message, signature: contractSignature }, ctx);
    expect(result).toMatchObject({ ok: true, wallet: { address: contract, signatureType: "contract" } });
    expect(calls.sig).toBe(1);

    const again = await requestLinkMessage(me, "0x1111111111111111111111111111111111111111");
    if (!again.ok) throw new Error(JSON.stringify(again));
    expect(await linkWallet(me, { message: again.message, signature: `0x${"34".repeat(100)}` }, ctx)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("says so when the chain can't be reached to check a contract wallet", async () => {
    const me = await makeUser();
    const issued = await requestLinkMessage(me, "0x2222222222222222222222222222222222222222");
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    fakeChain({ down: true });
    expect(await linkWallet(me, { message: issued.message, signature: `0x${"56".repeat(100)}` }, ctx)).toEqual({ ok: false, reason: "chain_unavailable" });
  });

  it("plain wallets are checked offline: no RPC call", async () => {
    const me = await makeUser();
    const calls = fakeChain({ down: true });
    const { result } = await linkWith(me);
    expect(result.ok).toBe(true);
    expect(calls.sig).toBe(0);
  });
});

describe("ownership rules", () => {
  it("one address belongs to only one Beryl user; relinking your own is a no-op", async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    const { account } = await linkWith(alice);
    const stolen = await linkWith(bob, account);
    expect(stolen.result).toEqual({ ok: false, reason: "linked_elsewhere" });
    const relink = await linkWith(alice, account);
    expect(relink.result).toMatchObject({ ok: true, alreadyLinked: true });
    expect(await LinkedWallet.countDocuments()).toBe(1);
    expect((await BeryvaAccount.findOne({ userId: alice }).lean())!.walletCount).toBe(1);
    expect((await BeryvaAccount.findOne({ userId: bob }).lean())!.walletCount).toBe(0);
  });

  it(`allows up to ${MAX_LINKED_WALLETS} wallets, even when links race`, async () => {
    const me = await makeUser();
    for (let i = 0; i < MAX_LINKED_WALLETS - 1; i++) expect((await linkWith(me)).result.ok).toBe(true);

    // Two messages requested while there's still one slot, then both signed at once.
    const a = privateKeyToAccount(generatePrivateKey());
    const b = privateKeyToAccount(generatePrivateKey());
    const [ma, mb] = await Promise.all([requestLinkMessage(me, a.address), requestLinkMessage(me, b.address)]);
    if (!ma.ok || !mb.ok) throw new Error();
    const results = await Promise.all([
      linkWallet(me, { message: ma.message, signature: await a.signMessage({ message: ma.message }) }, ctx),
      linkWallet(me, { message: mb.message, signature: await b.signMessage({ message: mb.message }) }, ctx),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "limit_reached" }]);
    expect(await LinkedWallet.countDocuments({ userId: me })).toBe(MAX_LINKED_WALLETS);
    expect((await BeryvaAccount.findOne({ userId: me }).lean())!.walletCount).toBe(MAX_LINKED_WALLETS);

    // At the limit, a new message isn't even issued.
    expect(await requestLinkMessage(me, privateKeyToAccount(generatePrivateKey()).address)).toEqual({ ok: false, reason: "limit_reached" });
    expect(await requestLinkMessage(me, "not an address")).toEqual({ ok: false, reason: "invalid_address" });
  });

  it("only one main wallet: make main moves it; nicknames change and clear", async () => {
    const me = await makeUser();
    const first = (await linkWith(me)).result;
    const second = (await linkWith(me)).result;
    if (!first.ok || !second.ok) throw new Error();
    expect(second.wallet.isMain).toBe(false);
    const made = await updateWallet(me, second.wallet.walletId, { main: true, nickname: "Daily" });
    expect(made).toMatchObject({ ok: true, wallet: { isMain: true, nickname: "Daily" } });
    expect(await LinkedWallet.countDocuments({ userId: me, isMain: true })).toBe(1);
    expect((await listWallets(me))[0]!.walletId).toBe(second.wallet.walletId); // main first
    expect(await updateWallet(me, second.wallet.walletId, { nickname: null })).toMatchObject({ ok: true, wallet: { nickname: null } });
  });
});

describe("unlinking", () => {
  it("removes the wallet, frees a slot, promotes the next main, logs and alerts; never someone else's", async () => {
    const me = await makeUser();
    const other = await makeUser();
    const first = (await linkWith(me)).result;
    const second = (await linkWith(me)).result;
    if (!first.ok || !second.ok) throw new Error();

    expect(await unlinkWallet(other, first.wallet.walletId, ctx)).toEqual({ ok: false, reason: "not_found" });
    expect(await unlinkWallet(me, "not-an-id", ctx)).toEqual({ ok: false, reason: "not_found" });

    expect(await unlinkWallet(me, first.wallet.walletId, ctx)).toEqual({ ok: true });
    const left = await listWallets(me);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ walletId: second.wallet.walletId, isMain: true });
    expect((await BeryvaAccount.findOne({ userId: me }).lean())!.walletCount).toBe(1);

    const audit = await WalletAuditLog.find({ userId: me }).sort({ at: 1 }).lean();
    expect(audit.map((a) => a.action)).toEqual(["link", "link", "unlink"]);
    expect(audit[2]).toMatchObject({ address: first.wallet.address.toLowerCase(), device: "Chrome on Windows" });

    const notes = await listNotifications(me);
    expect(notes.items[0]!.type).toBe("beryva_wallet_unlinked");
    const user = await User.findById(me).lean();
    expect(getLastCapturedEmail(user!.email!)!.subject).toBe("A wallet was unlinked from your BitKorra account");

    // The address can be linked again afterwards, by anyone who owns it.
    expect(await LinkedWallet.exists({ address: first.wallet.address.toLowerCase() })).toBeNull();
  });
});

describe("balances", () => {
  it("reads Sepolia ETH and test USDC on the server, caches briefly, and formats them", async () => {
    const me = await makeUser();
    const { result } = await linkWith(me);
    if (!result.ok) throw new Error(JSON.stringify(result));
    const calls = fakeChain({ eth: 1_500_000_000_000_000_000n, usdc: 25_000_000n });
    const first = await walletBalances(me);
    expect(first).toMatchObject({
      ok: true,
      items: [
        {
          walletId: result.wallet.walletId,
          ok: true,
          balances: [
            { key: "ETH", amount: "1500000000000000000", formatted: "1.5" },
            { key: "USDC", amount: "25000000", formatted: "25" },
          ],
        },
      ],
    });
    await walletBalances(me);
    expect(calls).toMatchObject({ native: 1, token: 1 }); // the second read came from the cache
  });

  it("an RPC failure gives a clear message, never the RPC URL", async () => {
    vi.stubEnv("BERYVA_SEPOLIA_RPC_URL", "https://sepolia.example/v2/SECRET-KEY");
    const me = await makeUser();
    await linkWith(me);
    fakeChain({ down: true });
    expect(await walletBalances(me)).toEqual({ ok: false, reason: "chain_unavailable" });
    expect(new ChainUnavailableError().message).toBe("Couldn't reach the Sepolia network. Try again in a minute.");
    expect(new ChainUnavailableError().message).not.toContain("SECRET");
  });

  it("is rate-limited", async () => {
    const me = await makeUser();
    for (let i = 0; i < 30; i++) expect((await walletBalances(me)).ok).toBe(true);
    expect(await walletBalances(me)).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("routes", () => {
  const req = (url: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    new NextRequest(`https://beryl.example${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  const signIn = async (userId: string) => {
    const session = await Session.create({ userId, refreshTokenHash: "x", deviceName: "Chrome on Windows", browser: "Chrome", os: "Windows" });
    vi.mocked(getCurrentSession).mockResolvedValue({ userId, sessionId: session._id.toString() });
  };

  it("BERYVA_ENABLED off: every route answers 404 and changes nothing", async () => {
    const me = await makeUser(false);
    await signIn(me);
    for (const value of [undefined, "false", "1", "TRUE"]) {
      if (value === undefined) vi.stubEnv("BERYVA_ENABLED", "");
      else vi.stubEnv("BERYVA_ENABLED", value);
      for (const res of [
        await accountRoute(req("/api/beryva/account")),
        await openRoute(req("/api/beryva/account/open", { agree: true })),
        await nonceRoute(req("/api/beryva/wallets/nonce", { address: privateKeyToAccount(generatePrivateKey()).address })),
        await listRoute(req("/api/beryva/wallets")),
        await balancesRoute(req("/api/beryva/wallets/balances")),
      ]) {
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe("beryva_disabled");
      }
    }
    expect(await BeryvaAccount.countDocuments({ userId: me })).toBe(0);
  });

  it("on: signed-out is refused; open needs agree: true; link records the session's device", async () => {
    vi.stubEnv("BERYVA_ENABLED", "true");
    vi.mocked(getCurrentSession).mockResolvedValue(null);
    expect((await accountRoute(req("/api/beryva/account"))).status).toBe(401);

    const me = await makeUser(false);
    await signIn(me);
    expect((await openRoute(req("/api/beryva/account/open", {}))).status).toBe(400);
    expect((await openRoute(req("/api/beryva/account/open", { agree: true, extra: 1 }))).status).toBe(400);
    expect((await nonceRoute(req("/api/beryva/wallets/nonce", { address: "0x1111111111111111111111111111111111111111" }))).status).toBe(403);
    const opened = await openRoute(req("/api/beryva/account/open", { agree: true }));
    expect(opened.status).toBe(200);
    expect((await opened.json()).account.opened).toBe(true);

    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await (await nonceRoute(req("/api/beryva/wallets/nonce", { address: account.address }))).json();
    const signature = await account.signMessage({ message: issued.message });
    expect((await linkRoute(req("/api/beryva/wallets", { message: issued.message, signature, privateKey: "0x01" }))).status).toBe(400); // unknown fields refused
    const linked = await linkRoute(req("/api/beryva/wallets", { message: issued.message, signature }));
    expect(linked.status).toBe(201);
    const { wallet } = await linked.json();
    expect((await WalletAuditLog.findOne({ userId: me }).lean())!.device).toBe("Chrome on Windows");

    const reused = await linkRoute(req("/api/beryva/wallets", { message: issued.message, signature }));
    expect(reused.status).toBe(409);
    expect((await reused.json()).error.message).toBe("That sign-in message was already used. Start again.");

    const removed = await unlinkRoute(req(`/api/beryva/wallets/${wallet.walletId}`, undefined, "DELETE"), { params: Promise.resolve({ walletId: wallet.walletId }) });
    expect(removed.status).toBe(200);
  });
});
