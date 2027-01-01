import type { Card } from '../engine/cards';
import { evaluate } from '../engine/evaluator';
import type { Rng } from '../engine/rng';

/**
 * ノーリミットホールデム（2〜6 人）の状態機械（純粋関数）。
 *
 * - チップは整数で扱い、1bb = 100 チップ（端数のないベット額計算のため）。
 * - 席は 0..n-1 の時計回り。ボタンの次が SB、その次が BB。
 *   ヘッズアップだけは特別で、ボタン = SB がプリフロップで先に行動し、フロップ以降は BB が先。
 * - 将来のボードは状態に持たず、ストリートが進むたびに `rng` で未使用のカードから配る。
 *   こうすることで、EV のロールアウトでも同じ関数でゲームを最後まで進められる。
 * - オールインが絡むときは、出した額ごとにポットを層に分けて（サイドポット）、
 *   各層をその層に参加している人の中で一番強い手が取る。
 */
export const BB = 100;
export const SB = 50;
export const MAX_PLAYERS = 6;

export type Street = 0 | 1 | 2 | 3; // プリフロップ・フロップ・ターン・リバー
export const STREET_NAMES = ['プリフロップ', 'フロップ', 'ターン', 'リバー'] as const;

export type Action =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  /** このストリートでの合計ベット額を `to` にする（ベット・レイズ・オールインを兼ねる）。 */
  | { type: 'raise'; to: number };

export interface LogEntry { player: number; street: Street; action: Action; amount: number; allIn: boolean }

export interface HandState {
  /** 人数（2〜6）。 */
  n: number;
  holes: [Card, Card][];
  board: Card[];
  /** 各プレイヤーの手元に残っているチップ。 */
  stacks: number[];
  /** このストリートで出したチップ。 */
  committed: number[];
  /** このハンド全体で出したチップ。 */
  invested: number[];
  folded: boolean[];
  /** このストリートで、最後のフルレイズ以降に行動済みか。 */
  acted: boolean[];
  button: number;
  street: Street;
  toAct: number;
  /** このストリートの最高ベット額（= コールに必要な合計額）。 */
  currentBet: number;
  /** 最後のベット/レイズの上げ幅（ミニマムレイズの計算用）。 */
  lastRaise: number;
  done: boolean;
  /** 終了時: 各プレイヤーがポットから受け取った額。 */
  payout?: number[];
  /** 終了時: ショーダウンになったか。 */
  showdown?: boolean;
  /** 終了時: ポットの一部でも受け取ったプレイヤー。 */
  winners?: number[];
  log: LogEntry[];
}

export const pot = (s: HandState): number => s.invested.reduce((a, b) => a + b, 0);
export const toCall = (s: HandState, p: number = s.toAct): number => Math.max(0, s.currentBet - s.committed[p]);
export const sbSeat = (s: { n: number; button: number }) => (s.n === 2 ? s.button : (s.button + 1) % s.n);
export const bbSeat = (s: { n: number; button: number }) => (s.n === 2 ? (s.button + 1) % 2 : (s.button + 2) % s.n);
/** まだ降りていないプレイヤー。 */
export const live = (s: HandState): number[] => s.folded.flatMap((f, i) => (f ? [] : [i]));

/** ボタンからの距離で決まるポジション名。 */
const POSITION_NAMES: Record<number, string[]> = {
  2: ['BTN/SB', 'BB'],
  3: ['BTN', 'SB', 'BB'],
  4: ['BTN', 'SB', 'BB', 'CO'],
  5: ['BTN', 'SB', 'BB', 'UTG', 'CO'],
  6: ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'],
};
export const positionName = (s: { n: number; button: number }, seat: number): string =>
  POSITION_NAMES[s.n][(seat - s.button + s.n) % s.n];

/** 使われていないカードからランダムに n 枚配る。 */
function drawCards(used: Set<Card>, n: number, rng: Rng): Card[] {
  const out: Card[] = [];
  while (out.length < n) {
    const c = (rng() * 52) | 0;
    if (!used.has(c)) { used.add(c); out.push(c); }
  }
  return out;
}

export function usedCards(s: HandState): Set<Card> {
  return new Set<Card>([...s.holes.flat(), ...s.board]);
}

/** 新しいハンドを開始する（ブラインドを払い、手札を配る）。全員のスタックは stackBb から始まる。 */
export function newHand(n: number, stackBb: number, button: number, rng: Rng, holes?: [Card, Card][]): HandState {
  if (n < 2 || n > MAX_PLAYERS) throw new Error(`players must be 2..${MAX_PLAYERS}`);
  const used = new Set<Card>(holes?.flat());
  const h = holes ?? Array.from({ length: n }, () => drawCards(used, 2, rng) as [Card, Card]);
  const stack = Math.round(stackBb * BB);
  const s: HandState = {
    n, holes: h, board: [],
    stacks: Array<number>(n).fill(stack), committed: Array<number>(n).fill(0), invested: Array<number>(n).fill(0),
    folded: Array<boolean>(n).fill(false), acted: Array<boolean>(n).fill(false),
    button, street: 0, toAct: 0, currentBet: BB, lastRaise: BB, done: false, log: [],
  };
  post(s, sbSeat(s), Math.min(SB, stack));
  post(s, bbSeat(s), Math.min(BB, stack));
  // プリフロップの最初の行動者: ヘッズアップはボタン、それ以外は BB の次（UTG）。
  s.toAct = n === 2 ? button : (bbSeat(s) + 1) % n;
  return s;
}

function post(s: HandState, p: number, amount: number) {
  s.stacks[p] -= amount;
  s.committed[p] += amount;
  s.invested[p] += amount;
}

function clone(s: HandState): HandState {
  return {
    ...s,
    holes: s.holes.map((h) => [h[0], h[1]] as [Card, Card]),
    board: [...s.board], stacks: [...s.stacks], committed: [...s.committed], invested: [...s.invested],
    folded: [...s.folded], acted: [...s.acted], log: [...s.log],
  };
}

export interface Legal {
  canFold: boolean;
  canCheck: boolean;
  callAmount: number; // 0 ならコール不可
  minRaiseTo: number; // 0 ならレイズ不可
  maxRaiseTo: number;
}

export function legalActions(s: HandState): Legal {
  const p = s.toAct;
  const tc = toCall(s);
  const maxTo = s.committed[p] + s.stacks[p];
  // レイズできない場合:
  // - 自分以外の全員がオールイン済み（レイズしても誰もコールできない）
  // - 自分はすでに行動済みで、その後のレイズが「足りないオールイン」だった（アクションは再開されない）
  const othersCanAct = s.folded.some((f, i) => !f && i !== p && s.stacks[i] > 0);
  const canRaise = s.stacks[p] > tc && othersCanAct && !s.acted[p];
  const minTo = Math.min(maxTo, s.currentBet + Math.max(s.lastRaise, BB));
  return {
    canFold: tc > 0,
    canCheck: tc === 0,
    callAmount: tc > 0 ? Math.min(tc, s.stacks[p]) : 0,
    minRaiseTo: canRaise ? minTo : 0,
    maxRaiseTo: canRaise ? maxTo : 0,
  };
}

/** from の次から時計回りに、まだ行動が必要なプレイヤーを探す。いなければ -1（ストリート終了）。 */
function nextActor(s: HandState, from: number): number {
  for (let i = 1; i <= s.n; i++) {
    const q = (from + i) % s.n;
    if (s.folded[q] || s.stacks[q] === 0) continue;
    if (!s.acted[q] || s.committed[q] < s.currentBet) return q;
  }
  return -1;
}

/** アクションを適用した新しい状態を返す。ストリートの進行やショーダウンもここで処理する。 */
export function applyAction(state: HandState, action: Action, rng: Rng): HandState {
  if (state.done) throw new Error('Hand is over');
  const s = clone(state);
  const p = s.toAct;
  const legal = legalActions(s);
  let amount = 0;

  switch (action.type) {
    case 'fold':
      if (!legal.canFold) throw new Error('Cannot fold');
      s.folded[p] = true;
      break;
    case 'check':
      if (!legal.canCheck) throw new Error('Cannot check');
      break;
    case 'call':
      if (!legal.callAmount) throw new Error('Cannot call');
      amount = legal.callAmount;
      post(s, p, amount);
      break;
    case 'raise': {
      if (!legal.maxRaiseTo) throw new Error('Cannot raise');
      const to = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, Math.round(action.to)));
      const raiseBy = to - s.currentBet;
      amount = to - s.committed[p];
      post(s, p, amount);
      if (raiseBy >= s.lastRaise) {
        // フルレイズ: 他の全員に再び行動の権利（レイズを含む）が戻る。
        s.lastRaise = raiseBy;
        s.acted.fill(false);
      }
      // 足りないオールインはアクションを再開しない（行動済みの人はコールかフォールドのみ）。
      s.currentBet = Math.max(s.currentBet, to);
      break;
    }
  }
  s.acted[p] = true;
  s.log.push({ player: p, street: s.street, action, amount, allIn: action.type !== 'fold' && s.stacks[p] === 0 });

  if (live(s).length === 1) return finishByFold(s);
  const next = nextActor(s, p);
  if (next === -1) return nextStreet(s, rng);
  s.toAct = next;
  return s;
}

/** 誰にもコールされなかった分（最高額と 2 番目の額の差）を持ち主に返す。 */
function returnUncalled(s: HandState) {
  let top = 0;
  for (let i = 1; i < s.n; i++) if (s.committed[i] > s.committed[top]) top = i;
  const second = Math.max(0, ...s.committed.filter((_, i) => i !== top));
  const extra = s.committed[top] - second;
  if (extra <= 0) return;
  s.committed[top] -= extra;
  s.invested[top] -= extra;
  s.stacks[top] += extra;
}

function nextStreet(s: HandState, rng: Rng): HandState {
  returnUncalled(s);
  const canAct = live(s).filter((i) => s.stacks[i] > 0).length;
  if (s.street === 3 || canAct <= 1) {
    // 残りのボードを配ってショーダウン。
    s.board.push(...drawCards(usedCards(s), 5 - s.board.length, rng));
    s.street = 3;
    return showdown(s);
  }
  s.street = (s.street + 1) as Street;
  s.board.push(...drawCards(usedCards(s), s.street === 1 ? 3 : 1, rng));
  s.committed.fill(0);
  s.acted.fill(false);
  s.currentBet = 0;
  s.lastRaise = BB;
  // フロップ以降はボタンの次（ヘッズアップなら BB）から。
  s.toAct = nextActor(s, s.button);
  return s;
}

function finishByFold(s: HandState): HandState {
  returnUncalled(s);
  const w = live(s)[0];
  const total = pot(s);
  s.payout = Array(s.n).fill(0);
  s.payout[w] = total;
  s.stacks[w] += total;
  s.winners = [w];
  s.showdown = false;
  s.done = true;
  return s;
}

/**
 * サイドポットを含むショーダウン。出した額（invested）の段ごとにポットを分け、
 * 各段はその額以上を出していて降りていないプレイヤーの中で、一番強い手が取る。
 * 割り切れない端数は、ボタンの次から時計回りで最初の勝者に渡す。
 */
function showdown(s: HandState): HandState {
  const score = s.holes.map((h, i) => (s.folded[i] ? -1 : evaluate([...h, ...s.board])));
  const levels = [...new Set(s.invested.filter((x) => x > 0))].sort((a, b) => a - b);
  s.payout = Array(s.n).fill(0);
  let prev = 0;
  let carry = 0; // 参加者が全員降りている段の額は、次の段に持ち越す
  for (const level of levels) {
    let amount = carry;
    for (let i = 0; i < s.n; i++) amount += Math.min(s.invested[i], level) - Math.min(s.invested[i], prev);
    prev = level;
    const eligible = live(s).filter((i) => s.invested[i] >= level);
    if (!eligible.length) { carry = amount; continue; }
    carry = 0;
    const best = Math.max(...eligible.map((i) => score[i]));
    const winners = eligible.filter((i) => score[i] === best);
    const share = Math.floor(amount / winners.length);
    for (const w of winners) s.payout[w] += share;
    let rest = amount - share * winners.length;
    for (let k = 1; rest > 0 && k <= s.n; k++) {
      const q = (s.button + k) % s.n;
      if (winners.includes(q)) { s.payout[q] += rest; rest = 0; }
    }
  }
  // 最後の段まで参加者がいなかった分（通常は起こらない）は、残っている中で最強の手へ。
  if (carry > 0) {
    const l = live(s);
    const best = l.reduce((a, b) => (score[b] > score[a] ? b : a));
    s.payout[best] += carry;
  }
  for (let i = 0; i < s.n; i++) s.stacks[i] += s.payout[i];
  s.winners = s.payout.flatMap((x, i) => (x > 0 ? [i] : []));
  s.showdown = true;
  s.done = true;
  return s;
}

/* ---------- 抽象化したアクション（ボタンに並べる選択肢） ---------- */

export interface Option { id: string; label: string; action: Action }

/** プリフロップで、今行動する人より前にリンプ（レイズせず 1bb だけで参加）した人数。BB は払っているだけなので数えない。 */
export const limpersBefore = (s: HandState): number => s.committed.filter((c, i) => i !== bbSeat(s) && i !== s.toAct && c === BB && !s.folded[i]).length;

/**
 * 実際に押せるアクションを、練習しやすいサイズに絞って並べる。
 * プリフロップ: 2.5bb / 3.5bb のオープン（リンパー 1 人につき +1bb）、3 倍の 3bet。
 * フロップ以降: ポットの 33% / 66% / 100%、レイズは 3 倍とポットサイズ。
 * どのサイズでもオールインは常に選べる。サイズが重なる選択肢は 1 つにまとめる。
 */
export function options(s: HandState): Option[] {
  const L = legalActions(s);
  const p = s.toAct;
  const out: Option[] = [];
  if (L.canFold) out.push({ id: 'fold', label: 'フォールド', action: { type: 'fold' } });
  if (L.canCheck) out.push({ id: 'check', label: 'チェック', action: { type: 'check' } });
  if (L.callAmount) out.push({ id: 'call', label: `コール ${fmtBb(L.callAmount)}`, action: { type: 'call' } });
  if (!L.maxRaiseTo) return out;

  const tc = toCall(s);
  const sizes: { id: string; label: string; to: number }[] = [];
  const potNow = pot(s);
  if (s.street === 0 && s.currentBet <= BB) {
    // リンパー（BB 以外で BB と同額を入れた人）の数だけ大きくする。
    const limpers = limpersBefore(s);
    sizes.push(
      { id: 'open25', label: 'レイズ', to: (2.5 + limpers) * BB },
      { id: 'open35', label: 'レイズ', to: (3.5 + limpers) * BB },
    );
  } else if (tc > 0) {
    sizes.push({ id: 'raise3x', label: 'レイズ 3倍', to: 3 * s.currentBet });
    if (s.street > 0) {
      // ポットサイズレイズ: コールした後のポット分を上乗せ。
      sizes.push({ id: 'raisePot', label: 'レイズ ポット', to: s.currentBet + potNow + tc });
    }
  } else {
    for (const [id, f, label] of [['b33', 0.33, '33%'], ['b66', 0.66, '66%'], ['b100', 1, 'ポット']] as const)
      sizes.push({ id, label: `ベット ${label}`, to: s.committed[p] + Math.round(potNow * f) });
  }
  let lastTo = 0;
  for (const z of sizes) {
    const to = Math.max(L.minRaiseTo, Math.round(z.to));
    if (to >= L.maxRaiseTo || to <= lastTo) continue;
    out.push({ id: z.id, label: `${z.label}（${fmtBb(to)}）`, action: { type: 'raise', to } });
    lastTo = to;
  }
  out.push({ id: 'allin', label: `オールイン（${fmtBb(L.maxRaiseTo)}）`, action: { type: 'raise', to: L.maxRaiseTo } });
  return out;
}

/** このストリートで、ここまでにレイズ（ベット）が何回あったか。プリフロップのブラインドは数えない。 */
export const raisesThisStreet = (s: HandState): number =>
  s.log.filter((e) => e.street === s.street && e.action.type === 'raise').length;

export const fmtBb = (chips: number): string => {
  const v = chips / BB;
  return `${Number.isInteger(v) ? v : v.toFixed(1)}bb`;
};

export function describeAction(e: LogEntry): string {
  switch (e.action.type) {
    case 'fold': return 'フォールド';
    case 'check': return 'チェック';
    case 'call': return `コール ${fmtBb(e.amount)}${e.allIn ? '（オールイン）' : ''}`;
    case 'raise': return `${e.allIn ? 'オールイン' : 'ベット/レイズ'} → ${fmtBb(e.action.to)}`;
  }
}
