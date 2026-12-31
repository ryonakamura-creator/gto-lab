import { COMBO_CARDS, NUM_COMBOS, comboIndex } from '../../engine/cards';
import { policy } from '../../game/cpu';
import type { CpuDecision } from '../../game/ev';
import { BB, live, options, positionName, pot, type HandState } from '../../game/holdem';
import type { LineMove, Player, PostflopConfig } from '../../solver/postflop';
import { bb } from './model';

/** CPU 対戦の 1 場面を、ターン・リバーのソルバーで解ける形に変える（画面には依存しない）。 */

export interface HandSpot {
  config: PostflopConfig;
  /** 2 人の呼び名（先に行動する人、後の人） */
  names: [string, string];
  hero: Player;
  /** あなたの手札（コンボ番号） */
  combo: number;
  /** このストリートの行動。最後があなたの選んだ手。 */
  line: LineMove[];
  /** 画面に出す、行動の説明（例: "CPU1（BB）が3.6bb をベット"） */
  story: string[];
}

/** 解く場面のレンジに残す下限（一番多い手札に対する割合）。ごくまれな手札は、答えにほぼ影響しないので除く。重いターンは多めに除く。 */
const minWeight = (s: HandState) => (s.street === 3 ? 0.02 : 0.05);

/** このストリートが、2 人だけで始まったか。途中で降りた人がいると、2 人のソルバーでは解けない。 */
export const canSolve = (s: HandState): boolean =>
  s.street >= 2 && live(s).length === 2 && !s.log.some((e) => e.street === s.street && e.action.type === 'fold');

/**
 * 席 seat の人が、このストリートの始まりに持っていそうな手札。
 * それまでの行動を CPU の打ち方で読み解く（ev.ts の posterior と同じ考え方）。ソルバーでは
 * 「2 人ともお互いの手札を知らない」ので、posterior と違い、相手の手札と重なるカードは除かない。
 */
function rangeOf(s: HandState, seat: number, before: CpuDecision[], keep?: number): Float64Array {
  const w = new Float64Array(NUM_COMBOS);
  const mine = before.filter((d) => d.state.toAct === seat).map((d) => ({ ...d, opts: options(d.state) }));
  for (let i = 0; i < NUM_COMBOS; i++) {
    const cards = COMBO_CARDS[i];
    if (s.board.includes(cards[0]) || s.board.includes(cards[1])) continue;
    let p = 1;
    for (const d of mine) { p *= policy(d.state, d.opts, cards)[d.choice]; if (p < 1e-9) break; }
    w[i] = p;
  }
  const top = Math.max(...w), min = minWeight(s);
  // CPU ならまず選ばない行動が続いたら、手札をしぼれないので全部の手札を同じ重みにする
  if (top < 1e-9) return w.map((_, i) => (COMBO_CARDS[i].some((c) => s.board.includes(c)) ? 0 : 1));
  for (let i = 0; i < NUM_COMBOS; i++) w[i] = w[i] / top < min ? 0 : w[i] / top;
  // CPU なら降りている手札で続けたときも、あなたの手札の答えは出せるように残す
  if (keep !== undefined) w[keep] = Math.max(w[keep], min);
  return w;
}

/**
 * state はあなたが行動する直前の状態、choice は選んだ選択肢の番号、history はそのハンドの全員の行動。
 * 相手の本当の手札は使わない。
 */
export function handSpot(state: HandState, choice: number, history: CpuDecision[]): HandSpot {
  const s = state, seat = s.toAct;
  const villain = live(s).find((i) => i !== seat)!;
  // フロップ以降は、ボタンの次の席から順に行動する
  const order = (i: number) => (i - s.button - 1 + s.n) % s.n;
  const seats = order(seat) < order(villain) ? [seat, villain] : [villain, seat];
  const committed = s.committed.reduce((a, b) => a + b, 0);
  const potStart = (pot(s) - committed) / BB;
  const stack = Math.min(...seats.map((i) => s.stacks[i] + s.committed[i])) / BB;

  const all = [...s.log.filter((e) => e.street === s.street), { player: seat, action: options(s)[choice].action }];
  const player = (i: number) => seats.indexOf(i) as Player;
  const line: LineMove[] = all.map(({ player: i, action: a }) => ({ player: player(i), kind: a.type, to: a.type === 'raise' ? Math.min(stack, a.to / BB) : 0 }));

  // 実際のベットの大きさを木に入れる。レイズの大きさは 1 種類なので、あなたのレイズ（なければ最後のレイズ）に合わせる
  const spent: [number, number] = [0, 0];
  let bet: number | undefined, raise = 0.6, raises = -1, exact = false;
  for (const m of line) {
    const toCall = spent[1 - m.player] - spent[m.player];
    if (m.kind === 'raise') {
      // 残りの大半を賭けたがオールインではない手は、オールインにまとめずにそのまま計算する
      if (m.to < stack - 0.01 && m.to - spent[m.player] >= (stack - spent[m.player]) * 0.6) exact = true;
      if (++raises === 0) bet = m.to / potStart;
      else raise = Math.max(0.1, (m.to - spent[1 - m.player]) / (potStart + spent[0] + spent[1] + toCall));
      spent[m.player] = m.to;
    } else if (m.kind === 'call') spent[m.player] = spent[1 - m.player];
  }
  const river = s.board.length === 5;
  // リバーは対戦のボタンと同じ 3 種類と実際の大きさ。ターンは何倍も重いので、実際の大きさだけ（ベットがなければ 66%）
  const betSizes = bet === undefined ? (river ? [0.33, 0.66, 1] : [0.66]) : [...(river ? [0.33, 0.66, 1].filter((f) => Math.abs(f - bet) > 0.05) : []), bet];

  const before = history.filter((d) => d.state.street < s.street);
  const combo = comboIndex(...s.holes[seat]);
  const names = seats.map((i) => `${i === seat ? 'あなた' : `CPU${i}`}（${positionName(s, i)}）`) as [string, string];
  return {
    config: {
      board: [...s.board], pot: potStart, stack, betSizes, laterBetSizes: [0.66], raiseSize: raise, ...(exact && { allInShare: 0.99 }), maxRaises: Math.max(river ? 2 : 1, raises),
      ranges: seats.map((i) => rangeOf(s, i, before, i === seat ? combo : undefined)) as [Float64Array, Float64Array],
    },
    names, hero: player(seat), combo, line,
    story: line.slice(0, -1).map((m, i) => {
      const raised = line.slice(0, i).some((x) => x.kind === 'raise');
      return `${names[m.player]}が${{ fold: 'フォールド', check: 'チェック', call: 'コール', raise: `${bb(m.to)} ${raised ? 'にレイズ' : 'をベット'}` }[m.kind]}`;
    }),
  };
}

/** 対戦画面からソルバーの画面へ渡す場面。レンジが大きいので、URL ではなくここに置く。 */
let opened: HandSpot | null = null;
export const HAND_HASH = '#solver/hand';
export const openedSpot = (): HandSpot | null => opened;
export function openSpot(spot: HandSpot): void { opened = spot; location.hash = HAND_HASH; }
