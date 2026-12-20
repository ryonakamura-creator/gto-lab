import data from './preflop-equity.json';
import { CLASS_COMBOS, NUM_CLASSES } from '../engine/range';

/**
 * ヘッズアップ Push/Fold のナッシュ均衡。
 *
 * SB はオールインかフォールド、BB はコールかフォールドを選ぶ。各プレイヤーの
 * 情報集合は手札クラス（各 169 個）。偶然手番は、カードが重ならないコンボの組の数に
 * 比例した確率でクラスの組を配り、ショーダウンは事前計算したエクイティ行列を使う。
 *
 * ゲーム木自体はとても小さいが、偶然手番の結果が 169×169 通りあるため、木を辿らずに
 * 行列形式のまま CFR を回す。1 イテレーションは 169×169 の密な計算 2 回になる。
 * 割引 CFR（α=1.5, β=0, γ=2）を使うと数百イテレーションで exploitability が
 * 0.01 mbb/hand を大きく下回り、その値はベストレスポンスで厳密に計算する。
 */
export const N = NUM_CLASSES;
export const EQUITY = Float64Array.from(data.equity, (x) => x / 10000);

/** W[i*N+j] = カードが重ならないコンボの組の数（SB がクラス i、BB がクラス j）。 */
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
  /** 有効スタック（BB 単位、ブラインドとアンティを払う前）。 */
  stack: number;
  /** 1 人あたりのアンティ（BB 単位、なしなら 0）。 */
  ante?: number;
  iterations?: number;
}

export interface PushFoldSolution {
  params: Required<PushFoldParams>;
  /** SB が各クラスでオールインする確率。 */
  push: Float64Array;
  /** BB が各クラスでオールインにコールする確率。 */
  call: Float64Array;
  /** 均衡の BB に対する、SB の各アクションのクラス別 EV（BB 単位、ハンド開始時からの増減）。 */
  evPush: Float64Array;
  evFold: Float64Array;
  /** 均衡のオールイン範囲に直面したときの、BB の各アクションのクラス別 EV。 */
  evCall: Float64Array;
  evBbFold: Float64Array;
  /** 均衡での SB の 1 ハンドあたり EV（BB 単位）。 */
  gameValue: number;
  /** exploitability（1 ハンドあたり mbb）。 */
  exploitabilityMbb: number;
  /** 収束グラフ用の [イテレーション, exploitability（mbb/hand）] の記録。 */
  trace: [number, number][];
  iterations: number;
  ms: number;
}

/** SB の利得（BB 単位、ハンド開始時からの増減）。 */
function payoffs(stack: number, ante: number) {
  return {
    sbFold: -(0.5 + ante),
    bbFold: 1 + ante,
    /** エクイティ e でオールインがコールされたときの SB の結果。 */
    showdown: (e: number) => 2 * stack * e - stack,
  };
}

/** BB のコール戦略を固定したときの、SB のクラス別アクション価値（反実仮想値、未正規化）。 */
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

/** SB のオールイン戦略を固定したときの、BB のクラス別アクション価値（BB 視点）。 */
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

/** 厳密な exploitability（mbb/hand）: 各プレイヤーのベストレスポンスの利得の平均。 */
export function exploitabilityMbb(push: Float64Array, call: Float64Array, stack: number, ante = 0): number {
  const a = new Float64Array(N), b = new Float64Array(N);
  sbValues(call, stack, ante, a, b);
  let brSb = 0;
  for (let i = 0; i < N; i++) brSb += Math.max(a[i], b[i]);
  bbValues(push, stack, ante, a, b);
  // BB の価値には SB がフォールドしたハンドも含まれる（BB は SB のブラインドとアンティを得る）。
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
  const rSb = new Float64Array(N), rBb = new Float64Array(N); // 割引があると後悔の差分だけでは足りないので、両アクションの後悔を別々に持つ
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

    // 現在の BB 戦略に対して SB を更新する。
    sbValues(call, stack, ante, va, vb);
    for (let i = 0; i < N; i++) {
      const v = push[i] * va[i] + (1 - push[i]) * vb[i];
      rSb[i] = disc(rSb[i] + va[i] - v);
      rSbF[i] = disc(rSbF[i] + vb[i] - v);
      push[i] = rm(rSb[i], rSbF[i]);
    }
    // 更新したばかりの SB 戦略に対して BB を更新する（交互更新）。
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
  // 表が純粋戦略としてきれいに見えるよう、ごく小さな数値誤差を丸める。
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
    // BB の価値はオールインに直面した場合の条件付き。ハンド開始時からの増減で表す。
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
