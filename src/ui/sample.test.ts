import { describe, expect, it } from 'vitest';
import { SAMPLE, checkAnswer, withoutReview } from './sample';

describe('成績分析のサンプル', () => {
  const { stats, reviews } = SAMPLE;

  it('集計どうしのつじつまが合っている', () => {
    const count = stats.spots.reduce((a, s) => a + s.count, 0);
    const loss = stats.spots.reduce((a, s) => a + s.total_ev_loss, 0);
    expect(count).toBe(stats.summary.decisions);
    expect(loss / count).toBeCloseTo(stats.summary.avg_ev_loss, 2);
    expect(stats.summary.unreviewed_mistakes).toBeGreaterThanOrEqual(reviews.length);
  });

  it('復習問題は、EV が最大の手を最善として、損失の大きい順に並んでいる', () => {
    expect(reviews.length).toBeGreaterThan(0);
    for (const d of reviews) {
      expect(Math.max(...d.options.map((o) => o.ev))).toBeCloseTo(d.best_ev, 2);
      expect(d.chosen_id).not.toBe(d.best_id);
    }
    const losses = reviews.map((d) => d.ev_loss);
    expect(losses).toEqual([...losses].sort((a, b) => b - a));
  });

  it('答え合わせ: 最善手は正解、前回のミスと同じ手は不正解', () => {
    const d = reviews[0];
    expect(checkAnswer(d, d.best_id)).toMatchObject({ correct: true, loss: 0 });
    const wrong = checkAnswer(d, d.chosen_id);
    expect(wrong.correct).toBe(false);
    expect(wrong.loss).toBeCloseTo(d.ev_loss, 2);
    expect(() => checkAnswer(d, 'no-such-option')).toThrow();
  });

  it('答え合わせ: 0.3bb 以内の差なら正解にする（サーバーと同じ）', () => {
    const base = reviews[0];
    const d = { ...base, best_id: 'a', best_ev: 1, options: [{ id: 'a', label: 'a', ev: 1, stdErr: 0 }, { id: 'b', label: 'b', ev: 0.75, stdErr: 0 }, { id: 'c', label: 'c', ev: 0.6, stdErr: 0 }] };
    expect(checkAnswer(d, 'b').correct).toBe(true);
    expect(checkAnswer(d, 'c').correct).toBe(false);
  });

  it('答え合わせ: シミュレーションの誤差の範囲なら、対戦の採点と同じく正解にする', () => {
    const d = { ...reviews[0], best_id: 'a', best_ev: 1.6, options: [{ id: 'a', label: 'a', ev: 1.6, stdErr: 0.4 }, { id: 'b', label: 'b', ev: 1, stdErr: 0.4 }, { id: 'c', label: 'c', ev: 0, stdErr: 0 }] };
    expect(checkAnswer(d, 'b').correct).toBe(true);
    expect(checkAnswer(d, 'c').correct).toBe(false);
  });

  it('解き終えた問題を外すと、残りの数も減る（元のデータは変わらない）', () => {
    const next = withoutReview(SAMPLE, reviews[0].id);
    expect(next.reviews).toHaveLength(reviews.length - 1);
    expect(next.stats.summary.unreviewed_mistakes).toBe(stats.summary.unreviewed_mistakes - 1);
    expect(SAMPLE.reviews).toHaveLength(reviews.length);
  });
});
