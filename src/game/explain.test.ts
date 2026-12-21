import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../engine/cards';
import { mulberry32 } from '../engine/rng';
import { insightOf, type Analysis, type Insight, type OptionEv } from './ev';
import { drawOdds, explain, toPlainText } from './explain';
import { newHand, type HandState } from './holdem';

const H = (...hs: string[]) => hs.map((h) => parseCards(h) as [Card, Card]);
const baseInsight: Insight = { street: 1, opponents: 1, outs: 0, inPosition: true, hasInitiative: false, aggressorBehind: false, spr: 10, potBb: 10, preflopTop: 0.3, unopened: false, behind: 0 };
const analysis = (options: OptionEv[], bestId: string, insight: Partial<Insight>, extra: Partial<Analysis> = {}): Analysis => ({
  options, bestId, equity: 0.5, potOdds: 0, ranges: [], rollouts: 1000, insight: { ...baseInsight, ...insight }, ...extra,
});
const text = (a: Analysis) => {
  const e = explain(a);
  return [toPlainText(e.summary), ...e.points.map(toPlainText)].join('\n');
};

describe('explain', () => {
  it('fold: compares equity with pot odds', () => {
    const a = analysis(
      [{ id: 'fold', label: 'フォールド', ev: 0, stdErr: 0 }, { id: 'call', label: 'コール 6bb', ev: -1.4, stdErr: 0.2 }],
      'fold', { category: 1, aheadNow: 0.2 }, { equity: 0.18, potOdds: 0.3 },
    );
    const t = text(a);
    expect(t).toContain('最善は「フォールド」');
    expect(t).toContain('ポットオッズ）は 30%');
    expect(t).toContain('勝率は 18%');
  });

  it('call with a draw below pot odds: explains implied odds and why not to raise', () => {
    const a = analysis(
      [
        { id: 'fold', label: 'フォールド', ev: 0, stdErr: 0 },
        { id: 'call', label: 'コール 3bb', ev: 0.8, stdErr: 0.2 },
        { id: 'raise3x', label: 'レイズ 3倍', ev: -0.5, stdErr: 0.3, foldNow: 0.25, evIfContinued: -2.1 },
      ],
      'call', { category: 0, aheadNow: 0.25, outs: 9 }, { equity: 0.3, potOdds: 0.33 },
    );
    const e = explain(a);
    const t = text(a);
    expect(t).toContain('フラッシュドロー');
    expect(t).toContain('アウツ');
    expect(t).toContain('インプライドオッズ');
    expect(t).toContain('降りるのは 25% だけ');
    // 用語は用語集へのリンクとして返す
    expect(e.points.flat().some((p) => typeof p !== 'string' && p.term === 'implied-odds')).toBe(true);
  });

  it('check vs the preflop raiser behind: explains why not to donk bet', () => {
    const a = analysis(
      [{ id: 'check', label: 'チェック', ev: 1.0, stdErr: 0.1 }, { id: 'b33', label: 'ベット 33%', ev: 0.6, stdErr: 0.1, foldNow: 0.3, evIfContinued: 0.2 }],
      'check', { category: 2, aheadNow: 0.8, aggressorBehind: true, inPosition: false },
    );
    const t = text(a);
    expect(t).toContain('ドンクベット');
    expect(t).toContain('チェックレイズ');
  });

  it('value bet vs bluff vs semi-bluff depends on how often we are ahead and on outs', () => {
    const bet = (foldNow: number): OptionEv[] => [
      { id: 'check', label: 'チェック', ev: 0.5, stdErr: 0.1 },
      { id: 'b33', label: 'ベット 33%', ev: 1.5, stdErr: 0.1, foldNow, evIfContinued: 1 },
      { id: 'b66', label: 'ベット 66%', ev: 1.2, stdErr: 0.1, foldNow: foldNow + 0.1, evIfContinued: 0.5 },
    ];
    expect(text(analysis(bet(0.2), 'b33', { aheadNow: 0.8, category: 1 }))).toContain('バリューベット');
    expect(text(analysis(bet(0.5), 'b33', { aheadNow: 0.2, category: 0, outs: 9 }))).toContain('セミブラフ');
    expect(text(analysis(bet(0.5), 'b33', { aheadNow: 0.2, category: 0 }))).toContain('ブラフです');
    // 大きいサイズとの比較も説明する
    expect(text(analysis(bet(0.2), 'b33', { aheadNow: 0.8, category: 1 }))).toContain('降りる割合は 20% → 30%');
  });

  it('says when two options are practically the same', () => {
    const a = analysis([{ id: 'check', label: 'チェック', ev: 0.5, stdErr: 0.1 }, { id: 'b33', label: 'ベット 33%', ev: 0.45, stdErr: 0.1, foldNow: 0.3, evIfContinued: 0 }], 'check', { aheadNow: 0.5, category: 1 });
    expect(text(a)).toContain('ほぼ同じ');
  });
});

describe('insightOf', () => {
  it('counts flush-draw outs and how often we are ahead', () => {
    // あなた（席 0）: A♠K♠、ボード Q♠7♠2♥ → ナッツフラッシュドロー（9 枚）
    const s0 = newHand(2, 100, 1, mulberry32(1), H('AsKs', '9c8c'));
    const s: HandState = { ...s0, street: 1, board: parseCards('Qs7s2h') };
    const uniform = new Float64Array(1326).fill(1);
    const ins = insightOf(s, 0, new Map([[1, uniform]]));
    expect(ins.outs).toBe(9);
    expect(ins.category).toBe(0);
    expect(ins.aheadNow!).toBeGreaterThan(0.3); // A ハイでも、ランダムな手にはそこそこ勝っている
    expect(ins.aheadNow!).toBeLessThan(0.7);
    expect(drawOdds(9, 1)).toBeCloseTo(0.35, 2);
  });
});

describe('explain: wording edge cases', () => {
  it('a medium-strength bet is not called a bluff', () => {
    const a = analysis(
      [{ id: 'check', label: 'チェック', ev: 0.5, stdErr: 0.1 }, { id: 'b66', label: 'ベット 66%', ev: 1.0, stdErr: 0.1, foldNow: 0.3, evIfContinued: 0.4 }],
      'b66', { aheadNow: 0.45, category: 1 },
    );
    expect(text(a)).not.toContain('ブラフです');
    expect(text(a)).toContain('中くらいの手');
  });

  it('fold with enough raw equity explains reverse implied odds without saying "only"', () => {
    const a = analysis(
      [{ id: 'fold', label: 'フォールド', ev: 0, stdErr: 0 }, { id: 'call', label: 'コール', ev: -2, stdErr: 0.3 }],
      'fold', { aheadNow: 0.3, category: 1 }, { equity: 0.33, potOdds: 0.28 },
    );
    expect(text(a)).not.toContain('しかありません');
    expect(text(a)).toContain('リバースインプライドオッズ');
  });

  it('an open limp being best is explained honestly as a property of these CPUs', () => {
    const a = analysis(
      [{ id: 'fold', label: 'フォールド', ev: 0, stdErr: 0 }, { id: 'call', label: 'コール 1bb', ev: 1.2, stdErr: 0.1 }, { id: 'open25', label: 'レイズ（2.5bb）', ev: 1.0, stdErr: 0.1, foldNow: 0.3, evIfContinued: 0.5 }],
      'call', { street: 0, unopened: true, behind: 3, preflopTop: 0.05 }, { equity: 0.3, potOdds: 0.4 },
    );
    const t = text(a);
    expect(t).toContain('一番乗りはリンプではなくレイズで入るのが基本');
    expect(t).toContain('強い手なので');
  });
});

describe('explain: bluff break-even', () => {
  it('shows the fold rate a bluff needs and compares it with the simulation', () => {
    const opts = (foldNow: number): OptionEv[] => [
      { id: 'check', label: 'チェック', ev: 0.2, stdErr: 0.1 },
      { id: 'b33', label: 'ベット 33%', ev: 0.9, stdErr: 0.1, foldNow, evIfContinued: -0.5, putInBb: 3.3 },
    ];
    // ポット 10bb に 3.3bb → 必要な降りる割合 = 3.3 / 13.3 ≒ 25%
    expect(text(analysis(opts(0.4), 'b33', { aheadNow: 0.1, category: 0 }))).toContain('25% 以上降りる必要');
    expect(text(analysis(opts(0.4), 'b33', { aheadNow: 0.1, category: 0 }))).toContain('それだけで得');
    expect(text(analysis(opts(0.15), 'b33', { aheadNow: 0.1, category: 0 }))).toContain('この先のストリートで相手が降りる分');
  });
});

describe('explain: preflop hand strength wording', () => {
  const pre = (preflopTop: number) => text(analysis(
    [{ id: 'fold', label: 'フォールド', ev: 0, stdErr: 0 }, { id: 'call', label: 'コール 1bb', ev: -0.4, stdErr: 0.1 }],
    'fold', { street: 0, unopened: true, behind: 3, preflopTop }, { equity: 0.24, potOdds: 0.4 },
  ));
  it('strong hands are described as top X%', () => expect(pre(0.12)).toContain('上位 12% に入る強さ'));
  it('weak hands are described as bottom X%', () => {
    expect(pre(0.71)).toContain('下位 29% に入る弱い手');
    expect(pre(0.71)).not.toContain('上位 71%');
  });
});
