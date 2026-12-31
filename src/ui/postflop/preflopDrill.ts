import { CLASS_COMBOS, NUM_CLASSES } from '../../engine/range';
import { comboIndex } from '../../engine/cards';
import type { HandView, PostflopAction } from '../../solver/postflop';
import type { TableMove } from '../../solver/table';
import type { Question, SeatInfo, Step } from './drill';
import { bb, pickWeighted } from './model';

/**
 * 6 人テーブルのプリフロップの問題。答えは scripts/gen-table.ts で先に計算したもの（近似。src/solver/table.ts を参照）。
 * 見積もりを変えると正解・不正解がひっくり返る手札（sure が 0）は、出題しない。
 */
export const SEAT_NAMES = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'] as const;
const BLINDS = [0, 0, 0, 0, 0.5, 1];

export interface TableNode {
  id: string; player: number; moves: string[];
  /** 普通に配って打ったとき、この場面が起きる確率 */
  seen: number;
  /** レイズの額（選べるときだけ） */
  to?: number;
  freq: number[][]; ev: number[][]; reach: number[];
  equity?: number[]; folds?: number[]; called?: number[]; sure: string;
}
export interface TableData { ante: number; stacks: { stack: number; nodes: TableNode[] }[] }
export const loadTable = async (): Promise<TableData> => (await import('../../data/table-preflop.json')).default;

export interface PreflopConditions {
  /** 0 はおまかせ（10bb は選べる手がオールインだけなので、おまかせでは出さない） */
  stack: number;
  /** 席の番号。-1 はおまかせ */
  seat: number;
  kind: 'any' | 'open' | 'facing';
}

/** 最初のレイズの額 */
const OPEN = 2;
const kindOf = (n: TableNode) => (n.id.startsWith('open') ? 'open' : 'facing');
const matches = (n: TableNode, c: PreflopConditions) => (c.seat < 0 || n.player === c.seat) && (c.kind === 'any' || kindOf(n) === c.kind);
/** 条件に合う問題があるか（例: BB には、自分から仕掛ける問題がない）。 */
export const possible = (d: TableData, c: PreflopConditions) => d.stacks.some((s) => (c.stack ? s.stack === c.stack : s.stack > 10) && s.nodes.some((n) => matches(n, c)));

/** 条件に合う問題を 1 つ作る。 */
export function preflopQuestion(data: TableData, cond: PreflopConditions, random: () => number, worth: (ev: number[], pot: number, random: () => number) => boolean): Question {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const stacks = data.stacks.map((s) => ({ stack: s.stack, nodes: s.nodes.filter((n) => matches(n, cond)) })).filter((s) => (cond.stack ? s.stack === cond.stack : s.stack > 10) && s.nodes.length);
  if (!stacks.length) throw new Error('この条件に合う問題がありません。席か問題の種類を変えてください。');
  const { stack, nodes } = pick(stacks);
  // 席は同じ回数ずつ。場面は、普通に配って打ったときに起きる割合で選ぶ（オールインは、実際と同じくらいしか出ない）
  const player = pick([...new Set(nodes.map((n) => n.player))]), some = nodes.filter((n) => n.player === player);
  const node = some[pickWeighted(some.map((n) => n.seen), random)];
  const weights = Array.from({ length: NUM_CLASSES }, (_, h) => (node.sure[h] === '1' ? node.reach[h] * CLASS_COMBOS[h].length : 0));
  let cls = pickWeighted(weights, random);
  for (let i = 0; i < 20 && !worth(node.ev[cls], ASK_POT, random); i++) cls = pickWeighted(weights, random);
  const [a, b] = pick(CLASS_COMBOS[cls]);
  return build(data, stack, node, comboIndex(a, b), cls);
}

/** 損の割合を測るときのポット。レイズの後の、標準的なポット（約 5bb）で統一する。 */
const GRADE_POT = 5;
/** 出題する手札を選ぶときの基準。小さくして、考えなくても分かる手札（72o など）を減らす。 */
const ASK_POT = 2;

function build(data: TableData, stack: number, node: TableNode, combo: number, cls: number): Question {
  const hero = node.player, [what, ...at] = node.id.split(':'), [i, j] = at.map(Number);
  const paid = [...BLINDS], act = Array<string>(6).fill('');
  const story: string[] = [], steps: Step[] = [];
  const seats = SEAT_NAMES.length;
  const name = (s: number) => (s === hero ? 'あなた' : SEAT_NAMES[s]);
  const fold = (from: number, to: number) => {
    for (let s = from; s < to; s++) { act[s] = 'フォールド'; steps.push({ seat: s, act: act[s], bet: paid[s] }); }
    if (to - from === 1) story.push(`${name(from)} がフォールド`);
    else if (to > from) story.push(`${SEAT_NAMES[from]}〜${SEAT_NAMES[to - 1]} がフォールド`);
  };
  const put = (s: number, to: number) => { paid[s] = to; act[s] = to >= stack ? 'オールイン' : `レイズ ${bb(to)}`; steps.push({ seat: s, act: act[s], bet: to }); story.push(`${name(s)}${s === hero ? '' : ' '}が${act[s]}${to >= stack ? ` ${bb(to)}` : ''}`); };
  if (what === 'open') fold(0, hero);
  else {
    fold(0, i);
    const first = what === 'shove' ? stack : OPEN;
    put(i, first);
    fold(i + 1, j);
    if (what === 'reshove') { put(j, stack); fold(j + 1, seats); }
    else if (j !== hero) { paid[j] = first; act[j] = 'コール'; steps.push({ seat: j, act: act[j], bet: first }); story.push(`${name(j)} がコール`); fold(j + 1, hero); }
  }
  const pot = paid.reduce((s, v) => s + v, data.ante), top = Math.max(...paid), toCall = what === 'open' ? 0 : top - paid[hero];
  const action = (m: TableMove): PostflopAction => m === 'fold' ? { kind: 'fold', to: paid[hero], allIn: false }
    : m === 'call' ? { kind: 'call', to: top, allIn: top >= stack } : m === 'raise' ? { kind: 'raise', to: node.to!, allIn: false } : { kind: 'raise', to: stack, allIn: true };
  const hands: HandView[] = [];
  for (let h = 0; h < NUM_CLASSES; h++) if (node.reach[h] > 0) for (const [a, b] of CLASS_COMBOS[h]) hands.push({ combo: comboIndex(a, b), weight: node.reach[h] / 100, freq: node.freq[h].map((f) => f / 100), ev: node.ev[h] });
  const actions = node.moves.map((m) => action(m as TableMove));
  const info: SeatInfo[] = SEAT_NAMES.map((n, s) => ({ name: n, hero: s === hero, folded: act[s] === 'フォールド', act: act[s], bet: paid[s], left: stack - paid[s], button: s === 3 }));
  return {
    pre: true, kind: what === 'open' ? 'open' : 'facing', combo, story, steps, start: BLINDS, seats: info, gradePot: GRADE_POT,
    scene: `6 人テーブル・スタック ${bb(stack)}・BB アンティ ${bb(data.ante)}`, place: SEAT_NAMES[hero],
    view: { type: 'action', player: 0, board: [], street: [paid[hero], top], pot, toCall, stacks: [stack - paid[hero], stack], actions, hands, share: actions.map(() => 0) },
    facts: {
      equity: (node.equity?.[cls] ?? 0) / 100, need: toCall ? toCall / (pot + toCall) : 0,
      bets: node.moves.map((m) => (m === 'allin' && node.folds && node.called ? { folds: node.folds[cls] / 100, called: node.called[cls] / 100 } : null)),
    },
    behind: what === 'reshove' ? 0 : seats - 1 - hero,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** プリフロップの答えの理由。計算した数字だけを使う。 */
export function explainPreflop(q: Question, bestId: number, ev: number[], label: (i: number) => string): string[] {
  const { view, facts, behind } = q, best = view.actions[bestId], out: string[] = [];
  const shove = view.actions.findIndex((a) => a.kind === 'raise' && a.allIn), s = shove >= 0 ? facts.bets[shove] : null;
  if (q.kind === 'facing') {
    const enough = facts.equity >= facts.need, allIn = view.actions.some((a) => a.kind === 'call' && a.allIn);
    const foes = q.seats.filter((x) => !x.hero && !x.folded && x.act).length;
    out.push(`${foes > 1 ? `相手が ${foes} 人いるので、全員に勝つ必要があります。` : ''}相手がこの行動をする手札に対して、あなたの勝率は ${pct(facts.equity)}。コールに必要な勝率は ${pct(facts.need)} です。`);
    if (best.kind === 'raise' && !best.allIn) {
      const call = view.actions.findIndex((a) => a.kind === 'call');
      out.push(`${bb(best.to)} へのレイズ返しは、降りるより ${bb(ev[bestId])}${call >= 0 ? `、コールより ${bb(ev[bestId] - ev[call])}` : ''} 得です。`);
    }
    if (best.kind === 'fold') out.push(!enough ? '勝率が足りないので、降ります。' : allIn ? '勝率はほぼ境目で、降りるのとあまり変わりません。' : '勝率だけなら足りていますが、フロップから先で全部は取りきれないと見積もると、降りる方が得です。');
    if (best.kind === 'call') out.push(allIn ? '勝率が足りているので、コールで受けます。' : view.street[0] > 0 ? 'すでに払った分があるので、安くフロップを見られます。' : 'フロップを見て、続けるかを決められます。');
  } else {
    const fold = best.kind === 'fold';
    out.push(`あなたの後ろには、まだ ${behind} 人残っています。${behind >= 4 ? `人数が多いほど、誰かが強い手を持っている確率が上がるので、強い手だけで参加します。${fold ? 'この手札では足りません。' : 'この手札なら参加できます。'}`
      : behind <= 2 ? `人数が少ないので、広い手札で仕掛けられます。${fold ? 'それでも、この手札では足りません。' : ''}` : ''}`);
  }
  if (s) {
    out.push(`オールインすると、全員が降りる確率は ${pct(s.folds)}。コールされたときの勝率は ${pct(s.called)} です。`);
    if (bestId === shove) out.push(s.called >= 0.5 ? 'コールされても半分以上勝てる、強い手のオールインです。' : '降ろして取れる分が大きく、コールされても逆転の目があります。');
    else out.push(`「${label(bestId)}」は、オールインより ${bb(ev[bestId] - ev[shove])} 得です。`);
  }
  return out;
}
