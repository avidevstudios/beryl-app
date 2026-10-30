import {
  address,
  AccountRole,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransactionMessage,
  createTransactionMessage,
  getAddressDecoder,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getProgramDerivedAddress,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
} from "@solana/kit";
import { discriminator } from "@/lib/beryva/names/program";
import { fromB64 } from "@/lib/beryva/keys/bytes";
import { ASSOCIATED_TOKEN_PROGRAM_ID, DEVNET_USDC_MINT, TIPS_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@/lib/beryva/creator/config";

/**
 * Phase W-2: talking to the Beryl Tips program (solana/programs/beryl-tips)
 * without Anchor's TypeScript client, the same way as Beryl Names:
 * instructions encoded by hand in Anchor's format, accounts and events
 * decoded the same way. tests/beryva/creator-solana.test.ts checks every
 * discriminator and account order against the IDL `anchor build` writes.
 *
 * The same intent builds the transaction (server) and checks it
 * (checkTipsMessage: the key worker before it signs, the server before it
 * relays), so what is signed is exactly what was reviewed.
 */
export const TIPS_PROGRAM = address(TIPS_PROGRAM_ID);
export const TOKEN_PROGRAM = address(TOKEN_PROGRAM_ID);
export const ATA_PROGRAM = address(ASSOCIATED_TOKEN_PROGRAM_ID);
export const USDC_MINT = address(DEVNET_USDC_MINT);
const SYSTEM = address("11111111111111111111111111111111");

const enc = new TextEncoder();
const addrEnc = getAddressEncoder();
const addrDec = getAddressDecoder();
const plain = (bytes: unknown): Uint8Array => new Uint8Array(bytes as Uint8Array);

// ---------------------------------------------------------------------------
// PDAs

export async function tipsConfigPda(): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: TIPS_PROGRAM, seeds: [enc.encode("config")] }))[0];
}

export async function postPda(creator: string, postId: Uint8Array): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: TIPS_PROGRAM, seeds: [enc.encode("post"), addrEnc.encode(address(creator)), postId] }))[0];
}

export async function accessPda(post: string, buyer: string): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: TIPS_PROGRAM, seeds: [enc.encode("access"), addrEnc.encode(address(post)), addrEnc.encode(address(buyer))] }))[0];
}

/** The owner's associated token account for devnet USDC. */
export async function usdcAta(owner: string): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: ATA_PROGRAM, seeds: [addrEnc.encode(address(owner)), addrEnc.encode(TOKEN_PROGRAM), addrEnc.encode(USDC_MINT)] }))[0];
}

// ---------------------------------------------------------------------------
// Encoding

function u64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ix = (programAddress: Address, accounts: [string, AccountRole][], data: Uint8Array): Instruction => ({
  programAddress,
  accounts: accounts.map(([a, role]) => ({ address: address(a), role })),
  data,
});

const { WRITABLE_SIGNER: WS, WRITABLE: W, READONLY: R, READONLY_SIGNER: RS } = AccountRole;

// ---------------------------------------------------------------------------
// Intents: what a person reviewed

export type TipsIntent =
  | { action: "tip"; asset: "SOL" | "USDC"; payer: string; creator: string; amount: string; reference: string; treasury: string; withTreasuryToken: boolean; createCreatorAta: boolean }
  | { action: "buy"; asset: "SOL" | "USDC"; payer: string; creator: string; post: string; maxPrice: string; treasury: string; withTreasuryToken: boolean; createCreatorAta: boolean }
  | { action: "register"; asset: "SOL" | "USDC"; creator: string; postId: string; price: string }
  | { action: "set_price"; creator: string; post: string; price: string }
  | { action: "set_open"; creator: string; post: string; open: boolean };

/** Who signs and pays. */
export const signerOf = (i: TipsIntent) => (i.action === "tip" || i.action === "buy" ? i.payer : i.creator);

const fromHex32 = (h: string): Uint8Array => {
  const clean = h.startsWith("0x") ? h.slice(2) : h;
  if (!/^[0-9a-f]{64}$/i.test(clean)) throw new Error("Not 32 bytes of hex.");
  return Uint8Array.from(clean.match(/../g)!.map((x) => parseInt(x, 16)));
};

/** Creates the creator's USDC account if it's missing (idempotent: nothing happens if it exists). The payer pays its rent. */
async function createAtaIx(payer: string, owner: string): Promise<Instruction> {
  return ix(
    ATA_PROGRAM,
    [
      [payer, WS],
      [await usdcAta(owner), W],
      [owner, R],
      [USDC_MINT, R],
      [SYSTEM, R],
      [TOKEN_PROGRAM, R],
    ],
    Uint8Array.of(1)
  );
}

/** The instructions of an intent, in order. */
export async function tipsInstructions(i: TipsIntent): Promise<Instruction[]> {
  const config = await tipsConfigPda();
  switch (i.action) {
    case "tip": {
      const data = concat(i.asset === "SOL" ? discriminator("global", "tip_sol") : discriminator("global", "tip_token"), u64(BigInt(i.amount)), fromHex32(i.reference));
      if (i.asset === "SOL") {
        return [ix(TIPS_PROGRAM, [[i.payer, WS], [i.creator, W], [config, R], [i.treasury, W], [SYSTEM, R]], data)];
      }
      const treasuryToken = i.withTreasuryToken ? ([await usdcAta(i.treasury), W] as [string, AccountRole]) : ([TIPS_PROGRAM, R] as [string, AccountRole]);
      const tip = ix(
        TIPS_PROGRAM,
        [[i.payer, RS], [config, R], [USDC_MINT, R], [await usdcAta(i.payer), W], [i.creator, R], [await usdcAta(i.creator), W], treasuryToken, [TOKEN_PROGRAM, R]],
        data
      );
      return i.createCreatorAta ? [await createAtaIx(i.payer, i.creator), tip] : [tip];
    }
    case "buy": {
      const access = await accessPda(i.post, i.payer);
      const data = concat(i.asset === "SOL" ? discriminator("global", "buy_sol") : discriminator("global", "buy_token"), u64(BigInt(i.maxPrice)));
      if (i.asset === "SOL") {
        return [ix(TIPS_PROGRAM, [[i.payer, WS], [i.post, W], [i.creator, W], [access, W], [config, R], [i.treasury, W], [SYSTEM, R]], data)];
      }
      const treasuryToken = i.withTreasuryToken ? ([await usdcAta(i.treasury), W] as [string, AccountRole]) : ([TIPS_PROGRAM, R] as [string, AccountRole]);
      const buy = ix(
        TIPS_PROGRAM,
        [[i.payer, WS], [i.post, W], [config, R], [USDC_MINT, R], [await usdcAta(i.payer), W], [i.creator, R], [await usdcAta(i.creator), W], [access, W], treasuryToken, [TOKEN_PROGRAM, R], [SYSTEM, R]],
        data
      );
      return i.createCreatorAta ? [await createAtaIx(i.payer, i.creator), buy] : [buy];
    }
    case "register": {
      const postId = fromHex32(i.postId);
      const data = concat(discriminator("global", "register_post"), postId, u64(BigInt(i.price)), Uint8Array.of(i.asset === "SOL" ? 0 : 1));
      return [ix(TIPS_PROGRAM, [[await postPda(i.creator, postId), W], [i.creator, WS], [config, R], [SYSTEM, R]], data)];
    }
    case "set_price":
      return [ix(TIPS_PROGRAM, [[i.post, W], [i.creator, RS]], concat(discriminator("global", "update_price"), u64(BigInt(i.price))))];
    case "set_open":
      return [ix(TIPS_PROGRAM, [[i.post, W], [i.creator, RS]], concat(discriminator("global", "set_sales_open"), Uint8Array.of(i.open ? 1 : 0)))];
  }
}

/** The message bytes (what the wallet signs): legacy, paid and signed by the payer alone. */
export async function buildTipsMessage(i: TipsIntent, life: { blockhash: string; lastValidBlockHeight: bigint }): Promise<Uint8Array> {
  const withPayer = setTransactionMessageFeePayer(address(signerOf(i)), createTransactionMessage({ version: "legacy" }));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(life.blockhash), lastValidBlockHeight: life.lastValidBlockHeight }, withPayer);
  const full = appendTransactionMessageInstructions(await tipsInstructions(i), withLifetime);
  return plain(getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(full)));
}

export type TipsCheck = { ok: true; from: string } | { ok: false; message: string };

const refused = (message = "This transaction doesn't match what you reviewed. Nothing was signed."): TipsCheck => ({ ok: false, message });

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Reads a message back and checks it does exactly `expect`: signed and
 * paid by that wallet alone, and nothing but the intent's instructions
 * (the same programs, accounts in the same order, the same bytes). Used by
 * the key worker before it signs and the server before it relays.
 */
export async function checkTipsMessage(message: Uint8Array, expect: TipsIntent): Promise<TipsCheck> {
  return checkMessageAgainst(message, signerOf(expect), await tipsInstructions(expect));
}

/**
 * The shared read-back (W-2 tips, I-8 escrow): a legacy message signed and
 * paid by `signer` alone, holding exactly `want` (the same programs, the same
 * accounts in the same order, the same bytes) and nothing else.
 */
export function checkMessageAgainst(message: Uint8Array, signer: string, want: Instruction[]): TipsCheck {
  let m;
  try {
    m = getCompiledTransactionMessageDecoder().decode(message);
  } catch {
    return refused();
  }
  if (m.version !== "legacy" || m.header.numSignerAccounts !== 1) return refused("Only your wallet may sign this. Nothing was signed.");
  const accounts = m.staticAccounts as string[];
  const from = accounts[0]!;
  if (from !== signer) return refused("This transaction isn't from your wallet. Nothing was signed.");
  if (m.instructions.length !== want.length) return refused();
  for (let n = 0; n < want.length; n++) {
    const got = m.instructions[n]!;
    const exp = want[n]!;
    if (accounts[got.programAddressIndex] !== exp.programAddress) return refused();
    const keys = (got.accountIndices ?? []).map((i) => accounts[i]);
    const expKeys = (exp.accounts ?? []).map((a) => a.address);
    if (keys.length !== expKeys.length || keys.some((k, i) => k !== expKeys[i])) return refused();
    if (!sameBytes(plain(got.data ?? new Uint8Array()), plain(exp.data))) return refused();
  }
  return { ok: true, from };
}

/** A legacy message of these instructions, paid and signed by `payer`. */
export function compileMessage(payer: string, instructions: Instruction[], life: { blockhash: string; lastValidBlockHeight: bigint }): Uint8Array {
  const withPayer = setTransactionMessageFeePayer(address(payer), createTransactionMessage({ version: "legacy" }));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(life.blockhash), lastValidBlockHeight: life.lastValidBlockHeight }, withPayer);
  return plain(getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(appendTransactionMessageInstructions(instructions, withLifetime))));
}

/** Creates `owner`'s USDC account if it's missing (idempotent), paid by `payer`. */
export async function createUsdcAtaIx(payer: string, owner: string): Promise<Instruction> {
  return createAtaIx(payer, owner);
}

// ---------------------------------------------------------------------------
// Accounts and events

class Reader {
  at = 0;
  constructor(private b: Uint8Array) {}
  take(n: number) {
    if (this.at + n > this.b.length) throw new Error("short");
    const v = this.b.slice(this.at, this.at + n);
    this.at += n;
    return v;
  }
  u8() {
    return this.take(1)[0]!;
  }
  u16() {
    const b = this.take(2);
    return b[0]! | (b[1]! << 8);
  }
  u64() {
    return new DataView(this.take(8).buffer).getBigUint64(0, true);
  }
  i64() {
    return new DataView(this.take(8).buffer).getBigInt64(0, true);
  }
  pubkey(): string {
    return addrDec.decode(this.take(32));
  }
  hex32(): string {
    return Array.from(this.take(32), (x) => x.toString(16).padStart(2, "0")).join("");
  }
  option<T>(read: () => T): T | null {
    const tag = this.u8();
    if (tag === 0) return null;
    if (tag !== 1) throw new Error("bad option");
    return read();
  }
}

function body(data: Uint8Array, kind: "account" | "event", name: string): Reader {
  if (!sameBytes(data.slice(0, 8), discriminator(kind, name))) throw new Error(`Not a ${name}.`);
  const r = new Reader(data);
  r.at = 8;
  return r;
}

export interface TipsConfigAccount {
  authority: string;
  pendingAuthority: string | null;
  treasury: string;
  mint: string;
  feeBps: number;
}

export function decodeTipsConfig(data: Uint8Array): TipsConfigAccount {
  const r = body(data, "account", "Config");
  return { authority: r.pubkey(), pendingAuthority: r.option(() => r.pubkey()), treasury: r.pubkey(), mint: r.pubkey(), feeBps: r.u16() };
}

export interface PostAccount {
  creator: string;
  postId: string;
  asset: "SOL" | "USDC";
  mint: string;
  price: bigint;
  open: boolean;
  sales: bigint;
}

export function decodePostAccount(data: Uint8Array): PostAccount {
  const r = body(data, "account", "Post");
  const creator = r.pubkey();
  const postId = r.hex32();
  const asset = r.u8() === 0 ? "SOL" : "USDC";
  return { creator, postId, asset, mint: r.pubkey(), price: r.u64(), open: r.u8() === 1, sales: r.u64() };
}

export type TipsEvent =
  | { name: "TipSent"; tipper: string; creator: string; mint: string | null; amount: bigint; fee: bigint; reference: string; at: number }
  | { name: "PostPurchased"; post: string; creator: string; buyer: string; access: string; mint: string | null; price: bigint; fee: bigint; at: number }
  | { name: "PostRegistered"; post: string; creator: string; postId: string; asset: "SOL" | "USDC"; mint: string; price: bigint; at: number }
  | { name: "PriceChanged"; post: string; oldPrice: bigint; newPrice: bigint; at: number }
  | { name: "SalesStatusChanged"; post: string; open: boolean; at: number };

const EVENT_NAMES = ["TipSent", "PostPurchased", "PostRegistered", "PriceChanged", "SalesStatusChanged"] as const;

/** One `emit!` payload (the bytes after "Program data: "), or null when it isn't one of ours. */
export function decodeTipsEvent(data: Uint8Array): TipsEvent | null {
  const name = EVENT_NAMES.find((n) => sameBytes(data.slice(0, 8), discriminator("event", n)));
  if (!name) return null;
  const r = body(data, "event", name);
  switch (name) {
    case "TipSent":
      return { name, tipper: r.pubkey(), creator: r.pubkey(), mint: r.option(() => r.pubkey()), amount: r.u64(), fee: r.u64(), reference: r.hex32(), at: Number(r.i64()) };
    case "PostPurchased":
      return { name, post: r.pubkey(), creator: r.pubkey(), buyer: r.pubkey(), access: r.pubkey(), mint: r.option(() => r.pubkey()), price: r.u64(), fee: r.u64(), at: Number(r.i64()) };
    case "PostRegistered":
      return { name, post: r.pubkey(), creator: r.pubkey(), postId: r.hex32(), asset: r.u8() === 0 ? "SOL" : "USDC", mint: r.pubkey(), price: r.u64(), at: Number(r.i64()) };
    case "PriceChanged":
      return { name, post: r.pubkey(), oldPrice: r.u64(), newPrice: r.u64(), at: Number(r.i64()) };
    case "SalesStatusChanged":
      return { name, post: r.pubkey(), open: r.u8() === 1, at: Number(r.i64()) };
  }
}

/**
 * The program's events in a transaction's logs. Only lines logged while
 * Beryl Tips itself is running count: another program in the same
 * transaction can't fake one.
 */
export function eventsFromLogs(logs: string[]): TipsEvent[] {
  const out: TipsEvent[] = [];
  const stack: string[] = [];
  for (const line of logs) {
    const invoke = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (invoke) {
      stack.push(invoke[1]!);
      continue;
    }
    if (/^Program (\w+) (success|failed)/.test(line)) {
      stack.pop();
      continue;
    }
    if (line.startsWith("Program data: ") && stack[stack.length - 1] === TIPS_PROGRAM_ID) {
      try {
        const e = decodeTipsEvent(fromB64(line.slice("Program data: ".length)));
        if (e) out.push(e);
      } catch {
        // Not a well-formed event of ours: ignored.
      }
    }
  }
  return out;
}
