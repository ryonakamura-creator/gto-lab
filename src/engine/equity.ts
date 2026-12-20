import { NUM_COMBOS, COMBO_CARDS, type Card } from './cards';
import { evaluate } from './evaluator';
import { mulberry32, randomSeed, type Rng } from './rng';
import type { Range } from './range';

/** A player is either a fixed hand or a weighted range. */
export type PlayerInput = { kind: 'hand'; cards: [Card, Card] } | { kind: 'range'; range: Range };

export interface EquityResult {
  equity: number[]; // share of the pot won on average (ties split)
  win: number[];
  tie: number[];
  samples: number;
  exact: boolean;
  /** Standard error of the first player's equity (0 when exact). */
  stdError: number;
}

export interface EquityOptions {
  iterations?: number;
  seed?: number;
  /** Enumerate every board when the total work is below this many showdowns. */
  exhaustiveLimit?: number;
}

const binom = (n: number, k: number): number => {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

/**
 * Computes all-in equity for 2–9 players with an optional partial board.
 * Fixed hands with a small enough remaining tree are enumerated exactly;
 * otherwise a seeded Monte Carlo simulation samples hands from the ranges
 * (respecting card removal) and the remaining board.
 */
export function computeEquity(players: PlayerInput[], board: Card[] = [], opts: EquityOptions = {}): EquityResult {
  const n = players.length;
  if (n < 2) throw new Error('Need at least two players');
  if (board.length > 5) throw new Error('Board has at most 5 cards');
  const iterations = opts.iterations ?? 200_000;
  const exhaustiveLimit = opts.exhaustiveLimit ?? 2_000_000;

  const used = new Uint8Array(52);
  for (const c of board) {
    if (used[c]) throw new Error('Duplicate card on board');
    used[c] = 1;
  }

  const allFixed = players.every((p) => p.kind === 'hand');
  if (allFixed) {
    for (const p of players) for (const c of (p as { cards: Card[] }).cards) {
      if (used[c]) throw new Error('A card is used twice');
      used[c] = 1;
    }
    const deckLeft = 52 - board.length - 2 * n;
    const boards = binom(deckLeft, 5 - board.length);
    if (boards <= exhaustiveLimit) {
      return enumerate(players.map((p) => (p as { cards: [Card, Card] }).cards), board, used);
    }
  }
  return monteCarlo(players, board, iterations, mulberry32(opts.seed ?? randomSeed()));
}

function enumerate(hands: [Card, Card][], board: Card[], used: Uint8Array): EquityResult {
  const n = hands.length;
  const deck: Card[] = [];
  for (let c = 0; c < 52; c++) if (!used[c]) deck.push(c);
  const need = 5 - board.length;
  const win = new Float64Array(n), tie = new Float64Array(n), eq = new Float64Array(n);
  const seven = hands.map(([a, b]) => { const s = new Int32Array(7); s[0] = a; s[1] = b; board.forEach((c, i) => (s[2 + i] = c)); return s; });
  const scores = new Int32Array(n);
  let total = 0;
  const idx = new Int32Array(need);

  const showdown = () => {
    let best = -1, winners = 0;
    for (let p = 0; p < n; p++) {
      const s = seven[p];
      for (let k = 0; k < need; k++) s[2 + board.length + k] = deck[idx[k]];
      const sc = evaluate(s, 7);
      scores[p] = sc;
      if (sc > best) { best = sc; winners = 1; } else if (sc === best) winners++;
    }
    for (let p = 0; p < n; p++) if (scores[p] === best) {
      if (winners === 1) win[p]++; else tie[p]++;
      eq[p] += 1 / winners;
    }
    total++;
  };

  const rec = (start: number, depth: number) => {
    if (depth === need) { showdown(); return; }
    for (let i = start; i <= deck.length - (need - depth); i++) { idx[depth] = i; rec(i + 1, depth + 1); }
  };
  rec(0, 0);
  return {
    equity: [...eq].map((x) => x / total),
    win: [...win].map((x) => x / total),
    tie: [...tie].map((x) => x / total),
    samples: total,
    exact: true,
    stdError: 0,
  };
}

/** Cumulative weight table for O(log n) weighted sampling from a range. */
function buildSampler(range: Range) {
  const idx: number[] = [], cum: number[] = [];
  let acc = 0;
  for (let i = 0; i < NUM_COMBOS; i++) if (range[i] > 0) { acc += range[i]; idx.push(i); cum.push(acc); }
  if (acc === 0) throw new Error('Empty range');
  return (rng: Rng): number => {
    const x = rng() * acc;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > x) hi = mid; else lo = mid + 1; }
    return idx[lo];
  };
}

function monteCarlo(players: PlayerInput[], board: Card[], iterations: number, rng: Rng): EquityResult {
  const n = players.length;
  const samplers = players.map((p) => (p.kind === 'range' ? buildSampler(p.range) : null));
  const win = new Float64Array(n), tie = new Float64Array(n), eq = new Float64Array(n);
  let sumSq0 = 0;
  const used = new Uint8Array(52);
  const seven = players.map(() => new Int32Array(7));
  const scores = new Int32Array(n);
  const runout = new Int32Array(5);
  let done = 0, rejected = 0;

  while (done < iterations) {
    used.fill(0);
    for (const c of board) used[c] = 1;
    let ok = true;
    for (let p = 0; p < n && ok; p++) {
      const pl = players[p];
      const [a, b] = pl.kind === 'hand' ? pl.cards : COMBO_CARDS[samplers[p]!(rng)];
      if (used[a] || used[b]) ok = false;
      else { used[a] = used[b] = 1; seven[p][0] = a; seven[p][1] = b; }
    }
    if (!ok) {
      if (++rejected > iterations * 50) throw new Error('Ranges conflict: no valid deal found');
      continue;
    }
    for (let k = 0; k < board.length; k++) runout[k] = board[k];
    for (let k = board.length; k < 5; k++) {
      let c: number;
      do c = (rng() * 52) | 0; while (used[c]);
      used[c] = 1;
      runout[k] = c;
    }
    let best = -1, winners = 0;
    for (let p = 0; p < n; p++) {
      const s = seven[p];
      for (let k = 0; k < 5; k++) s[2 + k] = runout[k];
      const sc = evaluate(s, 7);
      scores[p] = sc;
      if (sc > best) { best = sc; winners = 1; } else if (sc === best) winners++;
    }
    for (let p = 0; p < n; p++) if (scores[p] === best) {
      if (winners === 1) win[p]++; else tie[p]++;
      eq[p] += 1 / winners;
      if (p === 0) sumSq0 += 1 / (winners * winners);
    }
    done++;
  }
  const mean0 = eq[0] / done;
  const variance = sumSq0 / done - mean0 * mean0;
  return {
    equity: [...eq].map((x) => x / done),
    win: [...win].map((x) => x / done),
    tie: [...tie].map((x) => x / done),
    samples: done,
    exact: false,
    stdError: Math.sqrt(Math.max(variance, 0) / done),
  };
}
