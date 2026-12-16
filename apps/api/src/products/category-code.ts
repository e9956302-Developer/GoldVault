/**
 * Product category codes (owner, 16 Dec 2026): 2 letters + 1 digit.
 * Standard categories carry fixed codes (Ring RG1, Necklace NK1, ...);
 * a new category joins its family — the family is the standard word the
 * name ends with (Bacha Ring -> RG family -> next free digit, RG2),
 * otherwise the initials of the first two words (Bridal Jhumka -> BJ1),
 * otherwise first letter + next consonant of a single word (Payal -> PY1).
 * Digits run 1..9 then 10, 11... so a family never runs out. Codes are
 * unique per company among live categories (partial unique index,
 * migration 0046; re-asserted in 0053).
 */
export const STANDARD_CATEGORY_CODES: { name: string; code: string }[] = [
  { name: 'Ring', code: 'RG1' },
  { name: 'Necklace', code: 'NK1' },
  { name: 'Bangle', code: 'BG1' },
  { name: 'Bracelet', code: 'BR1' },
  { name: 'Earrings', code: 'ER1' },
  { name: 'Set', code: 'ST1' },
  { name: 'Chain', code: 'CH1' },
  { name: 'Pendant', code: 'PD1' },
  { name: 'Anklet', code: 'AN1' },
  { name: 'Nose Pin', code: 'NP1' },
  { name: 'Other', code: 'OT1' },
];

/** Family word (lowercase, singular/plural tolerant) -> 2 letters. */
const FAMILY_LETTERS: Record<string, string> = {
  ring: 'RG', rings: 'RG',
  necklace: 'NK', necklaces: 'NK',
  bangle: 'BG', bangles: 'BG',
  bracelet: 'BR', bracelets: 'BR',
  earring: 'ER', earrings: 'ER',
  set: 'ST', sets: 'ST',
  chain: 'CH', chains: 'CH',
  pendant: 'PD', pendants: 'PD',
  anklet: 'AN', anklets: 'AN',
  other: 'OT',
};

function wordsOf(name: string): string[] {
  return (name ?? '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim().split(' ').filter(Boolean);
}

/** The 2 family letters a category name belongs to. */
export function categoryFamilyLetters(name: string): string {
  const words = wordsOf(name);
  if (words.length === 0) return 'OT';
  // Two-word standard family first: "... Nose Pin" -> NP.
  if (words.length >= 2 && words[words.length - 2] === 'NOSE' && words[words.length - 1] === 'PIN') return 'NP';
  const last = words[words.length - 1].toLowerCase();
  if (FAMILY_LETTERS[last]) return FAMILY_LETTERS[last];
  if (words.length >= 2) return words[0][0] + words[1][0];
  const word = words[0];
  const consonant = word.slice(1).split('').find((ch) => !'AEIOU'.includes(ch));
  return word[0] + (consonant ?? word[1] ?? 'X');
}

/**
 * Next free code for a name given the codes already in use (any case).
 * Exact standard name with its fixed code free returns that code
 * (it is simply digit 1 of its family when free).
 */
export function suggestCategoryCode(name: string, takenCodes: Iterable<string | null | undefined>): string {
  const taken = new Set([...takenCodes].filter(Boolean).map((c) => String(c).trim().toUpperCase()));
  const letters = categoryFamilyLetters(name);
  for (let digit = 1; ; digit += 1) {
    const code = `${letters}${digit}`;
    if (!taken.has(code)) return code;
  }
}

/** The pre-0053 auto code: name uppercased, non-alphanumerics stripped
 *  (Ring -> RING, Nose Pin -> NOSEPIN). Migration 0053 replaces only
 *  blank codes and this old suggested code on exact standard names;
 *  any other code is treated as custom-edited and preserved. */
export function oldSuggestedCategoryCode(name: string): string {
  return (name ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

export function isReplaceableStandardCode(name: string, code: string | null | undefined): boolean {
  const clean = (code ?? '').trim().toUpperCase();
  return clean === '' || clean === oldSuggestedCategoryCode(name);
}
