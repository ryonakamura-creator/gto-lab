import { useState, type CSSProperties } from 'react';
import type { Analysis } from '../../game/ev';
import { explain, type Part } from '../../game/explain';
import { RangeGrid } from '../RangeGrid';
import { Term } from '../Term';
import { sign } from './model';

/** あなたの手番での分析: 勝率と必要な勝率、各アクションの EV、相手ごとの推定レンジ。 */
export function AnalysisPanel({ a, chosenId }: { a: Analysis; chosenId?: string }) {
  const max = Math.max(...a.options.map((o) => Math.abs(o.ev)), 0.5);
  const [rangeSeat, setRangeSeat] = useState<number | null>(null);
  const range = a.ranges.find((r) => r.seat === rangeSeat) ?? a.ranges[0];
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="stats">
        <div className="stat"><div className="k"><Term id="equity">勝率</Term>（{a.ranges.length > 1 ? `残り ${a.ranges.length} 人の` : ''}推定レンジ相手）</div><div className="v">{(a.equity * 100).toFixed(0)}<small>%</small></div></div>
        <div className="stat"><div className="k"><Term id="potodds">必要な勝率</Term></div><div className="v">{a.potOdds ? (a.potOdds * 100).toFixed(0) : '—'}<small>{a.potOdds ? '%' : ''}</small></div></div>
      </div>
      {a.potOdds > 0 && (
        <p className="hint" style={{ margin: 0 }}>
          {a.equity >= a.potOdds ? '勝率が必要な勝率を上回っています（コールの目安）。' : '勝率が必要な勝率に届いていません。'}
          {a.insight.street < 3 && 'ただし実際の EV は、この先のストリートでの賭けも含めて決まります。'}
        </p>
      )}
      <div>
        <h3>各アクションの <Term id="ev">EV</Term></h3>
        <div className="ev-list">
          {a.options.map((o) => (
            <div key={o.id} className={`ev-row${o.id === a.bestId ? ' best' : ''}${o.id === chosenId ? ' chosen' : ''}`}>
              <span className="lbl">{o.label}{o.id === a.bestId && <em> 最善</em>}{o.oversized && <em className="off"> 対象外</em>}{o.id === chosenId && <em className="you"> あなた</em>}</span>
              <span className="bar"><i style={{ width: `${(Math.abs(o.ev) / max) * 50}%`, [o.ev >= 0 ? 'left' : 'right']: '50%' } as CSSProperties} className={o.ev >= 0 ? 'pos' : 'neg'} /></span>
              <span className="num val">{sign(o.ev)}bb</span>
            </div>
          ))}
        </div>
      </div>
      <Explain a={a} />
      <div>
        <p className="hint" style={{ marginTop: 0 }}>EV は<b>この CPU の戦略を相手にした場合</b>の値です（{a.rollouts.toLocaleString()} 回の<Term id="rollout">シミュレーション</Term>、この先はお互い CPU と同じ戦略でプレイすると仮定）。差が 0.3bb 未満のアクションは、誤差の範囲でほぼ同じです。</p>
      </div>
      <div>
        <h3>CPU の<Term id="estimated-range">推定レンジ</Term>（{range.position}・約 {Math.round(range.combos)} コンボ相当）</h3>
        {a.ranges.length > 1 && (
          <div className="seg wrap" style={{ marginBottom: 10 }}>
            {a.ranges.map((r) => (
              <button key={r.seat} aria-pressed={r.seat === range.seat} onClick={() => setRangeSeat(r.seat)}>CPU{r.seat}（{r.position}）</button>
            ))}
          </div>
        )}
        <RangeGrid values={range.byClass} actionLabel="可能性" color="var(--series-2)" restLabel="ほぼあり得ない" widthNote="塗りの幅 = その手を持っている可能性の高さ" />
      </div>
    </div>
  );
}

/** 用語集へのリンクを含む文章を表示する。 */
const Text = ({ parts }: { parts: Part[] }) => (
  <>{parts.map((p, i) => (typeof p === 'string' ? <span key={i}>{p}</span> : <Term key={i} id={p.term}>{p.text}</Term>))}</>
);

/** なぜその選択肢が最善なのかの解説。 */
function Explain({ a }: { a: Analysis }) {
  const ex = explain(a);
  const best = a.options.find((o) => o.id === a.bestId)!;
  return (
    <div className="explain">
      <h3>なぜ「{best.label}」が最善？</h3>
      <p className="explain-summary"><Text parts={ex.summary} /></p>
      <ul>
        {ex.points.map((p, i) => <li key={i}><Text parts={p} /></li>)}
      </ul>
    </div>
  );
}
