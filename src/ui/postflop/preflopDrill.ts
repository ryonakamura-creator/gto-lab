import { CLASS_COMBOS, COMBO_CLASS, NUM_CLASSES } from '../../engine/range';
import { COMBO_CARDS, comboIndex } from '../../engine/cards';
import type { HandView, PostflopAction } from '../../solver/postflop';
import { BLINDS, BTN, SEATS, STACKS, gradePot } from '../../solver/sizes';
import type { TableMove } from '../../solver/table';
import { diceOf, type After, type Question, type SeatInfo, type Step } from './drill';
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
  /** 選択肢ごとの、次の場面（そこでハンドが決まるなら null） */
  next: (string | null)[];
  /** 普通に配って打ったとき、この場面が起きる確率 */
  seen: number;
  /** レイズの額（選べるときだけ） */
  to?: number;
  freq: number[][]; ev: number[][]; reach: number[];
  equity?: number[]; folds?: number[]; called?: number[]; sure: string;
  /** 答えの計算に入っていない手（読み込んだときに足す） */
  off?: TableMove;
}
/** 答えた後の続きだけに使う場面。play = 最後以外の選択肢の割合（手札 1 つが 1 文字、0〜z が 0〜100%） */
export interface RestNode { id: string; player: number; moves: string[]; next: (string | null)[]; to?: number; play: string[] }
export interface TableData { ante: number; stack: number; nodes: TableNode[]; rest: RestNode[] }
/** 答えは大きいので、使うスタックの分だけ読み込む。 */
const FILES: Record<(typeof STACKS)[number], () => Promise<{ default: TableData }>> = {
  12: () => import('../../data/table/12.json'), 20: () => import('../../data/table/20.json'), 30: () => import('../../data/table/30.json'),
  40: () => import('../../data/table/40.json'), 60: () => import('../../data/table/60.json'), 100: () => import('../../data/table/100.json'),
};
const ready = new WeakMap<TableData, TableData>();
export async function loadTable(stack: number): Promise<TableData> {
  const raw = (await FILES[stack as keyof typeof FILES]()).default;
  let data = ready.get(raw);
  if (!data) ready.set(raw, (data = { ...raw, nodes: raw.nodes.map(whole) }));
  return data;
}
/** ルールでは選べるのに、答えの計算に入れていない手。押せるようにして、GTO が選ばない理由を見せる */
const OFF: Partial<Record<TableMove, string>> = {
  call: 'この設定（GTO Wizard の動画と同じ）の GTO は、SB 以外の席では、最初からコールだけで入りません。参加するならレイズ、参加しないならフォールドです。',
  fold: 'チェックならお金を払わずにフロップを見られるので、降りる理由がありません。',
};
/** 最初に動く場面にコールを、ただでチェックできる場面にフォールドを足す。GTO が選ぶ割合は 0% で、EV はない */
function whole(n: TableNode): TableNode {
  const [move, at] = n.id.startsWith('open') && !n.moves.includes('call') ? (['call', 1] as const) : n.moves.includes('check') ? (['fold', 0] as const) : [];
  if (at === undefined || !move) return n;
  const put = <T,>(xs: T[], x: T) => [...xs.slice(0, at), x, ...xs.slice(at)];
  return { ...n, off: move, moves: put(n.moves, move), next: put(n.next, null), freq: n.freq.map((f) => put(f, 0)), ev: n.ev.map((e) => put(e, -Infinity)) };
}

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
  const data = await loadTable(cond.stack || pick(STACKS)), nodes = data.nodes.filter((n) => n.sure.includes('1') && matches(n, cond));
  if (!nodes.length) throw new Error('この条件に合う問題がありません。席か問題の種類を変えてください。');
  // 席は同じ回数ずつ。場面は、普通に配って打ったときに起きる割合で選ぶ（オールインは、実際と同じくらいしか出ない）
  const player = pick([...new Set(nodes.map((n) => n.player))]), some = nodes.filter((n) => n.player === player);
  const node = some[pickWeighted(some.map((n) => n.seen), random)];
  const weights = Array.from({ length: NUM_CLASSES }, (_, h) => (node.sure[h] === '1' ? node.reach[h] * CLASS_COMBOS[h].length : 0));
  let cls = pickWeighted(weights, random);
  for (let i = 0; i < 20 && !worth(node.ev[cls].filter(Number.isFinite), ASK_POT, random); i++) cls = pickWeighted(weights, random);
  const combo = comboIndex(...(pick(CLASS_COMBOS[cls]) as [number, number]));
  return build(data, node, combo, dealOthers(data, node, combo, random), random);
}

/** 出題する手札を選ぶときの基準。小さくして、考えなくても分かる手札（72o など）を減らす。 */
const ASK_POT = 2;

// ---- 場面のつながり ----
type AnyNode = TableNode | RestNode;
interface Tree { nodes: Map<string, AnyNode>; /** 1 つ前の場面と、そこで選ばれた行動 */ from: Map<string, [AnyNode, number]> }
const trees = new WeakMap<TableData, Tree>();
function treeOf(data: TableData): Tree {
  let t = trees.get(data);
  if (!t) {
    const all: AnyNode[] = [...data.nodes, ...data.rest];
    t = { nodes: new Map(all.map((n) => [n.id, n])), from: new Map(all.flatMap((n) => n.next.flatMap((id, m) => (id ? [[id, [n, m]] as [string, [AnyNode, number]]] : [])))) };
    trees.set(data, t);
  }
  return t;
}
/** その場面で、手札 h が選ぶ割合 */
function chances(n: AnyNode, h: number): number[] {
  if ('freq' in n) return n.freq[h];
  const some = n.play.map((s) => parseInt(s[h], 36) / 35);
  return [...some, Math.max(0, 1 - some.reduce((a, b) => a + b, 0))];
}

/** ほかの席の手札を配る。もう行動した人には、GTO がその行動をする手札を、その割合で配る。 */
function dealOthers(data: TableData, node: TableNode, mine: number, random: () => number): (number | null)[] {
  const { from } = treeOf(data), did = SEATS.map(() => Array<number>(NUM_CLASSES).fill(1)), out = new Set<number>();
  for (let step = from.get(node.id); step; step = from.get(step[0].id)) {
    const [n, m] = step;
    if (n.moves[m] === 'fold') out.add(n.player);
    did[n.player] = did[n.player].map((w, h) => w * chances(n, h)[m]);
  }
  // 途中で場面をとばして降りた人（レイズ返しの後ろの人など）には、配らない
  const { act } = replay(data.stack, node);
  const used = new Set<number>(COMBO_CARDS[mine]);
  return SEATS.map((_, s) => {
    if (s === node.player || out.has(s) || act[s] === 'フォールド') return null;
    const weights = Array.from({ length: COMBO_CARDS.length }, (_, c) => (COMBO_CARDS[c].some((x) => used.has(x)) ? 0 : did[s][COMBO_CLASS[c]]));
    const combo = pickWeighted(weights, random);
    COMBO_CARDS[combo].forEach((x) => used.add(x));
    return combo;
  });
}

/** プリフロップのレイズの呼び名。最初がレイズ、レイズ返しが 3ベット、その返しが 4ベット */
export const betName = (raises: number) => (raises ? `${raises + 2}ベット` : 'レイズ');

/** 席の順に行動を進める。行動した人の間にいる席は、降りたことにする。 */
class Hand {
  readonly paid = [...BLINDS];
  readonly act = Array<string>(SEATS.length).fill('');
  readonly steps: Step[] = [];
  /** ここまでに何回レイズされたか（オールインも数える） */
  raises = 0;
  /** 次に行動する席 */
  private at = 0;
  constructor(readonly stack: number) {}
  get top() { return Math.max(...this.paid); }
  play(seat: number, act: string, to: number) { this.paid[seat] = to; this.act[seat] = act; this.steps.push({ seat, act, bet: to }); this.at = (seat + 1) % SEATS.length; }
  /** seat の番になるまで、間の人を降ろす。レイズが返されると、もう一度最初の席へ回る */
  foldUntil(seat: number): number[] {
    const out: number[] = [];
    for (let s = this.at; s !== seat; s = (s + 1) % SEATS.length) if (this.act[s] !== 'フォールド') { this.play(s, 'フォールド', this.paid[s]); out.push(s); }
    this.at = seat;
    return out;
  }
  /** 一番多く出した額まで出していない人を、順番に降ろす */
  close() { for (let i = 0, s = this.at; i < SEATS.length; i++, s = (s + 1) % SEATS.length) if (this.act[s] !== 'フォールド' && this.paid[s] < this.top) this.play(s, 'フォールド', this.paid[s]); }
  bet(seat: number, to: number): string {
    const what = to <= this.top ? 'コール' : to >= this.stack ? 'オールイン' : `${betName(this.raises)} ${bb(to)}`;
    if (to > this.top) this.raises++;
    this.play(seat, what, to);
    return what;
  }
  get left() { return SEATS.flatMap((_, s) => (this.act[s] === 'フォールド' ? [] : [s])); }
}

/** node の番になるまで進める */
function replay(stack: number, node: TableNode, tell: (text: string) => void = () => {}): Hand {
  const hand = new Hand(stack), name = (s: number) => (s === node.player ? 'あなた' : SEAT_NAMES[s]);
  const fold = (seat: number) => {
    const out = hand.foldUntil(seat);
    if (out.length) tell(`${out.length < 3 ? out.map(name).join('・') : `${name(out[0])}〜${name(out[out.length - 1])}`} がフォールド`);
  };
  for (const [seat, to] of node.line) {
    fold(seat);
    const what = hand.bet(seat, to);
    tell(`${name(seat)}${seat === node.player ? '' : ' '}が${what}${what === 'オールイン' ? ` ${bb(to)}` : ''}`);
  }
  fold(node.player);
  return hand;
}

function build(data: TableData, node: TableNode, combo: number, others: (number | null)[], random: () => number): Question {
  const { ante, stack } = data, hero = node.player, seats = SEATS.length, cls = COMBO_CLASS[combo];
  const story: string[] = [], { paid, act, steps, raises } = replay(stack, node, (t) => story.push(t));
  const pot = paid.reduce((s, v) => s + v, ante), top = Math.max(...paid), toCall = node.moves.includes('call') ? top - paid[hero] : 0;
  const action = (m: TableMove): PostflopAction => m === 'fold' ? { kind: 'fold', to: paid[hero], allIn: false } : m === 'check' ? { kind: 'check', to: paid[hero], allIn: false }
    : m === 'call' ? { kind: 'call', to: top, allIn: top >= stack } : m === 'raise' ? { kind: 'raise', to: node.to!, allIn: false, name: betName(raises) } : { kind: 'raise', to: stack, allIn: true };
  const hands: HandView[] = [];
  // GTO なら選ばない手を打って続きに来ると、自分の手札の重みは 0 になる。採点に使うので、それも入れる
  for (let h = 0; h < NUM_CLASSES; h++) if (node.reach[h] > 0 || h === cls) for (const [a, b] of CLASS_COMBOS[h]) hands.push({ combo: comboIndex(a, b), weight: node.reach[h] / 100, freq: node.freq[h].map((f) => f / 100), ev: node.ev[h] });
  const actions = node.moves.map((m) => ({ ...action(m as TableMove), ...(m === node.off && { off: OFF[m] }) }));
  const info: SeatInfo[] = SEAT_NAMES.map((n, s) => ({ name: n, hero: s === hero, folded: act[s] === 'フォールド', act: act[s], bet: paid[s], left: stack - paid[s], button: s === BTN }));
  return {
    pre: true, kind: kindOf(node), combo, story, steps, start: BLINDS, seats: info, gradePot: gradePot(node.line, stack),
    scene: `8 人テーブル・スタック ${bb(stack)}・BB アンティ ${bb(ante)}`, place: SEAT_NAMES[hero],
    view: { type: 'action', player: 0, board: [], street: [paid[hero], top], pot, toCall, stacks: [stack - paid[hero], stack], actions, hands, share: actions.map(() => 0) },
    facts: {
      equity: (node.equity?.[cls] ?? 0) / 100, need: toCall ? toCall / (pot + toCall) : 0,
      bets: node.moves.map((m) => (m === 'allin' && node.folds && node.called ? { folds: node.folds[cls] / 100, called: node.called[cls] / 100 } : null)),
    },
    behind: seats - 1 - hero, dice: diceOf(random), others,
    playOn: (choice, rnd) => playOut(data, node, combo, others, choice, rnd),
  };
}

/** あなたが choice を選んだ後、残りの人が、配られた手札で GTO の割合どおりに動く。 */
function playOut(data: TableData, start: TableNode, combo: number, others: (number | null)[], choice: number, random: () => number): After {
  const { nodes } = treeOf(data), hero = start.player, hand = replay(data.stack, start), before = hand.steps.length;
  const done = (text: string, follow: Question | null = null): After => ({ steps: hand.steps.slice(before), text, follow });
  const move = (n: AnyNode, m: number) => {
    const what = n.moves[m], s = n.player;
    if (what === 'fold') hand.play(s, 'フォールド', hand.paid[s]); else if (what === 'check') hand.play(s, 'チェック', hand.paid[s]);
    else hand.bet(s, what === 'call' ? hand.top : what === 'raise' ? n.to! : data.stack);
    return n.next[m];
  };
  let id = move(start, choice);
  if (start.moves[choice] === 'fold') return done('あなたが降りたので、ここで終わりです。残っていた人の手札はテーブルに出ています。');
  if (start.moves[choice] === start.off) return done('この先は計算していないので、ここで終わりです。残っていた人の手札はテーブルに出ています。');
  while (id) {
    const n = nodes.get(id);
    // めったに起きない続きは、計算が粗いのでデータに入れていない
    if (!n) return done('この先は、GTO ではほとんど起きない展開なので、ここで終わりです。');
    hand.foldUntil(n.player);
    if (n.player === hero) {
      const last = hand.steps.filter((s) => s.act !== 'フォールド').at(-1)!, what = `${SEAT_NAMES[last.seat]} が${last.act}。もう一度あなたの番です。`;
      return 'sure' in n && n.sure[COMBO_CLASS[combo]] === '1' ? done(what, build(data, n, combo, others.map((c, s) => (hand.act[s] === 'フォールド' ? null : c)), random)) : done(`${what}ただ、ここから先はこのアプリの計算では答えがはっきりしないので、出題しません。`);
    }
    const p = chances(n, COMBO_CLASS[others[n.player]!]).map((x, m) => (n.next[m] === null || nodes.has(n.next[m]) ? x : 0));
    id = move(n, p.some((x) => x > 0) ? pickWeighted(p, random) : 0);
  }
  hand.close();
  const pot = hand.paid.reduce((a, b) => a + b, data.ante), foes = hand.left.filter((s) => s !== hero).map((s) => SEAT_NAMES[s]);
  if (!hand.left.includes(hero)) return done('ほかの人どうしの勝負になったので、ここで終わりです。');
  if (!foes.length) return done(`全員が降りて、${bb(pot)} のポットを取りました。`);
  return done(hand.top >= data.stack ? `${foes.join('・')} とのオールイン勝負です（ポット ${bb(pot)}）。` : `${foes.join('・')} と、ポット ${bb(pot)} でフロップへ進みます。`);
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
      out.push(`${bb(best.to)} への${best.name}は、${view.actions.some((a) => a.kind === 'check') ? 'チェック' : '降りる'}より ${bb(ev[bestId])}${call >= 0 ? `、コールより ${bb(ev[bestId] - ev[call])}` : ''} 得です。`);
    }
    if (best.kind === 'fold') out.push(!enough ? '勝率が足りないので、降ります。' : allIn ? '勝率はほぼ境目で、降りるのとあまり変わりません。' : '勝率だけなら足りていますが、フロップから先で全部は取りきれないと見積もると、降りる方が得です。');
    if (best.kind === 'call') out.push(allIn ? '勝率が足りているので、コールで受けます。' : view.street[0] > 0 ? 'すでに払った分があるので、安くフロップを見られます。' : 'フロップを見て、続けるかを決められます。');
  } else {
    const fold = best.kind === 'fold';
    out.push(`あなたの後ろには、まだ ${behind} 人残っています。${behind >= 4 ? `人数が多いほど、誰かが強い手を持っている確率が上がるので、強い手だけで参加します。${fold ? 'この手札では足りません。' : 'この手札なら参加できます。'}`
      : behind <= 2 ? `人数が少ないので、広い手札で仕掛けられます。${fold ? 'それでも、この手札では足りません。' : ''}` : ''}`);
  }
  if (q.kind === 'open' && best.kind === 'call') out.push(`レイズせずに 1bb だけで入る「リンプ」です。安く参加できて、BB にレイズされても失う額が小さくすみます。レイズより ${bb(ev[bestId] - ev[view.actions.findIndex((a) => a.kind === 'raise' && !a.allIn)])} 得です。`);
  if (s && view.hands.every((h) => h.freq[shove] === 0)) {
    if (bestId !== shove) out.push(`オールインは、この場面の GTO ではほぼ使いません。「${label(bestId)}」より ${bb(ev[bestId] - ev[shove])} 損です。`);
  } else if (s) {
    out.push(`オールインすると、全員が降りる確率は ${pct(s.folds)}。コールされたときの勝率は ${pct(s.called)} です。`);
    if (bestId === shove) out.push(s.called >= 0.5 ? 'コールされても半分以上勝てる、強い手のオールインです。' : '降ろして取れる分が大きく、コールされても逆転の目があります。');
    else out.push(`「${label(bestId)}」は、オールインより ${bb(ev[bestId] - ev[shove])} 得です。`);
  }
  return out;
}
