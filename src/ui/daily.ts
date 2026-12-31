import { dayOf } from '../api/visits';
import data from '../data/daily.json';
import type { Explanation } from '../game/explain';

/**
 * 「今日の 1 問」。登録もサーバーもなしで、毎日 1 問だけ出す。
 * 問題は scripts/gen-daily.ts で作ったもので、日付から番号が決まるので、同じ日は全員が同じ問題になる。
 */
export interface DailyQuestion extends Explanation {
  street: number;
  holeCards: string;
  board: string;
  position: string;
  /** 参加している人数と、まだ降りていない相手の人数 */
  players: number;
  opponents: number;
  stackBb: number;
  potBb: number;
  toCallBb: number;
  /** ここまでの流れ（ストリートごとに 1 行） */
  story: string[];
  options: { id: string; label: string; ev: number }[];
  bestId: string;
}

export const QUESTIONS = data as DailyQuestion[];

/** 第 1 問を出す日 */
const FIRST_DAY = '2026-12-31';
const DAY_MS = 86_400_000;

/** 今日の日付（日本時間、YYYY-MM-DD）。 */
export const today = () => dayOf(Date.now());
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** その日の問題。全部出し終わったら最初に戻る。no は通し番号（1 から）。 */
export function questionOf(day: string): { no: number; question: DailyQuestion } {
  const n = Math.max(0, daysBetween(FIRST_DAY, day));
  return { no: n + 1, question: QUESTIONS[n % QUESTIONS.length] };
}

/** ブラウザに覚えておく記録。サーバーには送らない。 */
export interface DailyRecord {
  /** 最後に答えた日と、選んだ手 */
  day: string;
  choiceId: string;
  /** 続けて答えた日数（正解でなくても続く） */
  streak: number;
  answered: number;
  correct: number;
}

const KEY = 'gto-lab:daily';

export function loadDaily(): DailyRecord | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DailyRecord> | null;
    return r && typeof r.day === 'string' && typeof r.choiceId === 'string'
      ? { day: r.day, choiceId: r.choiceId, streak: r.streak ?? 1, answered: r.answered ?? 1, correct: r.correct ?? 0 } : null;
  } catch { return null; }
}

/** 答えを記録に足す。その日にもう答えていたら変えない（答えを見てから選び直しても、正解にしない）。 */
export function answerDaily(prev: DailyRecord | null, day: string, choiceId: string): DailyRecord {
  if (prev?.day === day) return prev;
  const r: DailyRecord = {
    day, choiceId,
    streak: prev && daysBetween(prev.day, day) === 1 ? prev.streak + 1 : 1,
    answered: (prev?.answered ?? 0) + 1,
    correct: (prev?.correct ?? 0) + (choiceId === questionOf(day).question.bestId ? 1 : 0),
  };
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* 保存できない設定でも、答え合わせはできる */ }
  return r;
}
