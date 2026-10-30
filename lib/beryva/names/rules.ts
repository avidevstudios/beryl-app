import { MAX_NAME_LEN, MIN_NAME_LEN, NAME_SUFFIX, NAME_SUFFIXES, RESERVED_NAMES } from "@/lib/beryva/names/config";

/**
 * Phase W-1: the name rules, the same as the program's
 * (solana/programs/beryl-names/src/name_rules.rs): 3 to 32 characters,
 * lowercase a-z, 0-9 and the hyphen, no hyphen at either end. The program
 * never normalizes, so the app sends only the canonical form.
 */
export type NameProblem = "too_short" | "too_long" | "bad_character" | "edge_hyphen" | "reserved";

export const NAME_PROBLEM_TEXT: Record<NameProblem, string> = {
  too_short: `A name has at least ${MIN_NAME_LEN} characters.`,
  too_long: `A name has at most ${MAX_NAME_LEN} characters.`,
  bad_character: "Use only lowercase letters, numbers and hyphens.",
  edge_hyphen: "A name can't start or end with a hyphen.",
  reserved: "That name is reserved.",
};

/** The ending typed after a name (".beryl" or ".korra"), or null. */
function suffixOf(lowered: string): string | null {
  return NAME_SUFFIXES.find((s) => lowered.endsWith(s)) ?? null;
}

/** What a person typed, as the program wants it: trimmed, lowercased, without ".beryl" or ".korra". */
export function canonicalName(input: string): string {
  const lowered = input.trim().toLowerCase();
  const suffix = suffixOf(lowered);
  return suffix ? lowered.slice(0, -suffix.length) : lowered;
}

/** The shape rules (not the reserved list), on an already canonical name. */
export function checkName(name: string): NameProblem | null {
  const bytes = new TextEncoder().encode(name);
  if (bytes.length < MIN_NAME_LEN) return "too_short";
  if (bytes.length > MAX_NAME_LEN) return "too_long";
  if (!/^[a-z0-9-]+$/.test(name)) return "bad_character";
  if (name.startsWith("-") || name.endsWith("-")) return "edge_hyphen";
  return null;
}

export function isReserved(name: string): boolean {
  return (RESERVED_NAMES as readonly string[]).includes(name);
}

/** Canonical form and the first problem a person registering it would hit, if any. */
export function nameForRegistration(input: string): { name: string; problem: NameProblem | null } {
  const name = canonicalName(input);
  const problem = checkName(name) ?? (isReserved(name) ? "reserved" : null);
  return { name, problem };
}

/** "avidevstudios.beryl" or "avidevstudios.korra" typed as a send recipient: the canonical name, or null when it isn't one. */
export function nameFromRecipient(input: string): string | null {
  const trimmed = input.trim();
  if (!suffixOf(trimmed.toLowerCase())) return null;
  const name = canonicalName(trimmed);
  return checkName(name) ? null : name;
}

export const fullName = (name: string) => `${name}${NAME_SUFFIX}`;
