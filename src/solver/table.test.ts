import { describe, expect, it } from 'vitest';
import { CLASS_COMBOS, HAND_CLASSES } from '../engine/range';
import { solvePushFold } from './pushfold';
import { mulberry32 } from '../engine/rng';
import { TableSolver, type NodeAnswer } from './table';
import { tripleShare, tripleTable } from './triple';

const cls = (label: string) => HAND_CLASSES.findIndex((h) => h.label === label);
/** レンジ全体で、その選択肢を選ぶ割合 */
const share = (a: NodeAnswer, move: string) => {
  const m = a.moves.indexOf(move as never);
  return a.freq.reduce((s, f, h) => s + f[m] * CLASS_COMBOS[h].length, 0) / 1326;
};

// 計算が重いので、混んでいる環境でも待てるようにする
describe('8 人テーブルのプリフロップ', { timeout: 60_000 }, () => {
  it('SB と BB だけなら、2 人用の厳密な計算と同じ EV になる', () => {
    const s = new TableSolver({ stack: 10, ante: 0, small: false, first: 6 });
    s.iterate(300);
    const push = s.answers().find((a) => a.id === 'open:6')!, exact = solvePushFold({ stack: 10 });
    for (let h = 0; h < 169; h++) expect(push.ev[h][1]).toBeCloseTo(exact.evPush[h] - exact.evFold[h], 3);
  });

  it('オールインだけのとき、均衡になり、後ろの席ほど広く仕掛ける', () => {
    const s = new TableSolver({ stack: 10, ante: 1, small: false });
    s.iterate(40);
    expect(s.gap()).toBeLessThan(0.005);
    const nodes = new Map(s.answers().map((a) => [a.id, a]));
    const open = [0, 1, 2, 3, 4, 5, 6].map((i) => share(nodes.get(`open:${i}`)!, 'allin'));
    expect([...open].sort((a, b) => a - b)).toEqual(open);
    // AA はいつも参加し、必要な勝率より低い手札は、オールインを受けない
    expect(nodes.get('open:0')!.freq[cls('AA')][1]).toBeCloseTo(1);
    const bb = nodes.get('shove:0:7')!, need = 9 / 21.5;
    HAND_CLASSES.forEach((_, h) => { if (bb.equity![h] < need - 0.02) expect(bb.freq[h][1]).toBeLessThan(0.02); });
  });

  it('3 人の取り分は、合計が 1 で、知られている勝率と合う', () => {
    // AA・KK・QQ の 3 人勝負は、およそ 66%・18%・15%（はっきりした強さの順）
    const s = tripleShare(cls('AA'), cls('KK'), cls('QQ'), 20000, mulberry32(1))!;
    expect(s[0] + s[1] + s[2]).toBeCloseTo(1);
    expect(s[0]).toBeGreaterThan(0.63); expect(s[0]).toBeLessThan(0.7);
    expect(s[1]).toBeGreaterThan(s[2]);
    // 同じ手どうしは、取り分も同じ
    const same = tripleShare(cls('AKo'), cls('AKo'), cls('AKo'), 20000, mulberry32(2))!;
    same.forEach((x) => expect(x).toBeCloseTo(1 / 3, 1));
    // AA は 4 枚しかないので、3 人が持つことはない
    expect(tripleShare(cls('AA'), cls('AA'), cls('AA'), 1, mulberry32(3))).toBeNull();
  });

  it('使わないオールインは割合が 0% で、EV だけが出る。めったにしないコールの先でも、後ろの人は雑に動かない', () => {
    const s = new TableSolver({ stack: 60, ante: 1, small: true, first: 5, triple: tripleTable(1) });
    s.iterate(30);
    const nodes = new Map(s.answers().map((a) => [a.id, a])), open = nodes.get('open:5')!;
    expect(open.moves).toEqual(['fold', 'raise', 'allin']);
    expect(open.freq.every((f) => f[2] === 0)).toBe(true);
    expect(open.ev[cls('72o')][2]).toBeLessThan(-1);
    expect(open.ev[cls('AA')][1]).toBeGreaterThan(open.ev[cls('AA')][2]);
    // SB がコールした後の BB: 弱い手札でレイズし続けない
    const bb = nodes.get('raise:5:6:7')!;
    expect(bb.freq[cls('72o')][2]).toBeLessThan(0.05);
    expect(share(bb, 'raise')).toBeLessThan(0.3);
  });

  it('3 人目のコールを入れても均衡になり、相手が 2 人だと勝率が下がって、受ける手札が狭くなる', () => {
    const s = new TableSolver({ stack: 10, ante: 1, small: false, first: 5, triple: tripleTable(1) });
    s.iterate(40);
    expect(s.gap()).toBeLessThan(0.02);
    const nodes = new Map(s.answers().map((a) => [a.id, a]));
    const one = nodes.get('shove:5:7')!, two = nodes.get('shove:5:6:7')!;
    expect(two.equity![cls('AA')]).toBeLessThan(one.equity![cls('AA')]);
    expect(share(two, 'call')).toBeLessThan(share(one, 'call'));
    expect(two.freq[cls('AA')][1]).toBeCloseTo(1);
  });
});
