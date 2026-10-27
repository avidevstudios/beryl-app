import {
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransactionMessage,
  createTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
} from "@solana/kit";
import {
  clearPrimaryIx,
  decodeNamesIx,
  namePda,
  primaryPda,
  PROGRAM,
  registerIx,
  releaseIx,
  sameRecords,
  setPrimaryIx,
  transferIx,
  updateRecordsIx,
  type NameRecords,
  type NamesAction,
} from "@/lib/beryva/names/program";

/**
 * Phase W-1: one Beryl Names action as a Solana transaction: a legacy
 * message, paid and signed by the name's owner, with exactly one Beryl
 * Names instruction. The same bytes go to the Beryva key worker (which
 * reads them back with checkNameMessage before it signs) or to an outside
 * wallet such as Phantom.
 */
export interface NameIntent {
  action: NamesAction;
  /** The canonical name (for clear_primary: the primary name being cleared, shown only). */
  name: string;
  owner: string;
  /** transfer_name: the new owner. */
  newOwner?: string | null;
  /** update_records: what the name will point to. */
  records?: NameRecords | null;
  /** release: whether the wallet's primary name (this name) closes with it. */
  withPrimary?: boolean;
}

/** @solana/kit returns its own read-only byte type; copy it into a plain Uint8Array. */
const plain = (bytes: unknown): Uint8Array => new Uint8Array(bytes as Uint8Array);

export async function nameInstruction(i: NameIntent): Promise<Instruction> {
  const owner = address(i.owner);
  switch (i.action) {
    case "register":
      return registerIx(owner, i.name);
    case "transfer_name":
      if (!i.newOwner) throw new Error("A transfer needs the new owner.");
      return transferIx(owner, i.name, address(i.newOwner));
    case "update_records":
      if (!i.records) throw new Error("Records are missing.");
      return updateRecordsIx(owner, i.name, i.records);
    case "set_primary":
      return setPrimaryIx(owner, i.name);
    case "clear_primary":
      return clearPrimaryIx(owner);
    case "release":
      return releaseIx(owner, i.name, Boolean(i.withPrimary));
  }
}

/** The message bytes (what the wallet signs). */
export async function buildNameMessage(i: NameIntent, life: { blockhash: string; lastValidBlockHeight: bigint }): Promise<Uint8Array> {
  const withPayer = setTransactionMessageFeePayer(address(i.owner), createTransactionMessage({ version: "legacy" }));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(life.blockhash), lastValidBlockHeight: life.lastValidBlockHeight }, withPayer);
  const full = appendTransactionMessageInstructions([await nameInstruction(i)], withLifetime);
  return plain(getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(full)));
}

/** Which account of each instruction is the name record, and which the owner (Anchor's account order, solana/programs/beryl-names). */
const LAYOUT: Record<NamesAction, { record: number | null; primary: number | null; owner: number; accounts: number }> = {
  register: { record: 0, primary: null, owner: 2, accounts: 4 },
  transfer_name: { record: 0, primary: null, owner: 1, accounts: 2 },
  update_records: { record: 0, primary: null, owner: 1, accounts: 2 },
  set_primary: { record: 0, primary: 1, owner: 2, accounts: 4 },
  clear_primary: { record: null, primary: 0, owner: 1, accounts: 2 },
  release: { record: 0, primary: 1, owner: 2, accounts: 3 },
};

export type NameCheck = { ok: true; from: string; blockhash: string } | { ok: false; message: string };

const refused = (message = "This transaction doesn't match what you reviewed. Nothing was signed."): NameCheck => ({ ok: false, message });

/**
 * Reads a message back and checks it does exactly `expect`: one Beryl
 * Names instruction of that action, for that name's account, signed and
 * paid by the owner alone, with the reviewed new owner or records. Used
 * by the key worker before it signs, and by the server before it relays.
 */
export async function checkNameMessage(message: Uint8Array, expect: NameIntent): Promise<NameCheck> {
  let m;
  try {
    m = getCompiledTransactionMessageDecoder().decode(message);
  } catch {
    return refused();
  }
  if (m.version !== "legacy" || m.header.numSignerAccounts !== 1) return refused("Only your wallet may sign this. Nothing was signed.");
  const accounts = m.staticAccounts as string[];
  const from = accounts[0]!;
  if (from !== expect.owner) return refused("This transaction isn't from your wallet. Nothing was signed.");
  if (m.instructions.length !== 1) return refused();
  const ix = m.instructions[0]!;
  if (accounts[ix.programAddressIndex] !== PROGRAM) return refused();
  let decoded;
  try {
    decoded = decodeNamesIx(plain(ix.data ?? new Uint8Array()));
  } catch {
    return refused();
  }
  if (decoded.action !== expect.action) return refused();
  const idx = ix.accountIndices ?? [];
  const layout = LAYOUT[decoded.action];
  if (idx.length !== layout.accounts) return refused();
  const at = (i: number) => accounts[idx[i]!];
  if (at(layout.owner) !== expect.owner) return refused();
  if (layout.record !== null && at(layout.record) !== (await namePda(expect.name))) return refused();
  if (decoded.action === "register" && decoded.name !== expect.name) return refused();
  if (decoded.action === "transfer_name" && decoded.newOwner !== expect.newOwner) return refused();
  if (decoded.action === "update_records" && (!expect.records || !sameRecords(decoded.records!, expect.records))) return refused();
  if (layout.primary !== null) {
    const primary = at(layout.primary);
    const own = await primaryPda(expect.owner as Address);
    // release: the wallet's primary account, or the program's own address for "none".
    const ok = decoded.action === "release" ? (expect.withPrimary ? primary === own : primary === PROGRAM) : primary === own;
    if (!ok) return refused();
  }
  return { ok: true, from, blockhash: m.lifetimeToken };
}
