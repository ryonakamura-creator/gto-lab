import type { Card } from '../engine/cards';
import { categoryOf, evaluate } from '../engine/evaluator';
import { classOfCards, NUM_CLASSES } from '../engine/range';
import { mulberry32, type Rng } from '../engine/rng';
import { EQUITY, WEIGHTS } from '../solver/pushfold';
import { BB, bbSeat, live, pot, raisesThisStreet, sbSeat, toCall, type HandState, type Option } from './holdem';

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

/**
 * プリフロップ: 各クラスが全手札の上位何 % にあたるか（0 に近いほど強い）。
 * 「このポジションでは上位 15% で参加する」のように、レンジを割合で決めるために使う。
 */
export const PREFLOP_TOP: Float64Array = (() => {
  const order = [...Array(NUM_CLASSES).keys()].sort((a, b) => PREFLOP_STRENGTH[b] - PREFLOP_STRENGTH[a]);
  const combos = (c: number) => { const r = Math.floor(c / 13), q = c % 13; return r === q ? 6 : r < q ? 4 : 12; };
  const out = new Float64Array(NUM_CLASSES);
  let acc = 0;
  for (const c of order) { out[c] = (acc + combos(c) / 2) / 1326; acc += combos(c); }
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

/**
 * どんな大きさのベットにも降りない手か: 自分の手札を使ったスリーカード以上で、ボードに負けていないもの。
 * これがないと「大きく打てばストレートでも降りる」CPU になり、何を持っていてもオールインが得という EV になる。
 * e の条件は、ボードにフラッシュやストレートが見えていて、スリーカードなどが強くない場面を除くため。
 */
function isMonster(hole: readonly [Card, Card], board: readonly Card[], e: number): boolean {
  if (e < 0.82) return false;
  const mine = categoryOf(evaluate([...hole, ...board]));
  return mine >= 3 && mine > categoryOf(evaluate(board));
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * 戦略のパラメータ。セルフプレイ（scripts/cpu-stats.ts）で、
 * ベットに対して降りすぎず（ミニマム・ディフェンス頻度に近い）、
 * ポジションごとの収支が現実的な範囲に収まるよう調整した値。
 */
export const TUNE = {
  /** フロップ以降、ベットに対して続ける最低ラインの基準（ランダムな手へのエクイティ）。 */
  callBase: 0.38,
  /** ベットが大きいほどラインを上げる係数。 */
  callSlope: 0.12,
  /** ターン・リバーでの上乗せ。 */
  lateStreet: 0.02,
  /** ポットが 10bb から 2 倍になるごとの上乗せ。 */
  bigPot: 0.03,
  bluffBelow: 0.4,
  bluffFreq: 0.35,
  /** ヘッズアップの SB がオープンするラインの基準。 */
  openBase: 0.46,
  /** 3 人以上: まだ誰も参加していないときにオープンする上位 %（添字 = 後ろに残っている人数）。 */
  openPct: [1, 0.5, 0.42, 0.27, 0.19, 0.15],
  /** オープンに対して続ける上位 %（2.5bb 程度のオープンに対して）。 */
  defendHU: 0.62,
  defendBB: 0.36,
  defendSB: 0.18,
  coldCall: 0.14,
  /** 3bet に対して、オープンした本人 / それ以外が続ける上位 %。 */
  vs3bet: 0.13,
  cold3bet: 0.05,
  /** 4bet 以上（オールインを含む）に対して、自分もレイズしていた人が最低限続ける上位 %。 */
  vs4betMin: 0.025,
  /** 前のストリートで最後にレイズした人が、次のストリートで続けてベットする（c ベット）上乗せ。 */
  cbet: 0.3,
};

/**
 * CPU のタイプ。
 * - standard: 上の値そのまま。強いプレイヤーに近く、プリフロップでよく降りる。
 * - loose: 練習向け。参加する手が広く、降りにくいので、フロップ・ターン・リバーまで進みやすい。
 *   （5 人のセルフプレイで、フロップに進む割合 41% → 60%、ショーダウン 10% → 25%）
 */
export type CpuStyle = 'loose' | 'standard';
const STANDARD_TUNE = structuredClone(TUNE);
export const CPU_STYLES: Record<CpuStyle, { label: string; tune: Partial<typeof TUNE> }> = {
  loose: {
    label: 'よく参加する（練習向け）',
    tune: {
      openPct: [1, 0.62, 0.52, 0.4, 0.32, 0.28],
      defendHU: 0.75, defendBB: 0.62, defendSB: 0.36, coldCall: 0.32, vs3bet: 0.28, cold3bet: 0.07, vs4betMin: 0.05,
      callBase: 0.3, callSlope: 0.1, lateStreet: 0, bigPot: 0.02,
    },
  },
  standard: { label: 'リアル（よく降りる）', tune: {} },
};

/** CPU のタイプを切り替える（画面とワーカーの両方で、同じタイプを設定してから使う）。 */
export function setCpuStyle(style: CpuStyle): void {
  Object.assign(TUNE, structuredClone(STANDARD_TUNE), structuredClone(CPU_STYLES[style].tune));
}

/** 選択肢ごとのサイズ（ポットに対する上乗せ額の比率）。パッシブな選択肢は 0。 */
export function sizeRatio(s: HandState, o: Option): number {
  if (o.action.type !== 'raise') return 0;
  const p = s.toAct;
  const tc = toCall(s);
  const extra = o.action.to - s.committed[p] - tc;
  return extra / Math.max(pot(s) + tc, 1);
}

/**
 * 実質的な相手の人数。フロップ以降は降りていない全員。
 * プリフロップは、すでにお金を入れて参加している人（ブラインドを払っただけの人は数えない）。
 */
function opponentsIn(s: HandState, p: number): number {
  const opp = live(s).filter((i) => i !== p);
  if (s.street > 0) return Math.max(1, opp.length);
  const blind = (i: number) => (i === bbSeat(s) ? BB : i === sbSeat(s) ? BB / 2 : 0);
  return Math.max(1, opp.filter((i) => s.acted[i] || s.committed[i] > blind(i)).length);
}

/** このストリートで、p より後にまだ行動していない（降りていない）人数。 */
function playersBehind(s: HandState, p: number): number {
  let c = 0;
  for (let k = 1; k < s.n; k++) {
    const q = (p + k) % s.n;
    if (!s.folded[q] && s.stacks[q] > 0 && !s.acted[q]) c++;
  }
  return c;
}

/**
 * 前のストリートで最後にベット/レイズした人（主導権を持っている人）。いなければ -1。
 * プロの打ち方は「誰が主導権を持っているか」で大きく変わる（C ベット・ドンクベット・チェックレイズ）。
 */
export function previousAggressor(s: HandState): number {
  if (s.street === 0) return -1;
  for (let i = s.log.length - 1; i >= 0; i--) {
    const e = s.log[i];
    if (e.street === s.street) continue;
    if (e.street < s.street - 1) return -1;
    if (e.action.type === 'raise') return e.player;
  }
  return -1;
}

/** p がこのストリートですでにチェックしたか（このあとベットに直面したら、チェックレイズの場面）。 */
function checkedThisStreet(s: HandState, p: number): boolean {
  return s.log.some((e) => e.street === s.street && e.player === p && e.action.type === 'check');
}

/**
 * 現在の手番プレイヤーの、各選択肢を選ぶ確率。`opts` は options(s) の結果。
 * `hole` を差し替えれば、他の手札だったらどう行動したか（レンジ推定）も計算できる。
 *
 * 多人数では、k 人全員に勝つ確率がおおよそ「1 人に勝つ確率の k 乗」になることを使い、
 * ポットオッズから求めた必要勝率を 1/k 乗して、ヘッズアップと同じ物差し（e）で比べる。
 *
 * `caution` は、フロップ以降の慎重さ（0 = CPU の普段の打ち方）。大きいほど、ベットに対して強い手でしか
 * 続けず、ブラフもしない。プレイヤーの EV 計算で「この先は慎重に打つ」場合を試すために使う（ev.ts）。
 */
export function policy(s: HandState, opts: Option[], hole: readonly [Card, Card] = s.holes[s.toAct], caution = 0): Float64Array {
  const e = strength(hole, s.board);
  const p = s.toAct;
  const tc = toCall(s);
  const P = pot(s);
  const k = opponentsIn(s, p);
  const behind = playersBehind(s, p);
  const raisesNow = raisesThisStreet(s);
  const probs = new Float64Array(opts.length);
  const idx = (type: string) => opts.findIndex((o) => o.action.type === type);
  const raises = opts.map((o, i) => (o.action.type === 'raise' ? i : -1)).filter((i) => i >= 0);
  const stackLeft = s.stacks[p];
  const perOpp = (x: number) => Math.min(0.99, Math.max(0, x)) ** (1 / k);

  let pFold = 0, pAggr = 0;
  let pPassive: number;
  let target = 0.5; // 好むベットサイズ（ポット比）

  if (s.street === 0 && tc > 0) {
    // ---------- プリフロップ: レンジを「上位何 %」で決める ----------
    const t = PREFLOP_TOP[classOfCards(hole[0], hole[1])]; // 0 に近いほど強い
    const isBB = p === bbSeat(s), isSB = p === sbSeat(s);
    if (raisesNow === 0) {
      // まだ誰もレイズしていない（オープン・リンプ・フォールド）。
      const limpers = s.committed.filter((c, i) => i !== bbSeat(s) && i !== p && c === BB && !s.folded[i]).length;
      if (s.n === 2) {
        // ヘッズアップの SB: 広くオープンし、ときどきリンプする。
        pAggr = sigmoid((e - TUNE.openBase) * 14);
        if (e > 0.78) pAggr = 0.85; // 強い手でもときどきリンプして罠を張る（リンプ = 弱い、と決めつけられないように）
        const rest = 1 - pAggr;
        pFold = rest * sigmoid((0.42 - e) * 16);
        pPassive = rest - pFold;
      } else {
        // 後ろに人が多い（早いポジション）ほどタイトに。リンパーがいれば、より強い手でアイソレート。
        const openPct = TUNE.openPct[Math.min(behind, TUNE.openPct.length - 1)];
        const raisePct = limpers > 0 ? openPct * 0.5 : openPct;
        pAggr = sigmoid((raisePct - t) * 30);
        const rest = 1 - pAggr;
        // リンプ: 一番乗りではほとんどしない。リンパーがいる・SB なら安く参加できるので広め。
        // プロは一番乗りではリンプしない（レイズかフォールド）。SB だけは安く参加できるので、ときどきコール。
        const limpPct = limpers > 0 ? (isSB ? 0.45 : Math.min(0.5, openPct + 0.04 * limpers)) : isSB ? openPct * 1.5 : 0;
        pPassive = rest * sigmoid((limpPct - t) * 30);
        pFold = rest - pPassive;
      }
      target = 0.5;
    } else {
      // レイズに直面している。続ける割合は、立場・ポットオッズ・額の大きさで決める。
      const iRaised = s.log.some((x) => x.street === 0 && x.player === p && x.action.type === 'raise');
      const base = raisesNow === 1
        ? (s.n === 2 && isBB ? TUNE.defendHU : isBB ? TUNE.defendBB : isSB ? TUNE.defendSB : TUNE.coldCall)
        : raisesNow === 2
          ? (iRaised ? (s.n === 2 ? 0.3 : TUNE.vs3bet) : TUNE.cold3bet)
          : (iRaised ? 0.07 : 0.035);
      const odds = tc / (P + tc);
      const oddsF = Math.min(1.5, Math.max(0.3, (0.3 / odds) ** 2));
      const sizeF = Math.min(1, Math.max(0.25, 4 / (tc / BB))) ** 0.6; // 大きな額（3bet・オールイン）ほど厳しく
      // 4bet 以上の応酬では、自分もすでに強いレンジに絞られている。そこからさらに降りすぎると、
      // 相手はどんな手でもオールインするだけで得をするので、続ける割合に下限を設ける。
      const contPct = Math.max(base * oddsF * sizeF, raisesNow >= 3 ? (iRaised ? TUNE.vs4betMin : TUNE.vs4betMin / 3) : 0);
      // 続けるレンジが狭いほど境目をはっきりさせる（緩いままだと、AA のような最強の手まで降りてしまう）。
      const pCont = sigmoid((contPct - t) * Math.max(30, 4 / contPct));
      const raiseShare = sigmoid((contPct * 0.35 - t) * 40);
      pFold = 1 - pCont;
      pAggr = pCont * raiseShare;
      pPassive = pCont - pAggr;
      target = 1;
    }
  } else if (tc > 0) {
    // ---------- フロップ以降: ベットに直面している ----------
    const betRatio = tc / Math.max(P - tc, 1);
    const odds = tc / (P + tc);
    // 相手のベットレンジは「ランダムな手」より強いので、ポットオッズだけでなく
    // ベットサイズに応じた最低ラインも設ける。相手が多いほど厳しく。
    // ポットの 1.5 倍を超えるオーバーベット（オールインなど）は、大きいほどさらに厳しく。
    const overbet = 0.05 * Math.log2(1 + Math.max(0, betRatio - 1.5));
    // ベットではなくレイズに直面している（自分のベットにレイズされた）ときは、相手のレンジがずっと強い。
    const vsRaise = 0.1 * Math.max(0, raisesNow - 1);
    // 残りスタックの大半をかけるコールは慎重に（負けたら終わり）。
    const commit = 0.08 * Math.min(1, tc / Math.max(stackLeft, 1));
    // ポットが大きく育っている（何度も賭けが入った）ほど、相手のレンジは強い。
    const bigPot = TUNE.bigPot * Math.max(0, Math.log2(P / (10 * BB)));
    const required = Math.max(perOpp(odds + 0.04), TUNE.callBase + TUNE.callSlope * Math.min(betRatio, 1.5) + overbet + vsRaise + commit + bigPot + 0.03 * (k - 1)) +
      (s.street >= 2 ? TUNE.lateStreet : 0) + caution;
    const pCont = Math.max(sigmoid((e - required) * 16), isMonster(hole, s.board, e) ? 0.98 : 0);
    let raiseShare = sigmoid((e - 0.8 - 0.02 * (k - 1)) * 18);
    if (checkedThisStreet(s, p) && raisesNow === 1) {
      // チェックレイズ: 主導権のない側は強い手でもいったんチェックし、相手のベットにレイズで返す。
      // 強い手（バリュー）に加えて、1 対 1 ならときどき中くらいの手（ドローなど）でセミブラフ。
      raiseShare = sigmoid((e - 0.77 - 0.03 * (k - 1)) * 18);
      if (k === 1 && e > 0.4 && e < 0.55) raiseShare += 0.06;
    } else if (k === 1 && e > 0.3 && e < 0.45) raiseShare += 0.05; // たまにブラフレイズ
    pFold = 1 - pCont;
    pAggr = pCont * Math.min(raiseShare, 1);
    pPassive = pCont - pAggr;
    target = e > 0.9 ? 2 : 0.8;
  } else {
    // チェックかベット（プリフロップの BB のオプションを含む）。
    // 相手が多いほど、ベットして得になる（コールしてくる弱い手がいる）にはより強い手が必要。
    const value = sigmoid((e - 0.62 - 0.07 * (k - 1)) * 14);
    const A = previousAggressor(s);
    if (s.street > 0 && A >= 0 && A !== p && !s.folded[A] && !s.acted[A]) {
      // ドンクベットの場面: 前のストリートで主導権を取った人が、まだ後ろで行動を待っている。
      // プロはここでほとんどベットしない（相手の C ベットを待ち、強い手はチェックレイズで返す）。
      pAggr = 0.03 + 0.05 * value;
    } else {
      const bluff = caution === 0 && s.street > 0 && e < TUNE.bluffBelow ? TUNE.bluffFreq / k ** 1.5 : 0; // ブラフは相手が多いほど通らない
      // C ベット: 主導権を持っている人が続けて打つ。相手が多いほど控えめ（誰かが当たっている可能性が高い）。
      const cbet = caution === 0 && A === p && raisesNow === 0 ? TUNE.cbet / k ** 1.5 : 0;
      pAggr = Math.min(1, value + bluff + cbet * (1 - value));
    }
    pPassive = 1 - pAggr;
    // サイズは手の強さではなくストリートで決める（強い手だけ大きく打つと、サイズで手を読まれる）。
    // フロップは小さめ、ターン・リバーは大きめ。リバーのとても強い手だけポット近くまで。
    target = s.street <= 1 ? 0.4 : s.street === 2 ? 0.66 : e > 0.9 ? 1 : 0.75;
  }

  // 残りスタックがポットより小さい（SPR < 1）強い手は、ほぼオールインでよい。
  if (stackLeft < P && e > 0.6) target = 10;

  const fold = idx('fold'), passive = idx('check') >= 0 ? idx('check') : idx('call');
  if (fold >= 0) probs[fold] = pFold; else pPassive += pFold;
  if (!raises.length) pPassive += pAggr;
  else {
    const w = raises.map((i) => Math.exp(-((Math.log((sizeRatio(s, opts[i]) + 0.05) / (target + 0.05))) ** 2) / 0.35));
    const ws = w.reduce((a, b) => a + b, 0);
    raises.forEach((i, j) => (probs[i] = (pAggr * w[j]) / ws));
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
