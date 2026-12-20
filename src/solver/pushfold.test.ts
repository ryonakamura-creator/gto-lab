import { describe, expect, it } from 'vitest';
import { classByLabel } from '../engine/range';
import { WEIGHTS, exploitabilityMbb, solvePushFold } from './pushfold';

const c = (l: string) => classByLabel(l)!;

describe('push/fold Nash solver', () => {
  it('counts card-removal-consistent combo pairs (AA vs AA = 6, AKs vs AKs = 12)', () => {
    expect(WEIGHTS[c('AA') * 169 + c('AA')]).toBe(1 * 6); // remaining two aces: one combo per SB combo
    expect(WEIGHTS[c('AKs') * 169 + c('AKs')]).toBe(4 * 3);
    expect(WEIGHTS.reduce((a, b) => a + b, 0)).toBe(1326 * 1225);
  });

  const sol = solvePushFold({ stack: 10, iterations: 600 });

  it('converges to a near-equilibrium', () => {
    expect(sol.exploitabilityMbb).toBeLessThan(0.05);
    expect(sol.trace[sol.trace.length - 1][1]).toBeLessThan(sol.trace[0][1]);
  });

  it('matches the well-known 10bb equilibrium (Sklansky-Chubukov era charts)', () => {
    // SB shoves very wide at 10bb and always shoves premium/medium hands.
    for (const h of ['AA', '22', 'A2o', 'K2s', 'Q9o', 'J8s', '76s']) expect(sol.push[c(h)]).toBe(1);
    expect(sol.push[c('72o')]).toBe(0);
    // BB calls tighter than SB shoves.
    for (const h of ['AA', '22', 'A2o', 'KTo']) expect(sol.call[c(h)]).toBe(1);
    for (const h of ['72o', 'J4o', '65s']) expect(sol.call[c(h)]).toBe(0);
    const share = (s: Float64Array) => Array.from(s).reduce((acc, p, k) => acc + p * [6, 4, 12][k % 14 === 0 ? 0 : (k % 13) > Math.floor(k / 13) ? 1 : 2], 0) / 1326;
    expect(share(sol.push)).toBeGreaterThan(0.55);
    expect(share(sol.push)).toBeLessThan(0.65);
    expect(share(sol.call)).toBeLessThan(share(sol.push));
  });

  it('does far better than always folding (−0.5bb)', () => {
    expect(sol.gameValue).toBeGreaterThan(-0.2);
    expect(sol.gameValue).toBeLessThan(0.5);
  });

  it('shoves tighter as stacks deepen', () => {
    const deep = solvePushFold({ stack: 20, iterations: 300 });
    expect(deep.push.reduce((a, b) => a + b)).toBeLessThan(sol.push.reduce((a, b) => a + b));
  });

  it('reports high exploitability for a naive strategy', () => {
    const all = new Float64Array(169).fill(1);
    expect(exploitabilityMbb(all, all, 10)).toBeGreaterThan(100);
  });
});
