import type { SavedDecision, Stats } from '../api/client';

/** '2026-12-29' → '12/29' */
const shortDate = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}/${d}`;
};

/** 答え合わせのあとに出す、次の出題の予定。サンプルのように予定がないデータでは null。 */
export function nextReviewText(d: SavedDecision): string | null {
  if (d.next_review_on === undefined || d.correct_answers_left === undefined) return null;
  if (d.next_review_on === null) return d.correct_answers_left === 0 ? '続けて正解できたので、この問題は卒業です。' : null;
  return `この問題は ${shortDate(d.next_review_on)} にまた出ます。あと ${d.correct_answers_left} 回続けて正解すると卒業です。`;
}

/** 今日の復習が残っていないときの案内。 */
export function noReviewText(sum?: Stats['summary']): string {
  if (sum?.waiting_reviews && sum.next_review_on) {
    return `今日の復習はありません。次は ${shortDate(sum.next_review_on)} に出題します（出題待ち ${sum.waiting_reviews} 問）。`;
  }
  return '復習するミスはありません。CPU 対戦で「ミス」と判定された場面がここに出題されます。';
}
