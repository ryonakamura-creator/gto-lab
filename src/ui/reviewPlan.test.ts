import { describe, expect, it } from 'vitest';
import { nextReviewText, noReviewText } from './reviewPlan';
import { SAMPLE } from './sample';

describe('復習の予定の表示', () => {
  const d = SAMPLE.reviews[0];
  const sum = SAMPLE.stats.summary;

  it('次に出る日と、卒業までの回数を出す', () => {
    expect(nextReviewText({ ...d, next_review_on: '2027-01-07', correct_answers_left: 1 })).toBe('この問題は 1/7 にまた出ます。あと 1 回続けて正解すると卒業です。');
  });

  it('次の予定がなく、必要な回数を正解していれば卒業', () => {
    expect(nextReviewText({ ...d, next_review_on: null, correct_answers_left: 0 })).toContain('卒業');
  });

  it('予定のないサンプルでは何も出さない', () => {
    expect(nextReviewText(d)).toBeNull();
  });

  it('今日の分が終わったら次の出題日を、ミスがなければその旨を出す', () => {
    expect(noReviewText({ ...sum, due_reviews: 0, waiting_reviews: 3, next_review_on: '2026-12-29' })).toBe('今日の復習はありません。次は 12/29 に出題します（出題待ち 3 問）。');
    expect(noReviewText({ ...sum, due_reviews: 0, waiting_reviews: 0, next_review_on: null })).toContain('復習するミスはありません');
    expect(noReviewText()).toContain('復習するミスはありません');
  });
});
