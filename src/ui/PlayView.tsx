import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { formatCards } from '../engine/cards';
import { categoryOf, evaluate } from '../engine/evaluator';
import { mulberry32, randomSeed } from '../engine/rng';
import { CPU_STYLES, policy, sample, setCpuStyle, type CpuStyle } from '../game/cpu';
import type { Analysis, CpuDecision } from '../game/ev';
import { BB, MAX_PLAYERS, STREET_NAMES, applyAction, describeAction, fmtBb, live, newHand, options, positionName, pot, raisesThisStreet, toCall, type HandState } from '../game/holdem';
import { saveHand, type HandDto } from '../api/client';
import { recordVisit } from '../api/visits';
import { useAuth } from './auth';
import { solver } from '../workers/client';
import { FlipCard } from './PlayingCard';
import { potTo } from './seating';
import { Term } from './Term';
import { AnalysisPanel } from './play/AnalysisPanel';
import { Feedback, Review } from './play/HandReview';
import { HAND_NAMES_JA, HERO, STATS_KEY, grade, loadStats, newHandKey, rolloutsFor, seatName, sign, toHandDto, type Decision, type Stats } from './play/model';
import { Seat } from './play/Seat';
import { handSpot, openSpot } from './postflop/handSpot';

interface Game { state: HandState; history: CpuDecision[]; decisions: Decision[]; handNo: number }

export function PlayView() {
  const rng = useRef(mulberry32(randomSeed()));
  const [stackBb, setStackBb] = useState(100);
  const [players, setPlayers] = useState(5);
  const [cpuStyle, setCpuStyleState] = useState<CpuStyle>(() => {
    setCpuStyle('loose');
    return 'loose';
  });
  const [reveal, setReveal] = useState<'after' | 'always'>('after');
  const [game, setGame] = useState<Game>(() => ({ state: newHand(5, 100, 1, rng.current), history: [], decisions: [], handNo: 1 }));
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  /** EV の計算に失敗したか。retry を増やすと計算し直す。 */
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [stats, setStats] = useState<Stats>(loadStats);
  const counted = useRef(0);
  /** ボードを主役にするため、設定と使い方は閉じておく。初めての人には使い方を見せる（スマホでは画面が埋まるので閉じておく）。 */
  const [panel, setPanel] = useState<'' | 'settings' | 'guide'>(() => (window.innerWidth > 640 && stats.hands === 0 ? 'guide' : ''));
  const { backend, user, expired } = useAuth();
  /** 自分で判断したハンドを、1 回でも終えたか（利用者数に使う） */
  const played = useRef(false);
  const [saveStatus, setSaveStatus] = useState<'' | 'saving' | 'saved' | 'error'>('');
  /** いま画面に出ているハンドの保存内容。送り直すときも同じ内容（同じ client_key）を使う。 */
  const saving = useRef<HandDto | null>(null);
  const s = game.state;
  const heroTurn = !s.done && s.toAct === HERO;

  useEffect(() => { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); }, [stats]);

  // CPU の手番: 少し待ってから戦略に従って行動する。
  useEffect(() => {
    if (s.done || s.toAct === HERO) return;
    const t = setTimeout(() => {
      const opts = options(s);
      const choice = sample(policy(s, opts), rng.current);
      setGame((g) => (g.state !== s ? g : { ...g, state: applyAction(s, opts[choice].action, rng.current), history: [...g.history, { state: s, choice }] }));
    }, s.n > 3 ? 450 : 650);
    return () => clearTimeout(t);
  }, [s]);

  // 自分の手番: 各アクションの EV をワーカーで計算する。
  useEffect(() => {
    if (!heroTurn) return;
    setAnalysis(null);
    setFailed(false);
    let alive = true;
    solver.analyze(s, HERO, game.history, rolloutsFor(live(s).length - 1), (game.handNo * 31 + s.log.length) >>> 0, cpuStyle)
      .then((a) => { if (alive) setAnalysis(a); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [s, heroTurn, game.history, game.handNo, cpuStyle, retry]);

  const save = useCallback((dto: HandDto) => {
    saving.current = dto;
    setSaveStatus('saving');
    // 返事が来る前に次のハンドへ進んでいたら、表示は変えない
    const show = (status: 'saved' | 'error') => { if (saving.current === dto) setSaveStatus(status); };
    saveHand(dto).then(() => show('saved'), () => show('error'));
  }, []);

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
    if (user) save({ client_key: newHandKey(), ...toHandDto(s, game.decisions, stackBb, net) });
  }, [s.done, s, game.decisions, game.handNo, stackBb, user, save]);

  // 遊んだ人として数える。サーバーの起動前に終えたハンドは、つながってから知らせる
  useEffect(() => {
    if (s.done && game.decisions.length) played.current = true;
    if (played.current && backend === 'online') void recordVisit('play');
  }, [s.done, game.decisions.length, backend]);

  const act = useCallback((id: string) => {
    if (!heroTurn || !analysis) return;
    const choice = options(s).findIndex((o) => o.id === id);
    const opt = options(s)[choice];
    if (!opt) return;
    const decision: Decision = { street: s.street, board: [...s.board], chosenId: id, chosenLabel: opt.label, potBb: pot(s) / BB, toCallBb: toCall(s, HERO) / BB,
      playersInHand: live(s).length, position: positionName(s, HERO), raisesBefore: raisesThisStreet(s), analysis, state: s, choice };
    setGame((g) => ({ ...g, state: applyAction(s, opt.action, rng.current), decisions: [...g.decisions, decision] }));
  }, [heroTurn, analysis, s]);

  const nextHand = useCallback((depth = stackBb, n = players) => {
    setAnalysis(null);
    setSaveStatus('');
    saving.current = null;
    setGame((g) => {
      // ボタンは時計回りに 1 つずつ回る（人数を変えたときは、あなたの右隣から）。
      const button = g.state.n === n ? (g.state.button + 1) % n : n - 1;
      return { state: newHand(n, depth, button, rng.current), history: [], decisions: [], handNo: g.handNo + 1 };
    });
  }, [stackBb, players]);

  const lastDecision = game.decisions[game.decisions.length - 1];
  // 「答え合わせ」モードでは、行動する前は分析を隠し、行動後に直前の判断の分析を表示する。
  const shown: Analysis | null = reveal === 'always' && heroTurn ? analysis : lastDecision?.analysis ?? null;
  const shownIsCurrent = reveal === 'always' && heroTurn;
  const opts = heroTurn ? options(s) : [];
  const evOf = (id: string) => analysis?.options.find((o) => o.id === id);

  const heroHandName = s.board.length >= 3 ? HAND_NAMES_JA[categoryOf(evaluate([...s.holes[HERO], ...s.board]))] : '';
  const handNameOf = (seat: number) => (s.done && s.showdown && !s.folded[seat] ? HAND_NAMES_JA[categoryOf(evaluate([...s.holes[seat], ...s.board]))] : '');
  const net = s.stacks[HERO] - Math.round(stackBb * BB);

  return (
    <div className="stack">
      <div className="play-bar">
        <button className="bar-btn" aria-expanded={panel === 'settings'} aria-controls="play-settings" onClick={() => setPanel(panel === 'settings' ? '' : 'settings')}>
          設定 <span className="bar-now">{players}人・{CPU_STYLES[cpuStyle].label.split('（')[0]}・{stackBb}bb{reveal === 'always' && '・EV 表示'}</span> <span aria-hidden="true">▾</span>
        </button>
        <button className="bar-btn" aria-expanded={panel === 'guide'} aria-controls="play-guide" onClick={() => setPanel(panel === 'guide' ? '' : 'guide')}>使い方</button>
      </div>
      {panel === 'guide' && (
        <div className="guide" id="play-guide">
        <ol>
          <li>CPU を相手に 2〜6 人で<Term id="nolimit">ノーリミット</Term>・<Term id="holdem">ホールデム</Term>を打ちます。毎ハンド、全員が選んだ<Term id="stack">スタック</Term>からスタートし、<Term id="button">ボタン</Term>は時計回りに回ります。</li>
          <li>あなたの番になると、コンピュータが<b>各アクションの <Term id="ev">EV</Term></b> を計算します（CPU の行動から<Term id="estimated-range">相手のレンジを推定</Term>し、数千回シミュレーション）。</li>
          <li>「答え合わせ」モードでは、行動したあとに<b>最善手と、どれだけ損したか</b>が出ます。「常に表示」にすると、ボタンに EV が表示された状態で考えられます。</li>
          <li>ハンドが終わると、そのハンドのすべての判断を振り返れます。右側の<b>相手ごとの推定レンジ</b>と<Term id="potodds">ポットオッズ</Term>も、判断の参考にしてください。</li>
          <li>CPU は<Term id="position">ポジション</Term>によって参加する手の広さを変えます（前のポジションほどタイト）。人数が多いほど、強い手でないと勝ちにくくなります。</li>
          <li><b>CPU のタイプ</b>は 2 つ。「よく参加する（練習向け）」は参加する手が広く降りにくいので、ターン・リバーまで進む場面をたくさん練習できます。「リアル（よく降りる）」は強いプレイヤーに近く、プリフロップで降りることが多くなります。</li>
        </ol>
        <p>EV は「このアクションのあと、チップが平均でどれだけ増減するか」です。フォールドは常に 0bb なので、<b>プラスなら降りるより得、マイナスなら降りた方がまし</b>という意味になります。</p>
        </div>
      )}
      {panel === 'settings' && (
      <div className="panel controls play-controls" id="play-settings">
        <div className="field">
          <label htmlFor="players">人数</label>
          <select id="players" value={players} onChange={(e) => { const v = Number(e.target.value); setPlayers(v); nextHand(stackBb, v); }}>
            {Array.from({ length: MAX_PLAYERS - 1 }, (_, i) => i + 2).map((v) => <option key={v} value={v}>{v === 2 ? '2 人（ヘッズアップ）' : `${v} 人`}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cpu-style">CPU のタイプ</label>
          <select id="cpu-style" value={cpuStyle} onChange={(e) => {
            // 推定レンジはこれまでの行動を CPU の戦略で読み解くので、途中で変えずに次のハンドから切り替える
            const v = e.target.value as CpuStyle;
            setCpuStyle(v);
            setCpuStyleState(v);
            nextHand();
          }}>
            {(Object.keys(CPU_STYLES) as CpuStyle[]).map((k) => <option key={k} value={k}>{CPU_STYLES[k].label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="depth">スタート時のスタック</label>
          <select id="depth" value={stackBb} onChange={(e) => { const v = Number(e.target.value); setStackBb(v); nextHand(v, players); }}>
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
      )}

      <div className="play-grid">
        <div className="stack">
          <section className={`poker-table n${s.n}`}>
            {Array.from({ length: s.n }, (_, seat) => (
              <Seat key={`${game.handNo}-${seat}`} state={s} p={seat} reveal={seat === HERO || !!(s.done && s.showdown && !s.folded[seat])} handName={seat === HERO ? heroHandName : handNameOf(seat)} />
            ))}
            <div className="center">
              <div className="cards">
                {[0, 1, 2, 3, 4].map((i) => (s.board[i] !== undefined ? <div key={i} style={{ '--k': i } as CSSProperties}><FlipCard card={s.board[i]} /></div> : <div key={i} className="pcard sm slot" />))}
              </div>
              <div className="pot">ポット <b key={pot(s)} className="pot-num">{fmtBb(pot(s))}</b> · {STREET_NAMES[s.street]}</div>
              {s.done && s.winners?.map((w) => <div key={w} className="pot-win" style={potTo(((w - HERO + s.n) % s.n) * (360 / s.n))} aria-hidden="true"><i /><i /><i /></div>)}
            </div>
          </section>

          {heroTurn && (
            <section className="actions">
              {failed && (
                <div className="row" role="alert" style={{ marginBottom: 8 }}>
                  <span className="error">EV を計算できませんでした。</span>
                  <button className="btn secondary" onClick={() => setRetry((n) => n + 1)}>もう一度計算する</button>
                  <button className="btn secondary" onClick={() => nextHand()}>次のハンドへ</button>
                </div>
              )}
              {!analysis && !failed && <div className="hint">EV を計算中…（{rolloutsFor(live(s).length - 1).toLocaleString()} 回シミュレーション）</div>}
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
              <h2>{net > 0 ? `勝ち +${fmtBb(net)}` : net < 0 ? `負け −${fmtBb(-net)}` : '±0'}</h2>
              <p className="sub">
                {s.showdown
                  ? <>ショーダウン: {live(s).map((i) => `${i === HERO ? 'あなた' : `CPU${i}`} ${formatCards(s.holes[i])}（${handNameOf(i)}）`).join(' / ')}。</>
                  : <>ほかの全員がフォールドしました。</>}
                {s.winners && <> ポットを取ったのは {s.winners.map((i) => (i === HERO ? 'あなた' : `CPU${i}`)).join('・')}。</>}
              </p>
              <Review decisions={game.decisions} onGto={(d) => openSpot(handSpot(d.state, d.choice, [...game.history, ...game.decisions]))} />
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn" onClick={() => { setPanel(''); nextHand(); }}>次のハンド</button>
                <button className="btn secondary" onClick={() => setStats({ hands: 0, netBb: 0, decisions: 0, evLoss: 0, best: 0 })}>成績をリセット</button>
                {!user && expired && saveStatus === 'error' && <span className="save-status">このハンドはまだ保存していません。ログインし直すと、もう一度保存できます。</span>}
                {user && saveStatus && (
                  <span className="save-status">
                    {saveStatus === 'saving' ? 'サーバーに保存中…' : saveStatus === 'saved' ? <>✓ 保存しました（<a href="#analysis">成績分析</a>で確認）</> : (
                      <>保存に失敗しました <button className="btn secondary" onClick={() => { if (saving.current) save(saving.current); }}>もう一度保存</button></>
                    )}
                  </span>
                )}
              </div>
            </section>
          )}

          <section className="panel log">
            <h3>アクション履歴</h3>
            <ol>
              {s.log.map((e, i) => (
                <li key={i}><span className="muted">{STREET_NAMES[e.street]}</span> <b>{seatName(s, e.player)}</b> {describeAction(e)}</li>
              ))}
              {!s.log.length && <li className="muted">ブラインド: SB 0.5bb / BB 1bb</li>}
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
                {reveal === 'after' ? 'あなたが行動すると、その場面の EV・推定レンジ・勝率がここに表示されます。' : heroTurn ? (failed ? '計算できませんでした。' : '計算中…') : 'あなたの番になると表示されます。'}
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
