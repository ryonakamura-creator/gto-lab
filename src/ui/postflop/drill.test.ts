import { describe, expect, it } from 'vitest';
import { COMBO_CARDS } from '../../engine/cards';
import { COMBO_CLASS } from '../../engine/range';
import { mulberry32 } from '../../engine/rng';
import { PostflopSolver, type PostflopConfig } from '../../solver/postflop';
import { DEFAULTS, addHabit, diagnose, explain, gradeOf, handOf, noHabits, questions, worthAsking, type Conditions, type DrillSolver, type Question } from './drill';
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
      const [foe] = q.seats.filter((s) => !s.hero && !s.folded), i = q.seats.indexOf(foe);
      const node = data.stacks.find((s) => s.stack === 20)!.nodes.find((n) => n.id === `${foe.act === 'オールイン' ? 'shove' : 'raise'}:${i}:5`)!;
      expect(node.sure[COMBO_CLASS[q.combo]]).toBe('1');
    }
    expect(possible(data, { stack: 20, seat: 5, kind: 'open' })).toBe(false);
    await expect(take({ stack: 20, seat: 5, kind: 'open' }, 1)).rejects.toThrow('この条件に合う問題がありません');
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
