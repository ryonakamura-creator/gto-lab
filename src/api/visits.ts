import { postVisit } from './client';

/**
 * 利用者数を数えるための合図。
 *
 * 誰が使ったかは送らない。「今日・今週もう数えたか」はこのブラウザの中だけで覚え、
 * 初めてのときだけ「1 人増えた」と知らせる。サーバーに残るのは合計の数だけ（backend/app/models/visit_count.rb）。
 */
/** open = 開いた、play = CPU 対戦を 1 ハンド終えた、drill = 問題ドリルを 1 問答えた */
export type VisitEvent = 'open' | 'play' | 'drill';
interface Memory {
  /** 初めて来た日 */
  first?: string;
  /** それぞれ、最後に数えた日 */
  open?: string;
  play?: string;
  drill?: string;
  /** 運営者のブラウザなど、数えないようにしたか */
  off?: boolean;
}

export const VISITS_KEY = 'gto-lab:visits';

/** 日本時間の日付（サーバーの数え方に合わせる） */
const dayOf = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
/** その日が入る週の月曜日 */
export function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const read = (): Memory => {
  try { return JSON.parse(localStorage.getItem(VISITS_KEY) ?? '{}') as Memory; } catch { return {}; }
};
const remember = (m: Memory) => localStorage.setItem(VISITS_KEY, JSON.stringify({ ...read(), ...m }));

const sending = new Set<VisitEvent>();

/** 今日初めてなら知らせる。届かなかったときは覚えないので、次に呼ばれたときに送り直す。失敗してもアプリには影響させない。 */
export async function recordVisit(event: VisitEvent): Promise<void> {
  if (sending.has(event) || navigator.webdriver) return;
  sending.add(event);
  try {
    const today = dayOf(Date.now());
    const m = read();
    if (m.off || m[event] === today) return;
    if (!m.first) remember({ first: today });
    const last = m[event];
    await postVisit(event, !last || weekOf(last) !== weekOf(today), !!m.first && m.first < today);
    remember({ [event]: today });
  } catch { /* 数えられなくても、遊ぶのには困らない */ } finally { sending.delete(event); }
}

/** このブラウザを数えないようにする（運営者がログインしたとき）。 */
export const stopCounting = () => { try { remember({ off: true }); } catch { /* 保存できない設定なら、そのまま */ } };
