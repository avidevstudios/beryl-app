import { connectToDatabase } from "@/lib/mongodb";
import { BeryvaWallet } from "@/models/beryva/BeryvaWallet";
import { SignInWallet } from "@/models/SignInWallet";
import { adminFail, need, type AdminActor, type AdminFailure } from "@/server/admin/audit";
import { peopleById, type PersonRef } from "@/server/admin/views";
import { Types } from "mongoose";
import { namesChain } from "@/server/beryva/names/chain";
import { ChainUnavailableError } from "@/server/beryva/chain-reader";
import { configPda, decodeConfig, decodeNameRecord, type NameRecords } from "@/lib/beryva/names/program";
import { NAMES_PROGRAM_ID, RESERVED_NAMES, explorerAddressUrl } from "@/lib/beryva/names/config";

/**
 * Phase W-1: Beryl Names in the admin console, read only. Names live on
 * Solana devnet and only their owners can change them, so the console
 * shows them (with the Beryl person behind the owner wallet, when it is
 * one of theirs), the reserved list and who may register reserved names.
 */
export interface AdminNameRow {
  name: string;
  owner: string;
  person: PersonRef | null;
  records: NameRecords;
  registeredAt: string;
  updatedAt: string;
  explorerUrl: string;
}

export interface AdminNamesView {
  programId: string;
  programUrl: string;
  /** Who may register reserved names (the program's config), or null before it's set up. */
  authority: string | null;
  reserved: readonly string[];
  items: AdminNameRow[];
}

const MAX_ROWS = 500;

export async function listNames(actor: AdminActor, input: { q?: string }): Promise<({ ok: true } & AdminNamesView) | AdminFailure> {
  const denied = await need(actor, "users.view", "view_names");
  if (denied) return denied;
  let rows: { address: string; data: Uint8Array }[];
  let authority: string | null = null;
  try {
    const chain = namesChain();
    // The config's address first, so both reads are handled together if devnet is down.
    const configAddress = await configPda();
    const [all, config] = await Promise.all([chain.allNames(), chain.account(configAddress)]);
    rows = all;
    if (config && config.length > 0) authority = decodeConfig(config).authority;
  } catch (err) {
    if (err instanceof ChainUnavailableError) return adminFail("failed", "Couldn't reach Solana devnet. Try again in a minute.");
    throw err;
  }
  const raw = input.q?.trim().slice(0, 64) ?? "";
  const q = raw.toLowerCase().replace(/\.(beryl|korra)$/, "").slice(0, 40);
  const decoded = rows
    .map((r) => {
      try {
        return { address: r.address, ...decodeNameRecord(r.data) };
      } catch {
        return null;
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null && (!q || r.name.includes(q) || r.owner === raw))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, MAX_ROWS);

  // Which Beryl person holds each owner wallet (their Beryva wallet or a Solana sign-in wallet).
  await connectToDatabase();
  const owners = [...new Set(decoded.map((d) => d.owner))];
  const [beryva, signin] = await Promise.all([
    BeryvaWallet.find({ "addresses.sol": { $in: owners } }).select("userId addresses.sol").lean(),
    SignInWallet.find({ chain: "solana", address: { $in: owners } }).select("userId address").lean(),
  ]);
  const ownerToUser = new Map<string, string>();
  for (const w of beryva) ownerToUser.set(w.addresses.sol, w.userId.toString());
  for (const w of signin) ownerToUser.set(w.address, w.userId.toString());
  const people = await peopleById([...new Set(ownerToUser.values())].map((id) => new Types.ObjectId(id)));

  return {
    ok: true,
    programId: NAMES_PROGRAM_ID,
    programUrl: explorerAddressUrl(NAMES_PROGRAM_ID),
    authority,
    reserved: RESERVED_NAMES,
    items: decoded.map((d) => ({
      name: d.name,
      owner: d.owner,
      person: people.get(ownerToUser.get(d.owner) ?? "") ?? null,
      records: d.records,
      registeredAt: new Date(d.registeredAt * 1000).toISOString(),
      updatedAt: new Date(d.updatedAt * 1000).toISOString(),
      explorerUrl: explorerAddressUrl(d.address),
    })),
  };
}
