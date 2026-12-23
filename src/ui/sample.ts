import type { SavedDecision, Stats } from '../api/client';
import data from '../data/sample-analysis.json';

/**
 * 成績分析の「サンプル」。ログインやサーバーがなくても、画面の内容を見られるようにする。
 * データは scripts/gen-sample-analysis.ts で作ったもの（自動プレイのハンドを本物の Rails API で集計した応答）。
 */
export interface Report { stats: Stats; reviews: SavedDecision[] }

export const SAMPLE = data as unknown as Report;

/** これ以下の差なら「ほぼ最善」とみなす（サーバー側の Decision::CLOSE_THRESHOLD_BB と同じ値）。 */
const CLOSE_THRESHOLD_BB = 0.3;

/** 復習の答え合わせ。サンプルはサーバーに送らず、Rails の ReviewsController#update と同じ判定をブラウザでする。 */
export function checkAnswer(d: SavedDecision, choiceId: string): { correct: boolean; loss: number; decision: SavedDecision } {
  const choice = d.options.find((o) => o.id === choiceId);
  if (!choice) throw new Error('選択肢がありません');
  const loss = Math.max(0, d.best_ev - choice.ev);
  return { correct: choice.id === d.best_id || loss <= CLOSE_THRESHOLD_BB, loss, decision: d };
}

/** 復習し終えた問題を外し、「未復習のミス」の数も減らす。 */
export function withoutReview(r: Report, id: number): Report {
  const reviews = r.reviews.filter((d) => d.id !== id);
  const done = r.reviews.length - reviews.length;
  const { summary } = r.stats;
  return { reviews, stats: { ...r.stats, summary: { ...summary, unreviewed_mistakes: summary.unreviewed_mistakes - done } } };
}
