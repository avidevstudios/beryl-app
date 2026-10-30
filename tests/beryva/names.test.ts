import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getAddressEncoder, type Address } from "@solana/kit";
import { mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { BeryvaSend } from "@/models/beryva/BeryvaSend";
import { BeryvaApproval } from "@/models/beryva/BeryvaApproval";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { NameCache } from "@/models/beryva/NameCache";
import { SignInWallet } from "@/models/SignInWallet";
import { setSendChainsForTests } from "@/server/beryva/send/chains";
import { createDraft, prepareSend, submitSend } from "@/server/beryva/send/send.service";
import { setNamesChainForTests, type NamesChain } from "@/server/beryva/names/chain";
import { forgetBadge, lookupName, myNames, resolveNameForAsset, verifiedNameOf } from "@/server/beryva/names/names.service";
import { cleanRecords, createNameDraft, externalNameTx } from "@/server/beryva/names/actions.service";
import { profileVerifiedName } from "@/server/beryva/names/badge";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { NetworkUnavailableError } from "@/server/beryva/multichain-reader";
import { listNames } from "@/server/admin/names.service";
import { signName, signSend, SignRefusedError } from "@/lib/beryva/keys/sign";
import { buildNameMessage, checkNameMessage, type NameIntent } from "@/lib/beryva/names/tx";
import { configPda, decodeNamesIx, discriminator, namePda, primaryPda, decodeNameRecord, EMPTY_RECORDS, type NameRecords } from "@/lib/beryva/names/program";
import { canonicalName, checkName, fullName, nameForRegistration, nameFromRecipient } from "@/lib/beryva/names/rules";
import { MIN_SOL_FOR_NAME_LAMPORTS, NAMES_PROGRAM_ID, RESERVED_NAMES } from "@/lib/beryva/names/config";
import { decodeSolMessage, encodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { FakeNetworks } from "@/tests/helpers/fake-chains";
import { makeUser, walletUser } from "@/tests/helpers/beryva-browser";

/**
 * Phase W-1: Beryl Names (name.beryl) in the app. The program itself is
 * tested in Rust (solana/programs/beryl-names/tests); these tests check
 * that the app speaks its language (the IDL), keeps the same rules, only
 * signs the reviewed action, reads names and badges from the chain with a
 * cache, and lets people send to a name.
 */
const ROOT = process.cwd();
const IDL = JSON.parse(readFileSync(join(ROOT, "solana/idl/beryl_names.json"), "utf8")) as {
  address: string;
  instructions: { name: string; discriminator: number[]; accounts: { name: string; writable?: boolean; signer?: boolean; optional?: boolean }[]; args: { name: string }[] }[];
  accounts: { name: string; discriminator: number[] }[];
};

const JUNK = () => mnemonicToEntropy("test test test test test test test test test test test junk", wordlist);
const B = { evm: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", sol: "oeYf6KAJkLYhBuR8CiGc6L4D4Xtfepr85fuDgA9kq96", btc: "tb1qquv9lg5g2r4jkr0ahun0ddfg5xntxjelvmc7t8" };
const OTHER_SOL = "BLeUXTx9thHGT7VJUtF9vHEmfMDgW1nnKZ9UVer2CoLX";
const THIRD_SOL = "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk";
const LIFE = { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 250n };

// ---------------------------------------------------------------------------
// A fake devnet holding Beryl Names accounts, encoded like the program does.

const enc = new TextEncoder();
const addr = getAddressEncoder();
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const i64 = (n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(n), true);
  return b;
};
const str = (s: string) => [u32(enc.encode(s).length), enc.encode(s)];
const cat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

function recordData(name: string, owner: string, r: NameRecords = EMPTY_RECORDS): Uint8Array {
  const opt = (v: Uint8Array[] | null) => (v ? [Uint8Array.of(1), ...v] : [Uint8Array.of(0)]);
  return cat([
    discriminator("account", "NameRecord"),
    addr.encode(owner as Address) as Uint8Array,
    ...str(name),
    ...opt(r.evm ? [Uint8Array.from(Buffer.from(r.evm.slice(2), "hex"))] : null),
    ...opt(r.sol ? [addr.encode(r.sol as Address) as Uint8Array] : null),
    ...opt(r.btc ? str(r.btc) : null),
    ...opt(r.avatar ? str(r.avatar) : null),
    i64(1_760_000_000),
    i64(1_760_000_100),
    Uint8Array.of(254),
  ]);
}

const primaryData = (wallet: string, name: string) => cat([discriminator("account", "PrimaryName"), addr.encode(wallet as Address) as Uint8Array, ...str(name), Uint8Array.of(253)]);
const configData = (authority: string) => cat([discriminator("account", "Config"), addr.encode(authority as Address) as Uint8Array, Uint8Array.of(255)]);

class FakeNames {
  accounts = new Map<string, Uint8Array>();
  balances = new Map<string, bigint>();
  reads = 0;
  down = false;
  async setName(name: string, owner: string, r?: NameRecords) {
    this.accounts.set(await namePda(name), recordData(name, owner, r));
  }
  async setPrimary(wallet: string, name: string) {
    this.accounts.set(await primaryPda(wallet as Address), primaryData(wallet, name));
  }
  chain(): NamesChain {
    const up = () => {
      if (this.down) throw new NetworkUnavailableError("solana");
    };
    const names = () => [...this.accounts.entries()].filter(([, d]) => discriminator("account", "NameRecord").every((b, i) => d[i] === b));
    return {
      account: async (a) => (up(), this.reads++, this.accounts.get(a) ?? null),
      namesOwnedBy: async (owner) => (up(), names().filter(([, d]) => decodeNameRecord(d).owner === owner).map(([address, data]) => ({ address: address as Address, data }))),
      allNames: async () => (up(), names().map(([address, data]) => ({ address: address as Address, data }))),
      balance: async (a) => (up(), this.balances.get(a) ?? 0n),
    };
  }
}

let names: FakeNames;
let net: FakeNetworks;

beforeAll(async () => {
  await Promise.all([BeryvaSend.createIndexes(), BeryvaApproval.createIndexes(), BeryvaWallet.createIndexes(), NameCache.createIndexes(), SignInWallet.createIndexes()]);
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://beryl.example");
  vi.stubEnv("BERYVA_ENABLED", "true");
  names = new FakeNames();
  net = new FakeNetworks();
  setNamesChainForTests(names.chain());
  setSendChainsForTests(net.chains());
});

afterEach(() => {
  setNamesChainForTests(null);
  setSendChainsForTests(null);
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------

describe("the app and the program agree", () => {
  it("on the program address", () => {
    expect(IDL.address).toBe(NAMES_PROGRAM_ID);
    const lib = readFileSync(join(ROOT, "solana/programs/beryl-names/src/lib.rs"), "utf8");
    expect(lib).toContain(`declare_id!("${NAMES_PROGRAM_ID}")`);
  });

  it("on every instruction and account discriminator", () => {
    for (const ix of IDL.instructions) expect(Array.from(discriminator("global", ix.name)), ix.name).toEqual(ix.discriminator);
    for (const a of IDL.accounts) expect(Array.from(discriminator("account", a.name)), a.name).toEqual(a.discriminator);
  });

  it("on each instruction's accounts, in order, with their roles", async () => {
    const owner = B.sol as Address;
    const { registerIx, transferIx, updateRecordsIx, setPrimaryIx, clearPrimaryIx, releaseIx } = await import("@/lib/beryva/names/program");
    const built = {
      register: await registerIx(owner, "ada"),
      transfer_name: await transferIx(owner, "ada", OTHER_SOL as Address),
      update_records: await updateRecordsIx(owner, "ada", EMPTY_RECORDS),
      set_primary: await setPrimaryIx(owner, "ada"),
      clear_primary: await clearPrimaryIx(owner),
      release: await releaseIx(owner, "ada", true),
    };
    for (const [name, ix] of Object.entries(built)) {
      const idl = IDL.instructions.find((i) => i.name === name)!;
      expect(ix.accounts!.length, name).toBe(idl.accounts.length);
      idl.accounts.forEach((a, i) => {
        const role = ix.accounts![i]!.role;
        // AccountRole: bit 0 = writable, bit 1 = signer.
        expect(Boolean(role & 1), `${name}.${a.name} writable`).toBe(Boolean(a.writable));
        expect(Boolean(role & 2), `${name}.${a.name} signer`).toBe(Boolean(a.signer));
      });
    }
  });

  it("on the reserved names", () => {
    const rs = readFileSync(join(ROOT, "solana/programs/beryl-names/src/name_rules.rs"), "utf8");
    const block = /pub const RESERVED_NAMES: &\[&str\] = &\[([\s\S]*?)\];/.exec(rs)![1]!;
    const rust = [...block.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
    expect(rust).toEqual([...RESERVED_NAMES]);
  });

  it("on the name rules", () => {
    for (const ok of ["ada", "a-b", "x9z", "a".repeat(32), "0xdead"]) expect(checkName(ok), ok).toBeNull();
    expect(checkName("ab")).toBe("too_short");
    expect(checkName("a".repeat(33))).toBe("too_long");
    for (const bad of ["Ada", "a_b", "a.b", "a b", "ádá", "a\u0000b"]) expect(checkName(bad), bad).toBe("bad_character");
    expect(checkName("-ab")).toBe("edge_hyphen");
    expect(checkName("ab-")).toBe("edge_hyphen");
    expect(canonicalName("  Avidevstudios.BERYL ")).toBe("avidevstudios");
    expect(nameForRegistration("Admin")).toEqual({ name: "admin", problem: "reserved" });
    expect(nameFromRecipient("ada.beryl")).toBe("ada");
    expect(nameFromRecipient("ada")).toBeNull();
    expect(nameFromRecipient("a_b.beryl")).toBeNull();
  });
});

describe("a name transaction is checked before it's signed", () => {
  const intent = (over: Partial<NameIntent> = {}): NameIntent => ({ action: "register", name: "ada", owner: B.sol, ...over });

  it("accepts exactly the reviewed action", async () => {
    for (const i of [
      intent(),
      intent({ action: "transfer_name", newOwner: OTHER_SOL }),
      intent({ action: "update_records", records: { evm: B.evm.toLowerCase(), sol: null, btc: B.btc, avatar: "ipfs://x" } }),
      intent({ action: "set_primary" }),
      intent({ action: "clear_primary" }),
      intent({ action: "release", withPrimary: true }),
      intent({ action: "release", withPrimary: false }),
    ]) {
      const m = await buildNameMessage(i, LIFE);
      expect(await checkNameMessage(m, i), i.action).toMatchObject({ ok: true, from: B.sol });
    }
  });

  it("refuses another name, owner, new owner, records, action or primary account", async () => {
    const transfer = intent({ action: "transfer_name", newOwner: OTHER_SOL });
    const m = await buildNameMessage(transfer, LIFE);
    expect((await checkNameMessage(m, { ...transfer, name: "bob" })).ok).toBe(false);
    expect((await checkNameMessage(m, { ...transfer, newOwner: THIRD_SOL })).ok).toBe(false);
    expect((await checkNameMessage(m, { ...transfer, owner: OTHER_SOL })).ok).toBe(false);
    expect((await checkNameMessage(m, { ...transfer, action: "release" })).ok).toBe(false);
    const recs = intent({ action: "update_records", records: { ...EMPTY_RECORDS, btc: B.btc } });
    const rm = await buildNameMessage(recs, LIFE);
    expect((await checkNameMessage(rm, { ...recs, records: { ...EMPTY_RECORDS, btc: "tb1qjgx204hxfwuse548jc34fjzg6ffq8pvrqwlex4" } })).ok).toBe(false);
    const rel = intent({ action: "release", withPrimary: false });
    expect((await checkNameMessage(await buildNameMessage(rel, LIFE), { ...rel, withPrimary: true })).ok).toBe(false);
    expect((await checkNameMessage(new Uint8Array([1, 2, 3]), intent())).ok).toBe(false);
  });

  it("refuses a transaction with a second instruction or a second signer", async () => {
    const { appendTransactionMessageInstructions, compileTransactionMessage, createTransactionMessage, getCompiledTransactionMessageEncoder, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, blockhash, address, AccountRole } = await import("@solana/kit");
    const { registerIx } = await import("@/lib/beryva/names/program");
    const build = async (extra: Parameters<typeof appendTransactionMessageInstructions>[0]) => {
      const base = setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(LIFE.blockhash), lastValidBlockHeight: LIFE.lastValidBlockHeight }, setTransactionMessageFeePayer(address(B.sol), createTransactionMessage({ version: "legacy" })));
      return new Uint8Array(getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(appendTransactionMessageInstructions([await registerIx(address(B.sol), "ada"), ...extra], base))) as Uint8Array);
    };
    const drain = { programAddress: address("11111111111111111111111111111111"), accounts: [{ address: address(B.sol), role: AccountRole.WRITABLE_SIGNER }, { address: address(OTHER_SOL), role: AccountRole.WRITABLE }], data: new Uint8Array(12) };
    expect((await checkNameMessage(await build([drain]), intent())).ok).toBe(false);
    const cosigner = { programAddress: address(NAMES_PROGRAM_ID), accounts: [{ address: address(OTHER_SOL), role: AccountRole.READONLY_SIGNER }], data: new Uint8Array(8) };
    expect((await checkNameMessage(await build([cosigner]), intent())).ok).toBe(false);
  });

  it("the key worker signs only the reviewed action, with this wallet, for the approved hash", async () => {
    const i = intent({ action: "set_primary" });
    const m = await buildNameMessage(i, LIFE);
    const req = { asset: "SOL" as const, payload: encodeSolMessage(m), intentHash: solIntentHash(m), expect: { to: NAMES_PROGRAM_ID, amount: "0", kind: "name" as const, name: i } };
    const { signed } = await signName(JUNK(), req);
    const wire = Buffer.from(signed, "base64");
    expect(wire[0]).toBe(1);
    expect(Buffer.from(wire.subarray(65)).equals(Buffer.from(m))).toBe(true);
    await expect(signName(JUNK(), { ...req, intentHash: "00".repeat(32) })).rejects.toBeInstanceOf(SignRefusedError);
    await expect(signName(JUNK(), { ...req, expect: { ...req.expect, name: { ...i, name: "bob" } } })).rejects.toBeInstanceOf(SignRefusedError);
    await expect(signName(JUNK(), { ...req, expect: { ...req.expect, name: { ...i, owner: OTHER_SOL } } })).rejects.toThrow(/isn't held by your wallet/);
    // A name message can't go through the plain send path.
    expect(() => signSend(JUNK(), req)).toThrow(SignRefusedError);
    expect(decodeNamesIx(new Uint8Array([...discriminator("global", "register"), ...u32(3), ...enc.encode("ada")])).name).toBe("ada");
  });
});

describe("reading names", () => {
  it("free, taken, reserved and invalid, with a one-minute cache", async () => {
    await names.setName("ada", B.sol);
    expect(await lookupName("Ada.beryl")).toMatchObject({ status: "taken", name: "ada", record: { owner: B.sol } });
    expect(await lookupName("bob")).toEqual({ status: "free", name: "bob" });
    expect(await lookupName("admin")).toMatchObject({ status: "reserved" });
    expect(await lookupName("a_b")).toMatchObject({ status: "invalid", problem: "bad_character" });
    const reads = names.reads;
    await lookupName("ada");
    await lookupName("bob");
    expect(names.reads).toBe(reads);
    await lookupName("ada", { fresh: true });
    expect(names.reads).toBe(reads + 1);
  });

  it("resolves a name for each asset: its records, or the holder for SOL", async () => {
    await names.setName("ada", B.sol, { evm: B.evm.toLowerCase(), sol: null, btc: B.btc, avatar: null });
    await names.setName("bea", OTHER_SOL, { ...EMPTY_RECORDS, sol: THIRD_SOL });
    expect(await resolveNameForAsset("ada", "ETH")).toMatchObject({ ok: true, address: B.evm, from: "record" });
    expect(await resolveNameForAsset("ada", "USDC")).toMatchObject({ ok: true, address: B.evm });
    expect(await resolveNameForAsset("ada", "BTC")).toMatchObject({ ok: true, address: B.btc });
    expect(await resolveNameForAsset("ada", "SOL")).toMatchObject({ ok: true, address: B.sol, from: "owner" });
    expect(await resolveNameForAsset("bea", "SOL")).toMatchObject({ ok: true, address: THIRD_SOL, from: "record" });
    expect(await resolveNameForAsset("bea", "ETH")).toMatchObject({ ok: false, reason: "no_address" });
    expect(await resolveNameForAsset("zed", "SOL")).toMatchObject({ ok: false, reason: "not_found" });
    names.down = true;
    expect(await resolveNameForAsset("ada", "SOL")).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("the verified badge: a primary name the person's own wallet still holds", async () => {
    const ctx = await walletUser(JUNK());
    await names.setName("ada", B.sol);
    expect(await verifiedNameOf(ctx.userId)).toBeNull();
    await forgetBadge(ctx.userId);
    await names.setPrimary(B.sol, "ada");
    expect(await verifiedNameOf(ctx.userId)).toEqual({ name: "ada", wallet: B.sol });
    expect(await profileVerifiedName(ctx.userId)).toBe(fullName("ada"));
    // Transferred away: the old primary no longer counts.
    await names.setName("ada", OTHER_SOL);
    await NameCache.deleteMany({});
    expect(await verifiedNameOf(ctx.userId)).toBeNull();
    // A network that doesn't answer means no badge, not an error.
    await NameCache.deleteMany({});
    names.down = true;
    expect(await verifiedNameOf(ctx.userId)).toBeNull();
  });

  it("a person's names come from their BitKorra wallet and Solana sign-in wallets", async () => {
    const ctx = await walletUser(JUNK());
    await SignInWallet.create({ userId: ctx.userId, chain: "solana", address: OTHER_SOL, addedAt: new Date() });
    await names.setName("ada", B.sol);
    await names.setName("bea", OTHER_SOL);
    await names.setName("cyd", THIRD_SOL);
    await names.setPrimary(B.sol, "ada");
    names.balances.set(B.sol, MIN_SOL_FOR_NAME_LAMPORTS);
    const mine = await myNames(ctx.userId);
    expect(mine.names.map((x) => x.name)).toEqual(["ada", "bea"]);
    expect(mine.names[0]!.primaryOf).toBe(B.sol);
    expect(mine.wallets).toEqual([
      expect.objectContaining({ address: B.sol, source: "beryva", primary: "ada", needsFaucet: false }),
      expect.objectContaining({ address: OTHER_SOL, source: "signin", primary: null, needsFaucet: true }),
    ]);
  });
});

describe("changing a name from the BitKorra wallet", () => {
  async function confirmAndSubmit(ctx: Awaited<ReturnType<typeof walletUser>>, sendId: string) {
    const p = await prepareSend(ctx.actor, sendId);
    if (!p.ok) throw new Error(p.reason);
    expect(await ctx.browser.confirmWithPin("482913", sendId, p.prepared.unsigned.intentHash)).toMatchObject({ ok: true });
    const n = p.prepared.send.names!;
    const { signed } = await signName(ctx.browser.entropy, {
      asset: "SOL",
      payload: p.prepared.unsigned.payload,
      intentHash: p.prepared.unsigned.intentHash,
      expect: { to: p.prepared.send.to, amount: "0", kind: "name", name: { action: n.action, name: n.name, owner: n.owner, newOwner: n.newOwner ?? null, records: n.records ?? null, withPrimary: Boolean(n.withPrimary) } },
    });
    return submitSend(ctx.actor, sendId, signed);
  }
  const key = () => randomUUID().replace(/-/g, "");

  it("claims a free name: review, lock check bound to the transaction, signed, relayed, no history row", async () => {
    const ctx = await walletUser(JUNK());
    names.balances.set(B.sol, MIN_SOL_FOR_NAME_LAMPORTS);
    const d = await createNameDraft(ctx.actor, { action: "register", name: "Ada", wallet: "beryva", idempotencyKey: key() });
    if (!d.ok) throw new Error(d.message);
    expect(d.send).toMatchObject({ kind: "name", asset: "SOL", amount: "0", from: B.sol, to: NAMES_PROGRAM_ID, names: { action: "register", name: "ada", owner: B.sol } });
    // Without the lock check, the server refuses to relay it.
    const p = await prepareSend(ctx.actor, d.send.sendId);
    if (!p.ok) throw new Error(p.reason);
    const n = p.prepared.send.names!;
    const unapproved = await signName(ctx.browser.entropy, { asset: "SOL", payload: p.prepared.unsigned.payload, intentHash: p.prepared.unsigned.intentHash, expect: { to: NAMES_PROGRAM_ID, amount: "0", kind: "name", name: { action: n.action, name: n.name, owner: n.owner } } });
    expect(await submitSend(ctx.actor, d.send.sendId, unapproved.signed)).toMatchObject({ ok: false, reason: "approval_required" });

    const submitted = await confirmAndSubmit(ctx, d.send.sendId);
    expect(submitted).toMatchObject({ ok: true, send: { status: "pending", kind: "name" } });
    expect(net.solBroadcasts).toHaveLength(1);
    const msg = decodeSolMessage(Buffer.from(net.solBroadcasts[0]!, "base64").subarray(65).toString("base64url"));
    expect((await checkNameMessage(msg, { action: "register", name: "ada", owner: B.sol })).ok).toBe(true);
    const { BeryvaTransfer } = await import("@/models/beryva/BeryvaTransfer");
    expect(await BeryvaTransfer.countDocuments({ userId: ctx.userId })).toBe(0);
  });

  it("checks the chain first: taken, reserved, not theirs, not enough SOL", async () => {
    const ctx = await walletUser(JUNK());
    names.balances.set(B.sol, MIN_SOL_FOR_NAME_LAMPORTS);
    await names.setName("bea", OTHER_SOL);
    expect(await createNameDraft(ctx.actor, { action: "register", name: "bea", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "taken" });
    expect(await createNameDraft(ctx.actor, { action: "register", name: "support", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "reserved" });
    expect(await createNameDraft(ctx.actor, { action: "register", name: "-no", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "invalid_name" });
    expect(await createNameDraft(ctx.actor, { action: "release", name: "bea", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "not_owner" });
    expect(await createNameDraft(ctx.actor, { action: "set_primary", name: "zed", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await createNameDraft(ctx.actor, { action: "clear_primary", name: "", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "no_primary" });
    names.balances.set(B.sol, MIN_SOL_FOR_NAME_LAMPORTS - 1n);
    expect(await createNameDraft(ctx.actor, { action: "register", name: "ada", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "needs_sol", faucetUrl: "https://faucet.solana.com" });
  });

  it("transfers, sets records, sets primary and releases a name it holds", async () => {
    const ctx = await walletUser(JUNK());
    names.balances.set(B.sol, MIN_SOL_FOR_NAME_LAMPORTS);
    await names.setName("ada", B.sol);
    await names.setPrimary(B.sol, "ada");
    const t = await createNameDraft(ctx.actor, { action: "transfer_name", name: "ada", wallet: "beryva", newOwner: OTHER_SOL, idempotencyKey: key() });
    expect(t).toMatchObject({ ok: true, send: { to: OTHER_SOL, names: { action: "transfer_name", newOwner: OTHER_SOL } } });
    expect(await createNameDraft(ctx.actor, { action: "transfer_name", name: "ada", wallet: "beryva", newOwner: B.sol, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "bad_new_owner" });
    const r = await createNameDraft(ctx.actor, { action: "update_records", name: "ada", wallet: "beryva", records: { evm: B.evm, btc: B.btc }, idempotencyKey: key() });
    expect(r).toMatchObject({ ok: true, send: { names: { records: { evm: B.evm.toLowerCase(), sol: null, btc: B.btc, avatar: null } } } });
    expect(await createNameDraft(ctx.actor, { action: "update_records", name: "ada", wallet: "beryva", records: { evm: "0x12" }, idempotencyKey: key() })).toMatchObject({ ok: false, reason: "bad_record" });
    const rel = await createNameDraft(ctx.actor, { action: "release", name: "ada", wallet: "beryva", idempotencyKey: key() });
    expect(rel).toMatchObject({ ok: true, send: { names: { action: "release", withPrimary: true } } });
    if (!rel.ok) throw new Error();
    expect(await confirmAndSubmit(ctx, rel.send.sendId)).toMatchObject({ ok: true });
  });

  it("records are checked like send addresses", () => {
    expect(cleanRecords({ evm: " ", sol: "", btc: undefined, avatar: "" })).toEqual({ ok: true, records: EMPTY_RECORDS });
    expect(cleanRecords({ btc: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" })).toMatchObject({ ok: false, reason: "bad_record" });
    expect(cleanRecords({ avatar: "javascript:alert(1)" })).toMatchObject({ ok: false, reason: "bad_record" });
    expect(cleanRecords({ sol: B.evm })).toMatchObject({ ok: false, reason: "bad_record" });
  });

  it("a sign-in wallet gets the transaction to sign in that wallet, only if it's theirs", async () => {
    const owner = (await makeUser("names"))._id.toString();
    names.balances.set(OTHER_SOL, MIN_SOL_FOR_NAME_LAMPORTS);
    expect(await externalNameTx(owner, { action: "register", name: "ada", wallet: OTHER_SOL })).toMatchObject({ ok: false, reason: "not_your_wallet" });
    await SignInWallet.create({ userId: owner, chain: "solana", address: OTHER_SOL, addedAt: new Date() });
    const tx = await externalNameTx(owner, { action: "register", name: "ada", wallet: OTHER_SOL });
    if (!tx.ok) throw new Error(tx.message);
    expect((await checkNameMessage(decodeSolMessage(tx.message), { action: "register", name: "ada", owner: OTHER_SOL })).ok).toBe(true);
  });

  it("says when devnet doesn't answer", async () => {
    const ctx = await walletUser(JUNK());
    names.down = true;
    expect(await createNameDraft(ctx.actor, { action: "register", name: "ada", wallet: "beryva", idempotencyKey: key() })).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

describe("sending to a name.beryl", () => {
  const key = () => randomUUID().replace(/-/g, "");

  it("resolves the name on devnet for the asset's network and shows it on the review", async () => {
    const ctx = await walletUser(JUNK());
    net.sol.set(B.sol, 2_000_000_000n);
    await names.setName("bea", OTHER_SOL, { ...EMPTY_RECORDS, btc: "tb1qjgx204hxfwuse548jc34fjzg6ffq8pvrqwlex4" });
    const d = await createDraft(ctx.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "name", value: "Bea.beryl" }, amount: "0.1" });
    if (!d.ok) throw new Error(d.message);
    expect(d.send).toMatchObject({ to: OTHER_SOL, recipientName: "bea.beryl" });
    expect(await createDraft(ctx.actor, { idempotencyKey: key(), asset: "ETH", to: { kind: "name", value: "bea.beryl" }, amount: "0.1" })).toMatchObject({ ok: false, reason: "recipient_not_found" });
    expect(await createDraft(ctx.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "name", value: "nobody.beryl" }, amount: "0.1" })).toMatchObject({ ok: false, reason: "recipient_not_found" });
  });

  it("refuses a name that points back to the sender's own wallet", async () => {
    const ctx = await walletUser(JUNK());
    net.sol.set(B.sol, 2_000_000_000n);
    await names.setName("mine", B.sol);
    expect(await createDraft(ctx.actor, { idempotencyKey: key(), asset: "SOL", to: { kind: "name", value: "mine.beryl" }, amount: "0.1" })).toMatchObject({ ok: false, reason: "self_send" });
  });
});

describe("the admin console", () => {
  it("lists names read only, with the Beryl person behind each owner, and the reserved list", async () => {
    const ctx = await walletUser(JUNK());
    await names.setName("ada", B.sol);
    await names.setName("zed", THIRD_SOL);
    names.accounts.set(await configPda(), configData(OTHER_SOL));
    const { actorOf: adminActor } = await import("@/tests/helpers/admin");
    const res = await listNames(await adminActor("support"), {});
    if (!res.ok) throw new Error(res.message);
    expect(res.authority).toBe(OTHER_SOL);
    expect(res.reserved).toContain("admin");
    expect(res.items.map((i) => [i.name, i.person?.userId ?? null])).toEqual([
      ["ada", ctx.userId],
      ["zed", null],
    ]);
    const filtered = await listNames(await adminActor("support"), { q: "ada.beryl" });
    expect(filtered.ok && filtered.items.map((i) => i.name)).toEqual(["ada"]);
  });

  it("says when devnet doesn't answer", async () => {
    names.down = true;
    const { actorOf: adminActor } = await import("@/tests/helpers/admin");
    expect(await listNames(await adminActor("owner"), {})).toMatchObject({ ok: false, reason: "failed" });
  });
});

// Unused import guard: ChainUnavailableError is what NetworkUnavailableError extends.
void ChainUnavailableError;
