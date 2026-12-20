import type { Card } from '../engine/cards';
import { evaluate } from '../engine/evaluator';
import { classOfCards, NUM_CLASSES } from '../engine/range';
import { mulberry32, type Rng } from '../engine/rng';
import { EQUITY, WEIGHTS } from '../solver/pushfold';
import { BB, pot, toCall, type HandState, type Option } from './holdem';

/**
 * CPU の戦略。
 *
 * 「手の強さ」（ランダムな手札に対するエクイティ）と、ポットオッズ・ベットサイズから
 * 各アクションの確率を決める。確率は滑らかなシグモイドで決めるので、同じ状況でも
 * 毎回同じ行動にはならない（読まれにくく、かつレンジ推定に使える連続的な確率になる）。
 *
 * この関数は「自分の手札・ボード・賭けの状況」だけを見て、相手の手札は見ない。
 * そのため、プレイヤー側の EV 計算でも同じ関数で CPU の行動をシミュレーションできる。
 */

/** プリフロップ: 各クラスのランダムな手札に対するエクイティ（エクイティ行列から厳密に平均）。 */
export const PREFLOP_STRENGTH: Float64Array = (() => {
  const out = new Float64Array(NUM_CLASSES);
  for (let i = 0; i < NUM_CLASSES; i++) {
    let s = 0, w = 0;
    for (let j = 0; j < NUM_CLASSES; j++) { s += WEIGHTS[i * NUM_CLASSES + j] * EQUITY[i * NUM_CLASSES + j]; w += WEIGHTS[i * NUM_CLASSES + j]; }
    out[i] = s / w;
  }
  return out;
})();

const cache = new Map<string, number>();
const seven = new Int32Array(7), opp = new Int32Array(7);

/**
 * 手の強さ = ランダムな相手の手札に対するエクイティ。
 * フロップ以降はモンテカルロで求めるが、カードから決まるシードを使うので
 * 同じ手札・ボードなら必ず同じ値になる（＝戦略が決定的な関数になる）。
 */
export function strength(hole: readonly [Card, Card], board: readonly Card[], samples = 64): number {
  if (board.length === 0) return PREFLOP_STRENGTH[classOfCards(hole[0], hole[1])];
  const key = [hole[0], hole[1]].sort((a, b) => a - b).join(',') + '|' + board.join(',');
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  let seed = 17;
  for (const c of [...hole, ...board]) seed = Math.imul(seed ^ c, 0x9e3779b1) >>> 0;
  const rng = mulberry32(seed);
  const used = new Uint8Array(52);
  for (const c of hole) used[c] = 1;
  for (const c of board) used[c] = 1;
  let sum = 0;
  const local = new Uint8Array(52);
  for (let n = 0; n < samples; n++) {
    local.set(used);
    const draw = () => { let c: number; do c = (rng() * 52) | 0; while (local[c]); local[c] = 1; return c; };
    seven[0] = hole[0]; seven[1] = hole[1];
    opp[0] = draw(); opp[1] = draw();
    for (let k = 0; k < 5; k++) { const c = k < board.length ? board[k] : draw(); seven[2 + k] = c; opp[2 + k] = c; }
    const a = evaluate(seven, 7), b = evaluate(opp, 7);
    sum += a > b ? 1 : a === b ? 0.5 : 0;
  }
  const v = sum / samples;
  if (cache.size > 200_000) cache.clear();
  cache.set(key, v);
  return v;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * 戦略のパラメータ。セルフプレイ（scripts/tune-cpu.ts）で、ボタン側の有利さが
 * 現実的な範囲に収まり、極端に搾取されにくくなるよう調整した値。
 */
export const TUNE = { callBase: 0.55, callSlope: 0.15, lateStreet: 0.03, bluffBelow: 0.33, bluffFreq: 0.25 };

/** 選択肢ごとのサイズ（ポットに対する上乗せ額の比率）。パッシブな選択肢は 0。 */
function sizeRatio(s: HandState, o: Option): number {
  if (o.action.type !== 'raise') return 0;
  const p = s.toAct;
  const tc = toCall(s);
  const extra = o.action.to - s.committed[p] - tc;
  return extra / Math.max(pot(s) + tc, 1);
}

/**
 * 現在の手番プレイヤーの、各選択肢を選ぶ確率。`opts` は options(s) の結果。
 * `hole` を差し替えれば、他の手札だったらどう行動したか（レンジ推定）も計算できる。
 */
export function policy(s: HandState, opts: Option[], hole: readonly [Card, Card] = s.holes[s.toAct]): Float64Array {
  const e = strength(hole, s.board);
  const p = s.toAct;
  const tc = toCall(s);
  const P = pot(s);
  const probs = new Float64Array(opts.length);
  const idx = (type: string) => opts.findIndex((o) => o.action.type === type);
  const raises = opts.map((o, i) => (o.action.type === 'raise' ? i : -1)).filter((i) => i >= 0);
  const stackLeft = s.stacks[p];

  let pFold = 0, pPassive = 0, pAggr = 0;
  let target = 0.5; // 好むベットサイズ（ポット比）

  if (tc > 0 && !(s.street === 0 && s.committed[p] === BB / 2 && s.committed[1 - p] === BB)) {
    // ベットに直面している。
    const betRatio = tc / Math.max(P - tc, 1);
    const odds = tc / (P + tc);
    // フロップ以降は、相手のベットレンジが「ランダムな手」より強いことを考慮して、
    // ポットオッズだけでなくベットサイズに応じた最低ラインも設ける（コールしすぎ防止）。
    const required = s.street === 0
      ? odds + 0.06 + 0.05 * Math.min(Math.log2(1 + betRatio), 4) // 巨大なオールインほど厳しく
      : Math.max(odds + 0.06, TUNE.callBase + TUNE.callSlope * Math.min(betRatio, 1.5)) + (s.street >= 2 ? TUNE.lateStreet : 0);
    const pCont = sigmoid((e - required) * 16);
    let raiseShare = sigmoid((e - 0.8) * 18);
    if (s.street > 0 && e > 0.3 && e < 0.45) raiseShare += 0.05; // たまにブラフレイズ
    pFold = 1 - pCont;
    pAggr = pCont * Math.min(raiseShare, 1);
    pPassive = pCont - pAggr;
    target = e > 0.9 ? 2 : 0.8;
  } else if (s.street === 0 && tc > 0) {
    // プリフロップの SB の最初の行動（オープン・リンプ・フォールド）。
    pAggr = sigmoid((e - 0.46) * 14);
    if (e > 0.78) pAggr = 0.85; // 強い手でもときどきリンプして罠を張る（リンプ = 弱い、と決めつけられないように）
    const rest = 1 - pAggr;
    pFold = rest * sigmoid((0.42 - e) * 16);
    pPassive = rest - pFold;
    target = 0.5;
  } else {
    // チェックかベット。
    const value = sigmoid((e - 0.62) * 14);
    const bluff = s.street > 0 && e < TUNE.bluffBelow ? TUNE.bluffFreq : 0;
    pAggr = Math.min(1, value + bluff);
    pPassive = 1 - pAggr;
    target = e > 0.85 ? 0.9 : e > 0.62 ? 0.55 : 0.5;
  }

  // 残りスタックがポットより小さい（SPR < 1）強い手は、ほぼオールインでよい。
  if (stackLeft < P && e > 0.6) target = 10;

  const fold = idx('fold'), passive = idx('check') >= 0 ? idx('check') : idx('call');
  if (fold >= 0) probs[fold] = pFold; else pPassive += pFold;
  if (!raises.length) pPassive += pAggr;
  else {
    const w = raises.map((i) => Math.exp(-((Math.log((sizeRatio(s, opts[i]) + 0.05) / (target + 0.05))) ** 2) / 0.35));
    const ws = w.reduce((a, b) => a + b, 0);
    raises.forEach((i, k) => (probs[i] = (pAggr * w[k]) / ws));
  }
  if (passive >= 0) probs[passive] += pPassive;
  // 念のため正規化（数値誤差や、選択肢が欠けた場合）。
  const total = probs.reduce((a, b) => a + b, 0);
  for (let i = 0; i < probs.length; i++) probs[i] /= total;
  return probs;
}

export function sample(probs: Float64Array, rng: Rng): number {
  let x = rng();
  for (let i = 0; i < probs.length; i++) { x -= probs[i]; if (x <= 0) return i; }
  return probs.length - 1;
}
