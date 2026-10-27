import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { ed25519 } from "@noble/curves/ed25519";
import { getAddressDecoder } from "@solana/kit";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { User } from "@/models/User";
import { SignInWallet, WalletAuthNonce } from "@/models/SignInWallet";
import { WalletAuditLog } from "@/models/beryva/WalletAuditLog";
import {
  attachFirstWallet,
  linkSignInWallet,
  listSignInWallets,
  MAX_SIGNIN_WALLETS,
  removeSignInWallet,
  verifySiwsSignature,
  verifyWalletSignIn,
  walletMessage,
} from "@/server/services/wallet-auth.service";
import { confirmAddEmail, sendAddEmailCode } from "@/server/services/account-email.service";
import { createUser } from "@/server/services/auth.service";
import { createPendingWalletToken, verifyPendingWalletToken } from "@/server/lib/session";
import { setChainReaderForTests, ChainUnavailableError, type ChainReader } from "@/server/beryva/chain-reader";
import { siweSite } from "@/server/beryva/config";
import { createSiwsMessage, parseSiwsMessage } from "@/lib/wallet-auth/siws";
import { getLastCapturedEmail } from "@/server/services/email/email-provider";

/**
 * Phase W-1: signing in to Beryl with a wallet (Sign-In with Ethereum and
 * Sign-In with Solana), wallet-only accounts, sign-in wallets in Settings
 * and adding an email later.
 */
const ctx = { sessionId: new Types.ObjectId().toString(), device: "Chrome on Windows", ip: "203.0.113.9" };
let ipN = 0;
const ip = () => `198.51.100.${++ipN % 250}`;

function solanaKey() {
  const priv = ed25519.utils.randomPrivateKey();
  const address = getAddressDecoder().decode(ed25519.getPublicKey(priv));
  return { priv, address, sign: (m: string) => Buffer.from(ed25519.sign(new TextEncoder().encode(m), priv)).toString("base64") };
}

let chainDown = false;
beforeEach(() => {
  chainDown = false;
  setChainReaderForTests({
    nativeBalance: async () => 0n,
    tokenBalance: async () => 0n,
    isValidSignature: async () => {
      if (chainDown) throw new ChainUnavailableError();
      return false;
    },
  } as ChainReader);
});
afterEach(() => setChainReaderForTests(null));

async function evmSignIn(account = privateKeyToAccount(generatePrivateKey())) {
  const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
  if (!issued.ok) throw new Error(issued.reason);
  const signature = await account.signMessage({ message: issued.message });
  return { account, message: issued.message, signature, result: await verifyWalletSignIn({ chain: "ethereum", message: issued.message, signature }, ctx) };
}

async function solSignIn(key = solanaKey()) {
  const issued = await walletMessage({ chain: "solana", address: key.address, purpose: "signin" }, ip());
  if (!issued.ok) throw new Error(issued.reason);
  const signature = key.sign(issued.message);
  return { key, message: issued.message, signature, result: await verifyWalletSignIn({ chain: "solana", message: issued.message, signature }, ctx) };
}

let n = 0;
async function makeUser(email: string | null = null) {
  n += 1;
  return createUser({ ...(email ? { email } : {}), name: `Wallet Person ${n}`, username: `walletperson${n}` });
}

describe("Sign-In with Ethereum", () => {
  it("a new wallet is handed back for the profile step, then signs in to the account it made", async () => {
    const first = await evmSignIn();
    expect(first.result).toMatchObject({ ok: true, existing: false, wallet: { chain: "ethereum", address: first.account.address.toLowerCase(), kind: "eoa" } });
    expect(await User.countDocuments()).toBe(0);

    const user = await makeUser();
    expect(user.email).toBeUndefined();
    expect(await attachFirstWallet(user._id, { chain: "ethereum", address: first.account.address.toLowerCase() }, ctx)).toBe(true);

    const again = await evmSignIn(first.account);
    expect(again.result).toMatchObject({ ok: true, existing: true });
    if (again.result.ok && again.result.existing) expect(again.result.userId.toString()).toBe(user._id.toString());
    const actions = (await WalletAuditLog.find({ userId: user._id }).lean()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["account_created_by_wallet", "signin_wallet"]));
  });

  it("the message is Beryl's: Sepolia, this site, a 10-minute nonce", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
    if (!issued.ok) throw new Error();
    const site = siweSite();
    expect(issued.message).toContain(`${site.domain} wants you to sign in with your Ethereum account:`);
    expect(issued.message).toContain("Chain ID: 11155111");
    expect(issued.message).toContain(`URI: ${site.origin}`);
    expect(new Date(issued.expiresAt).getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
  });

  it("refuses a replayed message", async () => {
    const { message, signature } = await evmSignIn();
    expect(await verifyWalletSignIn({ chain: "ethereum", message, signature }, ctx)).toMatchObject({ ok: false, reason: "nonce_used" });
  });

  it("refuses a signature from another wallet", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
    if (!issued.ok) throw new Error();
    const other = privateKeyToAccount(generatePrivateKey());
    const signature = await other.signMessage({ message: issued.message });
    expect(await verifyWalletSignIn({ chain: "ethereum", message: issued.message, signature }, ctx)).toMatchObject({ ok: false, reason: "bad_signature" });
    // The nonce wasn't used up by the failed try.
    expect((await WalletAuthNonce.findOne({ address: account.address.toLowerCase() }))?.usedAt).toBeNull();
  });

  it("refuses a message Beryl didn't issue, or with any field changed", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
    if (!issued.ok) throw new Error();
    const variants: [string, string][] = [
      [issued.message.replace(/Nonce: \w+/, "Nonce: abcdefgh12345678"), "nonce_unknown"],
      [issued.message.replace(siweSite().domain, "evil.example"), "wrong_domain"],
      [issued.message.replace(`URI: ${siweSite().origin}`, "URI: https://evil.example"), "wrong_uri"],
      [issued.message.replace("Chain ID: 11155111", "Chain ID: 1"), "wrong_chain"],
      [issued.message.replace("This doesn't send", "This does send"), "message_mismatch"],
    ];
    for (const [message, reason] of variants) {
      const signature = await account.signMessage({ message });
      expect(await verifyWalletSignIn({ chain: "ethereum", message, signature }, ctx)).toMatchObject({ ok: false, reason });
    }
  });

  it("refuses an expired message", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
    if (!issued.ok) throw new Error();
    await WalletAuthNonce.updateOne({ address: account.address.toLowerCase() }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const signature = await account.signMessage({ message: issued.message });
    expect(await verifyWalletSignIn({ chain: "ethereum", message: issued.message, signature }, ctx)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("a link message can't sign anyone in", async () => {
    const user = await makeUser("linker@example.test");
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "link", userId: user._id.toString() }, ip());
    if (!issued.ok) throw new Error();
    const signature = await account.signMessage({ message: issued.message });
    expect(await verifyWalletSignIn({ chain: "ethereum", message: issued.message, signature }, ctx)).toMatchObject({ ok: false, reason: "nonce_unknown" });
  });

  it("says when the network can't check a smart-contract wallet", async () => {
    chainDown = true;
    const account = privateKeyToAccount(generatePrivateKey());
    const issued = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
    if (!issued.ok) throw new Error();
    expect(await verifyWalletSignIn({ chain: "ethereum", message: issued.message, signature: "0x1234" }, ctx)).toMatchObject({ ok: false, reason: "chain_unavailable" });
  });

  it("a suspended or banned account can't sign in with its wallet", async () => {
    const first = await evmSignIn();
    const user = await makeUser();
    await attachFirstWallet(user._id, { chain: "ethereum", address: first.account.address.toLowerCase() }, ctx);
    await User.updateOne({ _id: user._id }, { $set: { restriction: { kind: "banned", at: new Date() } } });
    const again = await evmSignIn(first.account);
    expect(again.result).toMatchObject({ ok: false, reason: "restricted" });
  });

  it("refuses addresses that aren't wallets, and rate-limits asking", async () => {
    expect(await walletMessage({ chain: "ethereum", address: "0x123", purpose: "signin" }, ip())).toMatchObject({ ok: false, reason: "invalid_address" });
    expect(await walletMessage({ chain: "solana", address: "not-base58!", purpose: "signin" }, ip())).toMatchObject({ ok: false, reason: "invalid_address" });
    const account = privateKeyToAccount(generatePrivateKey());
    let last;
    for (let i = 0; i < 11; i++) last = await walletMessage({ chain: "ethereum", address: account.address, purpose: "signin" }, ip());
    expect(last).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("Sign-In with Solana", () => {
  it("signs in with an ed25519 signature over Beryl's exact text", async () => {
    const first = await solSignIn();
    expect(first.result).toMatchObject({ ok: true, existing: false, wallet: { chain: "solana", address: first.key.address } });
    const fields = parseSiwsMessage(first.message)!;
    expect(fields).toMatchObject({ domain: siweSite().domain, uri: siweSite().origin, chainId: "devnet", address: first.key.address });

    const user = await makeUser();
    await attachFirstWallet(user._id, { chain: "solana", address: first.key.address }, ctx);
    expect((await solSignIn(first.key)).result).toMatchObject({ ok: true, existing: true });
  });

  it("refuses another key's signature, a replay, and changed fields", async () => {
    const key = solanaKey();
    const issued = await walletMessage({ chain: "solana", address: key.address, purpose: "signin" }, ip());
    if (!issued.ok) throw new Error();
    const other = solanaKey();
    expect(await verifyWalletSignIn({ chain: "solana", message: issued.message, signature: other.sign(issued.message) }, ctx)).toMatchObject({ ok: false, reason: "bad_signature" });
    expect(await verifyWalletSignIn({ chain: "solana", message: issued.message, signature: "AAAA" }, ctx)).toMatchObject({ ok: false, reason: "bad_signature" });

    const changed: [string, string][] = [
      [issued.message.replace(siweSite().domain, "evil.example"), "wrong_domain"],
      [issued.message.replace("Chain ID: devnet", "Chain ID: mainnet"), "wrong_chain"],
      [issued.message.replace(`URI: ${siweSite().origin}`, "URI: https://evil.example"), "wrong_uri"],
      ["hello", "malformed"],
    ];
    for (const [message, reason] of changed) {
      expect(await verifyWalletSignIn({ chain: "solana", message, signature: key.sign(message) }, ctx)).toMatchObject({ ok: false, reason });
    }

    const signature = key.sign(issued.message);
    expect(await verifyWalletSignIn({ chain: "solana", message: issued.message, signature }, ctx)).toMatchObject({ ok: true });
    expect(await verifyWalletSignIn({ chain: "solana", message: issued.message, signature }, ctx)).toMatchObject({ ok: false, reason: "nonce_used" });
  });

  it("refuses a message whose times are wrong", async () => {
    const key = solanaKey();
    const site = siweSite();
    const past = createSiwsMessage({ domain: site.domain, address: key.address, statement: "x", uri: site.origin, nonce: "abcdefgh12345678", issuedAt: new Date(Date.now() - 3_600_000), expirationTime: new Date(Date.now() - 60_000) });
    expect(await verifyWalletSignIn({ chain: "solana", message: past, signature: key.sign(past) }, ctx)).toMatchObject({ ok: false, reason: "expired" });
    const future = createSiwsMessage({ domain: site.domain, address: key.address, statement: "x", uri: site.origin, nonce: "abcdefgh12345678", issuedAt: new Date(Date.now() + 3_600_000), expirationTime: new Date(Date.now() + 7_200_000) });
    expect(await verifyWalletSignIn({ chain: "solana", message: future, signature: key.sign(future) }, ctx)).toMatchObject({ ok: false, reason: "not_yet_valid" });
  });

  it("the signature check is plain ed25519", () => {
    const key = solanaKey();
    expect(verifySiwsSignature(key.address, "hi", key.sign("hi"))).toBe(true);
    expect(verifySiwsSignature(key.address, "hi", key.sign("ho"))).toBe(false);
  });
});

describe("account creation", () => {
  it("the pending-wallet token is the only thing that carries a new wallet to the profile step", async () => {
    const token = await createPendingWalletToken({ chain: "solana", address: "So11111111111111111111111111111111111111112", kind: "eoa" });
    expect(await verifyPendingWalletToken(token)).toEqual({ chain: "solana", address: "So11111111111111111111111111111111111111112", kind: "eoa" });
    expect(await verifyPendingWalletToken(`${token}x`)).toBeNull();
  });

  it("a wallet taken while the profile was being filled in fails, so one wallet never has two accounts", async () => {
    const key = solanaKey();
    const a = await makeUser();
    const b = await makeUser();
    expect(await attachFirstWallet(a._id, { chain: "solana", address: key.address }, ctx)).toBe(true);
    expect(await attachFirstWallet(b._id, { chain: "solana", address: key.address }, ctx)).toBe(false);
  });

  it("several accounts can have no email", async () => {
    await makeUser();
    await makeUser();
    expect(await User.countDocuments({ email: { $exists: false } })).toBeGreaterThanOrEqual(2);
  });
});

describe("sign-in wallets in Settings", () => {
  async function link(userId: string, chain: "ethereum" | "solana") {
    if (chain === "ethereum") {
      const account = privateKeyToAccount(generatePrivateKey());
      const issued = await walletMessage({ chain, address: account.address, purpose: "link", userId }, ip());
      if (!issued.ok) throw new Error(issued.reason);
      return { address: account.address.toLowerCase(), result: await linkSignInWallet(userId, { chain, message: issued.message, signature: await account.signMessage({ message: issued.message }) }, ctx) };
    }
    const key = solanaKey();
    const issued = await walletMessage({ chain, address: key.address, purpose: "link", userId }, ip());
    if (!issued.ok) throw new Error(issued.reason);
    return { address: key.address, result: await linkSignInWallet(userId, { chain, message: issued.message, signature: key.sign(issued.message) }, ctx) };
  }

  it("an email account links Ethereum and Solana wallets, and they then sign it in", async () => {
    const user = await makeUser("both@example.test");
    const uid = user._id.toString();
    const e = await link(uid, "ethereum");
    const s = await link(uid, "solana");
    expect(e.result.ok && s.result.ok).toBe(true);
    expect((await listSignInWallets(uid)).map((w) => w.chain).sort()).toEqual(["ethereum", "solana"]);
    expect(await WalletAuditLog.countDocuments({ userId: user._id, action: "signin_wallet_linked" })).toBe(2);
  });

  it("a link message is bound to the account that asked for it", async () => {
    const a = await makeUser("a-owner@example.test");
    const b = await makeUser("b-thief@example.test");
    const key = solanaKey();
    const issued = await walletMessage({ chain: "solana", address: key.address, purpose: "link", userId: a._id.toString() }, ip());
    if (!issued.ok) throw new Error();
    expect(await linkSignInWallet(b._id.toString(), { chain: "solana", message: issued.message, signature: key.sign(issued.message) }, ctx)).toMatchObject({ ok: false, reason: "nonce_unknown" });
  });

  it("a wallet signs in to one account only, and an account has at most five", async () => {
    const a = await makeUser("five@example.test");
    const b = await makeUser("other@example.test");
    const key = solanaKey();
    const issued = await walletMessage({ chain: "solana", address: key.address, purpose: "link", userId: a._id.toString() }, ip());
    if (!issued.ok) throw new Error();
    await linkSignInWallet(a._id.toString(), { chain: "solana", message: issued.message, signature: key.sign(issued.message) }, ctx);
    const issuedB = await walletMessage({ chain: "solana", address: key.address, purpose: "link", userId: b._id.toString() }, ip());
    if (!issuedB.ok) throw new Error();
    expect(await linkSignInWallet(b._id.toString(), { chain: "solana", message: issuedB.message, signature: key.sign(issuedB.message) }, ctx)).toMatchObject({ ok: false, reason: "linked_elsewhere" });

    for (let i = 1; i < MAX_SIGNIN_WALLETS; i++) expect((await link(a._id.toString(), "solana")).result.ok).toBe(true);
    expect((await link(a._id.toString(), "solana")).result).toMatchObject({ ok: false, reason: "limit_reached" });
  });

  it("the last way in can't be removed; with an email or another wallet it can", async () => {
    const key = solanaKey();
    const user = await makeUser();
    await attachFirstWallet(user._id, { chain: "solana", address: key.address }, ctx);
    const uid = user._id.toString();
    const [only] = await listSignInWallets(uid);
    expect(await removeSignInWallet(uid, only!.walletId, ctx)).toMatchObject({ ok: false, reason: "last_sign_in_method" });
    await link(uid, "ethereum");
    expect(await removeSignInWallet(uid, only!.walletId, ctx)).toEqual({ ok: true });
    expect(await removeSignInWallet(uid, only!.walletId, ctx)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await SignInWallet.countDocuments({ userId: user._id })).toBe(1);
    // Someone else's wallet id is "not found" too.
    const other = await makeUser("not-mine@example.test");
    const [theirs] = await listSignInWallets(uid);
    expect(await removeSignInWallet(other._id.toString(), theirs!.walletId, ctx)).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("adding an email to a wallet-only account", () => {
  function codeFrom(text: string): string {
    return /\b(\d{6})\b/.exec(text)![1]!;
  }

  it("proves the address with a code, then keeps it", async () => {
    const user = await makeUser();
    const uid = user._id.toString();
    expect(await sendAddEmailCode(uid, "New@Example.test")).toEqual({ ok: true });
    const code = codeFrom(getLastCapturedEmail("new@example.test")!.text);
    expect(await confirmAddEmail(uid, "new@example.test", "000000" === code ? "111111" : "000000", ctx)).toMatchObject({ ok: false, reason: "code" });
    expect(await confirmAddEmail(uid, "new@example.test", code, ctx)).toEqual({ ok: true, email: "new@example.test" });
    expect((await User.findById(uid).lean())?.email).toBe("new@example.test");
    expect(await sendAddEmailCode(uid, "second@example.test")).toMatchObject({ ok: false, reason: "has_email" });
    expect(await WalletAuditLog.countDocuments({ userId: user._id, action: "account_email_added" })).toBe(1);
  });

  it("an email already on another account isn't taken over, and nothing says whose it is", async () => {
    await makeUser("taken@example.test");
    const user = await makeUser();
    expect(await sendAddEmailCode(user._id.toString(), "taken@example.test")).toEqual({ ok: true });
    expect(await sendAddEmailCode(user._id.toString(), "not an email")).toMatchObject({ ok: false, reason: "invalid" });
  });
});
