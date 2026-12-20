import { COMBO_CARDS, NUM_COMBOS, type Card } from '../engine/cards';
import { evaluate } from '../engine/evaluator';
import { COMBO_CLASS, NUM_CLASSES } from '../engine/range';
import { mulberry32, type Rng } from '../engine/rng';
import { policy, sample } from './cpu';
import { BB, applyAction, options, pot, toCall, type HandState } from './holdem';

/**
 * プレイヤーの各アクションの EV を、CPU の戦略に対してシミュレーションで求める。
 *
 * 1. レンジ推定（ベイズ更新）: CPU が取り得る全 1326 通りの手札について、
 *    「その手札ならこれまでの行動をとる確率」の積を重みにする。
 *    CPU の本当の手札は使わない（使うと答えを見ていることになる）。
 * 2. ロールアウト: 推定レンジから CPU の手札を引き、各アクションを実行したあと、
 *    両者が CPU と同じ戦略でハンドの最後までプレイする。これを何百回も繰り返して平均する。
 * 3. 分散削減: すべてのアクションで同じ乱数列（同じ CPU の手札・同じボード）を使う
 *    （共通乱数法）。アクション間の EV の「差」が安定して比べやすくなる。
 *
 * EV は「このアクションのあと、手元のチップが平均でどれだけ増減するか」（bb）。
 * すでにポットに入れたチップは戻らないので、フォールドの EV は常に 0 になる。
 */

/** CPU が行動した場面の記録（行動前の状態と、選んだ選択肢の番号）。 */
export interface CpuDecision { state: HandState; choice: number }

export interface OptionEv { id: string; label: string; ev: number; stdErr: number }

export interface Analysis {
  options: OptionEv[];
  bestId: string;
  /** CPU の推定レンジに対する、現時点のエクイティ（オールインして最後まで見た場合の勝率）。 */
  equity: number;
  /** コールに必要な勝率（ポットオッズ）。コールできない場面では 0。 */
  potOdds: number;
  /** 推定レンジ（169 クラスごとの相対的な重み、最大 1）。 */
  rangeByClass: number[];
  /** 推定レンジの実効コンボ数。 */
  rangeCombos: number;
  rollouts: number;
}

/** 現在のボードと自分の手札を除いた、CPU の各コンボの事後確率（未正規化）。 */
export function posterior(state: HandState, hero: 0 | 1, history: CpuDecision[]): Float64Array {
  const w = new Float64Array(NUM_COMBOS);
  const dead = new Set<Card>([...state.holes[hero], ...state.board]);
  for (let i = 0; i < NUM_COMBOS; i++) {
    const [a, b] = COMBO_CARDS[i];
    if (dead.has(a) || dead.has(b)) continue;
    let p = 1;
    for (const d of history) {
      // その時点のボードと重なる手札はあり得ないが、現在のボードで除外済み。
      const probs = policy(d.state, options(d.state), [a, b]);
      p *= probs[d.choice];
      if (p < 1e-9) break;
    }
    w[i] = p;
  }
  return w;
}

function buildSampler(w: Float64Array) {
  const cum = new Float64Array(w.length);
  let acc = 0;
  for (let i = 0; i < w.length; i++) { acc += w[i]; cum[i] = acc; }
  return (rng: Rng) => {
    const x = rng() * acc;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] > x) hi = m; else lo = m + 1; }
    return lo;
  };
}

/** 両者が CPU の戦略でハンドの最後までプレイする。 */
export function playout(s: HandState, rng: Rng): HandState {
  let cur = s;
  for (let guard = 0; !cur.done && guard < 64; guard++) {
    const opts = options(cur);
    cur = applyAction(cur, opts[sample(policy(cur, opts), rng)].action, rng);
  }
  return cur;
}

export function analyze(state: HandState, hero: 0 | 1, history: CpuDecision[], rollouts = 300, seed = 1): Analysis {
  const w = posterior(state, hero, history);
  let total = w.reduce((a, b) => a + b, 0);
  if (total === 0) {
    // 想定外の行動の組み合わせ（数値的に確率 0）なら、一様なレンジに戻す。
    const dead = new Set<Card>([...state.holes[hero], ...state.board]);
    for (let i = 0; i < NUM_COMBOS; i++) { const [a, b] = COMBO_CARDS[i]; w[i] = dead.has(a) || dead.has(b) ? 0 : 1; }
    total = w.reduce((a, b) => a + b, 0);
  }
  const pick = buildSampler(w);
  const opts = options(state);
  const sums = new Float64Array(opts.length), sq = new Float64Array(opts.length);
  let eqSum = 0;
  const start = state.stacks[hero];

  for (let r = 0; r < rollouts; r++) {
    const rs = mulberry32(seed * 7919 + r);
    const [a, b] = COMBO_CARDS[pick(rs)];
    const s0: HandState = { ...state, holes: (hero === 0 ? [state.holes[0], [a, b]] : [[a, b], state.holes[1]]) as HandState['holes'] };
    eqSum += runoutEquity(s0, hero, rs);
    for (let k = 0; k < opts.length; k++) {
      const rng = mulberry32(seed * 104729 + r); // 共通乱数: 全アクションで同じ乱数列
      const end = playout(applyAction(s0, opts[k].action, rng), rng);
      const v = (end.stacks[hero] - start) / BB;
      sums[k] += v; sq[k] += v * v;
    }
  }

  const evs: OptionEv[] = opts.map((o, k) => {
    const mean = sums[k] / rollouts;
    const varr = Math.max(sq[k] / rollouts - mean * mean, 0);
    return { id: o.id, label: o.label, ev: o.action.type === 'fold' ? 0 : mean, stdErr: Math.sqrt(varr / rollouts) };
  });
  const best = evs.reduce((a, b) => (b.ev > a.ev ? b : a));

  const byClass = new Array<number>(NUM_CLASSES).fill(0);
  const counts = new Array<number>(NUM_CLASSES).fill(0);
  for (let i = 0; i < NUM_COMBOS; i++) { byClass[COMBO_CLASS[i]] += w[i]; counts[COMBO_CLASS[i]]++; }
  for (let c = 0; c < NUM_CLASSES; c++) byClass[c] /= counts[c];
  const max = Math.max(...byClass);
  const tc = toCall(state, hero);
  const maxW = Math.max(...w);

  return {
    options: evs,
    bestId: best.id,
    equity: eqSum / rollouts,
    potOdds: tc > 0 ? tc / (pot(state) + tc) : 0,
    rangeByClass: byClass.map((x) => (max > 0 ? x / max : 0)),
    rangeCombos: maxW > 0 ? total / maxW : 0,
    rollouts,
  };
}

/** 残りのボードをランダムに配ったときの勝ち（1）・引き分け（0.5）・負け（0）。 */
function runoutEquity(s: HandState, hero: 0 | 1, rng: Rng): number {
  const used = new Set<Card>([...s.holes[0], ...s.holes[1], ...s.board]);
  const board = [...s.board];
  while (board.length < 5) { const c = (rng() * 52) | 0; if (!used.has(c)) { used.add(c); board.push(c); } }
  const h = evaluate([...s.holes[hero], ...board]);
  const v = evaluate([...s.holes[hero === 0 ? 1 : 0], ...board]);
  return h > v ? 1 : h === v ? 0.5 : 0;
}
