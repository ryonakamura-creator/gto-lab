import { parseRange } from '../../engine/range';
import type { Player, PostflopAction, PostflopConfig, SpotFacts, SpotView } from '../../solver/postflop';
import { betName, explainPreflop, SEAT_NAMES, preflopQuestion } from './preflopDrill';
import { PRESETS, actionLabel, bb, configFor, deal, gradeChoice, pickWeighted, targetFor, type Grade } from './model';

/** 条件を選んで連続で解く「問題ドリル」の、画面に依存しない部分（出題、理由の説明、クセの診断）。 */

/** open = 自分から賭けるか、facing = 賭けられてどうするか */
export type Kind = 'open' | 'facing';
export interface Conditions {
  /** 0 = プリフロップ（8 人）、4 = ターン、5 = リバー（どちらも 2 人だけ残った場面） */
  street: 0 | 4 | 5;
  /** プリフロップ: スタック（0 はおまかせ）と、席の番号（-1 はおまかせ） */
  stack: number;
  seat: number;
  /** ターン・リバー: PRESETS の id。any はおまかせ */
  preset: string;
  position: 'any' | 'oop' | 'ip';
  kind: 'any' | Kind;
  count: number;
  /** ほかの人の行動を、1 人ずつ順番に見せるか、すぐに全部見せるか */
  flow: 'step' | 'now';
}
export const DEFAULTS: Conditions = { street: 0, stack: 0, seat: -1, preset: 'any', position: 'any', kind: 'any', count: 10, flow: 'step' };

/** テーブルに並べる 1 人分（UTG から BB の順）。 */
export interface SeatInfo { name: string; hero: boolean; folded: boolean; /** 最後の行動 */ act: string; /** このストリートで出している額 */ bet: number; left: number; button: boolean }

/** あなたの番が来るまでの行動（順番どおり）。bet は、その行動の後に出している額。 */
export interface Step { seat: number; act: string; bet: number }

/** 答えた後の、ハンドの続き。steps の最初は、あなたが選んだ行動。 */
export interface After { steps: Step[]; text: string; /** もう一度あなたの番が来たときの、次の問題 */ follow: Question | null }

export interface Question {
  pre: boolean;
  /** 場面の説明と、自分の位置 */
  scene: string;
  place: string;
  seats: SeatInfo[];
  /** 番が来るまでの行動と、それより前から出ている額（席の順） */
  steps: Step[];
  start: number[];
  /** 損の大きさを測るときのポット */
  gradePot: number;
  /** 自分の後に行動する人数（プリフロップだけで使う） */
  behind: number;
  kind: Kind;
  combo: number;
  /** ここまでの行動（例: "BB がチェック"） */
  story: string[];
  view: SpotView & { type: 'action' };
  facts: SpotFacts;
  /** 混ぜて打つ手札で、どれを選ぶかを決める乱数（1〜100。大きいほど攻める手） */
  dice: number;
  /** ほかの席の手札（プリフロップだけ。もう降りた席は null） */
  others: (number | null)[];
  /** 選んだ手の後、残りの人が GTO の割合で動いた結果 */
  playOn?: (choice: number, random: () => number) => After;
}

/** 出題に使うソルバー（画面ではワーカー、テストでは同じ計算をその場で行う）。 */
export interface DrillSolver {
  postflop(config: PostflopConfig, iterations: number, target: number, onProgress?: (it: number, share: number) => void): Promise<unknown>;
  postflopView(path: number[]): Promise<SpotView>;
  postflopFacts(path: number[], combo: number): Promise<SpotFacts>;
}

/** ターンは解くのに時間がかかるので、1 回解いた場のカードから、手札と場面を変えて何問か出す。 */
const PER_BOARD = { 4: 5, 5: 1 };
/** GTO がこれより少ししか使わないベットは、その先の答えが正確でないので出題しない。 */
const MIN_BET_SHARE = 0.03;

/** どれを選んでもほぼ同じなら問題にならない。差が大きすぎる（考えなくても分かる）問題は、ときどきだけ出す。 */
export function worthAsking(ev: number[], pot: number, random: () => number): boolean {
  const sorted = [...ev].sort((a, b) => b - a);
  if (sorted[0] - sorted[sorted.length - 1] < 0.06 * pot) return false;
  return sorted[0] - sorted[1] < 0.35 * pot || random() < 0.25;
}

/** 2 人だけ残ったテーブル。ほかの人は、プリフロップで降りている。 */
function seatsOf(names: string[], hero: Player, v: SpotView & { type: 'action' }, stack: number, story: string[]): SeatInfo[] {
  return SEAT_NAMES.map((name) => {
    const p = names.indexOf(name);
    if (p < 0) return { name, hero: false, folded: true, act: '', bet: 0, left: 0, button: name === 'BTN' };
    const own = story.filter((s) => s.startsWith(p === hero ? 'あなた' : name)).at(-1);
    return { name, hero: p === hero, folded: false, act: own?.split('が')[1] ?? '', bet: stack - v.stacks[p], left: v.stacks[p], button: name === 'BTN' };
  });
}

/** steps のうち、最初の n 回まで進んだときのテーブルとポット。after = 答えた後の行動 */
export function tableAt(q: Question, n: number, after: readonly Step[] = []): { seats: SeatInfo[]; pot: number } {
  let pot = q.view.pot;
  const seats = q.seats.map((s, i) => {
    const own = q.steps.filter((x) => x.seat === i), done = q.steps.slice(0, n).filter((x) => x.seat === i).at(-1);
    if (!own.length || done === own.at(-1)) return s;
    const bet = done?.bet ?? q.start[i];
    pot -= s.bet - bet;
    return { ...s, folded: false, act: done?.act ?? '', bet, left: s.left + s.bet - bet };
  });
  for (const { seat, act, bet } of after) {
    const s = seats[seat];
    pot += bet - s.bet;
    seats[seat] = { ...s, act, bet, left: Math.round((s.left - bet + s.bet) * 100) / 100, folded: act === 'フォールド' };
  }
  return { seats, pot };
}

/** 条件に合う問題を、次々に作る。 */
export async function* questions(solver: DrillSolver, cond: Conditions, random: () => number, onProgress?: (it: number, share: number) => void): AsyncGenerator<Question, never> {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const { street } = cond;
  if (street === 0) for (;;) yield await preflopQuestion(cond, random, worthAsking);
  for (;;) {
    const preset = PRESETS.find((p) => p.id === cond.preset) ?? pick(PRESETS);
    const { board } = deal(preset, street, random);
    const { iterations, target } = targetFor(street);
    await solver.postflop(configFor(board, parseRange(preset.oop), parseRange(preset.ip), preset.pot, preset.stack, street === 5 ? [0.33, 0.75] : [0.66]), iterations, target, onProgress);
    let made = 0;
    const used = new Set<number>();
    for (let tries = 0; tries < PER_BOARD[street] * 4 && made < PER_BOARD[street]; tries++) {
      const hero: Player = cond.position === 'any' ? (random() < 0.5 ? 0 : 1) : cond.position === 'oop' ? 0 : 1;
      const kind = cond.kind === 'any' ? (random() < 0.5 ? 'open' : 'facing') : cond.kind;
      const names = [preset.oopName, preset.ipName];
      // 先に行動する人への問題: 最初の行動か、チェックしてベットされた場面。後の人: チェックされたか、ベットされた場面
      const path: number[] = [], story: string[] = [], steps: Step[] = [];
      let v = await solver.postflopView(path);
      const go = async (a: number) => {
        if (v.type !== 'action') return;
        story.push(`${v.player === hero ? 'あなた' : names[v.player]}が${actionLabel(v.actions[a])}`);
        const who = v.player, act = actionLabel(v.actions[a]), bet = v.actions[a].to;
        steps.push({ seat: SEAT_NAMES.findIndex((n) => n === names[who]), act, bet });
        path.push(a);
        v = await solver.postflopView(path);
      };
      if ((hero === 0) === (kind === 'facing')) await go(0);
      if (kind === 'facing' && v.type === 'action') {
        const share = v.share.map((s, i) => (i > 0 && s >= MIN_BET_SHARE ? s : 0));
        if (!share.some((s) => s > 0)) continue;
        await go(pickWeighted(share, random));
      }
      if (v.type !== 'action' || v.player !== hero || !v.hands.length) continue;
      const spot = v;
      // 実際に来やすい手札ほど、よく出す。面白くない手札なら引き直す
      for (let i = 0; i < 12; i++) {
        const hand = spot.hands[pickWeighted(spot.hands.map((h) => h.weight), random)];
        if (used.has(hand.combo) || !worthAsking(hand.ev, spot.pot, random)) continue;
        used.add(hand.combo);
        made++;
        yield {
          pre: false, scene: preset.label, place: `${names[hero]}（${hero === 0 ? '先に行動' : '後で行動'}）`, seats: seatsOf(names, hero, spot, preset.stack, story), steps, start: SEAT_NAMES.map(() => 0), gradePot: spot.pot, behind: 0,
          kind, combo: hand.combo, story, view: spot, facts: await solver.postflopFacts(path, hand.combo), dice: diceOf(random), others: [],
        };
        break;
      }
    }
  }
}

export const diceOf = (random: () => number) => 1 + Math.floor(random() * 100);
/** 乱数のとおりに選ぶなら、どの手か。弱い手（フォールド）から順に割り当てる。 */
export function diceChoice(freq: number[], dice: number): number {
  let sum = 0;
  const i = freq.findIndex((f) => { sum += f * 100; return dice <= Math.round(sum); });
  return i < 0 ? freq.length - 1 : i;
}
/** 答えた後の続き。ターンとリバーは、あなたの行動だけを見せる。 */
export function playOn(q: Question, choice: number, random: () => number): After {
  const a = q.view.actions[choice];
  return q.playOn?.(choice, random) ?? { steps: [{ seat: q.seats.findIndex((s) => s.hero), act: actionLabel(a), bet: a.to }], text: '', follow: null };
}
export const handOf = (q: Question) => q.view.hands.find((h) => h.combo === q.combo)!;
export const gradeOf = (q: Question, choice: number): Grade => {
  const grade = gradeChoice(handOf(q), choice, q.gradePot);
  // 計算に入っていない手は、損の大きさを出せないので、不正解とだけする
  return q.view.actions[choice].off ? { ...grade, loss: 0, share: 0, kind: 'bad' } : grade;
};

/** 画面に並べるボタン。at = 選択肢の番号（その場面で選べない手なら null） */
export interface Slot { kind: 'fold' | 'check' | 'call' | 'raise' | 'allin'; label: string; at: number | null }
/** フォールド、コール（チェック）、レイズ（ベット）、オールインを、選べない場面でもいつも同じ順に並べる。 */
export function slots(q: Question): Slot[] {
  const list = q.view.actions.map((a, at) => ({ a, at })), free = list.some(({ a }) => a.kind === 'check');
  const find = (is: (a: PostflopAction) => boolean, kind: Slot['kind'], label: string): Slot[] => {
    const some = list.filter(({ a }) => is(a)).map(({ a, at }): Slot => ({ kind, label: a.kind === 'call' ? 'コール' : actionLabel(a), at }));
    return some.length ? some : [{ kind, label, at: null }];
  };
  const bet = (a: PostflopAction) => a.kind === 'bet' || a.kind === 'raise';
  const raises = q.steps.filter((s) => /レイズ|ベット|オールイン/.test(s.act)).length;
  return [
    ...find((a) => a.kind === 'fold', 'fold', 'フォールド'), ...find((a) => a.kind === 'check' || a.kind === 'call', free ? 'check' : 'call', 'コール'),
    ...find((a) => bet(a) && !a.allIn, 'raise', q.pre ? betName(raises) : free ? 'ベット' : 'レイズ'), ...find((a) => bet(a) && a.allIn, 'allin', 'オールイン'),
  ];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** GTO の答えになる理由を、数字を使って言葉で説明する。言えるのは計算した事実だけで、推測は書かない。 */
export function explain(q: Question): string[] {
  const { view, facts, kind } = q, hand = handOf(q);
  const { bestId } = gradeChoice(hand, 0, view.pot);
  if (q.pre) return [...explainPreflop(q, bestId, hand.ev, (i) => actionLabel(view.actions[i])), ...mixed(hand.freq)];
  const best = view.actions[bestId], out: string[] = [];
  const river = view.board.length === 5;
  const win = river ? '勝率' : '最後まで見たときの勝率';

  if (kind === 'facing') {
    const enough = facts.equity >= facts.need;
    out.push(`ここまで来る相手の手札に対して、あなたの${win}は ${pct(facts.equity)}。コールに必要な勝率は ${pct(facts.need)} なので、勝率だけなら${enough ? '足りています' : '足りません'}。`);
    if (best.kind === 'call' && !enough) out.push(river ? 'ほぼ境目なので、計算の誤差で前後する場面です。' : 'それでも、リバーでの駆け引きまで含めて計算すると、コールの方が得です。');
    if (best.kind === 'fold' && enough) out.push(river ? 'ほぼ境目なので、計算の誤差で前後する場面です。' : 'それでも、リバーでの駆け引きまで含めて計算すると、降りる方が得です。');
  } else {
    out.push(`ここまで来る相手の手札に対して、あなたの${win}は ${pct(facts.equity)} です。`);
  }

  const bet = facts.bets[bestId];
  if (bet) {
    out.push(`「${actionLabel(best)}」には、相手の ${pct(bet.folds)} が降ります。降りなかった相手への${win}は ${pct(bet.called)} です。`);
    out.push(bet.called >= 0.5 ? '続けてきた相手にも半分以上勝つので、強い手でチップを増やす「バリューベット」です。' : river ? '続けてきた相手には負けることが多いので、降ろして取る「ブラフ」です。' : '続けてきた相手には負けることが多いものの、降ろして取れるうえに、リバーで逆転もある「セミブラフ」に近い手です。');
  } else {
    // 賭けない方がいいとき: 一番ましなベットと比べる
    const bets = facts.bets.flatMap((b, i) => (b ? [{ ...b, i }] : [])).sort((a, b) => hand.ev[b.i] - hand.ev[a.i]);
    if (bets.length) {
      const b = bets[0];
      const less = hand.ev[bestId] - hand.ev[b.i];
      out.push(`「${actionLabel(view.actions[b.i])}」にすると、相手の ${pct(b.folds)} が降りますが、降りなかった相手への${win}は ${pct(b.called)}。${less < 0.02 * view.pot ? 'EV はほとんど変わりません。' : `「${actionLabel(best)}」より ${bb(less)} 損です。`}`);
    }
  }
  return [...out, ...mixed(hand.freq)];
}
const mixed = (freq: number[]) => (Math.max(...freq) < 0.85 ? ['この手札は、GTO でも 1 つに決めずに混ぜて打ちます。毎回同じ手を選ぶと、相手に読まれるからです。'] : []);

// ---- クセの診断 ----

/** 1 つの見方（例: 降りる回数）の、出題数・自分が選んだ回数・GTO が同じ手札で選ぶ平均の回数。 */
export interface Tally { n: number; mine: number; gto: number }
export type HabitId = 'preOpen' | 'preFold' | 'bet' | 'fold' | 'raise';
export type Habits = Record<HabitId, Tally>;
export const noHabits = (): Habits => ({ preOpen: { n: 0, mine: 0, gto: 0 }, preFold: { n: 0, mine: 0, gto: 0 }, bet: { n: 0, mine: 0, gto: 0 }, fold: { n: 0, mine: 0, gto: 0 }, raise: { n: 0, mine: 0, gto: 0 } });

export function addHabit(h: Habits, q: Question, choice: number): Habits {
  const freq = handOf(q).freq;
  const count = (t: Tally, is: (kind: string) => boolean): Tally => ({
    n: t.n + 1, mine: t.mine + (is(q.view.actions[choice].kind) ? 1 : 0),
    gto: t.gto + q.view.actions.reduce((s, a, i) => s + (is(a.kind) ? freq[i] : 0), 0),
  });
  // ただでチェックできる場面は、降りる回数に数えない
  if (q.pre && q.view.actions.some((a) => a.kind === 'check')) return h;
  if (q.pre) return q.kind === 'open' ? { ...h, preOpen: count(h.preOpen, (k) => k !== 'fold') } : { ...h, preFold: count(h.preFold, (k) => k === 'fold') };
  return q.kind === 'open' ? { ...h, bet: count(h.bet, (k) => k === 'bet') }
    : { ...h, fold: count(h.fold, (k) => k === 'fold'), raise: count(h.raise, (k) => k === 'raise') };
}

const ADVICE: Record<HabitId, { label: string; many: string; few: string }> = {
  preOpen: { label: 'プリフロップで最初に参加する', many: '参加しすぎ。後ろに人が多い席ほど、強い手に絞りましょう。', few: '参加しなさすぎ。BTN や SB では、もっと広い手札で仕掛けると得です。' },
  preFold: { label: 'プリフロップで仕掛けられて降りる', many: '降りすぎ。とくに BB は払った分があるので、安く受けられます。', few: '受けすぎ。オールインには、必要な勝率があるかを確かめましょう。' },
  bet: { label: '自分から賭ける', many: '賭けすぎ。弱くも強くもない手は、チェックで安く勝負を見るのも手です。', few: '賭けなさすぎ。強い手で取り損ねるか、ブラフが足りていないかもしれません。' },
  fold: { label: '賭けられて降りる', many: '降りすぎ。相手はブラフするだけで得をします。必要な勝率と比べてみましょう。', few: 'コールしすぎ。勝率が足りないときは、降りる方が得です。' },
  raise: { label: '賭けられてレイズする', many: 'レイズしすぎ。続けてくるのは、強い手の相手だけになりがちです。', few: 'レイズが少なめ。とても強い手とブラフで、ときどき混ぜます。' },
};
export interface Diagnosis extends Tally { id: HabitId; label: string; state: 'few-questions' | 'ok' | 'many' | 'few'; text: string }

/** GTO とのずれが、出題数の 2 割以上（かつ 1 回以上）ならクセとみなす。出題が少ないうちは決めつけない。 */
export function diagnose(h: Habits): Diagnosis[] {
  return (Object.keys(ADVICE) as HabitId[]).filter((id) => h[id].n > 0).map((id) => {
    const t = h[id], a = ADVICE[id], gap = t.mine - t.gto;
    const state = t.n < 4 ? 'few-questions' : Math.abs(gap) < Math.max(1, 0.2 * t.n) ? 'ok' : gap > 0 ? 'many' : 'few';
    return { ...t, id, label: a.label, state, text: state === 'few-questions' ? 'まだ問題が少ないので、判断できません。' : state === 'ok' ? 'GTO に近い割合です。' : a[state] };
  });
}
