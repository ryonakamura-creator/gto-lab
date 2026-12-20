import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../engine/cards';
import { computeEquity } from './equity';
import { parseRange } from './range';

const hand = (s: string) => ({ kind: 'hand' as const, cards: parseCards(s) as [Card, Card] });

describe('computeEquity', () => {
  it('matches the known exact preflop equity of AsAh vs KsKh (82.64%)', () => {
    const r = computeEquity([hand('AsAh'), hand('KsKh')], []);
    expect(r.exact).toBe(true);
    expect(r.samples).toBe(1712304);
    expect(r.equity[0]).toBeCloseTo(0.8264, 3);
  });

  it('enumerates the river exactly', () => {
    const r = computeEquity([hand('AhAd'), hand('KcKd')], parseCards('Ks7h2c9d'));
    expect(r.samples).toBe(44);
    expect(r.equity[0]).toBeCloseTo(2 / 44, 10); // only the two remaining aces win
  });

  it('agrees between Monte Carlo and enumeration within 4 standard errors', () => {
    const exact = computeEquity([hand('AsKs'), hand('7d7c')], []);
    const mc = computeEquity([hand('AsKs'), hand('7d7c')], [], { exhaustiveLimit: 0, iterations: 100_000, seed: 42 });
    expect(Math.abs(mc.equity[0] - exact.equity[0])).toBeLessThan(4 * mc.stdError);
  });

  it('handles ranges with card removal', () => {
    const r = computeEquity([hand('AsAh'), { kind: 'range', range: parseRange('AA') }], [], { iterations: 20_000, seed: 1 });
    expect(r.tie[0]).toBeGreaterThan(0.9); // only AdAc is possible for villain
  });

  it('supports multiway pots', () => {
    const r = computeEquity([hand('AsAh'), hand('KsKh'), hand('QsQh')], [], { iterations: 50_000, seed: 3, exhaustiveLimit: 0 });
    expect(r.equity.reduce((a, b) => a + b)).toBeCloseTo(1, 6);
    expect(r.equity[0]).toBeGreaterThan(r.equity[1]);
  });
});
