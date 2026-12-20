import type { Card } from './cards';

/**
 * Hand evaluator for 5–7 cards.
 *
 * Returns a strength score where a larger number is a stronger hand:
 *   score = category << 20 | k1 << 16 | k2 << 12 | k3 << 8 | k4 << 4 | k5
 * Kickers are ranks (0..12) in significance order, so plain integer comparison
 * orders hands correctly, including ties.
 *
 * The evaluator works on bit masks (one 13-bit rank mask per suit) and a rank
 * histogram, with a precomputed straight table, so evaluation is a handful of
 * table lookups and bit operations with no allocations.
 */
export const enum Category {
  HighCard = 0,
  Pair = 1,
  TwoPair = 2,
  Trips = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  Quads = 7,
  StraightFlush = 8,
}

export const CATEGORY_NAMES = [
  'High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight',
  'Flush', 'Full house', 'Four of a kind', 'Straight flush',
] as const;

/** STRAIGHT_HIGH[mask] = rank of the top card of the best straight in the mask, or -1. */
const STRAIGHT_HIGH = new Int8Array(8192);
/** Highest set bit of a 13-bit mask. */
const HIGH_BIT = new Int8Array(8192);
for (let m = 0; m < 8192; m++) {
  let s = -1;
  for (let top = 12; top >= 4; top--) {
    const run = 0b11111 << (top - 4);
    if ((m & run) === run) { s = top; break; }
  }
  if (s < 0 && (m & 0b1000000001111) === 0b1000000001111) s = 3; // wheel A-2-3-4-5
  STRAIGHT_HIGH[m] = s;
  HIGH_BIT[m] = m === 0 ? -1 : 31 - Math.clz32(m);
}

/** Top `n` ranks of a mask, packed as kickers (4 bits each). */
function topKickers(mask: number, n: number): number {
  let out = 0;
  for (let i = 0; i < n; i++) {
    const h = HIGH_BIT[mask];
    out = (out << 4) | (h < 0 ? 0 : h);
    if (h >= 0) mask &= ~(1 << h);
  }
  return out;
}

const counts = new Int8Array(13);
const suitMask = new Int32Array(4);
const suitCount = new Int8Array(4);

export function evaluate(cards: ArrayLike<Card>, n = cards.length): number {
  counts.fill(0);
  suitMask.fill(0);
  suitCount.fill(0);
  let rankMask = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i];
    const r = c >> 2;
    const s = c & 3;
    counts[r]++;
    suitMask[s] |= 1 << r;
    suitCount[s]++;
    rankMask |= 1 << r;
  }

  // Flush / straight flush (with ≤7 cards at most one suit can have 5+).
  for (let s = 0; s < 4; s++) {
    if (suitCount[s] >= 5) {
      const sf = STRAIGHT_HIGH[suitMask[s]];
      if (sf >= 0) return (Category.StraightFlush << 20) | (sf << 16);
      return (Category.Flush << 20) | topKickers(suitMask[s], 5);
    }
  }

  let quads = -1, trips1 = -1, trips2 = -1, pair1 = -1, pair2 = -1, pair3 = -1;
  for (let r = 12; r >= 0; r--) {
    const k = counts[r];
    if (k === 4) quads = r;
    else if (k === 3) { if (trips1 < 0) trips1 = r; else if (trips2 < 0) trips2 = r; }
    else if (k === 2) { if (pair1 < 0) pair1 = r; else if (pair2 < 0) pair2 = r; else if (pair3 < 0) pair3 = r; }
  }

  if (quads >= 0) {
    return (Category.Quads << 20) | (quads << 16) | (topKickers(rankMask & ~(1 << quads), 1) << 12);
  }
  if (trips1 >= 0 && (trips2 >= 0 || pair1 >= 0)) {
    const p = Math.max(trips2, pair1);
    return (Category.FullHouse << 20) | (trips1 << 16) | (p << 12);
  }
  const st = STRAIGHT_HIGH[rankMask];
  if (st >= 0) return (Category.Straight << 20) | (st << 16);
  if (trips1 >= 0) {
    return (Category.Trips << 20) | (trips1 << 16) | (topKickers(rankMask & ~(1 << trips1), 2) << 8);
  }
  if (pair2 >= 0) {
    const rest = rankMask & ~(1 << pair1) & ~(1 << pair2);
    return (Category.TwoPair << 20) | (pair1 << 16) | (pair2 << 12) | (topKickers(rest, 1) << 8);
  }
  if (pair1 >= 0) {
    return (Category.Pair << 20) | (pair1 << 16) | (topKickers(rankMask & ~(1 << pair1), 3) << 4);
  }
  return (Category.HighCard << 20) | topKickers(rankMask, 5);
}

export const categoryOf = (score: number): Category => (score >> 20) as Category;
export const describe = (score: number): string => CATEGORY_NAMES[categoryOf(score)];
