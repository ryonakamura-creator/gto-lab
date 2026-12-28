/**
 * 解説ページから、手札を入力した状態で計算機を開くためのリンク。
 * "#equity/p=KhQh&p=AsAc&b=Th7h2c"（p = プレイヤー 2〜6 人、b = ボード）。人数が合わなければ null。
 */
export function parseEquityHash(hash: string): { players: string[]; board: string } | null {
  const m = /^#equity\/(.+)$/.exec(hash);
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const players = q.getAll('p');
  return players.length >= 2 && players.length <= 6 ? { players, board: q.get('b') ?? '' } : null;
}
