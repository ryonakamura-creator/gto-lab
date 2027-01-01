import { COMBO_CARDS, NUM_COMBOS, rankOf, type Card } from '../engine/cards';
import { categoryOf, evaluate, type Category } from '../engine/evaluator';
import { COMBO_CLASS, NUM_CLASSES, classOfCards } from '../engine/range';
import { mulberry32, type Rng } from '../engine/rng';
import { PREFLOP_TOP, policy, previousAggressor, sample, sizeRatio } from './cpu';
import { BB, applyAction, bbSeat, limpersBefore, live, options, pot, positionName, raisesThisStreet, toCall, type HandState, type Option } from './holdem';

/**
 * プレイヤーの各アクションの EV を、CPU の戦略に対してシミュレーションで求める。
 *
 * 1. レンジ推定（ベイズ更新）: 降りていない CPU それぞれについて、取り得る全 1326 通りの手札の
 *    「その手札ならこれまでの行動をとる確率」の積を重みにする。
 *    CPU の本当の手札は使わない（使うと答えを見ていることになる）。
 * 2. ロールアウト: 推定レンジから各 CPU の手札を引き（カードが重ならないように順に）、
 *    各アクションを実行したあと、ハンドの最後までプレイする。これを何百回も繰り返して平均する。
 *    CPU は CPU の戦略で打つ。プレイヤーのその後の打ち方は、慎重さの違う数通り（PLANS）を
 *    アクションごとに少ない回数で試し、一番良かったものを使う。1 通りに決めつけると、
 *    「コールしたら、弱い手でも最後まで降りない」前提の EV になり、コールの損を大きく見積もってしまう。
 *    打ち方を選ぶ試行と EV を測る試行は別の乱数なので、選んだことで EV が高めに出ることはない。
 * 3. 分散削減: すべてのアクションで同じ乱数列（同じ相手の手札・同じボード）を使う
 *    （共通乱数法）。アクション間の EV の「差」が安定して比べやすくなる。
 *
 * EV は「このアクションのあと、手元のチップが平均でどれだけ増減するか」（bb）。
 * すでにポットに入れたチップは戻らないので、フォールドの EV は常に 0 になる。
 */

/** CPU が行動した場面の記録（行動前の状態と、選んだ選択肢の番号）。行動したのは state.toAct。 */
export interface CpuDecision { state: HandState; choice: number }

export interface OptionEv {
  id: string;
  label: string;
  ev: number;
  stdErr: number;
  /** ベット・レイズのとき: 相手が全員その場で降りた割合（フォールドエクイティ）。 */
  foldNow?: number;
  /** ベット・レイズのとき: 相手が降りずに続けてきた場合の平均 EV（bb）。 */
  evIfContinued?: number;
  /** ベット・レイズのとき: このアクションで新たに出すチップ（bb）。 */
  putInBb?: number;
  /** ポットに対して大きすぎるオールイン。押すことはできるが、「最善」には選ばない。 */
  oversized?: boolean;
  /** 一番乗りのリンプ。押すことはできるが、「最善」には選ばない。 */
  openLimp?: boolean;
}

/** 選ぶことはできるが、「最善」やほかの手との比較には使わない手か。 */
export const isExcluded = (o: OptionEv): boolean => !!(o.oversized || o.openLimp);

/**
 * コール後のポットの何倍を超えるオールインを「大きすぎる」とみなすか。
 * CPU は見慣れない大きさのベットへの対応が甘く（強い手しかコールしない）、EV が実戦より高く出る。
 * そのまま最善にすると「5bb のポットに 200bb のオールイン」のような、人には通じない手をすすめてしまう。
 */
const OVERSIZE_RATIO = 2;
/** プリフロップで相手のレイズに対してなら、これ以下のオールインは大きすぎるとみなさない（スタックが短いときは普通の打ち方なので）。 */
const SHORT_JAM_BB = 25;

/** ポットに対して大きすぎるオールインか。 */
export const isOversized = (s: HandState, o: Option): boolean =>
  o.id === 'allin' && o.action.type === 'raise' && sizeRatio(s, o) > OVERSIZE_RATIO &&
  !(s.street === 0 && s.currentBet > BB && o.action.to <= SHORT_JAM_BB * BB);

/**
 * 一番乗りのリンプ（まだ誰も参加していないのに、レイズせず 1bb だけで入る）か。
 * この CPU は参加する手が広く、リンプをあまりとがめないので、EV が実戦より高く出る。
 * 参加するならレイズ、しないならフォールドという基本を身につけられるように、SB も含めて最善にはしない。
 */
export const isOpenLimp = (s: HandState, o: Option): boolean =>
  s.street === 0 && o.id === 'call' && raisesThisStreet(s) === 0 && limpersBefore(s) === 0;

export interface Draws {
  /** ストレートが完成する数字（0 = 2 … 12 = A）。 */
  straightRanks: number[];
  /** フラッシュ（ストレートフラッシュを含む）になる枚数。 */
  flush: number;
  /** フルハウス・フォーカードになる枚数。 */
  full: number;
}

/** 解説を作るための、その場面の特徴。 */
export interface Insight {
  street: number;
  /** 降りていない相手の人数。 */
  opponents: number;
  /** フロップ以降: 自分の今の役（Category）。 */
  category?: Category;
  /** フロップ以降: 今この瞬間に、相手の推定レンジの何割に勝っているか（相手が複数なら全員に勝っている割合の推定）。 */
  aheadNow?: number;
  /** 次の 1 枚でストレート以上になるカードの枚数（ターンまで）。 */
  outs: number;
  /** outs の中身。枚数だけでは何のドローか分からない（ガットショットも、ツーペアからのフルハウスも 4 枚）ので、完成する役ごとに分ける。 */
  draws: Draws;
  /** フロップ以降で最後に行動できるか（ポジションがあるか）。 */
  inPosition: boolean;
  /** 前のストリート（プリフロップならこのストリート）で最後にレイズしたのが自分か（主導権）。 */
  hasInitiative: boolean;
  /** 前のストリートで主導権を取った相手が、まだ後ろにいるか（ドンクベットの場面）。 */
  aggressorBehind: boolean;
  /** 残りスタック ÷ ポット（SPR）。 */
  spr: number;
  /** 今のポット（bb）。 */
  potBb: number;
  /** プリフロップ: 自分の手が全 169 種類の中で上位何割か（0 に近いほど強い）。 */
  preflopTop: number;
  /** プリフロップ: 誰もレイズしていない（オープンするかどうかの場面）。 */
  unopened: boolean;
  /** プリフロップ: 自分より後ろでまだ行動していない人数。 */
  behind: number;
}

export interface OpponentRange {
  seat: number;
  position: string;
  /** 推定レンジ（169 クラスごとの相対的な重み、最大 1）。 */
  byClass: number[];
  /** 推定レンジの実効コンボ数。 */
  combos: number;
}

export interface Analysis {
  options: OptionEv[];
  bestId: string;
  /** 降りていない全員の推定レンジに対する、現時点のエクイティ（全員が最後まで見た場合の取り分）。 */
  equity: number;
  /** コールに必要な勝率（ポットオッズ）。コールできない場面では 0。 */
  potOdds: number;
  ranges: OpponentRange[];
  rollouts: number;
  insight: Insight;
}

/** 席 seat の CPU の各コンボの事後確率（未正規化）。自分の手札とボードに重なる手札は 0。 */
export function posterior(state: HandState, hero: number, seat: number, history: CpuDecision[]): Float64Array {
  const w = new Float64Array(NUM_COMBOS);
  const dead = new Set<Card>([...state.holes[hero], ...state.board]);
  const mine = history.filter((d) => d.state.toAct === seat);
  for (let i = 0; i < NUM_COMBOS; i++) {
    const [a, b] = COMBO_CARDS[i];
    if (dead.has(a) || dead.has(b)) continue;
    let p = 1;
    for (const d of mine) {
      const probs = policy(d.state, options(d.state), [a, b]);
      p *= probs[d.choice];
      if (p < 1e-9) break;
    }
    w[i] = p;
  }
  // 想定外の行動の組み合わせ（数値的に確率 0）なら、一様なレンジに戻す。
  if (!w.some((x) => x > 0)) for (let i = 0; i < NUM_COMBOS; i++) { const [a, b] = COMBO_CARDS[i]; w[i] = dead.has(a) || dead.has(b) ? 0 : 1; }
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

/** これ以上チップを入れない打ち方（チェックできればチェック、ベットされたらフォールド）。 */
const GIVE_UP = Infinity;
/**
 * プレイヤーのその後の打ち方の候補（policy の caution）。0 = CPU と同じ、大きいほど慎重。
 * GIVE_UP があるので、コールの損がコール額を超えることはない（誤差を除く）。
 */
export const PLANS = [0, 0.15, 0.35, GIVE_UP] as const;
/** 打ち方を選ぶための試行回数（本番の試行回数に対する割合）。 */
const PILOT_SHARE = 0.1;

/** 全員が CPU の戦略でハンドの最後までプレイする。hero だけは caution の慎重さで打つ。 */
export function playout(s: HandState, rng: Rng, hero = -1, caution = 0): HandState {
  let cur = s;
  for (let guard = 0; !cur.done && guard < 200; guard++) {
    const opts = options(cur);
    if (caution === GIVE_UP && cur.toAct === hero) {
      const passive = opts.find((o) => o.action.type === 'check') ?? opts.find((o) => o.action.type === 'fold')!;
      cur = applyAction(cur, passive.action, rng);
      continue;
    }
    cur = applyAction(cur, opts[sample(policy(cur, opts, undefined, cur.toAct === hero ? caution : 0), rng)].action, rng);
  }
  return cur;
}

/**
 * 相手の手札を推定レンジから引いた「あり得る世界」を 1 つ作る。
 * 降りていない相手は事後確率から、降りた相手は残りのカードから一様に引く
 * （降りた人の本当の手札も、プレイヤーには見えないので使わない）。
 */
function sampleWorld(state: HandState, hero: number, samplers: Map<number, (r: Rng) => number>, rng: Rng): HandState {
  const used = new Set<Card>([...state.holes[hero], ...state.board]);
  const holes = state.holes.map((h) => [h[0], h[1]] as [Card, Card]);
  for (let seat = 0; seat < state.n; seat++) {
    if (seat === hero) continue;
    const pick = samplers.get(seat);
    let combo: readonly [Card, Card] | undefined;
    for (let tries = 0; pick && tries < 60; tries++) {
      const c = COMBO_CARDS[pick(rng)];
      if (!used.has(c[0]) && !used.has(c[1])) { combo = c; break; }
    }
    if (!combo) {
      // 降りた人、またはレンジが他の人と重なって引けなかった場合は、残りのカードから一様に。
      let a: Card, b: Card;
      do a = (rng() * 52) | 0; while (used.has(a));
      do b = (rng() * 52) | 0; while (used.has(b) || b === a);
      combo = [a, b];
    }
    used.add(combo[0]); used.add(combo[1]);
    holes[seat] = [combo[0], combo[1]];
  }
  return { ...state, holes };
}

export function analyze(state: HandState, hero: number, history: CpuDecision[], rollouts = 300, seed = 1): Analysis {
  const opponents = live(state).filter((i) => i !== hero);
  const weights = new Map(opponents.map((seat) => [seat, posterior(state, hero, seat, history)]));
  const samplers = new Map([...weights].map(([seat, w]) => [seat, buildSampler(w)]));
  const opts = options(state);
  const sums = new Float64Array(opts.length), sq = new Float64Array(opts.length);
  // ベット・レイズで、相手が全員その場で降りた回数と、降りなかったときの合計
  const folds = new Float64Array(opts.length), contSum = new Float64Array(opts.length);
  let eqSum = 0;
  const start = state.stacks[hero];

  // 試し打ち: アクションごとに、その後の打ち方（PLANS）を選ぶ。フォールドとオールインのあとは選ぶ余地がない。
  const plan = opts.map(() => 0);
  const planned = opts.map((o, k) => (o.action.type === 'fold' || o.id === 'allin' ? -1 : k)).filter((k) => k >= 0);
  const pilots = Math.ceil(rollouts * PILOT_SHARE);
  const pilotSums = opts.map(() => PLANS.map(() => 0));
  for (let r = 0; r < pilots; r++) {
    const s0 = sampleWorld(state, hero, samplers, mulberry32((seed * 7919 + r) ^ 0x5bd1e995));
    for (const k of planned) PLANS.forEach((caution, j) => {
      const rng = mulberry32((seed * 104729 + r) ^ 0x5bd1e995);
      pilotSums[k][j] += playout(applyAction(s0, opts[k].action, rng), rng, hero, caution).stacks[hero];
    });
  }
  for (const k of planned) plan[k] = PLANS[pilotSums[k].indexOf(Math.max(...pilotSums[k]))];

  for (let r = 0; r < rollouts; r++) {
    const rs = mulberry32(seed * 7919 + r);
    const s0 = sampleWorld(state, hero, samplers, rs);
    eqSum += runoutEquity(s0, hero, rs);
    for (let k = 0; k < opts.length; k++) {
      const rng = mulberry32(seed * 104729 + r); // 共通乱数: 全アクションで同じ乱数列
      const end = playout(applyAction(s0, opts[k].action, rng), rng, hero, plan[k]);
      const v = (end.stacks[hero] - start) / BB;
      sums[k] += v; sq[k] += v * v;
      if (opts[k].action.type === 'raise') {
        const foldedNow = end.done && !end.showdown && end.board.length === state.board.length && end.winners?.length === 1 && end.winners[0] === hero;
        if (foldedNow) folds[k]++; else contSum[k] += v;
      }
    }
  }

  const evs: OptionEv[] = opts.map((o, k) => {
    const mean = sums[k] / rollouts;
    const varr = Math.max(sq[k] / rollouts - mean * mean, 0);
    const ev: OptionEv = { id: o.id, label: o.label, ev: o.action.type === 'fold' ? 0 : mean, stdErr: Math.sqrt(varr / rollouts) };
    if (o.action.type === 'raise') {
      ev.foldNow = folds[k] / rollouts;
      ev.evIfContinued = folds[k] < rollouts ? contSum[k] / (rollouts - folds[k]) : 0;
      ev.putInBb = (o.action.to - state.committed[hero]) / BB;
      if (isOversized(state, o)) ev.oversized = true;
    }
    if (isOpenLimp(state, o)) ev.openLimp = true;
    return ev;
  });
  // フォールドかチェックは必ずあるので、対象外の手を除いても空にはならない
  const best = evs.filter((o) => !isExcluded(o)).reduce((a, b) => (b.ev > a.ev ? b : a));
  const tc = toCall(state, hero);

  return {
    options: evs,
    bestId: best.id,
    equity: eqSum / rollouts,
    potOdds: tc > 0 ? tc / (pot(state) + tc) : 0,
    ranges: opponents.map((seat) => summarize(state, seat, weights.get(seat)!)),
    rollouts,
    insight: insightOf(state, hero, weights),
  };
}

/** 解説用に、場面の特徴をまとめる。 */
export function insightOf(state: HandState, hero: number, weights: Map<number, Float64Array>): Insight {
  const hole = state.holes[hero];
  const opps = [...weights.keys()];
  const P = pot(state);
  // 主導権: プリフロップは最後にレイズした人、フロップ以降は前のストリートで最後にレイズした人
  let aggressor = -1;
  if (state.street === 0) {
    for (const e of state.log) if (e.street === 0 && e.action.type === 'raise') aggressor = e.player;
  } else aggressor = previousAggressor(state);
  // ポジション: フロップ以降はボタンに近い（ボタンから見て後ろ）ほど後で行動できる
  const order = (seat: number) => (seat - state.button - 1 + state.n) % state.n;
  const inPosition = opps.every((o) => order(hero) > order(o));
  let behind = 0;
  for (let k = 1; k < state.n; k++) {
    const q = (hero + k) % state.n;
    if (!state.folded[q] && !state.acted[q]) behind++;
  }
  const insight: Insight = {
    street: state.street,
    opponents: opps.length,
    outs: 0,
    draws: { straightRanks: [], flush: 0, full: 0 },
    inPosition,
    hasInitiative: aggressor === hero,
    aggressorBehind: state.street > 0 && aggressor >= 0 && aggressor !== hero && !state.folded[aggressor] && !state.acted[aggressor],
    spr: state.stacks[hero] / Math.max(P, 1),
    potBb: P / BB,
    preflopTop: PREFLOP_TOP[classOfCards(hole[0], hole[1])],
    unopened: state.street === 0 && raisesThisStreet(state) === 0,
    behind: state.street === 0 && hero === bbSeat(state) ? 0 : behind,
  };
  if (state.board.length >= 3) {
    const mine = evaluate([...hole, ...state.board]);
    insight.category = categoryOf(mine);
    // 今この瞬間に勝っている割合（相手ごとの推定レンジで重み付け）。相手が複数なら掛け合わせて「全員に勝っている」割合の目安にする。
    const dead = new Set<Card>([...hole, ...state.board]);
    let ahead = 1;
    for (const w of weights.values()) {
      let win = 0, total = 0;
      for (let i = 0; i < NUM_COMBOS; i++) {
        if (w[i] <= 0) continue;
        const [a, b] = COMBO_CARDS[i];
        if (dead.has(a) || dead.has(b)) continue;
        const theirs = evaluate([a, b, ...state.board]);
        win += w[i] * (mine > theirs ? 1 : mine === theirs ? 0.5 : 0);
        total += w[i];
      }
      ahead *= total > 0 ? win / total : 0.5;
    }
    insight.aheadNow = ahead;
    // アウツ: 次の 1 枚でストレート以上になるカード（すでにストレート以上なら数えない）
    if (state.board.length < 5 && insight.category < 4) {
      for (let c = 0; c < 52; c++) {
        if (dead.has(c)) continue;
        const made = categoryOf(evaluate([...hole, ...state.board, c]));
        if (made < 4) continue;
        // ボードだけでストレート以上になるカードは、相手も同じ役になるので数えない
        if (categoryOf(evaluate([...state.board, c])) >= 4) continue;
        insight.outs++;
        if (made === 4) { if (!insight.draws.straightRanks.includes(rankOf(c))) insight.draws.straightRanks.push(rankOf(c)); }
        else if (made === 6 || made === 7) insight.draws.full++;
        else insight.draws.flush++;
      }
    }
  }
  return insight;
}

function summarize(state: HandState, seat: number, w: Float64Array): OpponentRange {
  const byClass = new Array<number>(NUM_CLASSES).fill(0);
  const counts = new Array<number>(NUM_CLASSES).fill(0);
  for (let i = 0; i < NUM_COMBOS; i++) { byClass[COMBO_CLASS[i]] += w[i]; counts[COMBO_CLASS[i]]++; }
  for (let c = 0; c < NUM_CLASSES; c++) byClass[c] /= counts[c];
  const max = Math.max(...byClass);
  const maxW = Math.max(...w);
  const total = w.reduce((a, b) => a + b, 0);
  return {
    seat,
    position: positionName(state, seat),
    byClass: byClass.map((x) => (max > 0 ? x / max : 0)),
    combos: maxW > 0 ? total / maxW : 0,
  };
}

/** 残りのボードをランダムに配ったときの、降りていない全員の中での取り分（勝ち 1、2 人で分ければ 0.5）。 */
function runoutEquity(s: HandState, hero: number, rng: Rng): number {
  const used = new Set<Card>([...s.holes.flat(), ...s.board]);
  const board = [...s.board];
  while (board.length < 5) { const c = (rng() * 52) | 0; if (!used.has(c)) { used.add(c); board.push(c); } }
  const players = live(s);
  const scores = players.map((i) => evaluate([...s.holes[i], ...board]));
  const top = Math.max(...scores);
  const h = scores[players.indexOf(hero)];
  return h === top ? 1 / scores.filter((x) => x === top).length : 0;
}
