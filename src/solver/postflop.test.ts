import { describe, expect, it } from 'vitest';
import { COMBO_CARDS, comboIndex, parseCards, type Card } from '../engine/cards';
import { computeEquity } from '../engine/equity';
import { evaluate } from '../engine/evaluator';
import { parseRange } from '../engine/range';
import { CfrPlusSolver, expectedValue, type GameNode } from './cfr';
import { PostflopSolver, type PostflopConfig, type SpotView } from './postflop';

const config = (board: string, oop: string, ip: string, extra: Partial<PostflopConfig> = {}): PostflopConfig => ({
  board: parseCards(board), ranges: [parseRange(oop), parseRange(ip)], pot: 10, stack: 10, betSizes: [1], raiseSize: 0.6, maxRaises: 1, ...extra,
});
type ActionView = SpotView & { type: 'action' };
const spot = (s: PostflopSolver, path: number[]) => s.view(path) as ActionView;
const combo = (text: string) => { const [a, b] = parseCards(text); return comboIndex(a, b); };
const hand = (v: ActionView, text: string) => v.hands.find((h) => h.combo === combo(text))!;

describe('答えが計算で分かる場面（最強の手かブラフか）', () => {
  // 後の人は「必ず勝つ KT」4 通りと「必ず負ける 43」12 通り、先の人は「その間の AQ」だけ。
  const s = new PostflopSolver(config('QsJd9h5d2c', 'AhQh, AcQc, AdQd', 'KTs, 43o'));
  s.solve(2000, 0.0002);

  it('ポットと同じベットへのコールは 1/2（ブラフの損得がなくなる割合）', () => {
    const v = spot(s, [0, 1]);
    expect(v.actions.map((a) => a.kind)).toEqual(['fold', 'call']);
    expect(v.share[1]).toBeCloseTo(1 / 2, 1);
  });

  it('強い手は全部ベットし、ブラフは強い手の半分だけ混ぜる', () => {
    const v = spot(s, [0]);
    expect(hand(v, 'KhTh').freq[1]).toBeGreaterThan(0.99);
    const bluffs = v.hands.filter((h) => COMBO_CARDS[h.combo][0] < 12).reduce((sum, h) => sum + h.freq[1], 0);
    expect(bluffs).toBeCloseTo(2, 1); // 強い手 4 通り × 10 / (10 + 10)
  });

  it('取り分の平均も、計算どおりになる', () => {
    expect(s.value(1)).toBeCloseTo((10 * (4 + 2)) / 16, 1);
    expect(s.value(0) + s.value(1)).toBeCloseTo(10, 6);
  });
});

/** 同じ場面を、手札の組を 1 つずつたどる普通のゲーム木にする（計算の方法がまったく違うので、答え合わせになる）。 */
function plainTree(s: PostflopSolver): GameNode {
  const { config: c } = s, pairs: { prob: number; node: GameNode }[] = [];
  let mass = 0;
  for (const a of s.hands[0]) for (const b of s.hands[1]) {
    const cards = [...COMBO_CARDS[a], ...COMBO_CARDS[b]];
    if (new Set(cards).size < 4) continue;
    const w = c.ranges[0][a] * c.ranges[1][b];
    mass += w;
    const build = (path: number[], board: Card[]): GameNode => {
      const v = s.view(path), spent = v.stacks.map((x) => c.stack - x);
      const half = c.pot / 2; // 最初のポットを半分ずつ出したことにすると、ゼロサムになる
      if (v.type === 'end') {
        const [x, y] = [COMBO_CARDS[a], COMBO_CARDS[b]].map((h) => evaluate([...h, ...v.board]));
        const winner = v.winner ?? (x === y ? null : x > y ? 0 : 1);
        return { type: 'terminal', utility: winner === null ? 0 : winner === 0 ? half + spent[1] : -half - spent[0] };
      }
      if (v.type === 'chance') {
        const live = v.cards.filter((x) => !cards.includes(x));
        return { type: 'chance', outcomes: live.map((x) => ({ prob: 1 / live.length, node: build([...path, x], [...board, x]) })) };
      }
      return { type: 'decision', player: v.player, infoset: `${v.player === 0 ? a : b}:${path.join()}`, actions: v.actions.map((x) => x.kind), children: v.actions.map((_, i) => build([...path, i], board)) };
    };
    pairs.push({ prob: w, node: build([], c.board) });
  }
  for (const p of pairs) p.prob /= mass;
  return { type: 'chance', outcomes: pairs };
}

describe('別の方法で解いた答えと一致する', () => {
  it.each([
    ['リバー（重み、カードの重なり、引き分けあり）', 'Ks8d3c7hQs', 'KQs:0.5, 88, A8s, JTs', 'KhQh, AKs, 77, JTs, AsQd', { stack: 25, betSizes: [0.5, 1], maxRaises: 2 }, 800],
    ['ターン', '9s8d3c7h', 'JdTd, Ac9c, 6h5h', '9h9d, AsKs', { stack: 8 }, 150],
  ] as const)('%s', (_, board, oop, ip, extra, iterations) => {
    const s = new PostflopSolver(config(board, oop, ip, { ...extra, betSizes: 'betSizes' in extra ? [...extra.betSizes] : [1] }));
    s.solve(1500, 0.0005);
    const tree = plainTree(s);
    const plain = new CfrPlusSolver(tree);
    plain.run(iterations);
    expect(s.value(0)).toBeCloseTo(expectedValue(tree, plain.averageStrategy()) + s.config.pot / 2, 1);
  });
});

describe('ふつうの広さのレンジ', () => {
  const OOP = '22+, A2s+, K9s+, QTs+, JTs, T9s, 98s, ATo+, KJo+', IP = '22+, A2s+, K7s+, Q9s+, J9s+, T8s+, 97s+, A8o+, KTo+, QJo';

  it('チップが残っていなければ、価値は勝率 × ポット（全部の組み合わせを数えた勝率と一致）', () => {
    const s = new PostflopSolver(config('Ks8d3c7h', OOP, IP, { stack: 0 }));
    const eq = computeEquity([{ kind: 'range', range: parseRange(OOP) }, { kind: 'range', range: parseRange(IP) }], parseCards('Ks8d3c7h'), { exhaustiveLimit: 1e9, iterations: 400_000, seed: 3 });
    expect(s.value(0) / 10).toBeCloseTo(eq.equity[0], 2);
  });

  it('リバーは、最善の対策をされてもポットの 0.3% しか損しない答えになる', () => {
    const s = new PostflopSolver(config('Ks8d3c7hQs', OOP, IP, { stack: 45, betSizes: [0.33, 0.75], maxRaises: 2 }));
    const first = (s.step(), s.exploitability());
    expect(s.solve(400, 0.003)).toBeLessThanOrEqual(0.003);
    expect(s.exploitability()).toBeGreaterThan(-1e-6);
    expect(s.exploitability()).toBeLessThan(first / 10);
  });

  it('選んだ手の EV は、よく選ぶ手どうしでほぼ同じになり、フォールドは 0', () => {
    const s = new PostflopSolver(config('Ks8d3c7hQs', OOP, IP, { stack: 45, betSizes: [0.75] }));
    s.solve(2000, 0.0002);
    const v = spot(s, [1]);
    expect(v.actions[0].kind).toBe('fold');
    for (const h of v.hands) {
      expect(h.ev[0]).toBeCloseTo(0, 6);
      expect(h.freq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      // 半分以上の割合で選ぶ手は、最善の手と 0.2bb も違わない
      if (h.weight > 0) h.freq.forEach((f, a) => { if (f > 0.5) expect(Math.max(...h.ev) - h.ev[a]).toBeLessThan(0.2); });
    }
  });
});

describe('木の作り', () => {
  it('残りの 2/3 以上を賭ける大きさはオールインにまとめ、コール額はチップを超えない', () => {
    const v = spot(new PostflopSolver(config('Ks8d3c7hQs', 'AA', 'KK, QQ', { stack: 10, betSizes: [0.33, 0.7, 1.5] })), []);
    expect(v.actions.map((a) => [a.kind, a.allIn])).toEqual([['check', false], ['bet', false], ['bet', true]]);
    expect(v.actions[2].to).toBe(10);
  });

  it('ターンでオールインとコールになると、カードを配った後はショーダウンになる', () => {
    const s = new PostflopSolver(config('Ks8d3c7h', 'AA', 'KK, QQ', { stack: 10, betSizes: [1] }));
    const turn = s.view([1, 1]);
    expect(turn.type).toBe('chance');
    expect(s.view([1, 1, parseCards('2c')[0]])).toMatchObject({ type: 'end', winner: null, pot: 30, stacks: [0, 0] });
  });

  it('おかしな入力は、理由つきで断る', () => {
    expect(() => new PostflopSolver(config('Ks8d3c', 'AA', 'KK'))).toThrow('4 枚か 5 枚');
    expect(() => new PostflopSolver({ ...config('Ks8d3c7h', 'AA', 'KK'), board: [0, 0, 1, 2] })).toThrow('同じカード');
    expect(() => new PostflopSolver(config('Ks8d3c7h', 'AhAd', 'AhAc'))).toThrow('組み合わせがありません');
  });
});
