import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { formatCards } from '../engine/cards';
import { categoryOf, evaluate } from '../engine/evaluator';

const HAND_NAMES_JA = ['ハイカード', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート', 'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ'];
import { mulberry32, randomSeed } from '../engine/rng';
import { policy, sample } from '../game/cpu';
import type { Analysis, CpuDecision } from '../game/ev';
import { BB, STREET_NAMES, applyAction, describeAction, fmtBb, newHand, options, pot, toCall, type HandState } from '../game/holdem';
import { saveHand, type HandDto } from '../api/client';
import { useAuth } from './auth';
import { solver } from '../workers/client';
import { PlayingCard } from './PlayingCard';
import { RangeGrid } from './RangeGrid';
import { Term } from './Term';

const HERO = 0 as const;
const CPU = 1 as const;
const ROLLOUTS = 2500;

interface Decision {
  street: number;
  board: number[];
  chosenId: string;
  chosenLabel: string;
  potBb: number;
  toCallBb: number;
  analysis: Analysis;
}
interface Game { state: HandState; history: CpuDecision[]; decisions: Decision[]; handNo: number }
interface Stats { hands: number; netBb: number; decisions: number; evLoss: number; best: number }

const STATS_KEY = 'gto-lab:play-stats';
const loadStats = (): Stats => {
  try { return { hands: 0, netBb: 0, decisions: 0, evLoss: 0, best: 0, ...JSON.parse(localStorage.getItem(STATS_KEY) ?? '{}') }; }
  catch { return { hands: 0, netBb: 0, decisions: 0, evLoss: 0, best: 0 }; }
};

/** 選んだアクションの評価: 最善との差と、シミュレーション誤差を比べる。 */
export function grade(d: Decision): { loss: number; kind: 'best' | 'close' | 'mistake'; best: Analysis['options'][number]; chosen: Analysis['options'][number] } {
  const opts = d.analysis.options;
  const best = opts.find((o) => o.id === d.analysis.bestId)!;
  const chosen = opts.find((o) => o.id === d.chosenId)!;
  const loss = Math.max(0, best.ev - chosen.ev);
  const noise = 1.5 * Math.hypot(best.stdErr, chosen.stdErr);
  const kind = chosen.id === best.id ? 'best' : loss <= Math.max(0.3, noise) ? 'close' : 'mistake';
  return { loss, kind, best, chosen };
}

/** Rails に送る形に変換する（カードは "AhKd" 形式の文字列）。 */
function toHandDto(s: HandState, decisions: Decision[], stackBb: number, net: number): HandDto {
  return {
    stack_bb: stackBb, net_bb: Math.round(net * 100) / 100, hero_button: s.button === HERO,
    hero_cards: formatCards(s.holes[HERO]), cpu_cards: s.showdown ? formatCards(s.holes[CPU]) : null, board: formatCards(s.board),
    result: s.winner === HERO ? 'win' : s.winner === CPU ? 'lose' : 'split', showdown: !!s.showdown, log: s.log,
    decisions: decisions.map((d) => ({
      street: d.street, board: formatCards(d.board), hole_cards: formatCards(s.holes[HERO]), hero_button: s.button === HERO,
      pot_bb: d.potBb, to_call_bb: d.toCallBb, chosen_id: d.chosenId, chosen_label: d.chosenLabel,
      equity: d.analysis.equity, pot_odds: d.analysis.potOdds,
      options: d.analysis.options.map((o) => ({ id: o.id, label: o.label, ev: Math.round(o.ev * 1000) / 1000, stdErr: Math.round(o.stdErr * 1000) / 1000 })),
    })),
  };
}

const sign = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;

export function PlayView() {
  const rng = useRef(mulberry32(randomSeed()));
  const [stackBb, setStackBb] = useState(100);
  const [reveal, setReveal] = useState<'after' | 'always'>('after');
  const [game, setGame] = useState<Game>(() => ({ state: newHand(100, CPU, rng.current), history: [], decisions: [], handNo: 1 }));
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [stats, setStats] = useState<Stats>(loadStats);
  const counted = useRef(0);
  const { user } = useAuth();
  const [saveStatus, setSaveStatus] = useState<'' | 'saving' | 'saved' | 'error'>('');
  const s = game.state;
  const heroTurn = !s.done && s.toAct === HERO;

  useEffect(() => { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); }, [stats]);

  // CPU の手番: 少し待ってから戦略に従って行動する。
  useEffect(() => {
    if (s.done || s.toAct !== CPU) return;
    const t = setTimeout(() => {
      const opts = options(s);
      const choice = sample(policy(s, opts), rng.current);
      setGame((g) => (g.state !== s ? g : { ...g, state: applyAction(s, opts[choice].action, rng.current), history: [...g.history, { state: s, choice }] }));
    }, 650);
    return () => clearTimeout(t);
  }, [s]);

  // 自分の手番: 各アクションの EV をワーカーで計算する。
  useEffect(() => {
    if (!heroTurn) return;
    setAnalysis(null);
    let alive = true;
    solver.analyze(s, HERO, game.history, ROLLOUTS, (game.handNo * 31 + s.log.length) >>> 0).then((a) => { if (alive) setAnalysis(a); });
    return () => { alive = false; };
  }, [s, heroTurn, game.history, game.handNo]);

  // ハンド終了時に成績を記録する（1 ハンドにつき 1 回）。
  useEffect(() => {
    if (!s.done || counted.current === game.handNo) return;
    counted.current = game.handNo;
    const net = (s.stacks[HERO] - Math.round(stackBb * BB)) / BB;
    const graded = game.decisions.map(grade);
    setStats((st) => ({
      hands: st.hands + 1,
      netBb: st.netBb + net,
      decisions: st.decisions + graded.length,
      evLoss: st.evLoss + graded.reduce((a, g) => a + g.loss, 0),
      best: st.best + graded.filter((g) => g.kind !== 'mistake').length,
    }));
    // ログイン中なら、ハンドと全判断を Rails に保存する（失敗してもプレイは続けられる）。
    if (user) {
      setSaveStatus('saving');
      saveHand(toHandDto(s, game.decisions, stackBb, net))
        .then(() => setSaveStatus('saved'))
        .catch(() => setSaveStatus('error'));
    }
  }, [s.done, s, game.decisions, game.handNo, stackBb, user]);

  const act = useCallback((id: string) => {
    if (!heroTurn || !analysis) return;
    const opt = options(s).find((o) => o.id === id);
    if (!opt) return;
    const decision: Decision = { street: s.street, board: [...s.board], chosenId: id, chosenLabel: opt.label, potBb: pot(s) / BB, toCallBb: toCall(s, HERO) / BB, analysis };
    setGame((g) => ({ ...g, state: applyAction(s, opt.action, rng.current), decisions: [...g.decisions, decision] }));
  }, [heroTurn, analysis, s]);

  const nextHand = useCallback((depth = stackBb) => {
    setAnalysis(null);
    setSaveStatus('');
    setGame((g) => {
      const button = g.state.button === HERO ? CPU : HERO;
      return { state: newHand(depth, button, rng.current), history: [], decisions: [], handNo: g.handNo + 1 };
    });
  }, [stackBb]);

  const lastDecision = game.decisions[game.decisions.length - 1];
  // 「答え合わせ」モードでは、行動する前は分析を隠し、行動後に直前の判断の分析を表示する。
  const shown: Analysis | null = reveal === 'always' && heroTurn ? analysis : lastDecision?.analysis ?? null;
  const shownIsCurrent = reveal === 'always' && heroTurn;
  const opts = heroTurn ? options(s) : [];
  const evOf = (id: string) => analysis?.options.find((o) => o.id === id);

  const heroHandName = s.board.length >= 3 ? HAND_NAMES_JA[categoryOf(evaluate([...s.holes[HERO], ...s.board]))] : '';
  const cpuHandName = s.done && s.showdown ? HAND_NAMES_JA[categoryOf(evaluate([...s.holes[CPU], ...s.board]))] : '';

  return (
    <div className="stack">
      <details className="guide" open={stats.hands < 2}>
        <summary>CPU 対戦モードの使い方</summary>
        <ol>
          <li>CPU と 1 対 1 で<Term id="nolimit">ノーリミット</Term>・<Term id="holdem">ホールデム</Term>を打ちます。毎ハンド、選んだ<Term id="stack">スタック</Term>からスタートし、<Term id="button">ボタン</Term>は交代します。</li>
          <li>あなたの番になると、コンピュータが<b>各アクションの <Term id="ev">EV</Term></b> を計算します（CPU の行動から<Term id="estimated-range">相手のレンジを推定</Term>し、数千回シミュレーション）。</li>
          <li>「答え合わせ」モードでは、行動したあとに<b>最善手と、どれだけ損したか</b>が出ます。「常に表示」にすると、ボタンに EV が表示された状態で考えられます。</li>
          <li>ハンドが終わると、そのハンドのすべての判断を振り返れます。右側の<b>相手の推定レンジ</b>と<Term id="potodds">ポットオッズ</Term>も、判断の参考にしてください。</li>
        </ol>
        <p>EV は「このアクションのあと、チップが平均でどれだけ増減するか」です。フォールドは常に 0bb なので、<b>プラスなら降りるより得、マイナスなら降りた方がまし</b>という意味になります。</p>
      </details>

      <div className="controls">
        <div className="field">
          <label htmlFor="depth">スタート時のスタック</label>
          <select id="depth" value={stackBb} onChange={(e) => { const v = Number(e.target.value); setStackBb(v); nextHand(v); }}>
            {[20, 40, 100, 200].map((v) => <option key={v} value={v}>{v}bb</option>)}
          </select>
        </div>
        <div className="field">
          <label>EV の表示</label>
          <div className="seg">
            <button aria-pressed={reveal === 'after'} onClick={() => setReveal('after')}>答え合わせ（行動後に表示）</button>
            <button aria-pressed={reveal === 'always'} onClick={() => setReveal('always')}>常に表示</button>
          </div>
        </div>
      </div>

      <div className="play-grid">
        <div className="stack">
          <section className="poker-table">
            <Seat name="CPU" state={s} p={CPU} reveal={!!(s.done && s.showdown)} handName={cpuHandName} />
            <div className="center">
              <div className="cards">
                {[0, 1, 2, 3, 4].map((i) => (s.board[i] !== undefined ? <PlayingCard key={i} card={s.board[i]} small /> : <div key={i} className="pcard sm slot" />))}
              </div>
              <div className="pot">ポット <b>{fmtBb(pot(s))}</b> · {STREET_NAMES[s.street]}</div>
            </div>
            <Seat name="あなた" state={s} p={HERO} reveal handName={heroHandName} />
          </section>

          {heroTurn && (
            <section className="actions">
              {!analysis && <div className="hint">EV を計算中…（{ROLLOUTS.toLocaleString()} 回シミュレーション）</div>}
              <div className="row">
                {opts.map((o) => {
                  const ev = evOf(o.id);
                  const isBest = analysis?.bestId === o.id;
                  return (
                    <button key={o.id} className={`btn act${o.id === 'fold' ? ' fold' : ''}${reveal === 'always' && isBest ? ' best' : ''}`} disabled={!analysis} onClick={() => act(o.id)}>
                      <span>{o.label}</span>
                      {reveal === 'always' && ev && <span className="ev">EV {sign(ev.ev)}bb</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {!heroTurn && !s.done && <div className="hint" style={{ textAlign: 'center' }}>CPU が考えています…</div>}

          {lastDecision && reveal === 'after' && !s.done && <Feedback d={lastDecision} />}

          {s.done && (
            <section className="panel">
              <h2>{s.winner === HERO ? `勝ち +${fmtBb(s.stacks[HERO] - Math.round(stackBb * BB))}` : s.winner === CPU ? `負け −${fmtBb(Math.round(stackBb * BB) - s.stacks[HERO])}` : '引き分け（チョップ）'}</h2>
              <p className="sub">
                {s.showdown ? <>ショーダウン: あなた {formatCards(s.holes[HERO])}（{heroHandName}） vs CPU {formatCards(s.holes[CPU])}（{cpuHandName}）</> : s.winner === HERO ? 'CPU がフォールドしました。' : 'あなたがフォールドしました。'}
              </p>
              <Review decisions={game.decisions} />
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn" onClick={() => nextHand()}>次のハンド</button>
                <button className="btn secondary" onClick={() => setStats({ hands: 0, netBb: 0, decisions: 0, evLoss: 0, best: 0 })}>成績をリセット</button>
                {user && saveStatus && (
                  <span className="save-status">
                    {saveStatus === 'saving' ? 'サーバーに保存中…' : saveStatus === 'saved' ? <>✓ 保存しました（<a href="#analysis">成績分析</a>で確認）</> : '保存に失敗しました'}
                  </span>
                )}
              </div>
            </section>
          )}

          <section className="panel log">
            <h3>アクション履歴</h3>
            <ol>
              {s.log.map((e, i) => (
                <li key={i}><span className="muted">{STREET_NAMES[e.street]}</span> <b>{e.player === HERO ? 'あなた' : 'CPU'}</b> {describeAction(e)}</li>
              ))}
              {!s.log.length && <li className="muted">ブラインド: {s.button === HERO ? 'あなた SB 0.5bb / CPU BB 1bb' : 'CPU SB 0.5bb / あなた BB 1bb'}</li>}
            </ol>
          </section>
        </div>

        <aside className="stack">
          <section className="play-stats">
            <div className="stat"><div className="k">ハンド</div><div className="v">{stats.hands}</div></div>
            <div className="stat"><div className="k">収支</div><div className="v">{sign(stats.netBb, 1)}<small>bb</small></div></div>
            <div className="stat"><div className="k">良い判断</div><div className="v">{stats.decisions ? Math.round((stats.best / stats.decisions) * 100) : '—'}<small>%</small></div></div>
            <div className="stat"><div className="k">平均損失</div><div className="v">{stats.decisions ? (stats.evLoss / stats.decisions).toFixed(2) : '—'}<small>bb</small></div></div>
          </section>
          <section className="panel">
            <h3>{shownIsCurrent ? 'いまの場面の分析' : lastDecision ? '直前の判断の分析' : '分析'}</h3>
            {!shown ? (
              <p className="sub" style={{ margin: 0 }}>
                {reveal === 'after' ? 'あなたが行動すると、その場面の EV・推定レンジ・勝率がここに表示されます。' : heroTurn ? '計算中…' : 'あなたの番になると表示されます。'}
              </p>
            ) : (
              <AnalysisPanel a={shown} chosenId={shownIsCurrent ? undefined : lastDecision?.chosenId} />
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Seat({ name, state, p, reveal, handName }: { name: string; state: HandState; p: 0 | 1; reveal: boolean; handName: string }) {
  const isButton = state.button === p;
  const toAct = !state.done && state.toAct === p;
  return (
    <div className={`seat${toAct ? ' active' : ''}`}>
      <div className="cards">{state.holes[p].map((c, i) => <PlayingCard key={i} card={c} hidden={!reveal} />)}</div>
      <div className="seat-info">
        <b>{name}</b>{isButton && <span className="dealer" title="ボタン（SB）">D</span>}
        <div className="num">残り {fmtBb(state.stacks[p])}</div>
        {state.committed[p] > 0 && !state.done && <div className="bet num">ベット {fmtBb(state.committed[p])}</div>}
        {handName && <div className="muted" style={{ fontSize: 12 }}>{handName}</div>}
      </div>
    </div>
  );
}

function AnalysisPanel({ a, chosenId }: { a: Analysis; chosenId?: string }) {
  const max = Math.max(...a.options.map((o) => Math.abs(o.ev)), 0.5);
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="stats">
        <div className="stat"><div className="k"><Term id="equity">勝率</Term>（推定レンジ相手）</div><div className="v">{(a.equity * 100).toFixed(0)}<small>%</small></div></div>
        <div className="stat"><div className="k"><Term id="potodds">必要な勝率</Term></div><div className="v">{a.potOdds ? (a.potOdds * 100).toFixed(0) : '—'}<small>{a.potOdds ? '%' : ''}</small></div></div>
      </div>
      {a.potOdds > 0 && (
        <p className="hint" style={{ margin: 0 }}>
          {a.equity >= a.potOdds ? '勝率が必要な勝率を上回っています（コールの目安）。' : '勝率が必要な勝率に届いていません。'}
          ただし実際の EV は、この先のストリートでの賭けも含めて決まります。
        </p>
      )}
      <div>
        <h3>各アクションの <Term id="ev">EV</Term></h3>
        <div className="ev-list">
          {a.options.map((o) => (
            <div key={o.id} className={`ev-row${o.id === a.bestId ? ' best' : ''}${o.id === chosenId ? ' chosen' : ''}`}>
              <span className="lbl">{o.label}{o.id === a.bestId && <em> 最善</em>}{o.id === chosenId && <em className="you"> あなた</em>}</span>
              <span className="bar"><i style={{ width: `${(Math.abs(o.ev) / max) * 50}%`, [o.ev >= 0 ? 'left' : 'right']: '50%' } as CSSProperties} className={o.ev >= 0 ? 'pos' : 'neg'} /></span>
              <span className="num val">{sign(o.ev)}bb</span>
            </div>
          ))}
        </div>
        <p className="hint">EV は<b>この CPU の戦略を相手にした場合</b>の値です（{a.rollouts.toLocaleString()} 回の<Term id="rollout">シミュレーション</Term>、この先はお互い CPU と同じ戦略でプレイすると仮定）。差が 0.3bb 未満のアクションは、誤差の範囲でほぼ同じです。</p>
      </div>
      <div>
        <h3>CPU の<Term id="estimated-range">推定レンジ</Term>（約 {Math.round(a.rangeCombos)} コンボ相当）</h3>
        <RangeGrid values={a.rangeByClass} actionLabel="可能性" color="var(--series-2)" restLabel="ほぼあり得ない" widthNote="塗りの幅 = その手を持っている可能性の高さ" />
      </div>
    </div>
  );
}

function Feedback({ d }: { d: Decision }) {
  const g = grade(d);
  return (
    <div className={`feedback ${g.kind === 'best' ? 'good' : g.kind === 'close' ? 'ok' : 'bad'}`}>
      <div className="title">{g.kind === 'best' ? '✓ 最善のアクション' : g.kind === 'close' ? '△ ほぼ最善（誤差の範囲）' : '✗ もっと良いアクションがありました'}</div>
      <div className="num">
        あなた: {d.chosenLabel}（EV {sign(g.chosen.ev)}bb） · 最善: {g.best.label}（EV {sign(g.best.ev)}bb）
        {g.loss > 0.005 && <> · 損失 <b>{g.loss.toFixed(2)}bb</b></>}
      </div>
    </div>
  );
}

function Review({ decisions }: { decisions: Decision[] }) {
  if (!decisions.length) return <p className="sub">このハンドではあなたの判断はありませんでした。</p>;
  return (
    <table className="data">
      <thead><tr><th>場面</th><th>あなたの選択</th><th>最善</th><th style={{ textAlign: 'right' }}>損失</th><th /></tr></thead>
      <tbody>
        {decisions.map((d, i) => {
          const g = grade(d);
          return (
            <tr key={i}>
              <td>{STREET_NAMES[d.street]} {d.board.length ? formatCards(d.board) : ''}</td>
              <td>{d.chosenLabel} <span className="muted">({sign(g.chosen.ev)})</span></td>
              <td>{g.best.label} <span className="muted">({sign(g.best.ev)})</span></td>
              <td className="n">{g.loss.toFixed(2)}bb</td>
              <td>{g.kind === 'best' ? '✓' : g.kind === 'close' ? '△' : '✗'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
