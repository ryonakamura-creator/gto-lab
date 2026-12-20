import type { Card } from '../engine/cards';
import { evaluate } from '../engine/evaluator';
import type { Rng } from '../engine/rng';

/**
 * ヘッズアップ・ノーリミットホールデムの状態機械（純粋関数）。
 *
 * - チップは整数で扱い、1bb = 100 チップ（端数のないベット額計算のため）。
 * - ヘッズアップではボタン = SB。プリフロップは SB が先、フロップ以降は BB が先に行動する。
 * - 将来のボードは状態に持たず、ストリートが進むたびに `rng` で未使用のカードから配る。
 *   こうすることで、EV のロールアウトでも同じ関数でゲームを最後まで進められる。
 */
export const BB = 100;
export const SB = 50;

export type Street = 0 | 1 | 2 | 3; // プリフロップ・フロップ・ターン・リバー
export const STREET_NAMES = ['プリフロップ', 'フロップ', 'ターン', 'リバー'] as const;

export type Action =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  /** このストリートでの合計ベット額を `to` にする（ベット・レイズ・オールインを兼ねる）。 */
  | { type: 'raise'; to: number };

export interface LogEntry { player: 0 | 1; street: Street; action: Action; amount: number; allIn: boolean }

export interface HandState {
  holes: [[Card, Card], [Card, Card]];
  board: Card[];
  /** 各プレイヤーの手元に残っているチップ。 */
  stacks: [number, number];
  /** このストリートで出したチップ。 */
  committed: [number, number];
  /** このハンド全体で出したチップ。 */
  invested: [number, number];
  button: 0 | 1;
  street: Street;
  toAct: 0 | 1;
  /** 最後のベット/レイズの上げ幅（ミニマムレイズの計算用）。 */
  lastRaise: number;
  /** このストリートで、最後のベット以降に行動済みか。 */
  acted: [boolean, boolean];
  done: boolean;
  /** 終了時: 各プレイヤーがポットから受け取った額。 */
  payout?: [number, number];
  /** 終了時: ショーダウンになったか。 */
  showdown?: boolean;
  winner?: 0 | 1 | 'split';
  log: LogEntry[];
}

const other = (p: 0 | 1): 0 | 1 => (p === 0 ? 1 : 0);
export const pot = (s: HandState): number => s.invested[0] + s.invested[1];
export const toCall = (s: HandState, p: 0 | 1 = s.toAct): number => Math.max(0, s.committed[other(p)] - s.committed[p]);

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
  return new Set<Card>([...s.holes[0], ...s.holes[1], ...s.board]);
}

/** 新しいハンドを開始する（ブラインドを払い、手札を配る）。 */
export function newHand(stackBb: number, button: 0 | 1, rng: Rng, holes?: [[Card, Card], [Card, Card]]): HandState {
  const used = new Set<Card>();
  const h = holes ?? ([drawCards(used, 2, rng), drawCards(used, 2, rng)] as [[Card, Card], [Card, Card]]);
  const stack = Math.round(stackBb * BB);
  const bb = other(button);
  const s: HandState = {
    holes: h, board: [], stacks: [stack, stack], committed: [0, 0], invested: [0, 0],
    button, street: 0, toAct: button, lastRaise: BB, acted: [false, false], done: false, log: [],
  };
  post(s, button, Math.min(SB, stack));
  post(s, bb, Math.min(BB, stack));
  return s;
}

function post(s: HandState, p: 0 | 1, amount: number) {
  s.stacks[p] -= amount;
  s.committed[p] += amount;
  s.invested[p] += amount;
}

function clone(s: HandState): HandState {
  return {
    ...s,
    holes: [[...s.holes[0]], [...s.holes[1]]] as HandState['holes'],
    board: [...s.board], stacks: [...s.stacks], committed: [...s.committed], invested: [...s.invested],
    acted: [...s.acted], log: [...s.log],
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
  const p = s.toAct, o = other(p);
  const tc = toCall(s);
  const maxTo = s.committed[p] + s.stacks[p];
  // 相手がすでにオールインならレイズしても意味がない。
  const canRaise = s.stacks[p] > tc && s.stacks[o] > 0;
  const minTo = Math.min(maxTo, s.committed[o] + Math.max(s.lastRaise, BB));
  return {
    canFold: tc > 0,
    canCheck: tc === 0,
    callAmount: tc > 0 ? Math.min(tc, s.stacks[p]) : 0,
    minRaiseTo: canRaise ? minTo : 0,
    maxRaiseTo: canRaise ? maxTo : 0,
  };
}

/** アクションを適用した新しい状態を返す。ストリートの進行やショーダウンもここで処理する。 */
export function applyAction(state: HandState, action: Action, rng: Rng): HandState {
  if (state.done) throw new Error('Hand is over');
  const s = clone(state);
  const p = s.toAct, o = other(p);
  const legal = legalActions(s);
  let amount = 0;

  switch (action.type) {
    case 'fold':
      if (!legal.canFold) throw new Error('Cannot fold');
      s.log.push({ player: p, street: s.street, action, amount: 0, allIn: false });
      return finish(s, o);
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
      const raiseBy = to - s.committed[o];
      amount = to - s.committed[p];
      post(s, p, amount);
      if (raiseBy >= s.lastRaise) s.lastRaise = raiseBy; // 足りないオールインはアクションを再開しない
      s.acted = [false, false];
      break;
    }
  }
  s.acted[p] = true;
  s.log.push({ player: p, street: s.street, action, amount, allIn: s.stacks[p] === 0 });

  // ストリートが終わる条件:
  // - コールで額がそろい、相手がすでに行動済み（プリフロップの SB のリンプでは BB にまだ選択権がある）
  // - コールでどちらかがオールインになった（足りない分は nextStreet で返却される）
  // - 相手が行動済みのあとのチェック
  const streetOver =
    (action.type === 'call' && (s.acted[o] || s.stacks[p] === 0 || s.stacks[o] === 0)) ||
    (action.type === 'check' && s.acted[o]);
  if (streetOver) return nextStreet(s, rng);
  s.toAct = o;
  return s;
}

function returnUncalled(s: HandState) {
  const diff = s.committed[0] - s.committed[1];
  if (diff === 0) return;
  const p: 0 | 1 = diff > 0 ? 0 : 1;
  const extra = Math.abs(diff);
  s.committed[p] -= extra;
  s.invested[p] -= extra;
  s.stacks[p] += extra;
}

function nextStreet(s: HandState, rng: Rng): HandState {
  returnUncalled(s);
  const allIn = s.stacks[0] === 0 || s.stacks[1] === 0;
  if (s.street === 3 || allIn) {
    // 残りのボードを配ってショーダウン。
    const used = usedCards(s);
    s.board.push(...drawCards(used, 5 - s.board.length, rng));
    s.street = 3;
    return showdown(s);
  }
  s.street = (s.street + 1) as Street;
  s.board.push(...drawCards(usedCards(s), s.street === 1 ? 3 : 1, rng));
  s.committed = [0, 0];
  s.acted = [false, false];
  s.lastRaise = BB;
  s.toAct = other(s.button); // フロップ以降は BB から
  return s;
}

function finish(s: HandState, winner: 0 | 1): HandState {
  returnUncalled(s);
  const total = pot(s);
  s.payout = winner === 0 ? [total, 0] : [0, total];
  s.stacks[winner] += total;
  s.winner = winner;
  s.showdown = false;
  s.done = true;
  return s;
}

function showdown(s: HandState): HandState {
  const sc0 = evaluate([...s.holes[0], ...s.board]);
  const sc1 = evaluate([...s.holes[1], ...s.board]);
  if (sc0 !== sc1) {
    const r = finish(s, sc0 > sc1 ? 0 : 1);
    r.showdown = true;
    return r;
  }
  const total = pot(s);
  const half = Math.floor(total / 2);
  // 割り切れない 1 チップはボタンでない方（先に行動する側）に渡す。
  const extra = total - 2 * half;
  const first = other(s.button);
  s.payout = [half + (first === 0 ? extra : 0), half + (first === 1 ? extra : 0)];
  s.stacks[0] += s.payout[0];
  s.stacks[1] += s.payout[1];
  s.winner = 'split';
  s.showdown = true;
  s.done = true;
  return s;
}

/* ---------- 抽象化したアクション（ボタンに並べる選択肢） ---------- */

export interface Option { id: string; label: string; action: Action }

/**
 * 実際に押せるアクションを、練習しやすいサイズに絞って並べる。
 * プリフロップ: 2.5bb / 3.5bb のオープン、3 倍の 3bet。フロップ以降: ポットの 33% / 66% / 100%、レイズは 3 倍。
 * どのサイズでもオールインは常に選べる。サイズが重なる選択肢は 1 つにまとめる。
 */
export function options(s: HandState): Option[] {
  const L = legalActions(s);
  const p = s.toAct, o = other(p);
  const out: Option[] = [];
  if (L.canFold) out.push({ id: 'fold', label: 'フォールド', action: { type: 'fold' } });
  if (L.canCheck) out.push({ id: 'check', label: 'チェック', action: { type: 'check' } });
  if (L.callAmount) out.push({ id: 'call', label: `コール ${fmtBb(L.callAmount)}`, action: { type: 'call' } });
  if (!L.maxRaiseTo) return out;

  const facing = s.committed[o];
  const sizes: { id: string; label: string; to: number }[] = [];
  const potNow = pot(s);
  if (s.street === 0 && facing <= BB) {
    sizes.push({ id: 'open25', label: 'レイズ 2.5bb', to: 2.5 * BB }, { id: 'open35', label: 'レイズ 3.5bb', to: 3.5 * BB });
  } else if (toCall(s) > 0) {
    sizes.push({ id: 'raise3x', label: 'レイズ 3倍', to: 3 * facing });
    if (s.street > 0) {
      // ポットサイズレイズ: コールした後のポット分を上乗せ。
      const potRaise = facing + (potNow + toCall(s));
      sizes.push({ id: 'raisePot', label: 'レイズ ポット', to: potRaise });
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
