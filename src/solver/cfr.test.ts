import { describe, expect, it } from 'vitest';
import { CfrPlusSolver, expectedValue, exploitability } from './cfr';
import { kuhnTree } from './kuhn';

describe('CFR+ on Kuhn poker', () => {
  const tree = kuhnTree();
  const solver = new CfrPlusSolver(tree);
  const trace: number[] = [];
  solver.run(3000, (_, e) => trace.push(e), 100);
  const sigma = solver.averageStrategy();

  it('finds 12 information sets', () => expect(solver.infosets.size).toBe(12));

  it('converges to a near-zero exploitability', () => {
    expect(trace[trace.length - 1]).toBeLessThan(3e-3); // chips per hand, ante = 1
    expect(trace[trace.length - 1]).toBeLessThan(trace[0]);
  });

  it('reaches the analytic game value of -1/18', () => {
    expect(expectedValue(tree, sigma)).toBeCloseTo(-1 / 18, 3);
  });

  it('matches the known equilibrium family', () => {
    const bet = (k: string) => sigma.get(k)![1];
    const alpha = bet('J:'); // P1 bluffs J with alpha ∈ [0, 1/3]
    expect(alpha).toBeLessThanOrEqual(1 / 3 + 0.01);
    expect(bet('K:')).toBeCloseTo(3 * alpha, 1); // and value-bets K with 3·alpha
    expect(bet('Q:')).toBeLessThan(0.01); // never bets Q
    expect(bet('K:b')).toBeCloseTo(1, 2); // P2 always calls with K
    expect(bet('J:b')).toBeLessThan(0.01); // never calls with J
    expect(bet('Q:p')).toBeLessThan(0.01); // P2 checks back Q
    expect(bet('J:p')).toBeCloseTo(1 / 3, 1); // and bluffs J 1/3
  });

  it('measures a non-zero exploitability for a bad strategy', () => {
    const always = new Map([...sigma.keys()].map((k) => [k, Float64Array.from([0, 1])]));
    expect(exploitability(tree, always)).toBeGreaterThan(0.1);
  });
});
