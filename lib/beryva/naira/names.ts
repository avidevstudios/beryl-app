/**
 * Phase I-7: does a bank account's name belong to this person? Banks
 * write names in any order, in capitals, with middle names or initials,
 * and sometimes with a business prefix ("Aviwebstudios-Ada Obi"). Two
 * names match when at least two of the shorter one's words (or its only
 * word, for a one-word name) appear in the other, ignoring case, order,
 * punctuation and single-letter initials.
 */
export function nameWords(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1);
}

export function namesMatch(a: string, b: string): boolean {
  const wa = new Set(nameWords(a));
  const wb = new Set(nameWords(b));
  if (wa.size === 0 || wb.size === 0) return false;
  const [small, large] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
  let shared = 0;
  for (const w of small) if (large.has(w)) shared++;
  return small.size === 1 ? shared === 1 : shared >= 2;
}
