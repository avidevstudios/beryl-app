import { BRAND } from "@/lib/brand";

/**
 * Phase W-1: Beryl Names (name.beryl), a Rust/Anchor program on Solana
 * devnet. The one place its address and rules live in the app. Source:
 * solana/programs/beryl-names; deployment and verification:
 * docs/contracts.md, "Solana: Beryl Names".
 */
export const NAMES_PROGRAM_ID = "92jgXoEDydnpZhUFbcqoFf7aPasLGPP1S2E7CcpLYuPR";
export const NAMES_CLUSTER = "devnet" as const;
/**
 * Phase S-1 (owner decision 2026-10-30): one registry, two endings. The
 * program stores the bare name; BitKorra shows it as name.korra and Beryl as
 * name.beryl, and both endings are accepted wherever a name is typed.
 */
export const NAME_SUFFIX: string = BRAND.nameSuffix;
export const NAME_SUFFIXES = [".beryl", ".korra"] as const;

export const MIN_NAME_LEN = 3;
export const MAX_NAME_LEN = 32;

/** Must match RESERVED_NAMES in solana/programs/beryl-names/src/name_rules.rs (a test compares them). */
export const RESERVED_NAMES = [
  "admin",
  "administrator",
  "beryl",
  "beryva",
  "support",
  "help",
  "helpdesk",
  "security",
  "official",
  "staff",
  "team",
  "moderator",
  "mod",
  "root",
  "system",
  "wallet",
  "names",
  "payments",
  "billing",
  "verify",
  "verified",
  "settings",
  "login",
  "signup",
  "api",
  "www",
  "mail",
  "info",
  "contact",
  "abuse",
  "legal",
  "compliance",
] as const;

/** How long a resolved name is trusted before it's read from the chain again (server cache). */
export const NAME_CACHE_SECONDS = 60;

/** Devnet SOL below this can't pay a name's rent and fee: show the faucet. About 0.0037 SOL of rent plus fees. */
export const MIN_SOL_FOR_NAME_LAMPORTS = 5_000_000n;

export const SOLANA_FAUCET_URL = "https://faucet.solana.com";

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=${NAMES_CLUSTER}`;
}

export function explorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=${NAMES_CLUSTER}`;
}
