import { describe, expect, it } from 'vitest';
import { COMBO_CARDS } from '../../engine/cards';
import { COMBO_CLASS } from '../../engine/range';
import { mulberry32 } from '../../engine/rng';
import { PostflopSolver, type PostflopConfig } from '../../solver/postflop';
import { DEFAULTS, addHabit, diceChoice, playOn, diagnose, explain, gradeOf, handOf, noHabits, questions, tableAt, slots, worthAsking, type Conditions, type DrillSolver, type Question } from './drill';
import { STACKS, raiseTo } from '../../solver/sizes';
import { loadTable } from './preflopDrill';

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

describe('問題ドリル: 8 人のプリフロップ', () => {
  it('どの場面でも、席・ポット・手札がつじつまの合う形で出る', async () => {
    for (const q of await take({}, 300)) {
      const bets = q.seats.reduce((s, x) => s + x.bet, 0);
      expect(q.view.pot).toBeCloseTo(bets + 1); // BB のアンティ
      expect(q.seats.filter((s) => s.hero)).toHaveLength(1);
      expect(q.seats.find((s) => s.hero)!.folded).toBe(false);
      expect(q.view.toCall).toBeCloseTo(q.view.actions.some((a) => a.kind === 'call') ? Math.max(...q.seats.map((s) => s.bet)) - q.seats.find((s) => s.hero)!.bet : 0);
      const hand = handOf(q);
      expect(hand.freq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 1);
      // GTO がよく選ぶ手は、いつも正解になる
      hand.freq.forEach((f, i) => { if (f > 0.2) expect(gradeOf(q, i).kind).toBe('good'); });
      expect(explain(q).join('')).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it('賭けられた場面では、いつもコールかチェックが選べて、オールインは全部の場面で選べる', async () => {
    for (const q of await take({}, 1000)) {
      const kinds = q.view.actions.map((a) => a.kind);
      if (q.steps.some((s) => s.act !== 'フォールド')) expect(kinds.includes('call') || kinds.includes('check')).toBe(true);
      const stack = q.seats.find((s) => s.hero)!.left + q.seats.find((s) => s.hero)!.bet;
      expect(q.view.actions.some((a) => a.allIn && a.to === stack)).toBe(true);
    }
  });

  it('レイズの額は、動画にある額か、0.5bb きざみ', async () => {
    const video = [2.1, 2.3, 10.3];
    for (const stack of STACKS) for (const n of (await loadTable(stack)).nodes) if (n.to !== undefined && !video.includes(n.to)) expect(n.to * 2).toBe(Math.round(n.to * 2));
  });

  it('選んだスタックと席と種類だけが出て、見積もりで答えが変わる手札は出ない', async () => {
    const { nodes } = await loadTable(20);
    for (const q of await take({ stack: 20, seat: 7 }, 100)) {
      expect(q.scene).toContain('スタック 20bb');
      expect(q.place).toBe('BB');
      const line = q.steps.filter((s) => s.act !== 'フォールド').map((s) => [s.seat, s.bet]);
      const node = nodes.find((n) => n.player === 7 && JSON.stringify(n.line) === JSON.stringify(line))!;
      expect(node.sure[COMBO_CLASS[q.combo]]).toBe('1');
    }
    await expect(take({ stack: 20, seat: 7, kind: 'open' }, 1)).rejects.toThrow('この条件に合う問題がありません');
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
      // 降りた人をとばして、席の順に回る
      const out = new Set<number>();
      q.steps.forEach((s, i) => {
        if (i) { let next = (q.steps[i - 1].seat + 1) % 8; while (out.has(next)) next = (next + 1) % 8; expect(s.seat).toBe(next); }
        if (s.act === 'フォールド') out.add(s.seat);
      });
      for (let n = 0; n <= q.steps.length; n++) {
        const { seats, pot } = tableAt(q, n);
        expect(pot).toBeCloseTo(seats.reduce((a, s) => a + s.bet, 0) + 1);
      }
    }
  });

  it('3 人目のコールの問題が出て、レイズ返しも選べる', async () => {
    const qs = await take({ stack: 20, kind: 'facing' }, 1000);
    // 実際の割合どおりなので、めったに出ない（全体の 2〜4%）
    const three = qs.filter((q) => q.steps.some((s, i) => s.act === 'コール' && q.steps.slice(0, i).some((x) => x.act === 'レイズ 2bb')) && q.steps.at(-1)!.act !== 'オールイン' && !q.steps.some((s) => q.seats[s.seat].hero));
    expect(three.length).toBeGreaterThan(10);
    expect(explain(three[0]).join('')).toContain('相手が 2 人いる');
    // 最初のレイズに答える場面では、レイズ返しも選べる
    const first = qs.find((q) => q.place === 'BTN' && q.steps.filter((s) => s.act !== 'フォールド').length === 1 && q.steps.some((s) => s.act === 'レイズ 2bb'))!;
    expect(first.view.actions.map((a) => a.to)).toEqual([first.view.actions[0].to, 2, 5, 20]);
    // 小さいレイズ返しとオールインの差は見積もりしだいなので、オールインだけを正解にする手札は出題しない
    for (const n of (await loadTable(20)).nodes.filter((x) => x.id.startsWith('raise') && x.moves.length === 4))
      n.ev.forEach((e, h) => { if (n.sure[h] === '1' && e[2] > Math.max(e[0], e[1])) expect(e[3] - e[2]).toBeLessThan(0.115); });
  });
});

describe('答えた後の続き', () => {
  it('残りの人が順番に動き、額と手札のつじつまが合い、もう一度番が来たら続きの問題になる', async () => {
    const random = mulberry32(3);
    let follows = 0;
    for (const q of await take({}, 300)) {
      const me = q.seats.findIndex((s) => s.hero), known = [q.combo, ...q.others.filter((c) => c !== null)].flatMap((c) => COMBO_CARDS[c]);
      expect(new Set(known).size).toBe(known.length); // 同じカードは 2 枚ない
      q.seats.forEach((s, i) => expect(q.others[i] === null).toBe(s.hero || s.folded));
      q.view.actions.forEach((a, choice) => {
        const after = playOn(q, choice, random), { seats, pot } = tableAt(q, q.steps.length, after.steps);
        expect(after.steps[0]).toMatchObject({ seat: me, bet: a.to });
        expect(pot).toBeCloseTo(seats.reduce((s, x) => s + x.bet, 0) + 1);
        expect(seats.every((s) => s.left >= 0)).toBe(true);
        expect(after.text).toMatch(/。$/);
        if (after.follow) {
          follows++;
          expect(after.follow.combo).toBe(q.combo);
          // GTO なら選ばない手で続きに来ても、採点と説明ができる
          const hand = handOf(after.follow);
          expect(hand.freq.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 1);
          hand.freq.forEach((f, i) => { if (f > 0.2) expect(gradeOf(after.follow!, i).kind).toBe('good'); });
          expect(explain(after.follow).join('')).not.toMatch(/NaN|undefined|Infinity/);
          expect(after.follow.steps).toEqual([...q.steps, ...after.steps]);
          expect(after.follow.view.pot).toBeCloseTo(pot);
        } else if (/フロップへ|勝負です|全員が降りて/.test(after.text)) {
          // 終わったときは、残った全員が同じ額を出している
          expect(new Set(seats.filter((s) => !s.folded).map((s) => s.bet)).size).toBe(1);
        }
      });
    }
    expect(follows).toBeGreaterThan(20);
  });

  it('レイズ返しは 3ベット、その返しは 4ベットと呼ぶ', async () => {
    const qs = await take({ stack: 100, kind: 'facing' }, 400), bets = (q: Question) => q.steps.filter((s) => /レイズ|ベット|オールイン/.test(s.act)).length;
    for (const q of qs) q.view.actions.forEach((a) => { if (a.kind === 'raise' && !a.allIn) expect(a.name).toBe(['レイズ', '3ベット', '4ベット'][bets(q)]); });
    expect(new Set(qs.flatMap((q) => q.steps.map((s) => s.act.split(' ')[0])))).toContain('3ベット');
  });

  it('どの場面でも、フォールド・コール（チェック）・レイズ・オールインの 4 つが、同じ順に並ぶ', async () => {
    for (const q of await take({}, 600)) {
      const all = slots(q);
      expect(all.map((s) => s.kind === 'check' ? 'call' : s.kind)).toEqual(['fold', 'call', 'raise', 'allin']);
      // 画面のボタンと選択肢が 1 つずつ対応し、フォールドとコール（チェック）はいつも押せる
      expect(all.flatMap((s) => (s.at === null ? [] : [s.at])).sort()).toEqual(q.view.actions.map((_, i) => i));
      expect(all[0].at).not.toBeNull();
      expect(all[1].at).not.toBeNull();
      // 計算に入っていない手は、GTO が選ばない手として、理由つきで不正解にする
      q.view.actions.forEach((a, i) => {
        if (!a.off) return;
        expect(handOf(q).freq[i]).toBe(0);
        expect(gradeOf(q, i)).toMatchObject({ kind: 'bad', loss: 0 });
        expect(playOn(q, i, Math.random)).toMatchObject({ follow: null, steps: [{ bet: a.to }] });
      });
    }
  });

  it('乱数は、小さいと弱い手、大きいと攻める手を選ぶ', () => {
    expect([1, 20, 21, 70, 71, 100].map((n) => diceChoice([0.2, 0.5, 0.3], n))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(diceChoice([0, 1, 0], 100)).toBe(1);
  });
});

describe('出題のかたより', () => {
  it('おまかせでは、オールインされる場面は実際と同じくらいしか出ず、動画と同じ 6 つのスタックが出る', async () => {
    const qs = await take({}, 1000), allIn = qs.filter((q) => q.steps.some((s) => s.act === 'オールイン'));
    expect(allIn.length / qs.length).toBeLessThan(0.15);
    for (const stack of STACKS) expect(qs.filter((q) => q.scene.includes(`スタック ${stack}bb`)).length).toBeGreaterThan(100);
    // どの席も、同じくらい出る
    for (const seat of ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB']) expect(qs.filter((q) => q.place === seat).length).toBeGreaterThan(80);
  });
});

describe('GTO Wizard の設定に合わせた額', () => {
  it('動画で確かめた額と同じ', async () => {
    const at = async (stack: number, id: string) => { const n = (await loadTable(stack)).nodes.find((x) => x.id === id)!; return { moves: n.moves, to: n.to }; };
    expect(await at(12, 'open:5')).toEqual({ moves: ['fold', 'call', 'raise', 'allin'], to: 2 });
    expect(raiseTo(12, 4, 1, 5, 0)).toBe(3.5); // CO のリンプに BTN がレイズ
    expect(await at(20, 'raise:0:6')).toEqual({ moves: ['fold', 'call', 'raise', 'allin'], to: 5.5 });
    expect((await at(30, 'open:0')).to).toBe(2.1);
    expect(await at(30, 'open:6')).toEqual({ moves: ['fold', 'call', 'raise', 'allin'], to: 3.5 });
    expect((await at(40, 'open:3')).to).toBe(2.3);
    expect((await at(60, 'raise:2:4')).to).toBe(7.5);
    expect((await at(60, 'raise:2:7')).to).toBe(10.3);
    expect((await at(100, 'open:3')).to).toBe(2.3);
    expect((await at(100, 'open:6')).to).toBe(4);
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
    const qs = (await take({ stack: 20, seat: 7 }, 60)).filter((q) => q.view.toCall > 0 && handOf(q).freq[0] < 0.05);
    const fold = (n: number) => diagnose(qs.slice(0, n).reduce((h, q) => addHabit(h, q, 0), noHabits()));
    expect(fold(3)[0].state).toBe('few-questions');
    expect(fold(8)[0]).toMatchObject({ id: 'preFold', state: 'many', n: 8, mine: 8 });
    const same = diagnose(qs.slice(0, 8).reduce((h, q) => addHabit(h, q, handOf(q).freq.indexOf(Math.max(...handOf(q).freq))), noHabits()));
    expect(same[0].state).toBe('ok');
  });
});
