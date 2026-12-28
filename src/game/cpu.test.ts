import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../engine/cards';
import { mulberry32 } from '../engine/rng';
import { TUNE, policy, setCpuStyle } from './cpu';
import { applyAction, newHand, options, pot, type HandState } from './holdem';

const H = (...hs: string[]) => hs.map((h) => parseCards(h) as [Card, Card]);
const rng = mulberry32(1);
const share = (s: HandState, type: string) => {
  const o = options(s);
  return policy(s, o).reduce((a, x, i) => a + (o[i].action.type === type ? x : 0), 0);
};

describe('CPU policy', () => {
  it('returns a probability distribution over the options', () => {
    for (const n of [2, 4, 6]) {
      const s = newHand(n, 100, 0, mulberry32(n));
      expect(policy(s, options(s)).reduce((a, b) => a + b)).toBeCloseTo(1, 9);
    }
  });

  it('heads-up: raises premium hands far more often than trash', () => {
    expect(share(newHand(2, 100, 0, rng, H('AsAh', '9c8c')), 'raise')).toBeGreaterThan(0.8); // 15% は罠のリンプ
    expect(share(newHand(2, 100, 0, rng, H('7c2d', '9c8c')), 'raise')).toBeLessThan(0.25);
  });

  it('6-max: plays tight from early position', () => {
    // 6 人、ボタン = 席 3 → UTG は席 0
    const holes = (h: string) => H(h, '2c3c', '4c5c', '6c7c', '8c9c', 'TcJc');
    expect(share(newHand(6, 100, 3, rng, holes('7d2h')), 'fold')).toBeGreaterThan(0.95);
    expect(share(newHand(6, 100, 3, rng, holes('AsAh')), 'raise')).toBeGreaterThan(0.9);
  });

  it('does not over-fold to small flop bets', () => {
    // ランダムなフロップで、ポットの 1/3 のベットに対して降りる割合が 45% 未満
    const r = mulberry32(9);
    let folds = 0, total = 0;
    for (let i = 0; i < 400; i++) {
      let s = newHand(2, 100, 0, r);
      s = applyAction(s, { type: 'raise', to: 250 }, r);
      s = applyAction(s, { type: 'call' }, r); // フロップへ。BB が先に行動
      s = applyAction(s, { type: 'check' }, r);
      s = applyAction(s, { type: 'raise', to: Math.round(pot(s) / 3) }, r);
      folds += share(s, 'fold'); total++;
    }
    expect(folds / total).toBeLessThan(0.45);
    expect(folds / total).toBeGreaterThan(0.15); // 降りなさすぎ（何でもコール）でもない
  });
});

describe('CPU styles', () => {
  it('loose defends the BB against an open more often, and standard restores the defaults', () => {
    const before = structuredClone(TUNE);
    // 5 人: BTN（席 0）がオープンし、SB が降りて BB（席 2）の番。BB は Q4o
    let s = newHand(5, 100, 0, rng, H('Ah2c', 'Kd3s', 'Qh4d', 'Jc8d', '9s7h'));
    s = applyAction(s, { type: 'fold' }, rng); // UTG
    s = applyAction(s, { type: 'fold' }, rng); // CO
    s = applyAction(s, options(s).find((o) => o.id === 'open25')!.action, rng); // BTN
    s = applyAction(s, { type: 'fold' }, rng); // SB
    expect(s.toAct).toBe(2);
    const standard = 1 - share(s, 'fold');
    setCpuStyle('loose');
    const loose = 1 - share(s, 'fold');
    setCpuStyle('standard');
    expect(loose).toBeGreaterThan(standard + 0.2);
    expect(TUNE).toEqual(before);
  });
});

describe('CPU plays like a regular (initiative)', () => {
  // ヘッズアップ: CPU（席 0, ボタン）がオープン、席 1（BB）がコールしてフロップへ。BB は 2 ペア。
  const flop = () => {
    let s = newHand(2, 100, 0, mulberry32(4), H('9c8c', 'Qh7d'));
    s = applyAction(s, options(s).find((o) => o.id === 'open25')!.action, rng);
    s = applyAction(s, { type: 'call' }, rng);
    return { ...s, board: parseCards('Qd7s2c') } as HandState;
  };

  it('rarely donk bets into the preflop raiser, even with a strong hand', () => {
    const s = flop();
    expect(s.toAct).toBe(1);
    expect(share(s, 'raise')).toBeLessThan(0.12);
  });

  it('check-raises a strong hand after checking', () => {
    let s = flop();
    s = applyAction(s, { type: 'check' }, rng);
    s = applyAction(s, options(s).find((o) => o.id === 'b33')!.action, rng); // ボタンの C ベット
    expect(s.toAct).toBe(1);
    expect(share(s, 'raise')).toBeGreaterThan(0.25);
  });
});

describe('CPU vs all-in', () => {
  it('4bet した CPU は、オールインに対して AA・KK で降りず、弱い手では降りる', () => {
    for (const style of ['loose', 'standard'] as const) {
      setCpuStyle(style);
      const foldWith = (h: string) => {
        let s = newHand(2, 100, 0, mulberry32(4), H(h, '8c2d'));
        s = applyAction(s, options(s).find((o) => o.id === 'open25')!.action, rng);
        for (const id of ['raise3x', 'raise3x', 'allin']) s = applyAction(s, options(s).find((o) => o.id === id)!.action, rng);
        expect(s.toAct).toBe(0);
        return share(s, 'fold');
      };
      expect(foldWith('AsAh')).toBeLessThan(0.1);
      expect(foldWith('KsKh')).toBeLessThan(0.1);
      expect(foldWith('9s4h')).toBeGreaterThan(0.95);
    }
    setCpuStyle('standard');
  });

  it('ポットの何十倍のオールインでも、ストレートは降りず、弱い手は降りる', () => {
    for (const style of ['loose', 'standard'] as const) {
      setCpuStyle(style);
      const foldWith = (h: string) => {
        let s = newHand(2, 200, 0, mulberry32(4), H('KcTh', h));
        for (const id of ['open25', 'call']) s = applyAction(s, options(s).find((o) => o.id === id)!.action, rng);
        s = applyAction({ ...s, board: parseCards('8h6d9c') }, { type: 'check' }, rng);
        s = applyAction(s, options(s).find((o) => o.id === 'allin')!.action, rng);
        expect(s.toAct).toBe(1);
        return share({ ...s, board: parseCards('8h6d9c') }, 'fold');
      };
      expect(foldWith('Ts7s')).toBeLessThan(0.05);
      expect(foldWith('8s8d')).toBeLessThan(0.1);
      expect(foldWith('Ah3c')).toBeGreaterThan(0.95);
    }
    setCpuStyle('standard');
  });
});
