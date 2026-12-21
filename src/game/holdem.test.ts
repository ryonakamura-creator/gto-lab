import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../engine/cards';
import { evaluate } from '../engine/evaluator';
import { mulberry32, type Rng } from '../engine/rng';
import { BB, applyAction, bbSeat, legalActions, newHand, options, pot, positionName, sbSeat, type HandState } from './holdem';

const H = (...hs: string[]) => hs.map((h) => parseCards(h) as [Card, Card]);
const rng = mulberry32(1);
const total = (s: HandState) => s.stacks.reduce((a, b) => a + b, 0) + pot(s) * (s.done ? 0 : 1);

describe('heads-up', () => {
  it('posts blinds and lets the button act first preflop', () => {
    const s = newHand(2, 100, 0, rng, H('AsAh', 'KsKh'));
    expect(s.committed).toEqual([50, 100]);
    expect(s.toAct).toBe(0);
    expect(legalActions(s).callAmount).toBe(50);
    expect(legalActions(s).minRaiseTo).toBe(200);
  });

  it('gives the big blind the option after a limp, then moves to the flop', () => {
    let s = newHand(2, 100, 0, rng, H('AsAh', 'KsKh'));
    s = applyAction(s, { type: 'call' }, rng);
    expect(s.street).toBe(0);
    expect(s.toAct).toBe(1);
    s = applyAction(s, { type: 'check' }, rng);
    expect(s.street).toBe(1);
    expect(s.board.length).toBe(3);
    expect(s.toAct).toBe(1); // フロップ以降は BB から
    expect(pot(s)).toBe(200);
  });

  it('awards the pot on a fold and conserves chips', () => {
    let s = newHand(2, 100, 0, rng, H('AsAh', 'KsKh'));
    s = applyAction(s, { type: 'raise', to: 250 }, rng);
    s = applyAction(s, { type: 'fold' }, rng);
    expect(s.done).toBe(true);
    expect(s.winners).toEqual([0]);
    expect(s.stacks).toEqual([10100, 9900]);
  });

  it('runs out the board after an all-in call', () => {
    let s = newHand(2, 100, 0, rng, H('AsAh', '7c2d'));
    s = applyAction(s, { type: 'raise', to: 10000 }, rng);
    s = applyAction(s, { type: 'call' }, rng);
    expect(s.done).toBe(true);
    expect(s.board.length).toBe(5);
    expect(s.stacks[0] + s.stacks[1]).toBe(20000);
  });

  it('enforces min-raise sizes', () => {
    let s = newHand(2, 100, 0, rng, H('AsAh', 'KsKh'));
    s = applyAction(s, { type: 'raise', to: 300 }, rng); // 2bb 上げ
    expect(legalActions(s).minRaiseTo).toBe(500);
    s = applyAction(s, { type: 'raise', to: 100 }, rng); // 小さすぎる額はミニマムに切り上げ
    expect(s.committed[1]).toBe(500);
  });
});

describe('multiway', () => {
  it('seats blinds after the button and starts preflop at UTG, postflop after the button', () => {
    let s = newHand(5, 100, 2, rng);
    expect(sbSeat(s)).toBe(3);
    expect(bbSeat(s)).toBe(4);
    expect(s.toAct).toBe(0); // UTG = BB の次
    expect(positionName(s, 0)).toBe('UTG');
    expect(positionName(s, 1)).toBe('CO');
    expect(positionName(s, 2)).toBe('BTN');
    // 全員コール、BB チェック → フロップは SB（席 3）から
    for (const seat of [0, 1, 2, 3]) { expect(s.toAct).toBe(seat); s = applyAction(s, { type: 'call' }, rng); }
    expect(s.toAct).toBe(4);
    s = applyAction(s, { type: 'check' }, rng);
    expect(s.street).toBe(1);
    expect(s.toAct).toBe(3);
    expect(pot(s)).toBe(500);
  });

  it('skips folded players and ends the hand when one player is left', () => {
    let s = newHand(4, 100, 0, rng); // BTN 0, SB 1, BB 2, UTG 3
    s = applyAction(s, { type: 'raise', to: 300 }, rng); // UTG
    s = applyAction(s, { type: 'fold' }, rng); // BTN
    s = applyAction(s, { type: 'fold' }, rng); // SB
    expect(s.toAct).toBe(2);
    s = applyAction(s, { type: 'fold' }, rng); // BB
    expect(s.done).toBe(true);
    expect(s.winners).toEqual([3]);
    expect(s.stacks[3]).toBe(10000 + 150);
  });

  it('splits main and side pots correctly', () => {
    // BTN 0（20bb・AA）、SB 1（100bb・KK）、BB 2（100bb・QQ）。全員オールイン級。
    for (let seed = 1; seed <= 30; seed++) {
      const r = mulberry32(seed);
      let s = newHand(3, 100, 0, r, H('AsAh', 'KsKh', 'QsQh'));
      s.stacks[0] = 2000;
      s = applyAction(s, { type: 'raise', to: 2000 }, r); // 席 0 オールイン 20bb
      s = applyAction(s, { type: 'raise', to: 6000 }, r); // 席 1 リレイズ
      s = applyAction(s, { type: 'raise', to: 10000 }, r); // 席 2 オールイン
      s = applyAction(s, { type: 'call' }, r); // 席 1 コール
      expect(s.done).toBe(true);
      // メインポット 60bb は 3 人の中の最強、サイドポット 160bb は 1 と 2 の強い方。
      const sc = s.holes.map((h) => evaluate([...h, ...s.board]));
      const main = 6000, side = 16000;
      const exp = [0, 0, 0];
      const top3 = Math.max(...sc), w3 = [0, 1, 2].filter((i) => sc[i] === top3);
      w3.forEach((i) => (exp[i] += Math.floor(main / w3.length)));
      const top2 = Math.max(sc[1], sc[2]), w2 = [1, 2].filter((i) => sc[i] === top2);
      w2.forEach((i) => (exp[i] += Math.floor(side / w2.length)));
      expect(s.payout).toEqual(exp);
      expect(s.stacks.reduce((a, b) => a + b, 0)).toBe(22000);
    }
  });

  it('does not reopen the betting after a short all-in', () => {
    let s = newHand(3, 100, 0, rng); // BTN 0, SB 1, BB 2 → 最初は BTN
    s.stacks[1] = 350 - s.invested[1]; // SB は合計 3.5bb しか持っていない
    s = applyAction(s, { type: 'raise', to: 300 }, rng); // BTN 3bb
    s = applyAction(s, { type: 'raise', to: 350 }, rng); // SB 3.5bb オールイン（足りないレイズ）
    s = applyAction(s, { type: 'call' }, rng); // BB コール
    expect(s.toAct).toBe(0);
    const L = legalActions(s);
    expect(L.callAmount).toBe(50);
    expect(L.maxRaiseTo).toBe(0); // BTN は再レイズできない
  });

  it('always conserves chips over many random 2–6 player hands', () => {
    const r: Rng = mulberry32(42);
    for (let i = 0; i < 600; i++) {
      const n = 2 + (i % 5);
      const depth = [10, 40, 100][i % 3];
      let s = newHand(n, depth, i % n, r);
      const start = n * depth * BB;
      for (let g = 0; !s.done && g < 200; g++) {
        const o = options(s);
        s = applyAction(s, o[(r() * o.length) | 0].action, r);
        expect(total(s)).toBe(start);
      }
      expect(s.done).toBe(true);
      expect(s.stacks.reduce((a, b) => a + b, 0)).toBe(start);
      expect(s.stacks.every((x) => x >= 0)).toBe(true);
    }
  });
});
