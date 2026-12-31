import { useCallback, useEffect, useState } from 'react';
import type { Card } from '../engine/cards';
import { HAND_CLASSES, classOfCards } from '../engine/range';
import type { PushFoldSolution } from '../solver/pushfold';
import { solver } from '../workers/client';
import { PlayingCard } from './PlayingCard';
import { DrillView } from './postflop/DrillView';
import { PostflopTrainer } from './postflop/PostflopTrainer';
import { RangeGrid } from './RangeGrid';
import { Switcher } from './Switcher';
import { Term } from './Term';

type Position = 'SB' | 'BB';
interface Spot { cards: [Card, Card]; cls: number; stack: number; position: Position }
interface Graded {
  spot: Spot;
  choice: 'aggr' | 'fold';
  freq: number; // 攻撃的なアクション（オールイン/コール）の GTO 頻度
  evAggr: number; evFold: number;
  evLoss: number; // 最善のアクションと比べて失った bb
  sol: PushFoldSolution;
}
interface Stats { hands: number; correct: number; evLoss: number }

const STACKS = [3, 5, 7, 8, 10, 12, 15, 20];
const STORAGE_KEY = 'gto-lab:trainer-stats';
const loadStats = (): Stats => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '') as Stats; } catch { return { hands: 0, correct: 0, evLoss: 0 }; }
};

function dealSpot(): Spot {
  const a = (Math.random() * 52) | 0;
  let b: number;
  do b = (Math.random() * 52) | 0; while (b === a);
  const cards: [Card, Card] = a > b ? [a, b] : [b, a];
  return { cards, cls: classOfCards(a, b), stack: STACKS[(Math.random() * STACKS.length) | 0], position: Math.random() < 0.5 ? 'SB' : 'BB' };
}

export function TrainerView() {
  return <Switcher label="練習の種類" items={[{ label: '問題ドリル', view: () => <DrillView /> }, { label: '2 人のオールイン', view: () => <PushFoldTrainer /> }, { label: 'ターン・リバーの対戦', view: () => <PostflopTrainer /> }]} />;
}

function PushFoldTrainer() {
  const [spot, setSpot] = useState<Spot>(dealSpot);
  const [graded, setGraded] = useState<Graded | null>(null);
  const [stats, setStats] = useState<Stats>(loadStats);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(stats)); }, [stats]);
  // 回答をすぐ採点できるよう、先に解いてキャッシュしておく。
  useEffect(() => { solver.pushFold({ stack: spot.stack, iterations: 400 }).catch(() => { /* 回答したときにもう一度計算し、だめなら画面に出す */ }); }, [spot.stack]);

  const answer = useCallback(async (choice: 'aggr' | 'fold') => {
    if (graded || pending) return;
    setPending(true); setFailed(false);
    let sol: PushFoldSolution;
    try { sol = await solver.pushFold({ stack: spot.stack, iterations: 400 }); }
    catch { setFailed(true); return; }
    finally { setPending(false); }
    const sb = spot.position === 'SB';
    const freq = sb ? sol.push[spot.cls] : sol.call[spot.cls];
    const evAggr = sb ? sol.evPush[spot.cls] : sol.evCall[spot.cls];
    const evFold = sb ? sol.evFold[spot.cls] : sol.evBbFold[spot.cls];
    const best = Math.max(evAggr, evFold);
    const evLoss = best - (choice === 'aggr' ? evAggr : evFold);
    setGraded({ spot, choice, freq, evAggr, evFold, evLoss, sol });
    // 混合戦略のスポットはどちらも正解（均衡では EV の差がほぼ 0）。
    const correct = evLoss < 0.005;
    setStats((s) => ({ hands: s.hands + 1, correct: s.correct + (correct ? 1 : 0), evLoss: s.evLoss + evLoss }));
  }, [graded, pending, spot]);

  const next = useCallback(() => { setGraded(null); setSpot(dealSpot()); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'f' || e.key === 'F') void answer('fold');
      else if (e.key === 'j' || e.key === 'J') void answer('aggr');
      else if (e.key === ' ' || e.key === 'Enter') { if (graded) { e.preventDefault(); next(); } }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answer, next, graded]);

  const sb = spot.position === 'SB';
  const aggrLabel = sb ? 'オールイン' : 'コール（受ける）';
  const verdict = graded && (graded.evLoss < 0.005 ? 'good' : graded.evLoss < 0.1 ? 'ok' : 'bad');

  return (
    <div className="stack">
    <details className="guide" open={stats.hands < 3}>
      <summary>遊び方</summary>
      <ol>
        <li>あなたの手札 2 枚と、状況（<Term id="stack">チップ量</Term>・<Term id="sb">SB</Term> か <Term id="bb-pos">BB</Term> か）が出ます。</li>
        <li><b>SB のとき</b>：<Term id="push">全部賭ける</Term>か<Term id="fold">降りる</Term>かを選びます。<b>BB のとき</b>：相手が全部賭けてきたので、<Term id="call">受けて立つ</Term>か降りるかを選びます。</li>
        <li>答えると、<Term id="gto">GTO</Term> の正解と「<Term id="evloss">どれだけ損したか</Term>」が bb 単位で表示されます。右の表で、あなたの手札が白枠で示されます。</li>
      </ol>
      <p>コツ：手札が強いほど、そしてチップが少ないほど、全部賭けるのが正解になりやすいです。キーボードの <span className="kbd">F</span>＝降りる、<span className="kbd">J</span>＝賭ける／受ける、<span className="kbd">Space</span>＝次へ でも操作できます。</p>
    </details>
    <div className="grid-2">
      <div className="stack">
        <section className="table-felt">
          <div className="cards">{spot.cards.map((c) => <PlayingCard key={c} card={c} />)}</div>
          <div className="situation">
            <span className="pill">1対1</span><span className="pill">お互い {spot.stack}bb</span><span className="pill">あなたは {spot.position}</span>
            <p style={{ margin: '12px 0 0' }}>
              {sb ? <>あなたが先に行動します。<strong>全部賭ける？ 降りる？</strong></> : <>相手（SB）が全部賭けてきました。<strong>受けて立つ？ 降りる？</strong></>}
            </p>
          </div>
        </section>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn big fold" onClick={() => answer('fold')} disabled={!!graded || pending}>フォールド <span className="kbd">F</span></button>
          <button className="btn big" onClick={() => answer('aggr')} disabled={!!graded || pending}>{aggrLabel} <span className="kbd">J</span></button>
        </div>
        {failed && <p className="error" role="alert">正解を計算できませんでした。もう一度選んでください。</p>}
        {graded && (
          <div className={`feedback ${verdict}`}>
            <div className="title">
              {verdict === 'good' ? '✓ GTO 通り' : verdict === 'ok' ? '△ 小さなミス' : '✗ ミス'} — {HAND_CLASSES[graded.spot.cls].label}
            </div>
            <div>GTO の正解: {graded.freq > 0.999 ? `いつも${aggrLabel}` : graded.freq < 0.001 ? 'いつもフォールド' : `${aggrLabel} ${(graded.freq * 100).toFixed(0)}% ／ フォールド ${((1 - graded.freq) * 100).toFixed(0)}%（どちらでもほぼ同じ）`}</div>
            <div className="num">
              EV({aggrLabel}) {graded.evAggr.toFixed(3)}bb · EV(フォールド) {graded.evFold.toFixed(3)}bb
              {graded.evLoss > 0.0005 && <> · <b>損失 {graded.evLoss.toFixed(3)}bb</b></>}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={next}>次のハンド <span className="kbd">Space</span></button>
            </div>
          </div>
        )}
        <section className="stats">
          <div className="stat"><div className="k">ハンド数</div><div className="v">{stats.hands}</div></div>
          <div className="stat"><div className="k">正答率</div><div className="v">{stats.hands ? ((stats.correct / stats.hands) * 100).toFixed(0) : '—'}<small>%</small></div></div>
          <div className="stat"><div className="k">1 ハンドの平均損失</div><div className="v">{stats.hands ? (stats.evLoss / stats.hands).toFixed(3) : '—'}<small>bb/hand</small></div></div>
        </section>
        <button className="btn secondary" style={{ alignSelf: 'start' }} onClick={() => setStats({ hands: 0, correct: 0, evLoss: 0 })}>成績をリセット</button>
      </div>
      <section className="panel">
        <h3>{graded ? `${graded.spot.position} の GTO レンジ（${graded.spot.stack}bb）` : '回答するとこのスポットの GTO レンジが表示されます'}</h3>
        {graded ? (
          <RangeGrid
            values={graded.spot.position === 'SB' ? graded.sol.push : graded.sol.call}
            actionLabel={graded.spot.position === 'SB' ? 'Push' : 'Call'}
            highlight={graded.spot.cls}
          />
        ) : (
          <p className="sub">「損失」は、最善の行動を選んだ場合と比べて平均でどれだけ損したか（bb）です。0 なら GTO 通り。正解が「ときどき」の手札は、どちらを選んでも損はほぼ 0 です。</p>
        )}
      </section>
    </div>
    </div>
  );
}
