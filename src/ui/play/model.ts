import { formatCards } from '../../engine/cards';
import type { Analysis } from '../../game/ev';
import { live, positionName, type HandState } from '../../game/holdem';
import type { HandDto } from '../../api/client';

/**
 * CPU 対戦画面の「見た目に関係ないロジック」（判断の評価、Rails に送る形への変換など）。
 * React に依存しないので、そのまま単体テストできる。
 */

export { HAND_NAMES_JA } from '../../game/explain';

/** あなたの席。常に 0 番で、画面では一番下に表示する。 */
export const HERO = 0;
/** 残っている相手が多いほど 1 回のシミュレーションが重いので、回数を減らして待ち時間をそろえる。 */
export const rolloutsFor = (opponents: number) => (opponents <= 1 ? 2500 : opponents === 2 ? 1500 : 1000);
export const seatName = (s: { n: number; button: number }, seat: number) => (seat === HERO ? 'あなた' : `CPU${seat}`) + `（${positionName(s, seat)}）`;

/** あなたの 1 回の判断（その場面の分析結果つき）。 */
export interface Decision {
  street: number;
  board: number[];
  chosenId: string;
  chosenLabel: string;
  potBb: number;
  toCallBb: number;
  /** 判断した時点で降りていなかった人数（自分を含む）。 */
  playersInHand: number;
  position: string;
  /** このストリートで、判断の前にあったレイズ（ベット）の回数。 */
  raisesBefore: number;
  analysis: Analysis;
  /** 行動する直前の状態と、選んだ選択肢の番号（GTO のソルバーに渡すために残す）。 */
  state: HandState;
  choice: number;
}
export interface Stats { hands: number; netBb: number; decisions: number; evLoss: number; best: number }

export const STATS_KEY = 'gto-lab:play-stats';
export const loadStats = (): Stats => {
  try { return { hands: 0, netBb: 0, decisions: 0, evLoss: 0, best: 0, ...(JSON.parse(localStorage.getItem(STATS_KEY) ?? '{}') as Partial<Stats>) }; }
  catch { return { hands: 0, netBb: 0, decisions: 0, evLoss: 0, best: 0 }; }
};

/**
 * 最善との差が 0.3bb 以内か、シミュレーションの誤差の範囲なら「ほぼ最善」とみなす。
 * 対戦の採点と復習の答え合わせで使い、サーバー側の Decision#grade_for と同じ基準にする。
 */
export function isClose(loss: number, best: { stdErr: number }, chosen: { stdErr: number }): boolean {
  const noise = 1.5 * Math.hypot(best.stdErr, chosen.stdErr);
  // 1 - 0.7 = 0.30000000000000004 のような小数の誤差は、丸めて取り除く
  return Math.round(loss * 1000) / 1000 <= Math.max(0.3, noise);
}

/** 選んだアクションの評価: 最善との差と、シミュレーション誤差を比べる。 */
export function grade(d: Decision): { loss: number; kind: 'best' | 'close' | 'mistake'; best: Analysis['options'][number]; chosen: Analysis['options'][number] } {
  const opts = d.analysis.options;
  const best = opts.find((o) => o.id === d.analysis.bestId)!;
  const chosen = opts.find((o) => o.id === d.chosenId)!;
  const loss = Math.max(0, best.ev - chosen.ev);
  const kind = chosen.id === best.id ? 'best' : isClose(loss, best, chosen) ? 'close' : 'mistake';
  return { loss, kind, best, chosen };
}

/** ハンドごとの番号を作る。randomUUID は https と localhost でしか使えないので、なければ乱数で代用する。 */
export const newHandKey = (): string => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Rails に送る形に変換する（カードは "AhKd" 形式の文字列）。 */
export function toHandDto(s: HandState, decisions: Decision[], stackBb: number, net: number): HandDto {
  return {
    stack_bb: stackBb, net_bb: Math.round(net * 100) / 100, hero_button: s.button === HERO, players: s.n, hero_position: positionName(s, HERO),
    hero_cards: formatCards(s.holes[HERO]), cpu_cards: s.showdown ? live(s).filter((i) => i !== HERO).map((i) => formatCards(s.holes[i])).join(' ') : null, board: formatCards(s.board),
    result: net > 0 ? 'win' : net < 0 || !s.winners?.includes(HERO) ? 'lose' : 'split', showdown: !!s.showdown, log: s.log,
    decisions: decisions.map((d) => ({
      street: d.street, board: formatCards(d.board), hole_cards: formatCards(s.holes[HERO]), hero_button: s.button === HERO,
      pot_bb: d.potBb, to_call_bb: d.toCallBb, players_in_hand: d.playersInHand, position: d.position, raises_before: d.raisesBefore, chosen_id: d.chosenId, chosen_label: d.chosenLabel,
      equity: d.analysis.equity, pot_odds: d.analysis.potOdds,
      options: d.analysis.options.map((o) => ({ id: o.id, label: o.label, ev: Math.round(o.ev * 1000) / 1000, stdErr: Math.round(o.stdErr * 1000) / 1000, ...(o.oversized && { oversized: true }) })),
    })),
  };
}

export const sign = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;
