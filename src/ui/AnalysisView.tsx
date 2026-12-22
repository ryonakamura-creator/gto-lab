import { useCallback, useEffect, useState } from 'react';
import { answerReview, fetchReviews, fetchStats, isRemoteApi, type SavedDecision, type Stats } from '../api/client';
import { CoachPanel } from './CoachPanel';
import { parseCards } from '../engine/cards';
import { STREET_NAMES } from '../game/holdem';
import { useAuth } from './auth';
import { PlayingCard } from './PlayingCard';
import { Term } from './Term';

const sign = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** 成績分析: Rails に保存したハンドを集計し、苦手な場面と復習問題を出す。 */
export function AnalysisView() {
  const { backend, backendInfo, user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [reviews, setReviews] = useState<SavedDecision[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([fetchStats(), fetchReviews()]);
      setStats(s); setReviews(r); setError('');
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { if (user) void load(); }, [user, load]);

  if (backend === 'checking') return <section className="panel"><p className="sub">サーバーに接続しています…{isRemoteApi && '（しばらく使われていないと、サーバーの起動に 1 分ほどかかります）'}</p></section>;
  if (backend === 'offline') {
    return (
      <section className="panel">
        <h2>成績分析（Rails バックエンドが必要です）</h2>
        <p className="sub">
          この画面は、CPU 対戦の全ハンドを <b>Ruby on Rails + PostgreSQL</b> のサーバーに保存し、場面ごとの損失を SQL で集計して「苦手な場面」と「復習問題」を出す機能です。
          公開中のデモ（GitHub Pages）にはサーバーがないため、ここでは使えません。
        </p>
        <p className="sub" style={{ marginBottom: 0 }}>
          手元で動かすには、リポジトリで <code>docker compose up</code> と <code>npm run dev</code> を実行してください（GitHub Codespaces でも起動できます）。手順は README にあります。
        </p>
      </section>
    );
  }
  if (!user) {
    return (
      <section className="panel">
        <h2>成績分析</h2>
        <p className="sub" style={{ marginBottom: 0 }}>右上の「ログイン / 登録」からログインすると、CPU 対戦のハンドが自動で保存され、ここで苦手な場面を分析・復習できます。</p>
      </section>
    );
  }

  const sum = stats?.summary;
  const maxLoss = Math.max(0.01, ...(stats?.spots ?? []).map((sp) => sp.total_ev_loss));

  return (
    <div className="stack">
      {error && <p className="error">{error}</p>}
      <section className="play-stats wide">
        <div className="stat"><div className="k">保存したハンド</div><div className="v">{sum?.hands ?? '—'}</div></div>
        <div className="stat"><div className="k">収支</div><div className="v">{sum ? sign(sum.net_bb, 1) : '—'}<small>bb</small></div></div>
        <div className="stat"><div className="k">100 ハンドあたり</div><div className="v">{sum ? sign(sum.bb_per_100, 1) : '—'}<small>bb</small></div></div>
        <div className="stat"><div className="k">良い判断</div><div className="v">{sum?.decisions ? Math.round(sum.good_rate * 100) : '—'}<small>%</small></div></div>
        <div className="stat"><div className="k">平均損失 / 判断</div><div className="v">{sum?.decisions ? sum.avg_ev_loss.toFixed(2) : '—'}<small>bb</small></div></div>
        <div className="stat"><div className="k">未復習のミス</div><div className="v">{sum?.unreviewed_mistakes ?? '—'}</div></div>
      </section>

      <section className="panel">
        <h2>苦手な場面</h2>
        <p className="sub">場面の種類ごとに、<Term id="ev">EV</Term> の損失を合計しました。上にあるほど、直すと収支が伸びる場面です。</p>
        {!stats?.spots.length ? (
          <p className="sub" style={{ margin: 0 }}>まだデータがありません。CPU 対戦を何ハンドか打つと表示されます。</p>
        ) : (
          <table className="data">
            <thead><tr><th>場面</th><th className="num">回数</th><th className="num">ミス率</th><th className="num">平均損失</th><th>損失の合計</th></tr></thead>
            <tbody>
              {stats.spots.map((sp) => (
                <tr key={sp.spot_type}>
                  <td>{sp.label}</td>
                  <td className="num">{sp.count}</td>
                  <td className="num">{pct(sp.mistake_rate)}</td>
                  <td className="num">{sp.avg_ev_loss.toFixed(2)}bb</td>
                  <td>
                    <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                      <div className="loss-bar" style={{ flex: 1 }} title={`${sp.total_ev_loss.toFixed(2)}bb`}><i style={{ width: `${(sp.total_ev_loss / maxLoss) * 100}%` }} /></div>
                      <span className="num">{sp.total_ev_loss.toFixed(1)}bb</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <ReviewQuiz items={reviews} onDone={load} />

      {backendInfo && <p className="hint">バックエンド: Ruby on Rails {backendInfo.rails} / Ruby {backendInfo.ruby} / PostgreSQL</p>}
    </div>
  );
}

/** 過去にミスした場面を、損失の大きい順に 1 問ずつ出し直す。 */
function ReviewQuiz({ items, onDone }: { items: SavedDecision[]; onDone: () => void }) {
  const [result, setResult] = useState<{ correct: boolean; loss: number; decision: SavedDecision; choiceId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = result?.decision ?? items[0];

  if (!d) {
    return (
      <section className="panel">
        <h2>復習</h2>
        <p className="sub" style={{ margin: 0 }}>復習するミスはありません。CPU 対戦で「ミス」と判定された場面がここに出題されます。</p>
      </section>
    );
  }

  const answer = async (choiceId: string) => {
    setBusy(true);
    try { setResult({ ...(await answerReview(d.id, choiceId)), choiceId }); } finally { setBusy(false); }
  };
  const best = Math.max(...d.options.map((o) => o.ev));

  return (
    <section className="panel">
      <h2>復習（残り {items.length} 問）</h2>
      <p className="sub">以前ミスした場面です。今度はどうしますか？ 損失の大きかった順に出題します。</p>
      <div className="review-spot">
        <div>
          <div className="hint">{STREET_NAMES[d.street]} ・ あなたは {d.hero_button ? 'SB（ボタン）' : 'BB'}</div>
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            {parseCards(d.hole_cards).map((c) => <PlayingCard key={c} card={c} />)}
            {d.board && <span style={{ width: 16 }} />}
            {parseCards(d.board).map((c) => <PlayingCard key={c} card={c} small />)}
          </div>
        </div>
        <div className="hint">ポット {d.pot_bb}bb{d.to_call_bb > 0 ? ` ・ コールに ${d.to_call_bb}bb` : ''}<br />{d.spot_label}</div>
      </div>
      <div className="row" style={{ marginTop: 12, gap: 8 }}>
        {d.options.map((o) => {
          const cls = !result ? 'btn' : o.ev === best ? 'btn good-btn' : o.id === result.choiceId ? (result.correct ? 'btn good-btn' : 'btn bad-btn') : 'btn secondary';
          return (
            <button key={o.id} className={cls} disabled={busy || !!result} onClick={() => answer(o.id)}>
              {o.label}{result && <span className="ev-chip">{sign(o.ev)}</span>}
            </button>
          );
        })}
      </div>
      {result && (
        <div className={`feedback ${result.correct ? 'good' : 'bad'}`} style={{ marginTop: 12 }}>
          <b>{result.correct ? '正解！' : `まだ最善ではありません（−${result.loss.toFixed(2)}bb）`}</b>
          <span className="muted"> 最善: {d.best_label}（{sign(d.best_ev)}bb） ・ 前回のあなた: {d.chosen_label}（{sign(d.chosen_ev)}bb）</span>
          <CoachPanel key={d.id} decision={d} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn" onClick={() => { setResult(null); onDone(); }}>次の問題</button>
          </div>
        </div>
      )}
    </section>
  );
}
