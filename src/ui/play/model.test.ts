import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../../engine/cards';
import { mulberry32 } from '../../engine/rng';
import type { Analysis } from '../../game/ev';
import { applyAction, newHand } from '../../game/holdem';
import { grade, toHandDto, type Decision } from './model';

const analysis = (evs: Record<string, [number, number]>, bestId: string): Analysis => ({
  options: Object.entries(evs).map(([id, [ev, stdErr]]) => ({ id, label: id, ev, stdErr })),
  bestId, equity: 0.5, potOdds: 0.25, ranges: [], rollouts: 1000,
  insight: { street: 1, opponents: 1, outs: 0, draws: { straightRanks: [], flush: 0, full: 0 }, inPosition: true, hasInitiative: true, aggressorBehind: false, spr: 10, potBb: 10, preflopTop: 0.2, unopened: false, behind: 0 },
});
const decision = (chosenId: string, a: Analysis): Decision => ({
  street: 1, board: [], chosenId, chosenLabel: chosenId, potBb: 6, toCallBb: 2, playersInHand: 3, position: 'CO', raisesBefore: 1, analysis: a, state: newHand(3, 100, 0, mulberry32(1)), choice: 0,
});

describe('grade', () => {
  const a = analysis({ fold: [0, 0], call: [1.0, 0.05], raise: [1.2, 0.05], allin: [-3, 0.2] }, 'raise');
  it('the best option is "best" with zero loss', () => {
    expect(grade(decision('raise', a))).toMatchObject({ kind: 'best', loss: 0 });
  });
  it('a small difference is "close" (within 0.3bb or the simulation noise)', () => {
    expect(grade(decision('call', a)).kind).toBe('close');
  });
  it('a large difference is a "mistake" and reports the loss', () => {
    const g = grade(decision('allin', a));
    expect(g.kind).toBe('mistake');
    expect(g.loss).toBeCloseTo(4.2, 6);
  });
  it('a large simulation error widens what counts as "close"', () => {
    const noisy = analysis({ call: [0, 0.4], raise: [0.6, 0.4] }, 'raise');
    expect(grade(decision('call', noisy)).kind).toBe('close');
  });
});

describe('toHandDto', () => {
  it('sends only the hands that reached showdown, and the hero\'s result', () => {
    const r = mulberry32(1);
    const holes = ['AsAh', 'KdKc', '7c2d'].map((h) => parseCards(h) as [Card, Card]);
    // 3 人: ボタン 2（7c2d）が降り、SB（あなた）と BB でオールイン
    let s = newHand(3, 100, 2, r, holes);
    s = applyAction(s, { type: 'fold' }, r);
    s = applyAction(s, { type: 'raise', to: 10000 }, r);
    s = applyAction(s, { type: 'call' }, r);
    expect(s.done).toBe(true);
    const net = s.stacks[0] - 10000;
    const dto = toHandDto(s, [], 100, net / 100);
    expect(dto).toMatchObject({ players: 3, hero_position: 'SB', hero_cards: 'AsAh', cpu_cards: 'KdKc', showdown: true });
    expect(dto.result).toBe(net > 0 ? 'win' : net < 0 ? 'lose' : 'split');
  });
});
