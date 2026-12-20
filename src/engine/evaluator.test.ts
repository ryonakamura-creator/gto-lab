import { describe, expect, it } from 'vitest';
import { parseCards } from './cards';
import { Category, categoryOf, evaluate } from './evaluator';

const ev = (s: string) => evaluate(parseCards(s));

describe('evaluate', () => {
  it('classifies every 5-card hand with the textbook frequencies', () => {
    const counts = new Array(9).fill(0);
    const h = new Int32Array(5);
    for (h[0] = 0; h[0] < 52; h[0]++)
      for (h[1] = h[0] + 1; h[1] < 52; h[1]++)
        for (h[2] = h[1] + 1; h[2] < 52; h[2]++)
          for (h[3] = h[2] + 1; h[3] < 52; h[3]++)
            for (h[4] = h[3] + 1; h[4] < 52; h[4]++) counts[categoryOf(evaluate(h, 5))]++;
    expect(counts).toEqual([1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
  });

  it('orders hands correctly', () => {
    expect(ev('AsKsQsJsTs')).toBeGreaterThan(ev('KsQsJsTs9s'));
    expect(ev('5s4s3s2sAs')).toBeLessThan(ev('6s5s4s3s2s')); // steel wheel is the lowest SF
    expect(ev('AhAdAcAsKd')).toBeGreaterThan(ev('KhKdKcKsAd'));
    expect(ev('5d4c3h2sAc')).toBeLessThan(ev('6d5c4h3s2c'));
    expect(ev('AhAd8c8s2d')).toBeGreaterThan(ev('AhAd7c7sKd'));
    expect(ev('AhKdQc9s3d')).toBeGreaterThan(ev('AhKdQc9s2d'));
  });

  it('picks the best five of seven cards', () => {
    expect(categoryOf(ev('AhKh2h3h4h5d9c'))).toBe(Category.Flush);
    expect(categoryOf(ev('5h4h2h3hAh9d9c'))).toBe(Category.StraightFlush);
    expect(categoryOf(ev('KhKdKc7s7d7h2c'))).toBe(Category.FullHouse);
    expect(ev('KhKdKc7s7d7h2c')).toBe(ev('KhKdKc7s7dAh2c')); // trips+trips = same full house
    expect(ev('AhAd2c2s3d3hKc')).toBe(ev('AhAd3c3s2d5hKc')); // third pair is irrelevant
    expect(ev('9h8d7c6s5d4h2c')).toBe(ev('9h8d7c6s5dJh2c'));
  });

  it('detects splits', () => {
    const board = 'AsKdQhJcTd';
    expect(ev(`2c3c${board}`)).toBe(ev(`4h5h${board}`));
  });
});
