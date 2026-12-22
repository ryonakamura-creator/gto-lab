import { useState } from 'react';
import { askCoach, type CoachResult, type SavedDecision } from '../api/client';

/**
 * AI コーチ（Claude）に「なぜその手が最善か」を聞く。
 * サーバーは Claude の解説に出てくる数字を、GTO Lab が計算した EV・勝率と照合してから返す。
 * 照合に通らなかった解説は本文を表示せず、何が合わなかったかだけを見せる。
 */
export function CoachPanel({ decision }: { decision: SavedDecision }) {
  const [result, setResult] = useState<CoachResult | null>(decision.coach ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await askCoach(decision.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!result) {
    return (
      <div className="coach">
        <button className="btn secondary" onClick={ask} disabled={busy}>
          {busy ? 'AI コーチが考えています…' : 'AI コーチに理由を聞く'}
        </button>
        {error && <div className="hint" style={{ color: 'var(--critical)' }}>{error}</div>}
      </div>
    );
  }

  if (result.status !== 'verified' || !result.answer) {
    return (
      <div className="coach">
        <div className="coach-head">AI コーチ</div>
        <p className="muted" style={{ margin: 0 }}>
          AI の解説に、GTO Lab の計算結果と合わない数字があったため表示していません。
        </p>
        <details className="hint">
          <summary>合わなかった点</summary>
          <ul>{result.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </details>
      </div>
    );
  }

  const a = result.answer;
  return (
    <div className="coach">
      <div className="coach-head">
        AI コーチ
        <span className="coach-badge" title="解説に出てくる数字を、GTO Lab が計算した EV・勝率と照合しました">
          数字を照合済み{result.attempts > 1 ? `（${result.attempts} 回目で一致）` : ''}
        </span>
      </div>
      <p className="coach-verdict">{a.verdict}</p>
      <ul className="coach-points">{a.points.map((p) => <li key={p.text}>{p.text}</li>)}</ul>
      <p className="coach-tip"><b>次に活かす：</b>{a.tip}</p>
      <div className="hint">EV はこの CPU を相手にしたシミュレーションの値です（{result.model}）。</div>
    </div>
  );
}
