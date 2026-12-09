/**
 * Initials for an avatar without a photo: the first letter of the first and
 * last words, letters only. Anything in brackets ("Nneka (demo)") is left
 * out, and symbols, digits and emoji never show. "?" when there's no letter.
 */
export function initialsFor(name: string, max = 2): string {
  const words = name
    .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}]/gu, ""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  const picked = max === 1 || words.length === 1 ? [words[0]!] : [words[0]!, words[words.length - 1]!];
  return picked
    .map((w) => Array.from(w)[0]!)
    .join("")
    .toLocaleUpperCase();
}
