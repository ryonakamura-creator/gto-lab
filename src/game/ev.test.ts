import { describe, expect, it } from 'vitest';
import { COMBO_CARDS, NUM_COMBOS, parseCards, type Card } from '../engine/cards';
import { mulberry32 } from '../engine/rng';
import { analyze, posterior, type CpuDecision } from './ev';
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
    g.state = { ...g.state, board: parseCards('9d3dAh') as Card[] };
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
