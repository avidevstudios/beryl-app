import { sha256 } from "@noble/hashes/sha256";
import { address, AccountRole, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction } from "@solana/kit";
import { NAMES_PROGRAM_ID } from "@/lib/beryva/names/config";

/**
 * Phase W-1: talking to the Beryl Names program without Anchor's
 * TypeScript client (and its web3.js v1): instructions are encoded by
 * hand in Anchor's format (8-byte sha256("global:<name>") discriminator,
 * then Borsh arguments), accounts decoded the same way
 * (sha256("account:<Name>")). tests/beryva/names-program.test.ts checks
 * every discriminator and account layout against the IDL `anchor build`
 * writes, so this can't drift from the program.
 */
export const PROGRAM = address(NAMES_PROGRAM_ID);
export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");

const enc = new TextEncoder();
const addrEnc = getAddressEncoder();
const addrDec = getAddressDecoder();

export const discriminator = (kind: "global" | "account" | "event", name: string) => sha256(enc.encode(`${kind}:${name}`)).slice(0, 8);

// ---------------------------------------------------------------------------
// PDAs

export async function namePda(name: string): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: PROGRAM, seeds: [enc.encode("name"), enc.encode(name)] }))[0];
}

export async function primaryPda(wallet: Address): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: PROGRAM, seeds: [enc.encode("primary"), addrEnc.encode(wallet)] }))[0];
}

export async function configPda(): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: PROGRAM, seeds: [enc.encode("config")] }))[0];
}

// ---------------------------------------------------------------------------
// Borsh

class Writer {
  private parts: Uint8Array[] = [];
  bytes(b: Uint8Array) {
    this.parts.push(b);
    return this;
  }
  u8(n: number) {
    return this.bytes(Uint8Array.of(n));
  }
  u32(n: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true);
    return this.bytes(b);
  }
  string(s: string) {
    const b = enc.encode(s);
    return this.u32(b.length).bytes(b);
  }
  pubkey(a: Address) {
    return this.bytes(addrEnc.encode(a) as Uint8Array);
  }
  option<T>(v: T | null | undefined, write: (v: T) => void) {
    if (v === null || v === undefined) return this.u8(0);
    this.u8(1);
    write(v);
    return this;
  }
  done(): Uint8Array {
    const total = this.parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

class Reader {
  at = 0;
  constructor(private b: Uint8Array) {}
  u8() {
    if (this.at + 1 > this.b.length) throw new Error("short");
    return this.b[this.at++]!;
  }
  u32() {
    if (this.at + 4 > this.b.length) throw new Error("short");
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.at, 4).getUint32(0, true);
    this.at += 4;
    return v;
  }
  i64() {
    if (this.at + 8 > this.b.length) throw new Error("short");
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.at, 8).getBigInt64(0, true);
    this.at += 8;
    return v;
  }
  bytes(n: number) {
    if (this.at + n > this.b.length) throw new Error("short");
    const v = this.b.slice(this.at, this.at + n);
    this.at += n;
    return v;
  }
  string(max: number) {
    const n = this.u32();
    if (n > max) throw new Error("too long");
    return new TextDecoder("utf-8", { fatal: true }).decode(this.bytes(n));
  }
  pubkey(): Address {
    return addrDec.decode(this.bytes(32));
  }
  option<T>(read: () => T): T | null {
    const tag = this.u8();
    if (tag === 0) return null;
    if (tag !== 1) throw new Error("bad option");
    return read();
  }
}

// ---------------------------------------------------------------------------
// Records and accounts

export interface NameRecords {
  /** 0x-prefixed lowercase hex, 20 bytes. */
  evm: string | null;
  sol: string | null;
  btc: string | null;
  avatar: string | null;
}

export const EMPTY_RECORDS: NameRecords = { evm: null, sol: null, btc: null, avatar: null };

function writeRecords(w: Writer, r: NameRecords) {
  w.option(r.evm, (hex) => {
    const clean = hex.replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]{40}$/.test(clean)) throw new Error("bad evm record");
    w.bytes(Uint8Array.from(clean.match(/../g)!.map((h) => parseInt(h, 16))));
  });
  w.option(r.sol, (s) => w.pubkey(address(s)));
  w.option(r.btc, (s) => w.string(s));
  w.option(r.avatar, (s) => w.string(s));
}

function readRecords(r: Reader): NameRecords {
  return {
    evm: r.option(() => `0x${Array.from(r.bytes(20), (b) => b.toString(16).padStart(2, "0")).join("")}`),
    sol: r.option(() => r.pubkey()),
    btc: r.option(() => r.string(90)),
    avatar: r.option(() => r.string(200)),
  };
}

export interface NameRecordAccount {
  name: string;
  owner: string;
  records: NameRecords;
  registeredAt: number;
  updatedAt: number;
}

function expectDiscriminator(data: Uint8Array, name: string) {
  const d = discriminator("account", name);
  if (data.length < 8 || d.some((b, i) => data[i] !== b)) throw new Error(`not a ${name}`);
}

export function decodeNameRecord(data: Uint8Array): NameRecordAccount {
  expectDiscriminator(data, "NameRecord");
  const r = new Reader(data.subarray(8));
  // Owner first: it sits at offset 8 for every name (the getProgramAccounts filter in server/beryva/names).
  const owner = r.pubkey();
  const name = r.string(32);
  const records = readRecords(r);
  const registeredAt = Number(r.i64());
  const updatedAt = Number(r.i64());
  return { name, owner, records, registeredAt, updatedAt };
}

export function decodePrimary(data: Uint8Array): { wallet: string; name: string } {
  expectDiscriminator(data, "PrimaryName");
  const r = new Reader(data.subarray(8));
  return { wallet: r.pubkey(), name: r.string(32) };
}

/** The program's config: who may register reserved names. */
export function decodeConfig(data: Uint8Array): { authority: string } {
  expectDiscriminator(data, "Config");
  return { authority: new Reader(data.subarray(8)).pubkey() };
}

// ---------------------------------------------------------------------------
// Instructions

const ix = (data: Uint8Array, accounts: { address: Address; role: AccountRole }[]): Instruction => ({ programAddress: PROGRAM, accounts, data });
const W = AccountRole.WRITABLE;
const R = AccountRole.READONLY;
const WS = AccountRole.WRITABLE_SIGNER;
const RS = AccountRole.READONLY_SIGNER;

export async function registerIx(owner: Address, name: string): Promise<Instruction> {
  return ix(new Writer().bytes(discriminator("global", "register")).string(name).done(), [
    { address: await namePda(name), role: W },
    { address: await configPda(), role: R },
    { address: owner, role: WS },
    { address: SYSTEM_PROGRAM, role: R },
  ]);
}

export async function transferIx(owner: Address, name: string, newOwner: Address): Promise<Instruction> {
  return ix(new Writer().bytes(discriminator("global", "transfer_name")).pubkey(newOwner).done(), [
    { address: await namePda(name), role: W },
    { address: owner, role: RS },
  ]);
}

export async function updateRecordsIx(owner: Address, name: string, records: NameRecords): Promise<Instruction> {
  const w = new Writer().bytes(discriminator("global", "update_records"));
  writeRecords(w, records);
  return ix(w.done(), [
    { address: await namePda(name), role: W },
    { address: owner, role: RS },
  ]);
}

export async function setPrimaryIx(owner: Address, name: string): Promise<Instruction> {
  return ix(discriminator("global", "set_primary"), [
    { address: await namePda(name), role: R },
    { address: await primaryPda(owner), role: W },
    { address: owner, role: WS },
    { address: SYSTEM_PROGRAM, role: R },
  ]);
}

export async function clearPrimaryIx(owner: Address): Promise<Instruction> {
  return ix(discriminator("global", "clear_primary"), [
    { address: await primaryPda(owner), role: W },
    { address: owner, role: WS },
  ]);
}

/** With `withPrimary`, the wallet's primary name (which must be this name) closes too. Anchor marks a missing optional account with the program's own address. */
export async function releaseIx(owner: Address, name: string, withPrimary: boolean): Promise<Instruction> {
  return ix(discriminator("global", "release"), [
    { address: await namePda(name), role: W },
    withPrimary ? { address: await primaryPda(owner), role: W } : { address: PROGRAM, role: R },
    { address: owner, role: WS },
  ]);
}

export type NamesAction = "register" | "transfer_name" | "update_records" | "set_primary" | "clear_primary" | "release";
export const NAMES_ACTIONS: NamesAction[] = ["register", "transfer_name", "update_records", "set_primary", "clear_primary", "release"];

/** Which action an instruction's data is, by its discriminator (the Beryva key worker checks this before signing). */
export function actionOf(data: Uint8Array): NamesAction | null {
  for (const a of NAMES_ACTIONS) if (discriminator("global", a).every((b, i) => data[i] === b)) return a;
  return null;
}

export interface DecodedNamesIx {
  action: NamesAction;
  /** register: the name it creates. */
  name?: string;
  /** transfer_name: the new owner. */
  newOwner?: string;
  /** update_records: the records it writes. */
  records?: NameRecords;
}

/** An instruction's action and arguments, read back from its data. Throws for anything else, or for bytes left over. */
export function decodeNamesIx(data: Uint8Array): DecodedNamesIx {
  const action = actionOf(data);
  if (!action) throw new Error("Not a Beryl Names instruction.");
  const r = new Reader(data.subarray(8));
  const out: DecodedNamesIx = { action };
  if (action === "register") out.name = r.string(32);
  else if (action === "transfer_name") out.newOwner = r.pubkey();
  else if (action === "update_records") out.records = readRecords(r);
  if (r.at !== data.length - 8) throw new Error("Unexpected instruction data.");
  return out;
}

export function sameRecords(a: NameRecords, b: NameRecords): boolean {
  return (a.evm ?? null)?.toLowerCase() === (b.evm ?? null)?.toLowerCase() && a.sol === b.sol && a.btc === b.btc && a.avatar === b.avatar;
}
