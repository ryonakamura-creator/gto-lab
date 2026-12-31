import { describe, expect, it } from 'vitest';
import { comboIndex, parseCards, type Card } from '../../engine/cards';
import { mulberry32 } from '../../engine/rng';
import type { CpuDecision } from '../../game/ev';
import { applyAction, newHand, options, type Action, type HandState } from '../../game/holdem';
import { PostflopSolver } from '../../solver/postflop';
import { canSolve, handSpot } from './handSpot';

const HOLES = ['AsKd', 'QhQc', '7c2d'].map((h) => parseCards(h) as [Card, Card]);
const RIVER = parseCards('Kh8d3c5sJd');
type Move = 'fold' | 'check' | 'call' | number;

/** 決まった手を順に打つ。ボードは BOARD にそろえ、最後の手の直前の状態と、それまでの記録を返す。 */
function play(n: number, button: number, moves: Move[], holes = HOLES.slice(0, n)): { state: HandState; choice: number; history: CpuDecision[] } {
  const history: CpuDecision[] = [];
  let s = newHand(n, 100, button, mulberry32(1), holes);
  for (const [i, m] of moves.entries()) {
    s = { ...s, board: RIVER.slice(0, s.board.length) };
    const opts = options(s);
    const wanted = (a: Action) => (typeof m === 'number' ? a.type === 'raise' : a.type === m);
    const choice = opts.findIndex((o) => wanted(o.action) && (typeof m !== 'number' || (o.action.type === 'raise' && o.action.to === m)));
    if (choice < 0) throw new Error(`${i} 番目の ${m} は選べない: ${opts.map((o) => o.label).join('、')}`);
    if (i === moves.length - 1) return { state: s, choice, history };
    history.push({ state: s, choice });
    s = applyAction(s, opts[choice].action, mulberry32(i + 1));
  }
  throw new Error('手がない');
}

/** 2 人。ボタン（1 番）が 2.5bb にレイズ、あなた（BB）がコール。フロップとターンはチェックで回る。 */
const TO_RIVER: Move[] = [250, 'call', 'check', 'check', 'check', 'check'];

describe('解ける場面か', () => {
  it('2 人で始まったターンとリバーだけ', () => {
    expect(canSolve(play(2, 1, TO_RIVER.slice(0, 3)).state)).toBe(false); // フロップ
    expect(canSolve(play(2, 1, TO_RIVER.slice(0, 5)).state)).toBe(true); // ターン
    expect(canSolve(play(2, 1, [...TO_RIVER, 'check']).state)).toBe(true); // リバー
  });
  it('3 人で始まり、その途中で 1 人が降りたターンは解けない', () => {
    // 3 人ともターンへ。SB（0 番）が賭け、BB が降り、ボタンがコールして 2 人になる
    const line: Move[] = ['call', 'call', 'check', 'check', 'check', 'check', 'check', 'check', 100, 'fold'];
    expect(canSolve(play(3, 2, [...line, 'call']).state)).toBe(false);
    // 次のリバーは 2 人で始まるので解ける
    expect(canSolve(play(3, 2, [...line, 'call', 'check']).state)).toBe(true);
  });
});

describe('対戦の場面をソルバーの形に変える', () => {
  const bet = play(2, 1, [...TO_RIVER, 'check', 330, 'call']); // ポット 5bb に 3.3bb のベット、あなたはコール

  it('ポット・残り・順番・行動の流れが、対戦と同じ', () => {
    const spot = handSpot(bet.state, bet.choice, bet.history);
    expect(spot.config).toMatchObject({ board: RIVER, pot: 5, stack: 97.5 });
    expect(spot.hero).toBe(0); // BB が先に行動する
    expect(spot.names).toEqual(['あなた（BB）', 'CPU1（BTN/SB）']);
    expect(spot.line).toEqual([{ player: 0, kind: 'check', to: 0 }, { player: 1, kind: 'raise', to: 3.3 }, { player: 0, kind: 'call', to: 0 }]);
    expect(spot.story).toEqual(['あなた（BB）がチェック', 'CPU1（BTN/SB）が3.3bb をベット']);
  });

  it('相手の本当の手札を使わない', () => {
    const other = { ...bet.state, holes: [bet.state.holes[0], parseCards('4h4d') as [Card, Card]] };
    const strip = (s: HandState) => ({ ...s, holes: [s.holes[0], parseCards('4h4d') as [Card, Card]] });
    const a = handSpot(bet.state, bet.choice, bet.history);
    const b = handSpot(other, bet.choice, bet.history.map((d) => ({ ...d, state: strip(d.state) })));
    expect(b.config.ranges).toEqual(a.config.ranges);
  });

  it('CPU なら降りる手札で続けていても、あなたの手札はレンジに残る。場のカードは入らない', () => {
    const { state, choice, history } = play(2, 1, [250, 'call', 'check', 500, 'call', 'check', 'check', 'check'], [parseCards('7c2d') as [Card, Card], HOLES[1]]);
    const { config, combo } = handSpot(state, choice, history);
    expect(config.ranges[0][combo]).toBeGreaterThan(0);
    expect(config.ranges[0][comboIndex(RIVER[0], 0)]).toBe(0);
  });

  it('解いた木の上で、実際の手を同じ大きさのままたどれる', () => {
    const { config, line, hero, combo } = handSpot(bet.state, bet.choice, bet.history);
    const s = new PostflopSolver(config);
    s.solve(40, 0.01);
    const v = s.follow(line, hero, combo);
    expect(v.view.toCall).toBeCloseTo(3.3);
    expect(v.view.actions[v.choice].kind).toBe('call');
    expect(v.approx).toBe(false);
    // トップペア・トップキッカーなので、降りるより得
    expect(v.view.hands.find((h) => h.combo === combo)!.ev[v.choice]).toBeGreaterThan(0);
  });

  it('残りの大半を賭けたベットを、オールインとして扱わない', () => {
    // 22.5bb まで上げ合ってリバーへ。ポット 45bb・残り 77.5bb に、ポットと同じ 45bb のベット
    const { state, choice, history } = play(2, 1, [250, 750, 2250, 'call', 'check', 'check', 'check', 'check', 'check', 4500, 'call']);
    const { config, line, hero, combo } = handSpot(state, choice, history);
    expect(config).toMatchObject({ pot: 45, stack: 77.5 });
    const s = new PostflopSolver(config);
    s.solve(20, 0.05);
    const v = s.follow(line, hero, combo);
    expect(v.view.toCall).toBeCloseTo(45);
    expect(v.approx).toBe(false);
  });

  it('木にない手をたどろうとしたら、理由を出す', () => {
    const { config, hero, combo } = handSpot(bet.state, bet.choice, bet.history);
    expect(() => new PostflopSolver(config).follow([{ player: 1, kind: 'check', to: 0 }], hero, combo)).toThrow('たどれません');
  });
});
