import { isAddress } from "@solana/kit";
import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaSend, type IBeryvaSend, type SendNameDetails } from "@/models/beryva/BeryvaSend";
import { hasOpenedBeryva } from "@/server/beryva/account.service";
import { checkGrant, getWallet, oid, type KeyActor } from "@/server/beryva/lock/lock.service";
import { moneyBlock } from "@/server/beryva/controls";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { sendChains } from "@/server/beryva/send/chains";
import { toSendView, type SendView } from "@/server/beryva/send/views";
import { namesChain, address } from "@/server/beryva/names/chain";
import { lookupName, nameLimited, readName, solanaWalletsOf, NamesUnavailableError } from "@/server/beryva/names/names.service";
import { buildNameMessage, type NameIntent } from "@/lib/beryva/names/tx";
import { decodePrimary, primaryPda, type NameRecords } from "@/lib/beryva/names/program";
import { canonicalName, checkName, fullName } from "@/lib/beryva/names/rules";
import { MIN_SOL_FOR_NAME_LAMPORTS, NAMES_PROGRAM_ID, SOLANA_FAUCET_URL } from "@/lib/beryva/names/config";
import { checkRecipientAddress } from "@/lib/beryva/recipient-address";
import { encodeSolMessage, solIntentHash } from "@/lib/beryva/tx/sol";
import { DRAFT_TTL_MINUTES, SOL_SIGNATURE_FEE } from "@/lib/beryva/send-config";

/**
 * Phase W-1: changing a Beryl name (claim, records, primary, transfer,
 * release) from a person's own Solana wallet.
 *
 * - The in-app Beryva wallet: a draft send of kind "name", confirmed on
 *   the key page with the Beryva lock bound to the exact transaction; the
 *   key worker reads the transaction back (lib/beryva/names/tx.ts) before
 *   it signs, and the server relays it like a SOL send.
 * - A Solana wallet the person signs in with (Phantom and others): the
 *   unsigned transaction, which that wallet signs and sends itself.
 *
 * Either way the server checks the action against the chain first (the
 * name is free, or owned by that wallet), so a person isn't asked to pay
 * a fee for a transaction the program would refuse. The program checks
 * everything again on chain.
 */
export type NameActionReason =
  | "rate_limited"
  | "bad_input"
  | "not_opened"
  | "no_wallet"
  | "locked"
  | "paused"
  | "frozen"
  | "not_your_wallet"
  | "invalid_name"
  | "reserved"
  | "taken"
  | "not_found"
  | "not_owner"
  | "no_primary"
  | "bad_record"
  | "bad_new_owner"
  | "needs_sol"
  | "unavailable";

export type NameActionFailure = { ok: false; reason: NameActionReason; message: string; resetAt?: Date; faucetUrl?: string };

const fail = (reason: NameActionReason, message: string, extra: Partial<NameActionFailure> = {}): NameActionFailure => ({ ok: false, reason, message, ...extra });

export interface NameActionInput {
  action: NameIntent["action"];
  name: string;
  /** "beryva" (the in-app wallet) or the Solana address of one of the person's sign-in wallets. */
  wallet: string;
  newOwner?: string;
  records?: Partial<NameRecords>;
  idempotencyKey?: string;
}

/** A blank record is "none". Ethereum addresses are stored lowercased; the rest as typed. */
export function cleanRecords(input: Partial<NameRecords> | undefined): { ok: true; records: NameRecords } | NameActionFailure {
  const blank = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const r: NameRecords = { evm: blank(input?.evm), sol: blank(input?.sol), btc: blank(input?.btc), avatar: blank(input?.avatar) };
  if (r.evm) {
    const c = checkRecipientAddress("ETH", r.evm);
    if (!c.ok) return fail("bad_record", `Ethereum address: ${c.message}`);
    r.evm = c.address.toLowerCase();
  }
  if (r.sol) {
    const c = checkRecipientAddress("SOL", r.sol);
    if (!c.ok) return fail("bad_record", `Solana address: ${c.message}`);
    r.sol = c.address;
  }
  if (r.btc) {
    const c = checkRecipientAddress("BTC", r.btc);
    if (!c.ok) return fail("bad_record", `Bitcoin address: ${c.message}`);
    r.btc = c.address;
  }
  if (r.avatar && (!/^(https|ipfs):\/\/\S+$/.test(r.avatar) || r.avatar.length > 200)) {
    return fail("bad_record", "The avatar must be an https:// or ipfs:// link of up to 200 characters.");
  }
  return { ok: true, records: r };
}

type Checked = { ok: true; intent: NameIntent; lamportsNeeded: bigint };

/** The action, checked against the chain, as the exact intent to build. */
async function checkAction(owner: string, input: NameActionInput): Promise<Checked | NameActionFailure> {
  const name = canonicalName(input.name);
  if (input.action !== "clear_primary" && checkName(name)) return fail("invalid_name", "That isn't a valid name.");
  const fee = SOL_SIGNATURE_FEE;
  try {
    if (input.action === "register") {
      const found = await lookupName(name, { fresh: true });
      if (found.status === "invalid") return fail("invalid_name", found.message);
      if (found.status === "reserved") return fail("reserved", found.message);
      if (found.status === "taken") return fail("taken", `${fullName(name)} is already taken.`);
      return { ok: true, intent: { action: "register", name, owner }, lamportsNeeded: MIN_SOL_FOR_NAME_LAMPORTS };
    }
    const chain = namesChain();
    const primaryData = await chain.account(await primaryPda(address(owner)));
    const primary = primaryData && primaryData.length > 0 ? decodePrimary(primaryData).name : null;
    if (input.action === "clear_primary") {
      if (!primary) return fail("no_primary", "This wallet has no primary name.");
      return { ok: true, intent: { action: "clear_primary", name: primary, owner }, lamportsNeeded: fee };
    }
    const record = await readName(name, { fresh: true });
    if (!record) return fail("not_found", `${fullName(name)} isn't registered.`);
    if (record.owner !== owner) return fail("not_owner", `${fullName(name)} isn't held by this wallet.`);
    switch (input.action) {
      case "set_primary":
        return { ok: true, intent: { action: "set_primary", name, owner }, lamportsNeeded: primary ? fee : MIN_SOL_FOR_NAME_LAMPORTS };
      case "release":
        return { ok: true, intent: { action: "release", name, owner, withPrimary: primary === name }, lamportsNeeded: fee };
      case "transfer_name": {
        const to = (input.newOwner ?? "").trim();
        if (!isAddress(to) || to === "11111111111111111111111111111111") return fail("bad_new_owner", "Enter the Solana address of the new owner.");
        if (to === owner) return fail("bad_new_owner", "That's this wallet. Enter someone else's Solana address.");
        return { ok: true, intent: { action: "transfer_name", name, owner, newOwner: to }, lamportsNeeded: fee };
      }
      case "update_records": {
        const cleaned = cleanRecords(input.records);
        if (!cleaned.ok) return cleaned;
        return { ok: true, intent: { action: "update_records", name, owner, records: cleaned.records }, lamportsNeeded: fee };
      }
      default:
        return fail("bad_input", "That isn't something you can do with a name.");
    }
  } catch (err) {
    if (err instanceof ChainUnavailableError) return fail("unavailable", new NamesUnavailableError().message);
    throw err;
  }
}

async function enoughSol(owner: string, needed: bigint): Promise<NameActionFailure | null> {
  let balance: bigint;
  try {
    balance = await namesChain().balance(address(owner));
  } catch (err) {
    if (err instanceof ChainUnavailableError) return fail("unavailable", new NamesUnavailableError().message);
    throw err;
  }
  if (balance >= needed) return null;
  return fail("needs_sol", "This wallet doesn't have enough devnet SOL for this. Get free test SOL from the faucet, then try again.", { faucetUrl: SOLANA_FAUCET_URL });
}

async function unsignedFor(intent: NameIntent) {
  const life = await sendChains().sol.latestBlockhash();
  const message = await buildNameMessage(intent, life);
  return { payload: encodeSolMessage(message), intentHash: solIntentHash(message), preparedAt: new Date(), lastValidBlockHeight: life.lastValidBlockHeight.toString() };
}

const details = (i: NameIntent): SendNameDetails => ({
  action: i.action,
  name: i.name,
  owner: i.owner,
  newOwner: i.newOwner ?? null,
  records: i.records ?? null,
  withPrimary: Boolean(i.withPrimary),
});

// ---------------------------------------------------------------------------
// The in-app Beryva wallet

export async function createNameDraft(actor: KeyActor, input: NameActionInput): Promise<{ ok: true; send: SendView; reused: boolean } | NameActionFailure> {
  const resetAt = await nameLimited("action", actor.userId);
  if (resetAt) return fail("rate_limited", "Too many tries. Wait a few minutes and try again.", { resetAt });
  if (typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(input.idempotencyKey)) return fail("bad_input", "That request isn't valid. Start again.");
  if (!(await hasOpenedBeryva(actor.userId))) return fail("not_opened", "Open your BitKorra wallet first.");
  const wallet = await getWallet(actor.userId);
  if (!wallet) return fail("no_wallet", "Create your BitKorra wallet first.");
  if (!(await checkGrant(actor.userId, actor.sessionId))) return fail("locked", "BitKorra is locked. Unlock it to continue.");
  const me = oid(actor.userId);
  const blocked = await moneyBlock(me, "sends");
  if (blocked) return fail(blocked.code, blocked.message);

  await connectToDatabase();
  const existing = await BeryvaSend.findOne({ userId: me, idempotencyKey: input.idempotencyKey });
  if (existing) return { ok: true, send: await toSendView(existing), reused: true };

  const owner = wallet.addresses.sol;
  const checked = await checkAction(owner, input);
  if (!checked.ok) return checked;
  const poor = await enoughSol(owner, checked.lamportsNeeded);
  if (poor) return poor;
  let unsigned;
  try {
    unsigned = await unsignedFor(checked.intent);
  } catch (err) {
    if (err instanceof ChainUnavailableError) return fail("unavailable", new NamesUnavailableError().message);
    throw err;
  }
  const send = await BeryvaSend.create({
    userId: me,
    idempotencyKey: input.idempotencyKey,
    kind: "name",
    names: details(checked.intent),
    source: "beryva",
    asset: "SOL",
    network: "solana-devnet",
    fromAddress: owner,
    toAddress: checked.intent.newOwner ?? NAMES_PROGRAM_ID,
    recipient: { via: "address" },
    amount: "0",
    fee: { estimated: SOL_SIGNATURE_FEE.toString(), max: SOL_SIGNATURE_FEE.toString() },
    unsigned,
    status: "draft",
    expiresAt: new Date(Date.now() + DRAFT_TTL_MINUTES * 60_000),
  });
  return { ok: true, send: await toSendView(send), reused: false };
}

/** The confirm page's fresh transaction: a new blockhash, the same reviewed action. */
export async function rebuildNameStep(send: IBeryvaSend): Promise<NonNullable<IBeryvaSend["unsigned"]>> {
  const n = send.names!;
  return unsignedFor({
    action: n.action,
    name: n.name,
    owner: n.owner,
    newOwner: n.newOwner ?? null,
    records: n.records ? { evm: n.records.evm ?? null, sol: n.records.sol ?? null, btc: n.records.btc ?? null, avatar: n.records.avatar ?? null } : null,
    withPrimary: Boolean(n.withPrimary),
  });
}

// ---------------------------------------------------------------------------
// A Solana wallet the person signs in with (signed and sent in that wallet)

export async function externalNameTx(
  userId: string,
  input: NameActionInput
): Promise<{ ok: true; message: string; intent: NameIntent; lastValidBlockHeight: string } | NameActionFailure> {
  const resetAt = await nameLimited("action", userId);
  if (resetAt) return fail("rate_limited", "Too many tries. Wait a few minutes and try again.", { resetAt });
  const mine = await solanaWalletsOf(userId);
  if (!mine.some((w) => w.source === "signin" && w.address === input.wallet)) {
    return fail("not_your_wallet", "Add this wallet as a sign-in wallet in Settings first, so BitKorra knows it's yours.");
  }
  const checked = await checkAction(input.wallet, input);
  if (!checked.ok) return checked;
  const poor = await enoughSol(input.wallet, checked.lamportsNeeded);
  if (poor) return poor;
  try {
    const u = await unsignedFor(checked.intent);
    return { ok: true, message: u.payload, intent: checked.intent, lastValidBlockHeight: u.lastValidBlockHeight };
  } catch (err) {
    if (err instanceof ChainUnavailableError) return fail("unavailable", new NamesUnavailableError().message);
    throw err;
  }
}
