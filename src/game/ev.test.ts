import { describe, expect, it } from 'vitest';
import { COMBO_CARDS, NUM_COMBOS, parseCards, type Card } from '../engine/cards';
import { mulberry32 } from '../engine/rng';
import { setCpuStyle } from './cpu';
import { analyze, isOpenLimp, isOversized, posterior, type CpuDecision } from './ev';
import { BB, applyAction, newHand, options, pot, toCall, type HandState } from './holdem';

const H = (...hs: string[]) => hs.map((h) => parseCards(h) as [Card, Card]);
const rng = mulberry32(1);
const comboIndex = (h: string) => {
  const [a, b] = parseCards(h);
  return COMBO_CARDS.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
};
/** CPU（今の手番）に、指定した種類の行動をさせて記録する。 */
const act = (s: HandState, hist: CpuDecision[], pick: (t: string) => boolean): HandState => {
  const o = options(s);
  const choice = o.findIndex((x) => pick(x.action.type));
  hist.push({ state: s, choice });
  return applyAction(s, o[choice].action, rng);
};

describe('posterior (range estimation)', () => {
  it('gives zero weight to combos that share a card with the hero or the board', () => {
    const s = newHand(2, 100, 1, rng, H('AsAh', '9c8c'));
    const w = posterior(s, 0, 1, []);
    expect(w[comboIndex('AsKd')]).toBe(0);
    expect(w[comboIndex('AhAd')]).toBe(0);
    expect(w[comboIndex('KdKc')]).toBeGreaterThan(0);
    // 行動の記録がなければ、残りのコンボはすべて同じ重み
    expect(w[comboIndex('KdKc')]).toBe(w[comboIndex('7c2d')]);
    expect(Array.from(w).filter((x) => x > 0)).toHaveLength(NUM_COMBOS - 101);
  });

  it('a raise shifts weight toward strong hands', () => {
    const hist: CpuDecision[] = [];
    let s = newHand(2, 100, 1, rng, H('Td9d', '2c2h'));
    s = act(s, hist, (t) => t === 'raise'); // CPU（ボタン）がオープン
    const w = posterior(s, 0, 1, hist);
    expect(w[comboIndex('KsKh')]).toBeGreaterThan(3 * w[comboIndex('7s2h')]);
  });

  it('does not look at the CPU\'s real cards', () => {
    // 同じ行動なら、CPU の本当の手札が AA でも 72o でも推定はまったく同じになる
    const run = (cpu: string) => {
      const h: CpuDecision[] = [];
      const s = act(newHand(2, 100, 1, mulberry32(9), H('Td9d', cpu)), h, (t) => t === 'raise');
      return Array.from(posterior(s, 0, 1, h));
    };
    expect(run('AsAc')).toEqual(run('7s2h'));
  });
});

describe('EV analysis', () => {
  it('gives fold an EV of exactly 0 and prefers raising aces (heads-up)', () => {
    let s = newHand(2, 100, 1, rng, H('AsAh', '9c8c'));
    const cpuState = s;
    s = applyAction(s, { type: 'raise', to: 250 }, rng); // CPU（ボタン）がオープン
    const choice = options(cpuState).findIndex((o) => o.action.type === 'raise' && o.action.to === 250);
    const a = analyze(s, 0, [{ state: cpuState, choice }], 150, 3);
    expect(a.options.find((o) => o.id === 'fold')!.ev).toBe(0);
    expect(a.bestId).not.toBe('fold');
    expect(a.equity).toBeGreaterThan(0.7);
    expect(a.potOdds).toBeCloseTo(150 / 500, 6);
    expect(a.ranges).toHaveLength(1);
  });

  it('estimates a range for every opponent still in the hand (multiway)', () => {
    // 4 人: ボタン席 1 → SB 2, BB 3, UTG 0（プレイヤー）
    let s = newHand(4, 100, 1, rng, H('KdKc', '9h9s', 'QsJs', '7c2d'));
    s = applyAction(s, { type: 'call' }, rng); // プレイヤー（UTG）リンプ
    const hist = [];
    for (const seat of [1, 2]) { // BTN と SB がコール
      hist.push({ state: s, choice: options(s).findIndex((o) => o.action.type === 'call') });
      expect(s.toAct).toBe(seat);
      s = applyAction(s, { type: 'call' }, rng);
    }
    hist.push({ state: s, choice: options(s).findIndex((o) => o.action.type === 'raise') }); // BB がレイズ
    s = applyAction(s, options(s).find((o) => o.action.type === 'raise')!.action, rng);
    // BB のレイズのあとは、時計回りで UTG（プレイヤー）から
    expect(s.toAct).toBe(0);
    const a = analyze(s, 0, hist, 120, 1);
    expect(a.ranges.map((r) => r.seat).sort()).toEqual([1, 2, 3]);
    expect(a.options.find((o) => o.id === 'fold')!.ev).toBe(0);
    expect(a.equity).toBeGreaterThan(0.2);
    expect(a.equity).toBeLessThan(0.8);
    // BB はレイズしたので、リンプしただけの BTN より推定レンジが狭い
    const combos = Object.fromEntries(a.ranges.map((r) => [r.seat, r.combos]));
    expect(combos[3]).toBeLessThan(combos[1]);
    expect(pot(s)).toBeGreaterThan(4 * BB);
  });
});

describe('analyze: stability', () => {
  it('returns the same result for the same seed (reproducible)', () => {
    const s = newHand(3, 100, 2, rng, H('QhQd', '8s8c', 'AcKc'));
    expect(analyze(s, 0, [], 80, 5)).toEqual(analyze(s, 0, [], 80, 5));
  });

  it('ignores folded opponents', () => {
    const hist: CpuDecision[] = [];
    // 3 人: ボタン 2 → SB 0（プレイヤー）, BB 1。最初に行動するのはボタン（席 2）
    let s = newHand(3, 100, 2, rng, H('QhQd', '8s8c', 'AcKc'));
    s = act(s, hist, (t) => t === 'fold');
    expect(s.toAct).toBe(0);
    const a = analyze(s, 0, hist, 80, 2);
    expect(a.ranges.map((r) => r.seat)).toEqual([1]);
  });
});

describe('analyze: 「最善」が不自然にならない', () => {
  /** 5 人・ボタン = 席 3。BTN のオープンに BB（プレイヤー、席 0）が 3bet したところまで進める。 */
  const threeBet = (hero: string) => {
    const hist: CpuDecision[] = [];
    let s = newHand(5, 100, 3, mulberry32(3), H(hero, 'QsQh', '7h6h', 'KdJd', '5c4c'));
    const go = (f: (id: string, type: string) => boolean) => {
      const o = options(s), choice = o.findIndex((x) => f(x.id, x.action.type));
      if (s.toAct !== 0) hist.push({ state: s, choice });
      s = applyAction(s, o[choice].action, rng);
    };
    while (s.toAct !== 3) go((_, t) => t === 'fold');
    go((id) => id === 'open25');
    go((_, t) => t === 'fold');
    go((id) => id.startsWith('raise3'));
    return { hist, go, get state() { return s; }, set state(x: HandState) { s = x; } };
  };
  const evOf = (a: ReturnType<typeof analyze>, id: string) => a.options.find((o) => o.id === id)!;

  it('コールの損は、コール額を大きく超えない（あとで降りられるため）', () => {
    const g = threeBet('TsTh');
    g.go((_, t) => t === 'call');
    g.state = { ...g.state, board: parseCards('9d3dAh') };
    g.go((_, t) => t === 'check');
    g.go((id) => id === 'b66');
    const call = evOf(analyze(g.state, 0, g.hist, 800, 1), 'call');
    expect(call.ev).toBeGreaterThan(-(toCall(g.state) / BB) - 3 * call.stdErr);
  });

  it('4bet に対して、82o のオールインやコールは最善にならない', () => {
    const g = threeBet('8c2d');
    g.go((id) => id.startsWith('raise3'));
    const a = analyze(g.state, 0, g.hist, 800, 1);
    expect(a.bestId).toBe('fold');
  });
});

describe('大きすぎるオールイン', () => {
  // 利用者からの指摘: 200bb・5 人で UTG が KTo をオープン、BB だけコール。フロップはお互いチェック
  const spot = (street: 2 | 3) => {
    setCpuStyle('loose');
    const full = parseCards('8h6d9c5c3s'), hist: CpuDecision[] = [];
    let s = newHand(5, 200, 0, rng, H('AsAd', 'QsQd', '4c4d', 'KcTh', 'JsJd')); // 0=BTN … 3=UTG（あなた）
    for (const id of ['open25', 'fold', 'fold', 'fold', 'call', 'check', 'check', 'check', ...(street === 3 ? ['check', 'check'] : [])]) {
      const o = options(s), choice = o.findIndex((x) => x.id === id), before = s.street;
      if (s.toAct !== 3) hist.push({ state: s, choice });
      s = applyAction(s, o[choice].action, rng);
      if (s.street !== before) s = { ...s, board: full.slice(0, s.street + 2) };
    }
    expect([s.toAct, s.street]).toEqual([3, street]);
    const a = analyze(s, 3, hist, 600, 1);
    setCpuStyle('standard');
    return a;
  };

  it('5.5bb のポットへの 197.5bb のオールインは、EV が高く出ても最善にしない', () => {
    for (const street of [2, 3] as const) {
      const a = spot(street);
      expect(a.options.find((o) => o.id === 'allin')!.oversized).toBe(true);
      expect(a.bestId).not.toBe('allin');
      expect(a.bestId).toBe(a.options.filter((o) => o.id !== 'allin').reduce((x, y) => (y.ev > x.ev ? y : x)).id);
    }
  });

  it('スタックが短いときや、ポットに見合うオールインは対象外にしない', () => {
    const jam = (s: HandState) => isOversized(s, options(s).find((o) => o.id === 'allin')!);
    const opened = (stack: number) => applyAction(newHand(2, stack, 0, rng), { type: 'raise', to: 250 }, rng);
    expect(jam(opened(20))).toBe(false); // 20bb: オープンに対するオールインは普通の打ち方
    expect(jam(newHand(2, 20, 0, rng))).toBe(true); // 誰もレイズしていないなら、20bb でも小さなレイズが普通
    expect(jam(opened(100))).toBe(true);
    let s = opened(20);
    s = applyAction(s, { type: 'raise', to: 750 }, rng);
    s = applyAction(s, { type: 'call' }, rng); // ポット 15bb、残り 12.5bb
    expect(jam(s)).toBe(false);
  });
});

describe('一番乗りのリンプ', () => {
  const call = (a: ReturnType<typeof analyze>) => a.options.find((o) => o.id === 'call')!;
  it('EV が一番高くても最善にせず、レイズかフォールドから選ぶ', () => {
    setCpuStyle('loose');
    // 5 人（UTG）と 2 人（SB）。強い手、境目の手、弱い手
    const results = [5, 2].flatMap((n) => ['AsAh', 'Jd9d', '7h6h', '5s5c', 'Kc4d', '7c2d'].map((hand) => {
      const s = newHand(n, 100, n === 2 ? 0 : 2, mulberry32(3), H(hand));
      expect(s.toAct).toBe(0);
      return analyze(s, 0, [], 200, 1);
    }));
    setCpuStyle('standard');
    for (const a of results) { expect(call(a).openLimp).toBe(true); expect(a.bestId).not.toBe('call'); }
    // 前の決め方なら、リンプが最善になっていた手も含まれている
    expect(results.some((a) => call(a).ev > Math.max(...a.options.filter((o) => o.id !== 'call' && !o.oversized).map((o) => o.ev)))).toBe(true);
  });

  it('先にリンプした人がいるときや、レイズへのコールは、対象外にしない', () => {
    let s = newHand(4, 100, 2, rng);
    expect(isOpenLimp(s, options(s).find((o) => o.id === 'call')!)).toBe(true);
    s = applyAction(s, { type: 'call' }, rng);
    expect(isOpenLimp(s, options(s).find((o) => o.id === 'call')!)).toBe(false);
    s = applyAction(newHand(2, 100, 0, rng), { type: 'raise', to: 250 }, rng);
    expect(isOpenLimp(s, options(s).find((o) => o.id === 'call')!)).toBe(false);
  });
});
