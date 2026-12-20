import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../engine/cards';
import { mulberry32 } from '../engine/rng';
import { policy } from './cpu';
import { analyze, playout } from './ev';
import { BB, applyAction, legalActions, newHand, options, pot, type HandState } from './holdem';

const H = (a: string, b: string) => [parseCards(a), parseCards(b)] as [[Card, Card], [Card, Card]];
const rng = mulberry32(1);

describe('holdem engine', () => {
  it('posts blinds and lets the button act first preflop', () => {
    const s = newHand(100, 0, rng, H('AsAh', 'KsKh'));
    expect(s.committed).toEqual([50, 100]);
    expect(s.toAct).toBe(0);
    expect(legalActions(s).callAmount).toBe(50);
    expect(legalActions(s).minRaiseTo).toBe(200);
  });

  it('gives the big blind the option after a limp, then moves to the flop', () => {
    let s = newHand(100, 0, rng, H('AsAh', 'KsKh'));
    s = applyAction(s, { type: 'call' }, rng);
    expect(s.street).toBe(0);
    expect(s.toAct).toBe(1);
    s = applyAction(s, { type: 'check' }, rng);
    expect(s.street).toBe(1);
    expect(s.board.length).toBe(3);
    expect(s.toAct).toBe(1); // フロップ以降は BB から
    expect(pot(s)).toBe(200);
  });

  it('awards the pot on a fold and conserves chips', () => {
    let s = newHand(100, 0, rng, H('AsAh', 'KsKh'));
    s = applyAction(s, { type: 'raise', to: 250 }, rng);
    s = applyAction(s, { type: 'fold' }, rng);
    expect(s.done).toBe(true);
    expect(s.winner).toBe(0);
    expect(s.stacks).toEqual([10100, 9900]);
  });

  it('runs out the board after an all-in call and returns uncalled chips', () => {
    let s = newHand(100, 0, rng, H('AsAh', '7c2d'));
    s = applyAction(s, { type: 'raise', to: 10000 }, rng);
    s = applyAction(s, { type: 'call' }, rng);
    expect(s.done).toBe(true);
    expect(s.board.length).toBe(5);
    expect(s.stacks[0] + s.stacks[1]).toBe(20000);
  });

  it('enforces min-raise sizes', () => {
    let s = newHand(100, 0, rng, H('AsAh', 'KsKh'));
    s = applyAction(s, { type: 'raise', to: 300 }, rng); // 2bb 上げ
    expect(legalActions(s).minRaiseTo).toBe(500);
    s = applyAction(s, { type: 'raise', to: 100 }, rng); // 小さすぎる額はミニマムに切り上げ
    expect(s.committed[1]).toBe(500);
  });

  it('always conserves chips over many random playouts', () => {
    const r = mulberry32(42);
    for (let i = 0; i < 300; i++) {
      const end = playout(newHand(20 + (i % 3) * 40, (i % 2) as 0 | 1, r), r);
      expect(end.done).toBe(true);
      expect(end.stacks[0] + end.stacks[1]).toBe(2 * Math.round((20 + (i % 3) * 40) * BB));
    }
  });
});

describe('CPU policy and EV', () => {
  it('returns a probability distribution over the options', () => {
    const s = newHand(100, 0, rng, H('7c2d', 'KsKh'));
    const p = policy(s, options(s));
    expect(p.reduce((a, b) => a + b)).toBeCloseTo(1, 9);
  });

  it('raises premium hands far more often than trash', () => {
    const aa = newHand(100, 0, rng, H('AsAh', '9c8c'));
    const trash = newHand(100, 0, rng, H('7c2d', '9c8c'));
    const aggr = (s: HandState) => { const o = options(s); return policy(s, o).reduce((a, x, i) => a + (o[i].action.type === 'raise' ? x : 0), 0); };
    expect(aggr(aa)).toBeGreaterThan(0.8); // 15% は罠のリンプ
    expect(aggr(trash)).toBeLessThan(0.25); // ヘッズアップの SB は広くオープンするので 0 にはならない
  });

  it('gives fold an EV of exactly 0 and prefers raising aces', () => {
    let s = newHand(100, 1, rng, H('AsAh', '9c8c'));
    const cpuState = s;
    s = applyAction(s, { type: 'raise', to: 250 }, rng); // CPU (button) opens
    const choice = options(cpuState).findIndex((o) => o.action.type === 'raise' && o.action.to === 250);
    const a = analyze(s, 0, [{ state: cpuState, choice }], 150, 3);
    expect(a.options.find((o) => o.id === 'fold')!.ev).toBe(0);
    expect(a.bestId).not.toBe('fold');
    expect(a.equity).toBeGreaterThan(0.7);
    expect(a.potOdds).toBeCloseTo(150 / 500, 6);
  });
});
