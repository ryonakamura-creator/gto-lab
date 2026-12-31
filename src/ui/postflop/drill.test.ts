import { describe, expect, it } from 'vitest';
import { COMBO_CARDS } from '../../engine/cards';
import { COMBO_CLASS, HAND_CLASSES } from '../../engine/range';
import { mulberry32 } from '../../engine/rng';
import { PostflopSolver, type PostflopConfig } from '../../solver/postflop';
import { DEFAULTS, addHabit, diagnose, explain, gradeOf, handOf, noHabits, questions, tableAt, worthAsking, type Conditions, type DrillSolver, type Question } from './drill';
import { loadTable, possible } from './preflopDrill';

/** ワーカーの代わりに、その場で計算する */
const local = (): DrillSolver => {
  let s: PostflopSolver;
  return {
    postflop: (c: PostflopConfig) => { s = new PostflopSolver(c); s.solve(60, 0.01); return Promise.resolve(); },
    postflopView: (path) => Promise.resolve(s.view(path)),
    postflopFacts: (path, combo) => Promise.resolve(s.facts(path, combo)),
  };
};
async function take(cond: Partial<Conditions>, n: number, seed = 1): Promise<Question[]> {
  const gen = questions(local(), { ...DEFAULTS, ...cond }, mulberry32(seed)), out: Question[] = [];
  while (out.length < n) out.push((await gen.next()).value);
  return out;
}

describe('問題ドリル: 6 人のプリフロップ', () => {
  it('どの場面でも、席・ポット・手札がつじつまの合う形で出る', async () => {
    for (const q of await take({}, 300)) {
      const bets = q.seats.reduce((s, x) => s + x.bet, 0);
      expect(q.view.pot).toBeCloseTo(bets + 1); // BB のアンティ
      expect(q.seats.filter((s) => s.hero)).toHaveLength(1);
      expect(q.seats.find((s) => s.hero)!.folded).toBe(false);
      expect(q.view.toCall).toBeCloseTo(q.kind === 'open' ? 0 : Math.max(...q.seats.map((s) => s.bet)) - q.seats.find((s) => s.hero)!.bet);
      const hand = handOf(q);
      expect(hand.freq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 1);
      // GTO がよく選ぶ手は、いつも正解になる
      hand.freq.forEach((f, i) => { if (f > 0.2) expect(gradeOf(q, i).kind).toBe('good'); });
      expect(explain(q).join('')).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it('選んだスタックと席と種類だけが出て、見積もりで答えが変わる手札は出ない', async () => {
    const data = await loadTable();
    for (const q of await take({ stack: 20, seat: 5 }, 100)) {
      expect(q.scene).toContain('スタック 20bb');
      expect(q.place).toBe('BB');
      const foes = q.seats.flatMap((s, i) => (!s.hero && !s.folded ? [i] : [])), allIn = foes.some((i) => q.seats[i].act === 'オールイン');
      const node = data.stacks.find((s) => s.stack === 20)!.nodes.find((n) => n.id === `${allIn ? 'shove' : 'raise'}:${foes.join(':')}:5`)!;
      expect(node.sure[COMBO_CLASS[q.combo]]).toBe('1');
    }
    expect(possible(data, { stack: 20, seat: 5, kind: 'open' })).toBe(false);
    await expect(take({ stack: 20, seat: 5, kind: 'open' }, 1)).rejects.toThrow('この条件に合う問題がありません');
  });
});

describe('ほかの人が 1 人ずつ動く流れ', () => {
  it('最初はブラインドだけで、席の順に進み、最後は問題の場面と同じになる', async () => {
    for (const q of await take({}, 200)) {
      const begin = tableAt(q, 0), end = tableAt(q, q.steps.length);
      expect(begin.pot).toBeCloseTo(2.5); // 0.5 + 1 + アンティ 1
      expect(begin.seats.some((s) => s.folded || s.act)).toBe(false);
      expect(end.seats).toEqual(q.seats);
      expect(end.pot).toBeCloseTo(q.view.pot);
      q.steps.forEach((s, i) => { if (i) expect(s.seat).toBe(q.steps[i - 1].seat + 1); });
      for (let n = 0; n <= q.steps.length; n++) {
        const { seats, pot } = tableAt(q, n);
        expect(pot).toBeCloseTo(seats.reduce((a, s) => a + s.bet, 0) + 1);
      }
    }
  });

  it('3 人目のコールの問題が出て、レイズ返しも選べる', async () => {
    const qs = await take({ stack: 20, kind: 'facing' }, 1000);
    // 実際の割合どおりなので、めったに出ない（全体の 2〜4%）
    const three = qs.filter((q) => q.steps.some((s) => s.act === 'コール'));
    expect(three.length).toBeGreaterThan(10);
    expect(explain(three[0]).join('')).toContain('相手が 2 人いる');
    // 最初のレイズに答える場面では、レイズ返しも選べる
    const first = qs.find((q) => q.steps.filter((s) => s.act !== 'フォールド').length === 1 && q.steps.some((s) => s.act === 'レイズ 2bb'))!;
    expect(first.view.actions.map((a) => a.to)).toEqual([first.view.actions[0].to, 2, 5, 20]);
    // 強い手の小さいレイズ返しは、オールインとほぼ同じ得なので、不正解にしない
    const aces = (await loadTable()).stacks.find((s) => s.stack === 20)!.nodes.find((n) => n.id === 'raise:3:5')!.ev[HAND_CLASSES.findIndex((h) => h.label === 'AA')];
    expect(aces[2]).toBeGreaterThan(Math.max(...aces) - 0.1);
    expect(aces[2]).toBeGreaterThan(aces[1]);
  });
});

describe('出題のかたより', () => {
  it('おまかせでは、オールインされる場面は実際と同じくらいしか出ず、10bb は出ない', async () => {
    const qs = await take({}, 1000), allIn = qs.filter((q) => q.steps.some((s) => s.act === 'オールイン'));
    expect(allIn.length / qs.length).toBeLessThan(0.15);
    expect(qs.some((q) => q.scene.includes('スタック 10bb'))).toBe(false);
    for (const stack of [15, 20, 30, 40]) expect(qs.filter((q) => q.scene.includes(`スタック ${stack}bb`)).length).toBeGreaterThan(150);
    // どの席も、同じくらい出る
    for (const seat of ['UTG', 'HJ', 'CO', 'BTN', 'BB']) expect(qs.filter((q) => q.place === seat).length).toBeGreaterThan(100);
  });
});

describe('問題ドリル: ターンとリバー', () => {
  it('条件どおりの場面が出て、説明の勝率が、総当たりで数えた値と合う', async () => {
    for (const q of await take({ street: 5, kind: 'facing', position: 'oop', preset: 'btn-bb' }, 4)) {
      expect(q.kind).toBe('facing');
      expect(q.story).toHaveLength(2);
      expect(q.view.toCall).toBeGreaterThan(0);
      expect(q.facts.need).toBeCloseTo(q.view.toCall / (q.view.pot + q.view.toCall));
      expect(q.facts.equity).toBeGreaterThanOrEqual(0);
      // リバーのコールの EV は、勝率だけで決まる（この先の行動がない）
      const call = q.view.actions.findIndex((a) => a.kind === 'call');
      expect(handOf(q).ev[call]).toBeCloseTo(q.facts.equity * (q.view.pot + q.view.toCall) - q.view.toCall, 2);
      expect(q.seats.filter((s) => !s.folded).map((s) => s.name)).toEqual(['BTN', 'BB']);
      expect(new Set([...q.view.board, ...COMBO_CARDS[q.combo]]).size).toBe(7);
    }
  });

  it('どれを選んでもほぼ同じ場面は、出題しない', () => {
    expect(worthAsking([0, 0.1], 10, () => 0)).toBe(false);
    expect(worthAsking([0, 2], 10, () => 0.9)).toBe(true);
    expect(worthAsking([0, 9], 10, () => 0.9)).toBe(false);
  });
});

describe('クセの診断', () => {
  it('GTO より降りすぎなら知らせ、少ない問題では決めつけない', async () => {
    const qs = (await take({ stack: 20, seat: 5 }, 40)).filter((q) => handOf(q).freq[0] < 0.05);
    const fold = (n: number) => diagnose(qs.slice(0, n).reduce((h, q) => addHabit(h, q, 0), noHabits()));
    expect(fold(3)[0].state).toBe('few-questions');
    expect(fold(8)[0]).toMatchObject({ id: 'preFold', state: 'many', n: 8, mine: 8 });
    const same = diagnose(qs.slice(0, 8).reduce((h, q) => addHabit(h, q, handOf(q).freq.indexOf(Math.max(...handOf(q).freq))), noHabits()));
    expect(same[0].state).toBe('ok');
  });
});
