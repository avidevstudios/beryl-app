import { address, AccountRole, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction } from "@solana/kit";
import { discriminator } from "@/lib/beryva/names/program";
import { fromB64 } from "@/lib/beryva/keys/bytes";
import { checkMessageAgainst, compileMessage, createUsdcAtaIx, TOKEN_PROGRAM, USDC_MINT, usdcAta, type TipsCheck } from "@/lib/beryva/creator/solana";
import { ESCROW_PROGRAM_ID } from "@/lib/beryva/p2p/config";

/**
 * Phase I-8: the Beryl Escrow program (solana/programs/beryl-escrow),
 * spoken by hand in Anchor's format like Beryl Names and Beryl Tips.
 * tests/beryva/p2p.test.ts checks every discriminator and account order
 * against the IDL. The same intent builds a transaction (server) and checks
 * it (checkEscrowMessage: the key worker before signing, the server before
 * relaying).
 */
export const ESCROW_PROGRAM = address(ESCROW_PROGRAM_ID);
const SYSTEM = address("11111111111111111111111111111111");
const enc = new TextEncoder();
const addrEnc = getAddressEncoder();
const addrDec = getAddressDecoder();
const { WRITABLE_SIGNER: WS, WRITABLE: W, READONLY: R, READONLY_SIGNER: RS } = AccountRole;

export async function escrowConfigPda(): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: ESCROW_PROGRAM, seeds: [enc.encode("config")] }))[0];
}
export async function escrowPda(seller: string, orderId: Uint8Array): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: ESCROW_PROGRAM, seeds: [enc.encode("escrow"), addrEnc.encode(address(seller)), orderId] }))[0];
}
export async function vaultPda(escrow: string): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: ESCROW_PROGRAM, seeds: [enc.encode("vault"), addrEnc.encode(address(escrow))] }))[0];
}

const u64 = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const i64 = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, n, true);
  return b;
};
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of p) {
    out.set(x, at);
    at += x.length;
  }
  return out;
};
export const hexBytes = (h: string): Uint8Array => {
  const clean = h.startsWith("0x") ? h.slice(2) : h;
  if (!/^[0-9a-f]{64}$/i.test(clean)) throw new Error("Not 32 bytes of hex.");
  return Uint8Array.from(clean.match(/../g)!.map((x) => parseInt(x, 16)));
};
const ix = (accounts: [string, AccountRole][], data: Uint8Array): Instruction => ({ programAddress: ESCROW_PROGRAM, accounts: accounts.map(([a, role]) => ({ address: address(a), role })), data });

export type EscrowSettleAction = "release" | "refund" | "cancel" | "resolve";

/** What a person (or the arbiter) reviewed. */
export type EscrowIntent =
  | { action: "fund"; asset: "SOL" | "USDC"; seller: string; buyer: string; orderId: string; amount: string; deadline: number }
  | { action: "mark_paid" | "dispute"; signer: string; escrow: string }
  | {
      action: EscrowSettleAction;
      asset: "SOL" | "USDC";
      signer: string;
      escrow: string;
      seller: string;
      buyer: string;
      /** The config's treasury: an account only when a release pays a fee. */
      treasury: string | null;
      toBuyer?: boolean;
      /** Token releases: create the buyer's USDC account first (the signer pays its rent). */
      createBuyerAta?: boolean;
    };

export const escrowSignerOf = (i: EscrowIntent) => (i.action === "fund" ? i.seller : i.signer);

export async function escrowInstructions(i: EscrowIntent): Promise<Instruction[]> {
  const config = await escrowConfigPda();
  if (i.action === "fund") {
    const orderId = hexBytes(i.orderId);
    const escrow = await escrowPda(i.seller, orderId);
    const args = cat(orderId, addrEnc.encode(address(i.buyer)) as Uint8Array, u64(BigInt(i.amount)), i64(BigInt(i.deadline)));
    if (i.asset === "SOL") return [ix([[i.seller, WS], [escrow, W], [config, R], [SYSTEM, R]], cat(discriminator("global", "fund_sol"), args))];
    return [
      ix(
        [[i.seller, WS], [config, R], [USDC_MINT, R], [await usdcAta(i.seller), W], [escrow, W], [await vaultPda(escrow), W], [TOKEN_PROGRAM, R], [SYSTEM, R]],
        cat(discriminator("global", "fund_token"), args)
      ),
    ];
  }
  if (i.action === "mark_paid" || i.action === "dispute") {
    return [ix([[i.signer, RS], [i.escrow, W]], discriminator("global", i.action === "mark_paid" ? "mark_paid" : "open_dispute"))];
  }
  const st = i as Extract<EscrowIntent, { action: EscrowSettleAction }>;
  const none: [string, AccountRole] = [ESCROW_PROGRAM, R];
  const token = st.asset === "USDC";
  const accounts: [string, AccountRole][] = [
    [st.signer, RS],
    [st.escrow, W],
    [st.seller, W],
    [st.buyer, W],
    [config, R],
    st.treasury ? [st.treasury, W] : none,
    token ? [await vaultPda(st.escrow), W] : none,
    token ? [await usdcAta(st.buyer), W] : none,
    token ? [await usdcAta(st.seller), W] : none,
    token && st.treasury ? [await usdcAta(st.treasury), W] : none,
    token ? [USDC_MINT, R] : none,
    token ? [TOKEN_PROGRAM, R] : none,
  ];
  const data = st.action === "resolve" ? cat(discriminator("global", "resolve"), Uint8Array.of(st.toBuyer ? 1 : 0)) : discriminator("global", st.action);
  const settle = ix(accounts, data);
  return token && st.createBuyerAta ? [await createUsdcAtaIx(st.signer, st.buyer), settle] : [settle];
}

export async function buildEscrowMessage(i: EscrowIntent, life: { blockhash: string; lastValidBlockHeight: bigint }): Promise<Uint8Array> {
  return compileMessage(escrowSignerOf(i), await escrowInstructions(i), life);
}

export async function checkEscrowMessage(message: Uint8Array, expect: EscrowIntent): Promise<TipsCheck> {
  return checkMessageAgainst(message, escrowSignerOf(expect), await escrowInstructions(expect));
}

// ---------------------------------------------------------------------------
// Accounts and events

class Reader {
  at = 8;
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
  pubkey() {
    return addrDec.decode(this.take(32));
  }
  hex32() {
    return Array.from(this.take(32), (x) => x.toString(16).padStart(2, "0")).join("");
  }
  option<T>(read: () => T): T | null {
    const t = this.u8();
    if (t === 0) return null;
    if (t !== 1) throw new Error("bad option");
    return read();
  }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export interface EscrowConfigAccount {
  owner: string;
  arbiter: string;
  treasury: string;
  mint: string;
  feeBps: number;
}

export function decodeEscrowConfig(data: Uint8Array): EscrowConfigAccount {
  if (!same(data.slice(0, 8), discriminator("account", "Config"))) throw new Error("Not a Config.");
  const r = new Reader(data);
  const owner = r.pubkey();
  r.option(() => r.pubkey());
  const arbiter = r.pubkey();
  r.option(() => r.pubkey());
  return { owner, arbiter, treasury: r.pubkey(), mint: r.pubkey(), feeBps: r.u16() };
}

export type EscrowStateName = "funded" | "paid" | "disputed";

export interface EscrowAccount {
  seller: string;
  buyer: string;
  orderId: string;
  asset: "SOL" | "USDC";
  amount: bigint;
  feeBps: number;
  deadline: number;
  state: EscrowStateName;
}

export function decodeEscrowAccount(data: Uint8Array): EscrowAccount {
  if (!same(data.slice(0, 8), discriminator("account", "Escrow"))) throw new Error("Not an Escrow.");
  const r = new Reader(data);
  const seller = r.pubkey();
  const buyer = r.pubkey();
  const orderId = r.hex32();
  const asset = r.u8() === 0 ? "SOL" : "USDC";
  r.pubkey();
  const amount = r.u64();
  const feeBps = r.u16();
  const deadline = Number(r.i64());
  const state = (["funded", "paid", "disputed"] as const)[r.u8()]!;
  return { seller, buyer, orderId, asset, amount, feeBps, deadline, state };
}

export type EscrowOutcome = "released" | "refunded" | "cancelled" | "resolved_buyer" | "resolved_seller";
const OUTCOMES: EscrowOutcome[] = ["released", "refunded", "cancelled", "resolved_buyer", "resolved_seller"];

export type EscrowEvent =
  | { name: "EscrowFunded"; escrow: string; orderId: string; seller: string; buyer: string; mint: string | null; amount: bigint; feeBps: number; deadline: number; at: number }
  | { name: "MarkedPaid"; escrow: string; orderId: string; at: number }
  | { name: "DisputeOpened"; escrow: string; orderId: string; by: string; at: number }
  | { name: "EscrowSettled"; escrow: string; orderId: string; outcome: EscrowOutcome; by: string; toBuyer: bigint; toSeller: bigint; fee: bigint; at: number };

const NAMES = ["EscrowFunded", "MarkedPaid", "DisputeOpened", "EscrowSettled"] as const;

export function decodeEscrowEvent(data: Uint8Array): EscrowEvent | null {
  const name = NAMES.find((n) => same(data.slice(0, 8), discriminator("event", n)));
  if (!name) return null;
  const r = new Reader(data);
  switch (name) {
    case "EscrowFunded":
      return { name, escrow: r.pubkey(), orderId: r.hex32(), seller: r.pubkey(), buyer: r.pubkey(), mint: r.option(() => r.pubkey()), amount: r.u64(), feeBps: r.u16(), deadline: Number(r.i64()), at: Number(r.i64()) };
    case "MarkedPaid":
      return { name, escrow: r.pubkey(), orderId: r.hex32(), at: Number(r.i64()) };
    case "DisputeOpened":
      return { name, escrow: r.pubkey(), orderId: r.hex32(), by: r.pubkey(), at: Number(r.i64()) };
    case "EscrowSettled":
      return { name, escrow: r.pubkey(), orderId: r.hex32(), outcome: OUTCOMES[r.u8()]!, by: r.pubkey(), toBuyer: r.u64(), toSeller: r.u64(), fee: r.u64(), at: Number(r.i64()) };
  }
}

/** Beryl Escrow's events in a transaction's logs, only where the program itself logged them. */
export function escrowEventsFromLogs(logs: string[]): EscrowEvent[] {
  const out: EscrowEvent[] = [];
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
    if (line.startsWith("Program data: ") && stack[stack.length - 1] === ESCROW_PROGRAM_ID) {
      try {
        const e = decodeEscrowEvent(fromB64(line.slice("Program data: ".length)));
        if (e) out.push(e);
      } catch {
        // Not a well-formed event of ours.
      }
    }
  }
  return out;
}
