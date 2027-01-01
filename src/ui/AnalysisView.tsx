import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { answerReview, fetchReviews, fetchStats, isRemoteApi, type SavedDecision, type Stats } from '../api/client';
import { CoachPanel } from './CoachPanel';
import { parseCards } from '../engine/cards';
import { STREET_NAMES } from '../game/holdem';
import { useAuth } from './auth';
import { PlayingCard } from './PlayingCard';
import { nextReviewText, noReviewText } from './reviewPlan';
import { SAMPLE, checkAnswer, withoutReview, type Report } from './sample';
import { Term } from './Term';

const sign = (v: number, d = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** 成績分析: Rails に保存したハンドを集計し、苦手な場面と復習問題を出す。 */
export function AnalysisView() {
  const { backend, backendInfo, user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [reviews, setReviews] = useState<SavedDecision[]>([]);
  const [error, setError] = useState('');
  const [showSample, setShowSample] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, r] = await Promise.all([fetchStats(), fetchReviews()]);
      setStats(s); setReviews(r); setError('');
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { if (user) void load(); }, [user, load]);

  if (!user) {
    if (showSample) return <SampleReport onClose={() => setShowSample(false)} />;
    return (
      <section className="panel">
        <h2>成績分析</h2>
        <p className="sub">
          CPU 対戦の全ハンドを <b>Ruby on Rails + PostgreSQL</b> のサーバーに保存し、場面ごとの損失を集計して「苦手な場面」と「復習問題」を出す画面です。
        </p>
        <p className="sub">
          {backend === 'checking' && <>サーバーに接続しています…{isRemoteApi && '（しばらく使われていないと、サーバーの起動に 1 分ほどかかります）'}待っている間に、サンプルを見られます。</>}
          {backend === 'online' && '右上の「ログイン / 登録」からログインすると、あなたのハンドが自動で保存されます。登録しなくても、サンプルで内容を見られます。'}
          {backend === 'offline' && (isRemoteApi
            ? 'いまサーバーにつながりません。少し待ってから再読み込みしてください。サンプルはサーバーなしで見られます。'
            : <>サーバーが動いていません。手元で動かすには、リポジトリで <code>docker compose up</code> と <code>npm run dev</code> を実行してください（手順は README にあります）。サンプルはサーバーなしで見られます。</>)}
        </p>
        <button className="btn" onClick={() => setShowSample(true)}>サンプルを見る</button>
      </section>
    );
  }

  return (
    <ReportView stats={stats} error={error} footer={backendInfo && <p className="hint">バックエンド: Ruby on Rails {backendInfo.rails} / Ruby {backendInfo.ruby} / PostgreSQL</p>}>
      <ReviewQuiz items={reviews} total={stats?.summary.due_reviews} emptyText={noReviewText(stats?.summary)} answer={answerReview} onDone={load} coach />
    </ReportView>
  );
}

/** ログインしなくても見られるサンプル。復習の答え合わせもブラウザの中だけで行う。 */
function SampleReport({ onClose }: { onClose: () => void }) {
  const [report, setReport] = useState<Report>(SAMPLE);
  return (
    <ReportView stats={report.stats} notice={
      <section className="panel">
        <h2>サンプルを表示しています</h2>
        <p className="sub">
          これは実在の人の成績ではありません。「降りずにコールしすぎる」クセをつけた自動プレイヤーに 5 人対戦を {SAMPLE.stats.summary.hands} ハンド打たせ、このアプリの EV 計算と Rails の集計にかけた結果です。
          下の復習も解けます（結果は保存されません）。「最善」はこの CPU を相手にした計算上の答えなので、一般的な定石とは違うことがあります。
        </p>
        <button className="btn secondary" onClick={onClose}>サンプルを閉じる</button>
      </section>
    }>
      <ReviewQuiz
        items={report.reviews}
        total={report.stats.summary.due_reviews}
        answer={async (id, choiceId) => checkAnswer(report.reviews.find((d) => d.id === id)!, choiceId)}
        onDone={(id) => setReport((r) => withoutReview(r, id))}
      />
    </ReportView>
  );
}

/** 「苦手な場面」に最初に出す数 */
const TOP_SPOTS = 5;

/** 成績のまとめと「苦手な場面」の表。自分の成績とサンプルの両方で使う。 */
function ReportView({ stats, error, notice, footer, children }: { stats: Stats | null; error?: string; notice?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  const [all, setAll] = useState(false);
  const sum = stats?.summary, spots = stats?.spots ?? [];
  const maxLoss = Math.max(0.01, ...spots.map((sp) => sp.total_ev_loss));

  return (
    <div className="stack">
      {notice}
      {error && <p className="error">{error}</p>}
      <section className="play-stats wide">
        <div className="stat"><div className="k">保存したハンド</div><div className="v">{sum?.hands ?? '—'}</div></div>
        <div className="stat"><div className="k">収支</div><div className="v">{sum ? sign(sum.net_bb, 1) : '—'}<small>bb</small></div></div>
        <div className="stat"><div className="k">100 ハンドあたり</div><div className="v">{sum ? sign(sum.bb_per_100, 1) : '—'}<small>bb</small></div></div>
        <div className="stat"><div className="k">良い判断</div><div className="v">{sum?.decisions ? Math.round(sum.good_rate * 100) : '—'}<small>%</small></div></div>
        <div className="stat"><div className="k">平均損失 / 判断</div><div className="v">{sum?.decisions ? sum.avg_ev_loss.toFixed(2) : '—'}<small>bb</small></div></div>
        <div className="stat"><div className="k">今日の復習</div><div className="v">{sum?.due_reviews ?? '—'}</div></div>
      </section>

      {children}

      <section className="panel">
        <h2>苦手な場面</h2>
        <p className="sub">場面の種類ごとに、<Term id="ev">EV</Term> の損失を合計しました。上にあるほど、直すと収支が伸びる場面です。</p>
        {!spots.length ? (
          <p className="sub" style={{ margin: 0 }}>まだデータがありません。CPU 対戦を何ハンドか打つと表示されます。</p>
        ) : (
          <table className="data spots">
            <thead><tr><th>場面</th><th className="num">回数</th><th className="num">ミス率</th><th className="num">平均損失</th><th>損失の合計</th></tr></thead>
            <tbody>
              {spots.slice(0, all ? undefined : TOP_SPOTS).map((sp) => (
                <tr key={sp.spot_type}>
                  <td>{sp.label}</td>
                  <td className="num" data-label="回数">{sp.count}</td>
                  <td className="num" data-label="ミス率">{pct(sp.mistake_rate)}</td>
                  <td className="num" data-label="平均損失">{sp.avg_ev_loss.toFixed(2)}bb</td>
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
        {spots.length > TOP_SPOTS && <button className="btn secondary" style={{ marginTop: 12 }} aria-expanded={all} onClick={() => setAll(!all)}>{all ? '上位だけにする' : `残り ${spots.length - TOP_SPOTS} 場面も見る`}</button>}
      </section>
      {footer}
    </div>
  );
}

/** 過去にミスした場面を 1 問ずつ出し直す。どの問題をいつ出すかはサーバー（Decision）が決める。 */
function ReviewQuiz({ items, total = items.length, emptyText = noReviewText(), answer: check, onDone, coach = false }: {
  items: SavedDecision[];
  /** 今日の復習の総数。サーバーは一度に 10 問までしか返さないので、items の数とは別に受け取る。 */
  total?: number;
  answer: typeof answerReview;
  /** 問題がないときの案内 */
  emptyText?: string;
  onDone: (id: number) => void | Promise<void>;
  /** AI コーチを使えるか（サーバーに保存した判断だけ）。 */
  coach?: boolean;
}) {
  const [result, setResult] = useState<{ correct: boolean; loss: number; decision: SavedDecision; choiceId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const d = result?.decision ?? items[0];

  if (!d) {
    return (
      <section className="panel">
        <h2>復習</h2>
        <p className="sub" style={{ margin: 0 }}>{emptyText}</p>
      </section>
    );
  }

  const answer = async (choiceId: string) => {
    setBusy(true); setFailed(false);
    try { setResult({ ...(await check(d.id, choiceId)), choiceId }); } catch { setFailed(true); } finally { setBusy(false); }
  };
  // 次の問題を読み込み終えてから切り替える（先に消すと、いま解いた問題が一瞬また出る）
  const next = async () => {
    setBusy(true);
    try { await onDone(d.id); } finally { setBusy(false); setResult(null); }
  };
  const plan = result && nextReviewText(result.decision);
  const place = d.position || (d.hero_button ? 'SB（ボタン）' : 'BB'), board = parseCards(d.board);

  return (
    <section className="panel">
      <h2>今日の復習（残り {total} 問）</h2>
      <p className="sub">以前ミスした場面です。今度はどうしますか？ 間違えた問題は翌日に、正解した問題も日をあけてまた出ます。</p>
      <div className="review-table">
        <p className="review-spot">{d.spot_label}</p>
        {board.length > 0 && (
          <div>
            <div className="lab">場のカード（{STREET_NAMES[d.street]}）</div>
            <div className="cards">{Array.from({ length: 5 }, (_, i) => (i < board.length ? <PlayingCard key={i} card={board[i]} /> : <span key={i} className="pcard slot" />))}</div>
          </div>
        )}
        <div className="pot">ポット <b>{d.pot_bb}bb</b>{d.to_call_bb > 0 && <> ・ コールに <b>{d.to_call_bb}bb</b></>}</div>
        <div>
          <div className="lab">あなたの手札（{place}）</div>
          <div className="cards">{parseCards(d.hole_cards).map((c) => <PlayingCard key={c} card={c} />)}</div>
        </div>
      </div>
      <div className="review-choices">
        {d.options.map((o) => {
          const cls = !result ? 'btn pf-act' : o.id === d.best_id ? 'btn good-btn' : o.id === result.choiceId ? (result.correct ? 'btn good-btn' : 'btn bad-btn') : 'btn secondary';
          return (
            <button key={o.id} className={cls} disabled={busy || !!result} onClick={() => answer(o.id)}>
              {o.label}{result && <span className="ev-chip">{sign(o.ev)}</span>}
            </button>
          );
        })}
      </div>
      {failed && <p className="error" role="alert">答え合わせができませんでした。通信を確認して、もう一度選んでください。</p>}
      {result && (
        <div className={`feedback ${result.correct ? 'good' : 'bad'}`} style={{ marginTop: 12 }}>
          <b>{result.correct ? '正解！' : `まだ最善ではありません（−${result.loss.toFixed(2)}bb）`}</b>
          <span className="muted"> 最善: {d.best_label}（{sign(d.best_ev)}bb） ・ 前回のあなた: {d.chosen_label}（{sign(d.chosen_ev)}bb）</span>
          {plan && <p className="review-plan">{plan}</p>}
          {coach && <CoachPanel key={d.id} decision={d} />}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn" disabled={busy} onClick={() => void next()}>次の問題</button>
          </div>
        </div>
      )}
    </section>
  );
}
