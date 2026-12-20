/**
 * Card representation.
 *
 * A card is an integer 0..51: `rank * 4 + suit`
 *   rank: 0 = '2' … 12 = 'A'
 *   suit: 0 = clubs, 1 = diamonds, 2 = hearts, 3 = spades
 *
 * Integers (instead of objects) keep the hot loops in the evaluator and the
 * Monte Carlo sampler allocation-free.
 */
export type Card = number;

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'] as const;

export const rankOf = (c: Card): number => c >> 2;
export const suitOf = (c: Card): number => c & 3;
export const makeCard = (rank: number, suit: number): Card => (rank << 2) | suit;

export function parseCard(s: string): Card {
  if (s.length !== 2) throw new Error(`Invalid card "${s}"`);
  const r = RANKS.indexOf(s[0].toUpperCase());
  const su = SUITS.indexOf(s[1].toLowerCase());
  if (r < 0 || su < 0) throw new Error(`Invalid card "${s}"`);
  return makeCard(r, su);
}

/** Parses "AhKd", "Ah Kd" or "Ah,Kd" into cards; rejects duplicates. */
export function parseCards(s: string): Card[] {
  const compact = s.replace(/[\s,]+/g, '');
  if (compact.length % 2 !== 0) throw new Error(`Invalid card list "${s}"`);
  const out: Card[] = [];
  for (let i = 0; i < compact.length; i += 2) {
    const c = parseCard(compact.slice(i, i + 2));
    if (out.includes(c)) throw new Error(`Duplicate card ${formatCard(c)}`);
    out.push(c);
  }
  return out;
}

export const formatCard = (c: Card): string => RANKS[rankOf(c)] + SUITS[suitOf(c)];
export const formatCards = (cs: readonly Card[]): string => cs.map(formatCard).join('');

/** Index of an unordered pair of distinct cards in 0..1325. */
const PAIR_INDEX = new Int16Array(52 * 52).fill(-1);
export const COMBO_CARDS: ReadonlyArray<readonly [Card, Card]> = (() => {
  const list: [Card, Card][] = [];
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++) {
      PAIR_INDEX[a * 52 + b] = PAIR_INDEX[b * 52 + a] = list.length;
      list.push([b, a]); // higher card first, for display
    }
  return list;
})();
export const NUM_COMBOS = 1326;
export const comboIndex = (a: Card, b: Card): number => PAIR_INDEX[a * 52 + b];
