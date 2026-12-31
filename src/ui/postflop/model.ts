import { COMBO_CARDS, NUM_COMBOS, formatCard, type Card } from '../../engine/cards';
import { COMBO_CLASS, NUM_CLASSES, parseRange, type Range } from '../../engine/range';
import type { HandView, PostflopAction, PostflopConfig, SpotView } from '../../solver/postflop';

/** ターン・リバーの画面で使う、見た目に関係ない部分（場面の例、表示の計算、採点）。 */

export interface Preset { id: string; label: string; oop: string; ip: string; oopName: string; ipName: string; pot: number; stack: number }

/**
 * 場面の例。レンジはプリフロップでよくある形を手で書いたもので、GTO の計算結果ではない。
 * 「フロップは 2 人ともチェックした」設定なので、レンジもポットもプリフロップの終わりのまま使う。
 */
export const PRESETS: Preset[] = [
  {
    id: 'btn-bb', label: 'BTN のレイズに BB がコール', oopName: 'BB', ipName: 'BTN', pot: 5.5, stack: 97.5,
    oop: '22-99, A2s-A9s, K5s-KJs, Q8s-QJs, J8s+, T8s+, 97s+, 86s+, 75s+, 65s, 54s, A5o-AJo, K9o-KQo, QTo+, JTo',
    ip: '22+, A2s+, K5s+, Q8s+, J8s+, T8s+, 97s+, 86s+, 76s, 65s, A5o+, K9o+, Q9o+, J9o+, T9o',
  },
  {
    id: 'co-bb', label: 'CO のレイズに BB がコール', oopName: 'BB', ipName: 'CO', pot: 5.5, stack: 97.5,
    oop: '22-99, A2s-A9s, K8s-KJs, Q9s-QJs, J9s+, T8s+, 97s+, 87s, 76s, 65s, A8o-AJo, KTo-KQo, QJo',
    ip: '22+, A2s+, K8s+, Q9s+, J9s+, T8s+, 98s, 87s, 76s, A8o+, KTo+, QTo+, JTo',
  },
  {
    id: '3bet', label: 'BB の3ベットに BTN がコール', oopName: 'BB', ipName: 'BTN', pot: 22.5, stack: 89,
    oop: 'TT+, AJs+, A2s-A5s, KQs, KJs, QJs, JTs, T9s, 87s, AQo+, KQo',
    ip: '66-JJ, A8s-AQs, KTs+, QTs+, J9s+, T9s, 98s, 87s, 76s, AJo, AQo, KQo',
  },
];

export const SIZE_CHOICES = [
  { id: 'one', label: '1 種類（66%）', sizes: [0.66] },
  { id: 'two', label: '2 種類（33%・75%）', sizes: [0.33, 0.75] },
  { id: 'three', label: '3 種類（33%・75%・150%）', sizes: [0.33, 0.75, 1.5] },
] as const;

/** 計算の終わりの目安（ポットに対する割合）。ターンは重いので、少しゆるめる。 */
export const targetFor = (cards: number) => (cards === 5 ? { iterations: 400, target: 0.002 } : { iterations: 200, target: 0.005 });

export function configFor(board: Card[], oop: Range, ip: Range, pot: number, stack: number, sizes: readonly number[]): PostflopConfig {
  return { board, ranges: [oop, ip], pot, stack, betSizes: [...sizes], raiseSize: 0.6, maxRaises: board.length === 5 ? 2 : 1 };
}

export const bb = (x: number) => `${Math.round(x * 10) / 10}bb`;

export function actionLabel(a: PostflopAction): string {
  if (a.kind === 'fold') return 'フォールド';
  if (a.kind === 'check') return 'チェック';
  if (a.kind === 'call') return a.allIn ? 'コール（オールイン）' : 'コール';
  return a.allIn ? `オールイン ${bb(a.to)}` : `${a.name ?? (a.kind === 'bet' ? 'ベット' : 'レイズ')} ${bb(a.to)}`;
}

/** 賭ける手の赤。大きさが 1 種類なら真ん中の赤、何種類かあるときは大きいほど濃い */
const REDS = [['#c93a3a'], ['#d9605a', '#a32633'], ['#d9605a', '#c93a3a', '#8f1f2b']];
/** 選択肢の色。降りる = 青、チェックとコール = 緑、賭ける = 赤、オールイン = 紫で、どの場面でも変えない。ドリルのボタンの色とそろえている。 */
export function actionColors(actions: PostflopAction[]): string[] {
  const bets = actions.filter((a) => (a.kind === 'bet' || a.kind === 'raise') && !a.allIn).length;
  const reds = REDS[Math.min(bets, 3) - 1] ?? REDS[0];
  let i = 0;
  return actions.map((a) => {
    if (a.kind === 'fold') return '#3f6fb5';
    if (a.kind === 'check' || a.kind === 'call') return '#23804a';
    return a.allIn ? '#7a2f8f' : reds[Math.min(i++, reds.length - 1)];
  });
}

export interface ClassCell { /** この場面まで来る量（一番多いマスを 1 とする） */ presence: number; freq: number[]; ev: number[]; hands: HandView[] }

/** 手札ごとの答えを、13×13 の表のマスごとにまとめる。来ない手札のマスは null。own（自分の手札）だけは、来ないはずでも出す。 */
export function classCells(v: SpotView & { type: 'action' }, own?: number): (ClassCell | null)[] {
  const k = v.actions.length;
  const groups: HandView[][] = Array.from({ length: NUM_CLASSES }, () => []);
  for (const h of v.hands) if (h.weight > 1e-4 || h.combo === own) groups[COMBO_CLASS[h.combo]].push(h);
  const mean = (hs: HandView[]) => hs.reduce((s, h) => s + h.weight, 0) / hs.length;
  const top = Math.max(...groups.map((hs) => (hs.length ? mean(hs) : 0)));
  return groups.map((hands) => {
    if (!hands.length) return null;
    const share = (h: HandView) => Math.max(h.weight, 1e-6), w = hands.reduce((s, h) => s + share(h), 0);
    const avg = (f: (h: HandView, a: number) => number) => Array.from({ length: k }, (_, a) => hands.reduce((s, h) => s + share(h) * f(h, a), 0) / w);
    return { presence: mean(hands) / top, freq: avg((h, a) => h.freq[a]), ev: avg((h, a) => h.ev[a]), hands };
  });
}

export const comboLabel = (combo: number) => COMBO_CARDS[combo].map(formatCard).join('');

// ---- 練習問題 ----

export interface Grade { loss: number; /** ポットに対する損の割合 */ share: number; kind: 'good' | 'ok' | 'bad'; bestId: number }

/**
 * 選んだ手の採点。GTO でときどき選ぶ手は EV がほぼ同じなので、どれを選んでも正解になる。
 * 計算には小さな誤差があるので、ポットの 2% までの差は正解とみなす。
 */
export function gradeChoice(h: HandView, choice: number, pot: number): Grade {
  const bestId = h.ev.indexOf(Math.max(...h.ev));
  const loss = h.ev[bestId] - h.ev[choice], share = loss / pot;
  return { loss, share, kind: share <= 0.02 ? 'good' : share <= 0.06 ? 'ok' : 'bad', bestId };
}

/** 重みに比例した確率で 1 つ選ぶ。 */
export function pickWeighted(weights: ArrayLike<number>, random: () => number): number {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i];
  let x = random() * total;
  for (let i = 0; i < weights.length; i++) { x -= weights[i]; if (x < 0) return i; }
  return weights.length - 1;
}

export interface Deal { board: Card[]; /** 先に行動する人、後の人の手札（コンボ番号） */ combos: [number, number] }

/** 場のカードと、レンジに入っている 2 人の手札を、重ならないように配る。 */
export function deal(preset: Preset, cards: 4 | 5, random: () => number): Deal {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 0; i < cards; i++) { const j = i + Math.floor(random() * (52 - i)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const board = deck.slice(0, cards);
  const ranges = [parseRange(preset.oop), parseRange(preset.ip)];
  const used = new Set(board), combos: number[] = [];
  for (const r of ranges) {
    const free = Array.from({ length: NUM_COMBOS }, (_, i) => (used.has(COMBO_CARDS[i][0]) || used.has(COMBO_CARDS[i][1]) ? 0 : r[i]));
    const c = pickWeighted(free, random);
    combos.push(c);
    used.add(COMBO_CARDS[c][0]).add(COMBO_CARDS[c][1]);
  }
  return { board, combos: [combos[0], combos[1]] };
}
