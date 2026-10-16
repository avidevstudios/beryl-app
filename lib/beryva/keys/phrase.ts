import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";

/**
 * Phase I-4: the recovery phrase. 12 English BIP-39 words from 128 bits of
 * browser randomness (crypto.getRandomValues). Runs in the key worker.
 */
export const PHRASE_WORDS = 12;
const ENTROPY_BYTES = 16;

export function newEntropy(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(ENTROPY_BYTES));
}

export function entropyToWords(entropy: Uint8Array): string[] {
  return entropyToMnemonic(entropy, wordlist).split(" ");
}

/** Cleans up typing (case, extra spaces). */
export function normalizeWords(input: string | string[]): string[] {
  const text = Array.isArray(input) ? input.join(" ") : input;
  return text.toLowerCase().trim().split(/\s+/).filter(Boolean);
}

export type PhraseCheck = { ok: true; entropy: Uint8Array } | { ok: false; reason: "count" | "unknown_word" | "checksum"; word?: string };

export function wordsToEntropy(input: string | string[]): PhraseCheck {
  const words = normalizeWords(input);
  if (words.length !== PHRASE_WORDS) return { ok: false, reason: "count" };
  const unknown = words.find((w) => !wordlist.includes(w));
  if (unknown) return { ok: false, reason: "unknown_word", word: unknown };
  const phrase = words.join(" ");
  if (!validateMnemonic(phrase, wordlist)) return { ok: false, reason: "checksum" };
  return { ok: true, entropy: mnemonicToEntropy(phrase, wordlist) };
}

export function isPhraseWord(word: string): boolean {
  return wordlist.includes(word.toLowerCase().trim());
}

function randomInt(max: number): number {
  const buf = new Uint32Array(1);
  // Rejection sampling: no modulo bias.
  const limit = Math.floor(0x100000000 / max) * max;
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return buf[0]! % max;
}

export interface WordCheckQuestion {
  /** 1-based position in the phrase. */
  position: number;
  /** Four words in random order; one is right. */
  choices: string[];
}

/** The setup check: 3 positions picked at random, each with 4 choices (docs/beryva-key-design.md 6.1). */
export function makeWordCheck(words: string[], count = 3): WordCheckQuestion[] {
  const positions = new Set<number>();
  while (positions.size < count) positions.add(randomInt(words.length));
  return [...positions]
    .sort((a, b) => a - b)
    .map((index) => {
      const right = words[index]!;
      const choices = new Set([right]);
      while (choices.size < 4) {
        const other = wordlist[randomInt(wordlist.length)]!;
        if (!words.includes(other)) choices.add(other);
      }
      const shuffled = [...choices];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      return { position: index + 1, choices: shuffled };
    });
}
