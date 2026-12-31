import { describe, expect, it } from 'vitest';
import { COMBO_CARDS } from '../../engine/cards';
import { mulberry32 } from '../../engine/rng';
import { classByLabel, parseRange, rangeCombos } from '../../engine/range';
import { PostflopSolver } from '../../solver/postflop';
import { PRESETS, actionLabel, classCells, configFor, deal, gradeChoice, pickWeighted } from './model';

const h = (ev: number[]) => ({ combo: 0, weight: 1, freq: ev.map(() => 1 / ev.length), ev });

describe('採点', () => {
  it('ポットの 2% までは正解、6% までは小さなミス、それより大きければミス', () => {
    const v = h([0, 1, 0.81, 0.5, -3]);
    expect([1, 2, 3, 4].map((c) => gradeChoice(v, c, 10).kind)).toEqual(['good', 'good', 'ok', 'bad']);
    expect(gradeChoice(v, 4, 10)).toMatchObject({ loss: 4, share: 0.4, bestId: 1 });
  });
});

describe('配る', () => {
  it('カードは重ならず、2 人の手札はレンジに入っている', () => {
    const random = mulberry32(1);
    for (const p of PRESETS) for (const n of [4, 5] as const) for (let i = 0; i < 20; i++) {
      const d = deal(p, n, random);
      const cards = [...d.board, ...d.combos.flatMap((c) => [...COMBO_CARDS[c]])];
      expect(new Set(cards).size).toBe(n + 4);
      expect(parseRange(p.oop)[d.combos[0]] * parseRange(p.ip)[d.combos[1]]).toBeGreaterThan(0);
    }
  });
  it('重みに比例して選び、重み 0 は選ばない', () => {
    const random = mulberry32(2), n = [0, 0, 0];
    for (let i = 0; i < 4000; i++) n[pickWeighted([1, 0, 3], random)]++;
    expect(n[1]).toBe(0);
    expect(n[2] / 4000).toBeCloseTo(0.75, 1);
  });
  it('例のレンジは、どれも現実的な広さ', () => {
    for (const p of PRESETS) for (const r of [p.oop, p.ip]) { expect(rangeCombos(parseRange(r))).toBeGreaterThan(90); expect(rangeCombos(parseRange(r))).toBeLessThan(650); }
  });
});

describe('表', () => {
  const s = new PostflopSolver(configFor([0, 5, 22, 31, 44], parseRange('AA, KQs, 76s:0.5'), parseRange('QQ, JJ, ATs'), 10, 30, [0.66]));
  s.solve(50, 0);
  const v = s.view([]);
  if (v.type !== 'action') throw new Error('先に行動する人の番のはず');
  const cells = classCells(v);

  it('マスごとの割合の合計は 1。レンジにない手札は空にし、半分しか持たない手札は低くする', () => {
    expect(cells[classByLabel('AA')!]!.freq.reduce((a, b) => a + b)).toBeCloseTo(1, 6);
    expect(cells[classByLabel('AA')!]!.presence).toBeCloseTo(1, 6);
    expect(cells[classByLabel('76s')!]!.presence).toBeCloseTo(0.5, 6);
    expect(cells[classByLabel('22')!]).toBeNull();
  });
  it('選択肢の名前', () => expect(v.actions.map(actionLabel)).toEqual(['チェック', 'ベット 6.6bb']));
});
