import { COMBO_CARDS, NUM_COMBOS, RANKS, comboIndex, makeCard, parseCards, type Card } from './cards';

/**
 * The 169 strategically distinct starting hands, laid out as the familiar
 * 13x13 grid (ranks descending A..2): the diagonal holds pairs, cells above it
 * suited hands and cells below it offsuit hands. Class index = row * 13 + col.
 */
export const NUM_CLASSES = 169;
const GRID_RANKS = [...RANKS].reverse().join(''); // 'AKQJT98765432'

export interface HandClass {
  index: number;
  row: number;
  col: number;
  label: string; // e.g. 'AKs', 'QQ', 'T9o'
  hi: number; // rank 0..12
  lo: number;
  kind: 'pair' | 'suited' | 'offsuit';
  combos: number; // 6, 4 or 12
}

export const HAND_CLASSES: readonly HandClass[] = (() => {
  const out: HandClass[] = [];
  for (let row = 0; row < 13; row++)
    for (let col = 0; col < 13; col++) {
      const r1 = 12 - row, r2 = 12 - col;
      const hi = Math.max(r1, r2), lo = Math.min(r1, r2);
      const kind = row === col ? 'pair' : row < col ? 'suited' : 'offsuit';
      const label = RANKS[hi] + RANKS[lo] + (kind === 'pair' ? '' : kind === 'suited' ? 's' : 'o');
      out.push({ index: row * 13 + col, row, col, label, hi, lo, kind, combos: kind === 'pair' ? 6 : kind === 'suited' ? 4 : 12 });
    }
  return out;
})();

const LABEL_TO_CLASS = new Map(HAND_CLASSES.map((h) => [h.label, h.index]));
export const classByLabel = (label: string): number | undefined => LABEL_TO_CLASS.get(label);

/** Concrete card pairs for each class. */
export const CLASS_COMBOS: ReadonlyArray<ReadonlyArray<readonly [Card, Card]>> = HAND_CLASSES.map((h) => {
  const list: [Card, Card][] = [];
  for (let s1 = 0; s1 < 4; s1++)
    for (let s2 = 0; s2 < 4; s2++) {
      if (h.kind === 'pair' && s2 <= s1) continue;
      if (h.kind === 'suited' && s1 !== s2) continue;
      if (h.kind === 'offsuit' && s1 === s2) continue;
      list.push([makeCard(h.hi, s1), makeCard(h.lo, s2)]);
    }
  return list;
});

/** Class of each of the 1326 combos. */
export const COMBO_CLASS: Int16Array = (() => {
  const out = new Int16Array(NUM_COMBOS);
  CLASS_COMBOS.forEach((list, cls) => list.forEach(([a, b]) => (out[comboIndex(a, b)] = cls)));
  return out;
})();

export function classOfCards(a: Card, b: Card): number {
  return COMBO_CLASS[comboIndex(a, b)];
}

/**
 * A range is a weight (0..1) per combo. Using combos rather than classes lets
 * ranges express specific suits ("AhKh") and makes card removal exact.
 */
export type Range = Float32Array;
export const emptyRange = (): Range => new Float32Array(NUM_COMBOS);

export function rangeFromClassWeights(weights: ArrayLike<number>): Range {
  const r = emptyRange();
  for (let i = 0; i < NUM_COMBOS; i++) r[i] = weights[COMBO_CLASS[i]];
  return r;
}

export function classWeights(range: Range): Float32Array {
  const sum = new Float32Array(NUM_CLASSES);
  for (let i = 0; i < NUM_COMBOS; i++) sum[COMBO_CLASS[i]] += range[i];
  for (let c = 0; c < NUM_CLASSES; c++) sum[c] /= HAND_CLASSES[c].combos;
  return sum;
}

export const rangeCombos = (range: Range): number => range.reduce((a, b) => a + b, 0);

function classesFor(hi: number, lo: number, suffix: string): number[] {
  if (hi === lo) return [classByLabel(RANKS[hi] + RANKS[hi])!];
  const kinds = suffix === 's' ? ['s'] : suffix === 'o' ? ['o'] : ['s', 'o'];
  return kinds.map((k) => classByLabel(RANKS[hi] + RANKS[lo] + k)!);
}

const TOKEN = /^([2-9TJQKA])([2-9TJQKA])([so]?)(\+)?(?:-([2-9TJQKA])([2-9TJQKA])([so]?))?$/;

/**
 * Parses standard range notation, e.g.
 *   "TT+, AQs+, KJo, A5s-A2s, 22-55, AhKh, QQ:0.5, 76s"
 * Tokens may carry a weight suffix ":0.5" for mixed strategies.
 */
export function parseRange(text: string): Range {
  const range = emptyRange();
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    const [body, w] = raw.split(':');
    const weight = w === undefined ? 1 : Number(w);
    if (!(weight >= 0 && weight <= 1)) throw new Error(`Invalid weight in "${raw}"`);

    if (/^[2-9TJQKA][cdhs][2-9TJQKA][cdhs]$/i.test(body)) {
      const [a, b] = parseCards(body);
      range[comboIndex(a, b)] = weight;
      continue;
    }
    // Ranks are case-insensitive; 's'/'o' are never ranks, so they can be lowercased safely.
    const norm = [...body].map((ch) => (/[so]/i.test(ch) ? ch.toLowerCase() : ch.toUpperCase())).join('');
    const m = TOKEN.exec(norm);
    if (!m) throw new Error(`Cannot parse range token "${raw}"`);
    const r1 = RANKS.indexOf(m[1]), r2 = RANKS.indexOf(m[2]);
    const hi = Math.max(r1, r2), lo = Math.min(r1, r2);
    const suffix = m[3];
    const classes: number[] = [];
    if (m[4]) {
      // "+": pairs go up to AA, others raise the kicker up to one below the top card.
      if (hi === lo) for (let r = hi; r <= 12; r++) classes.push(...classesFor(r, r, ''));
      else for (let k = lo; k < hi; k++) classes.push(...classesFor(hi, k, suffix));
    } else if (m[5]) {
      const e1 = RANKS.indexOf(m[5]), e2 = RANKS.indexOf(m[6]);
      if (hi === lo) {
        const a = Math.min(hi, e1), b = Math.max(hi, e1);
        for (let r = a; r <= b; r++) classes.push(...classesFor(r, r, ''));
      } else {
        if (Math.max(e1, e2) !== hi) throw new Error(`Range "${raw}" must keep the top card fixed`);
        const eLo = Math.min(e1, e2);
        for (let k = Math.min(lo, eLo); k <= Math.max(lo, eLo); k++) classes.push(...classesFor(hi, k, suffix));
      }
    } else {
      classes.push(...classesFor(hi, lo, suffix));
    }
    for (const cls of classes) for (const [a, b] of CLASS_COMBOS[cls]) range[comboIndex(a, b)] = weight;
  }
  return range;
}

/** Compact range string from per-class weights (classes with weight ≥ threshold). */
export function formatClassRange(weights: ArrayLike<number>, threshold = 0.5): string {
  const inR = (h: HandClass) => weights[h.index] >= threshold;
  const parts: string[] = [];
  // Pairs: group consecutive runs.
  const pairs = HAND_CLASSES.filter((h) => h.kind === 'pair').sort((a, b) => b.hi - a.hi);
  let i = 0;
  while (i < pairs.length) {
    if (!inR(pairs[i])) { i++; continue; }
    let j = i;
    while (j + 1 < pairs.length && inR(pairs[j + 1])) j++;
    const top = pairs[i], bot = pairs[j];
    parts.push(top.hi === 12 && i !== j ? `${bot.label}+` : i === j ? top.label : `${top.label}-${bot.label}`);
    i = j + 1;
  }
  for (const kind of ['suited', 'offsuit'] as const) {
    const sfx = kind === 'suited' ? 's' : 'o';
    for (let hi = 12; hi >= 1; hi--) {
      let lo = hi - 1;
      while (lo >= 0) {
        const cls = (k: number) => HAND_CLASSES[classByLabel(RANKS[hi] + RANKS[k] + sfx)!];
        if (!inR(cls(lo))) { lo--; continue; }
        let end = lo;
        while (end - 1 >= 0 && inR(cls(end - 1))) end--;
        const a = cls(lo).label, b = cls(end).label;
        parts.push(lo === hi - 1 && end !== lo ? `${b}+` : lo === end ? a : `${a}-${b}`);
        lo = end - 1;
      }
    }
  }
  return parts.join(', ');
}

export { COMBO_CARDS, GRID_RANKS };
