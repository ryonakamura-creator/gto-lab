import { CLASS_COMBOS, NUM_CLASSES } from '../../engine/range';
import { comboIndex } from '../../engine/cards';
import type { HandView, PostflopAction } from '../../solver/postflop';
import { BLINDS, BTN, SEATS, STACKS, gradePot } from '../../solver/sizes';
import type { TableMove } from '../../solver/table';
import type { Question, SeatInfo, Step } from './drill';
import { bb, pickWeighted } from './model';

/**
 * 8 人テーブルのプリフロップの問題。答えは scripts/gen-table.ts で先に計算したもの（近似。src/solver/table.ts を参照）。
 * 見積もりを変えると正解・不正解がひっくり返る手札（sure が 0）は、出題しない。
 */
export const SEAT_NAMES = SEATS;

export interface TableNode {
  id: string; player: number; moves: string[];
  /** ここまでの、フォールド以外の行動（席と、いくらまで出したか。順番どおり） */
  line: number[][];
  /** 普通に配って打ったとき、この場面が起きる確率 */
  seen: number;
  /** レイズの額（選べるときだけ） */
  to?: number;
  freq: number[][]; ev: number[][]; reach: number[];
  equity?: number[]; folds?: number[]; called?: number[]; sure: string;
}
export interface TableData { ante: number; stack: number; nodes: TableNode[] }
/** 答えは大きいので、使うスタックの分だけ読み込む。 */
const FILES: Record<(typeof STACKS)[number], () => Promise<{ default: TableData }>> = {
  12: () => import('../../data/table/12.json'), 20: () => import('../../data/table/20.json'), 30: () => import('../../data/table/30.json'),
  40: () => import('../../data/table/40.json'), 60: () => import('../../data/table/60.json'), 100: () => import('../../data/table/100.json'),
};
export const loadTable = async (stack: number): Promise<TableData> => (await FILES[stack as keyof typeof FILES]()).default;

export interface PreflopConditions {
  /** 0 はおまかせ */
  stack: number;
  /** 席の番号。-1 はおまかせ */
  seat: number;
  kind: 'any' | 'open' | 'facing';
}

const kindOf = (n: TableNode) => (n.id.startsWith('open') ? 'open' : 'facing');
const matches = (n: TableNode, c: PreflopConditions) => (c.seat < 0 || n.player === c.seat) && (c.kind === 'any' || kindOf(n) === c.kind);

/** 条件に合う問題を 1 つ作る。 */
export async function preflopQuestion(cond: PreflopConditions, random: () => number, worth: (ev: number[], pot: number, random: () => number) => boolean): Promise<Question> {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const data = await loadTable(cond.stack || pick(STACKS)), nodes = data.nodes.filter((n) => matches(n, cond));
  if (!nodes.length) throw new Error('この条件に合う問題がありません。席か問題の種類を変えてください。');
  // 席は同じ回数ずつ。場面は、普通に配って打ったときに起きる割合で選ぶ（オールインは、実際と同じくらいしか出ない）
  const player = pick([...new Set(nodes.map((n) => n.player))]), some = nodes.filter((n) => n.player === player);
  const node = some[pickWeighted(some.map((n) => n.seen), random)];
  const weights = Array.from({ length: NUM_CLASSES }, (_, h) => (node.sure[h] === '1' ? node.reach[h] * CLASS_COMBOS[h].length : 0));
  let cls = pickWeighted(weights, random);
  for (let i = 0; i < 20 && !worth(node.ev[cls], ASK_POT, random); i++) cls = pickWeighted(weights, random);
  const [a, b] = pick(CLASS_COMBOS[cls]);
  return build(data, node, comboIndex(a, b), cls);
}

/** 出題する手札を選ぶときの基準。小さくして、考えなくても分かる手札（72o など）を減らす。 */
const ASK_POT = 2;

function build({ ante, stack }: TableData, node: TableNode, combo: number, cls: number): Question {
  const hero = node.player, seats = SEATS.length;
  const paid = [...BLINDS], act = Array<string>(seats).fill('');
  const story: string[] = [], steps: Step[] = [];
  const name = (s: number) => (s === hero ? 'あなた' : SEAT_NAMES[s]);
  const did = (s: number, what: string, to: number) => { paid[s] = to; act[s] = what; steps.push({ seat: s, act: what, bet: to }); };
  // 行動した人の間にいる席は、降りている。レイズが返されると、もう一度最初の席へ回る
  let at = 0;
  const foldUntil = (seat: number) => {
    const out: number[] = [];
    for (; at !== seat; at = (at + 1) % seats) if (act[at] !== 'フォールド') { did(at, 'フォールド', paid[at]); out.push(at); }
    if (out.length) story.push(`${out.length < 3 ? out.map(name).join('・') : `${name(out[0])}〜${name(out[out.length - 1])}`} がフォールド`);
  };
  for (const [seat, to] of node.line) {
    foldUntil(seat);
    const what = to <= Math.max(...paid) ? 'コール' : to >= stack ? 'オールイン' : `レイズ ${bb(to)}`;
    did(seat, what, to);
    story.push(`${name(seat)}${seat === hero ? '' : ' '}が${what}${what === 'オールイン' ? ` ${bb(to)}` : ''}`);
    at = (seat + 1) % seats;
  }
  foldUntil(hero);
  const pot = paid.reduce((s, v) => s + v, ante), top = Math.max(...paid), toCall = node.moves.includes('call') ? top - paid[hero] : 0;
  const action = (m: TableMove): PostflopAction => m === 'fold' ? { kind: 'fold', to: paid[hero], allIn: false } : m === 'check' ? { kind: 'check', to: paid[hero], allIn: false }
    : m === 'call' ? { kind: 'call', to: top, allIn: top >= stack } : m === 'raise' ? { kind: 'raise', to: node.to!, allIn: false } : { kind: 'raise', to: stack, allIn: true };
  const hands: HandView[] = [];
  for (let h = 0; h < NUM_CLASSES; h++) if (node.reach[h] > 0) for (const [a, b] of CLASS_COMBOS[h]) hands.push({ combo: comboIndex(a, b), weight: node.reach[h] / 100, freq: node.freq[h].map((f) => f / 100), ev: node.ev[h] });
  const actions = node.moves.map((m) => action(m as TableMove));
  const info: SeatInfo[] = SEAT_NAMES.map((n, s) => ({ name: n, hero: s === hero, folded: act[s] === 'フォールド', act: act[s], bet: paid[s], left: stack - paid[s], button: s === BTN }));
  return {
    pre: true, kind: kindOf(node), combo, story, steps, start: BLINDS, seats: info, gradePot: gradePot(node.line, stack),
    scene: `8 人テーブル・スタック ${bb(stack)}・BB アンティ ${bb(ante)}`, place: SEAT_NAMES[hero],
    view: { type: 'action', player: 0, board: [], street: [paid[hero], top], pot, toCall, stacks: [stack - paid[hero], stack], actions, hands, share: actions.map(() => 0) },
    facts: {
      equity: (node.equity?.[cls] ?? 0) / 100, need: toCall ? toCall / (pot + toCall) : 0,
      bets: node.moves.map((m) => (m === 'allin' && node.folds && node.called ? { folds: node.folds[cls] / 100, called: node.called[cls] / 100 } : null)),
    },
    behind: seats - 1 - hero,
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** プリフロップの答えの理由。計算した数字だけを使う。 */
export function explainPreflop(q: Question, bestId: number, ev: number[], label: (i: number) => string): string[] {
  const { view, facts, behind } = q, best = view.actions[bestId], out: string[] = [];
  const shove = view.actions.findIndex((a) => a.kind === 'raise' && a.allIn), s = shove >= 0 ? facts.bets[shove] : null;
  if (q.kind === 'facing') {
    const enough = facts.equity >= facts.need, allIn = view.actions.some((a) => a.kind === 'call' && a.allIn);
    // オールインに答えるときの相手は、オールインした人だけ（先にレイズしてまだ答えていない人は数えない）
    const foes = q.seats.filter((x) => !x.hero && !x.folded && x.act && x.bet === view.street[1]).length;
    out.push(`${foes > 1 ? `相手が ${foes} 人いるので、全員に勝つ必要があります。` : ''}相手がこの行動をする手札に対して、あなたの勝率は ${pct(facts.equity)}${view.toCall ? `。コールに必要な勝率は ${pct(facts.need)} です。` : ' です。'}`);
    if (best.kind === 'check') out.push('BB はもう 1bb を払っているので、ただでフロップを見られます。無理にポットを大きくしない方が得です。');
    if (best.kind === 'raise' && !best.allIn) {
      const call = view.actions.findIndex((a) => a.kind === 'call');
      out.push(`${bb(best.to)} への${q.steps.some((x) => x.act.startsWith('レイズ')) ? 'レイズ返し' : 'レイズ'}は、${view.actions[0].kind === 'check' ? 'チェック' : '降りる'}より ${bb(ev[bestId])}${call >= 0 ? `、コールより ${bb(ev[bestId] - ev[call])}` : ''} 得です。`);
    }
    if (best.kind === 'fold') out.push(!enough ? '勝率が足りないので、降ります。' : allIn ? '勝率はほぼ境目で、降りるのとあまり変わりません。' : '勝率だけなら足りていますが、フロップから先で全部は取りきれないと見積もると、降りる方が得です。');
    if (best.kind === 'call') out.push(allIn ? '勝率が足りているので、コールで受けます。' : view.street[0] > 0 ? 'すでに払った分があるので、安くフロップを見られます。' : 'フロップを見て、続けるかを決められます。');
  } else {
    const fold = best.kind === 'fold';
    out.push(`あなたの後ろには、まだ ${behind} 人残っています。${behind >= 4 ? `人数が多いほど、誰かが強い手を持っている確率が上がるので、強い手だけで参加します。${fold ? 'この手札では足りません。' : 'この手札なら参加できます。'}`
      : behind <= 2 ? `人数が少ないので、広い手札で仕掛けられます。${fold ? 'それでも、この手札では足りません。' : ''}` : ''}`);
  }
  if (q.kind === 'open' && best.kind === 'call') out.push(`レイズせずに 1bb だけで入る「リンプ」です。安く参加できて、BB にレイズされても失う額が小さくすみます。レイズより ${bb(ev[bestId] - ev[view.actions.findIndex((a) => a.kind === 'raise' && !a.allIn)])} 得です。`);
  if (s) {
    out.push(`オールインすると、全員が降りる確率は ${pct(s.folds)}。コールされたときの勝率は ${pct(s.called)} です。`);
    if (bestId === shove) out.push(s.called >= 0.5 ? 'コールされても半分以上勝てる、強い手のオールインです。' : '降ろして取れる分が大きく、コールされても逆転の目があります。');
    else out.push(`「${label(bestId)}」は、オールインより ${bb(ev[bestId] - ev[shove])} 得です。`);
  }
  return out;
}
