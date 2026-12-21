import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../engine/cards';
import { mulberry32 } from '../engine/rng';
import { TUNE, policy, setCpuStyle } from './cpu';
import { analyze } from './ev';
import { BB, applyAction, newHand, options, pot, type HandState } from './holdem';

const H = (...hs: string[]) => hs.map((h) => parseCards(h) as [Card, Card]);
const rng = mulberry32(1);
const share = (s: HandState, type: string) => {
  const o = options(s);
  return policy(s, o).reduce((a, x, i) => a + (o[i].action.type === type ? x : 0), 0);
};

describe('CPU policy', () => {
  it('returns a probability distribution over the options', () => {
    for (const n of [2, 4, 6]) {
      const s = newHand(n, 100, 0, mulberry32(n));
      expect(policy(s, options(s)).reduce((a, b) => a + b)).toBeCloseTo(1, 9);
    }
  });

  it('heads-up: raises premium hands far more often than trash', () => {
    expect(share(newHand(2, 100, 0, rng, H('AsAh', '9c8c')), 'raise')).toBeGreaterThan(0.8); // 15% は罠のリンプ
    expect(share(newHand(2, 100, 0, rng, H('7c2d', '9c8c')), 'raise')).toBeLessThan(0.25);
  });

  it('6-max: plays tight from early position', () => {
    // 6 人、ボタン = 席 3 → UTG は席 0
    const holes = (h: string) => H(h, '2c3c', '4c5c', '6c7c', '8c9c', 'TcJc');
    expect(share(newHand(6, 100, 3, rng, holes('7d2h')), 'fold')).toBeGreaterThan(0.95);
    expect(share(newHand(6, 100, 3, rng, holes('AsAh')), 'raise')).toBeGreaterThan(0.9);
  });

  it('does not over-fold to small flop bets', () => {
    // ランダムなフロップで、ポットの 1/3 のベットに対して降りる割合が 45% 未満
    const r = mulberry32(9);
    let folds = 0, total = 0;
    for (let i = 0; i < 400; i++) {
      let s = newHand(2, 100, 0, r);
      s = applyAction(s, { type: 'raise', to: 250 }, r);
      s = applyAction(s, { type: 'call' }, r); // フロップへ。BB が先に行動
      s = applyAction(s, { type: 'check' }, r);
      s = applyAction(s, { type: 'raise', to: Math.round(pot(s) / 3) }, r);
      folds += share(s, 'fold'); total++;
    }
    expect(folds / total).toBeLessThan(0.45);
    expect(folds / total).toBeGreaterThan(0.15); // 降りなさすぎ（何でもコール）でもない
  });
});

describe('CPU styles', () => {
  it('loose defends the BB against an open more often, and standard restores the defaults', () => {
    const before = structuredClone(TUNE);
    // 5 人: BTN（席 0）がオープンし、SB が降りて BB（席 2）の番。BB は Q4o
    let s = newHand(5, 100, 0, rng, H('Ah2c', 'Kd3s', 'Qh4d', 'Jc8d', '9s7h'));
    s = applyAction(s, { type: 'fold' }, rng); // UTG
    s = applyAction(s, { type: 'fold' }, rng); // CO
    s = applyAction(s, options(s).find((o) => o.id === 'open25')!.action, rng); // BTN
    s = applyAction(s, { type: 'fold' }, rng); // SB
    expect(s.toAct).toBe(2);
    const standard = 1 - share(s, 'fold');
    setCpuStyle('loose');
    const loose = 1 - share(s, 'fold');
    setCpuStyle('standard');
    expect(loose).toBeGreaterThan(standard + 0.2);
    expect(TUNE).toEqual(before);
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
