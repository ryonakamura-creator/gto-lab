import { describe, expect, it } from 'vitest';
import { CLASS_COMBOS, HAND_CLASSES } from '../engine/range';
import { solvePushFold } from './pushfold';
import { TableSolver, type NodeAnswer } from './table';

const cls = (label: string) => HAND_CLASSES.findIndex((h) => h.label === label);
/** レンジ全体で、その選択肢を選ぶ割合 */
const share = (a: NodeAnswer, move: string) => {
  const m = a.moves.indexOf(move as never);
  return a.freq.reduce((s, f, h) => s + f[m] * CLASS_COMBOS[h].length, 0) / 1326;
};

describe('6 人テーブルのプリフロップ', () => {
  it('SB と BB だけなら、2 人用の厳密な計算と同じ EV になる', () => {
    const s = new TableSolver({ stack: 10, ante: 0, small: false, first: 4 });
    s.iterate(300);
    const push = s.answers().find((a) => a.id === 'open:4')!, exact = solvePushFold({ stack: 10 });
    for (let h = 0; h < 169; h++) expect(push.ev[h][1]).toBeCloseTo(exact.evPush[h] - exact.evFold[h], 3);
  });

  it('オールインだけのとき、均衡になり、後ろの席ほど広く仕掛ける', () => {
    const s = new TableSolver({ stack: 10, ante: 1, small: false });
    s.iterate(40);
    expect(s.gap()).toBeLessThan(0.005);
    const nodes = new Map(s.answers().map((a) => [a.id, a]));
    const open = [0, 1, 2, 3, 4].map((i) => share(nodes.get(`open:${i}`)!, 'allin'));
    expect([...open].sort((a, b) => a - b)).toEqual(open);
    // AA はいつも参加し、必要な勝率より低い手札は、オールインを受けない
    expect(nodes.get('open:0')!.freq[cls('AA')][1]).toBeCloseTo(1);
    const bb = nodes.get('shove:0:5')!, need = 9 / 21.5;
    HAND_CLASSES.forEach((_, h) => { if (bb.equity![h] < need - 0.02) expect(bb.freq[h][1]).toBeLessThan(0.02); });
  });
});
