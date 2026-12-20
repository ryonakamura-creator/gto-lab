import data from './preflop-equity.json';
import { CLASS_COMBOS, NUM_CLASSES } from '../engine/range';

/**
 * Heads-up push/fold Nash equilibrium.
 *
 * Small blind either shoves all-in or folds; big blind calls or folds. Each
 * player's information set is their hand class (169 per player), chance deals
 * class pairs with probability proportional to the number of card-removal-
 * consistent combo pairs, and showdowns use the precomputed equity matrix.
 *
 * The game is tiny in tree size but has 169x169 chance outcomes, so instead of
 * walking a tree we run CFR on the matrix form directly: every iteration is
 * two dense 169x169 passes. We use Discounted CFR (α=1.5, β=0, γ=2), which
 * converges to well below 0.01 mbb/hand exploitability in a few hundred
 * iterations, and we compute exploitability exactly via best responses.
 */
export const N = NUM_CLASSES;
export const EQUITY = Float64Array.from(data.equity, (x) => x / 10000);

/** W[i*N+j] = number of disjoint combo pairs (class i for SB, class j for BB). */
export const WEIGHTS: Float64Array = (() => {
  const w = new Float64Array(N * N);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      let n = 0;
      for (const [a, b] of CLASS_COMBOS[i]) for (const [c, d] of CLASS_COMBOS[j]) if (a !== c && a !== d && b !== c && b !== d) n++;
      w[i * N + j] = n;
    }
  return w;
})();
const TOTAL_WEIGHT = WEIGHTS.reduce((a, b) => a + b, 0);

export interface PushFoldParams {
  /** Effective stack in big blinds, before posting blinds/antes. */
  stack: number;
  /** Ante per player in big blinds (0 for none). */
  ante?: number;
  iterations?: number;
}

export interface PushFoldSolution {
  params: Required<PushFoldParams>;
  /** Probability SB shoves each class. */
  push: Float64Array;
  /** Probability BB calls a shove with each class. */
  call: Float64Array;
  /** EV (in BB, relative to the start of the hand) of each SB action per class, vs the equilibrium BB. */
  evPush: Float64Array;
  evFold: Float64Array;
  /** EV of each BB action per class, facing the equilibrium shoving range. */
  evCall: Float64Array;
  evBbFold: Float64Array;
  /** SB's equilibrium EV per hand (BB). */
  gameValue: number;
  /** Exploitability in milli-big-blinds per hand. */
  exploitabilityMbb: number;
  /** [iteration, exploitability mbb/hand] samples for the convergence chart. */
  trace: [number, number][];
  iterations: number;
  ms: number;
}

/** Payoffs to SB, in BB, relative to the start of the hand. */
function payoffs(stack: number, ante: number) {
  return {
    sbFold: -(0.5 + ante),
    bbFold: 1 + ante,
    /** SB's result of a called shove with equity e. */
    showdown: (e: number) => 2 * stack * e - stack,
  };
}

/** Per-class action values for SB given BB's call strategy (counterfactual, unnormalised). */
function sbValues(call: Float64Array, stack: number, ante: number, outPush: Float64Array, outFold: Float64Array) {
  const { sbFold, bbFold } = payoffs(stack, ante);
  for (let i = 0; i < N; i++) {
    let vp = 0, w = 0;
    const row = i * N;
    for (let j = 0; j < N; j++) {
      const wij = WEIGHTS[row + j];
      if (wij === 0) continue;
      const c = call[j];
      vp += wij * (c * (2 * stack * EQUITY[row + j] - stack) + (1 - c) * bbFold);
      w += wij;
    }
    outPush[i] = vp;
    outFold[i] = w * sbFold;
  }
}

/** Per-class action values for BB (from BB's perspective) given SB's push strategy. */
function bbValues(push: Float64Array, stack: number, ante: number, outCall: Float64Array, outFold: Float64Array) {
  const { bbFold } = payoffs(stack, ante);
  outCall.fill(0);
  outFold.fill(0);
  for (let i = 0; i < N; i++) {
    const p = push[i];
    if (p === 0) continue;
    const row = i * N;
    for (let j = 0; j < N; j++) {
      const r = WEIGHTS[row + j] * p;
      if (r === 0) continue;
      outCall[j] += r * (stack - 2 * stack * EQUITY[row + j]);
      outFold[j] -= r * bbFold;
    }
  }
}

function gameValueOf(push: Float64Array, call: Float64Array, stack: number, ante: number): number {
  const vp = new Float64Array(N), vf = new Float64Array(N);
  sbValues(call, stack, ante, vp, vf);
  let v = 0;
  for (let i = 0; i < N; i++) v += push[i] * vp[i] + (1 - push[i]) * vf[i];
  return v / TOTAL_WEIGHT;
}

/** Exact exploitability (mbb/hand): mean gain of each player's best response. */
export function exploitabilityMbb(push: Float64Array, call: Float64Array, stack: number, ante = 0): number {
  const a = new Float64Array(N), b = new Float64Array(N);
  sbValues(call, stack, ante, a, b);
  let brSb = 0;
  for (let i = 0; i < N; i++) brSb += Math.max(a[i], b[i]);
  bbValues(push, stack, ante, a, b);
  // BB's value includes hands where SB folds: BB then wins SB's blind+ante.
  let brBb = 0;
  const { sbFold } = payoffs(stack, ante);
  for (let j = 0; j < N; j++) brBb += Math.max(a[j], b[j]);
  for (let i = 0; i < N; i++) {
    let w = 0;
    for (let j = 0; j < N; j++) w += WEIGHTS[i * N + j];
    brBb += (1 - push[i]) * w * -sbFold;
  }
  return ((brSb + brBb) / TOTAL_WEIGHT / 2) * 1000;
}

export function solvePushFold(params: PushFoldParams, onProgress?: (it: number, mbb: number) => void): PushFoldSolution {
  const t0 = performance.now();
  const stack = params.stack, ante = params.ante ?? 0, iterations = params.iterations ?? 400;
  const rSb = new Float64Array(N), rBb = new Float64Array(N); // regret(push) - regret(fold) is not enough with discounting, so keep both
  const rSbF = new Float64Array(N), rBbF = new Float64Array(N);
  const sumPush = new Float64Array(N), sumCall = new Float64Array(N);
  const push = new Float64Array(N).fill(0.5), call = new Float64Array(N).fill(0.5);
  const va = new Float64Array(N), vb = new Float64Array(N);
  const trace: [number, number][] = [];

  const rm = (pos: number, neg: number) => {
    const a = Math.max(pos, 0), b = Math.max(neg, 0);
    return a + b > 0 ? a / (a + b) : 0.5;
  };
  const avg = (sum: Float64Array, wsum: number) => sum.map((x) => x / wsum);
  let wsum = 0;

  for (let t = 1; t <= iterations; t++) {
    const pos = t ** 1.5 / (t ** 1.5 + 1), avgDiscount = (t / (t + 1)) ** 2;
    const disc = (r: number) => r * (r > 0 ? pos : 0.5);

    // SB update against the current BB strategy.
    sbValues(call, stack, ante, va, vb);
    for (let i = 0; i < N; i++) {
      const v = push[i] * va[i] + (1 - push[i]) * vb[i];
      rSb[i] = disc(rSb[i] + va[i] - v);
      rSbF[i] = disc(rSbF[i] + vb[i] - v);
      push[i] = rm(rSb[i], rSbF[i]);
    }
    // BB update against the freshly updated SB strategy (alternating updates).
    bbValues(push, stack, ante, va, vb);
    for (let j = 0; j < N; j++) {
      const v = call[j] * va[j] + (1 - call[j]) * vb[j];
      rBb[j] = disc(rBb[j] + va[j] - v);
      rBbF[j] = disc(rBbF[j] + vb[j] - v);
      call[j] = rm(rBb[j], rBbF[j]);
    }
    for (let k = 0; k < N; k++) {
      sumPush[k] = (sumPush[k] + push[k]) * avgDiscount;
      sumCall[k] = (sumCall[k] + call[k]) * avgDiscount;
    }
    wsum = (wsum + 1) * avgDiscount;

    if (t % 10 === 0 || t === iterations || t <= 5) {
      const e = exploitabilityMbb(avg(sumPush, wsum), avg(sumCall, wsum), stack, ante);
      trace.push([t, e]);
      onProgress?.(t, e);
    }
  }

  const P = avg(sumPush, wsum), C = avg(sumCall, wsum);
  // Snap numerical dust so the chart shows clean pure strategies.
  for (let k = 0; k < N; k++) {
    if (P[k] < 1e-4) P[k] = 0; else if (P[k] > 1 - 1e-4) P[k] = 1;
    if (C[k] < 1e-4) C[k] = 0; else if (C[k] > 1 - 1e-4) C[k] = 1;
  }

  const evPush = new Float64Array(N), evFold = new Float64Array(N), evCall = new Float64Array(N), evBbFold = new Float64Array(N);
  sbValues(C, stack, ante, evPush, evFold);
  bbValues(P, stack, ante, evCall, evBbFold);
  for (let k = 0; k < N; k++) {
    let wi = 0, wj = 0;
    for (let m = 0; m < N; m++) { wi += WEIGHTS[k * N + m]; wj += WEIGHTS[m * N + k] * P[m]; }
    evPush[k] /= wi; evFold[k] /= wi;
    // BB values conditional on facing a shove; BB's result relative to hand start.
    evCall[k] = wj > 0 ? evCall[k] / wj : 0;
    evBbFold[k] = -(1 + ante);
  }

  return {
    params: { stack, ante, iterations },
    push: P, call: C, evPush, evFold, evCall, evBbFold,
    gameValue: gameValueOf(P, C, stack, ante),
    exploitabilityMbb: exploitabilityMbb(P, C, stack, ante),
    trace, iterations, ms: performance.now() - t0,
  };
}
