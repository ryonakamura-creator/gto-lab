/** 8 人のプリフロップで使う、賭ける額（bb）。人数・スタック・額は、GTO Wizard の「MTT・チップ EV・8 人・リンプあり」の設定に合わせている。 */
export const SEATS = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'] as const;
export const BTN = 5, SB = 6, BB = 7;
export const STACKS = [12, 20, 30, 40, 60, 100] as const;

/** スタックに一番近い、表の値 */
const near = (table: Record<number, number>, stack: number) => { const s = Object.keys(table).map(Number); return table[s.find((x) => x >= stack) ?? s[s.length - 1]]; };

/** 最初のレイズ */
export const openTo = (stack: number, seat: number) => (seat === SB ? near({ 12: 2, 20: 3, 30: 3.5, 60: 3.5, 100: 4 }, stack) : near({ 20: 2, 30: 2.1, 100: 2.3 }, stack));
/** 最初からコールだけ（リンプ）で入れるか。SB はいつも、ほかの席は 12bb 以下のときだけ */
export const canLimp = (stack: number, seat: number) => seat === SB || stack <= 12;
/** 最初の行動を、いきなりオールインにできるか。動画では 30bb の SB でも 0% だったので、それより深いスタックでは「選べるが、GTO は使わない手」にする */
export const canOpenShove = (stack: number) => stack <= 20;
/** レイズ返しを、いきなりオールインにできるか。深いスタックでは、同じく「選べるが、GTO は使わない手」にする */
export const canShove = (stack: number) => stack <= 30;
/** open に対するレイズ返し。callers = 間にコールした人数。0 ならオールインしかない */
export function raiseTo(stack: number, opener: number, open: number, seat: number, callers: number): number {
  if (open === 1) return 3.5 + callers;
  if (stack <= 12) return 0;
  const to = opener === SB ? Math.round(open * 5) / 2 : near(seat >= SB ? { 20: 5.5, 30: 7.5, 40: 9, 100: 10.3 } : { 20: 5, 30: 6, 40: 7, 100: 7.5 }, stack);
  // コールした人の分を足した額は、0.5bb きざみにそろえる
  return callers ? Math.round((to + callers * open) * 2) / 2 : to;
}
/** レイズ返しに、もう一度レイズで返す額。0 ならオールインしかない */
export const fourTo = (stack: number, three: number) => (stack >= 60 ? Math.round(three * 2.3) : 0);

export const BLINDS: number[] = SEATS.map((_, s) => (s === SB ? 0.5 : s === BB ? 1 : 0));
/** 損の割合を測るときのポット。レイズの後の標準的な 5bb にそろえ、オールイン前の大きいポットのときだけ、その額にする。 */
export function gradePot(line: readonly (readonly number[])[], stack: number): number {
  const paid = [...BLINDS];
  for (const [seat, to] of line) paid[seat] = to;
  return Math.max(...paid) >= stack ? 5 : Math.max(5, paid.reduce((a, b) => a + b, 1));
}
