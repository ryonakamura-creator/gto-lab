import { useCallback, useEffect, useState } from 'react';
import type { Card } from '../engine/cards';
import { HAND_CLASSES, classOfCards } from '../engine/range';
import type { PushFoldSolution } from '../solver/pushfold';
import { solver } from '../workers/client';
import { PlayingCard } from './PlayingCard';
import { RangeGrid } from './RangeGrid';

type Position = 'SB' | 'BB';
interface Spot { cards: [Card, Card]; cls: number; stack: number; position: Position }
interface Graded {
  spot: Spot;
  choice: 'aggr' | 'fold';
  freq: number; // GTO frequency of the aggressive action
  evAggr: number; evFold: number;
  evLoss: number; // bb lost vs the best action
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
  const [spot, setSpot] = useState<Spot>(dealSpot);
  const [graded, setGraded] = useState<Graded | null>(null);
  const [stats, setStats] = useState<Stats>(loadStats);
  const [pending, setPending] = useState(false);

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(stats)); }, [stats]);
  // Warm the cache so answers grade instantly.
  useEffect(() => { void solver.pushFold({ stack: spot.stack, iterations: 400 }); }, [spot.stack]);

  const answer = useCallback(async (choice: 'aggr' | 'fold') => {
    if (graded || pending) return;
    setPending(true);
    const sol = await solver.pushFold({ stack: spot.stack, iterations: 400 });
    setPending(false);
    const sb = spot.position === 'SB';
    const freq = sb ? sol.push[spot.cls] : sol.call[spot.cls];
    const evAggr = sb ? sol.evPush[spot.cls] : sol.evCall[spot.cls];
    const evFold = sb ? sol.evFold[spot.cls] : sol.evBbFold[spot.cls];
    const best = Math.max(evAggr, evFold);
    const evLoss = best - (choice === 'aggr' ? evAggr : evFold);
    setGraded({ spot, choice, freq, evAggr, evFold, evLoss, sol });
    // Mixed spots: either action is "correct" (EV difference is ~0 at equilibrium).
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
  const aggrLabel = sb ? 'オールイン' : 'コール';
  const verdict = graded && (graded.evLoss < 0.005 ? 'good' : graded.evLoss < 0.1 ? 'ok' : 'bad');

  return (
    <div className="grid-2">
      <div className="stack">
        <section className="table-felt">
          <div className="cards">{spot.cards.map((c) => <PlayingCard key={c} card={c} />)}</div>
          <div className="situation">
            <span className="pill">Heads-up</span><span className="pill">有効 {spot.stack}bb</span><span className="pill">{spot.position}</span>
            <p style={{ margin: '12px 0 0' }}>
              {sb ? <>あなたは <strong>SB</strong>。プッシュかフォールドか？</> : <>SB がオールイン。あなたは <strong>BB</strong>。コールかフォールドか？</>}
            </p>
          </div>
        </section>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn big fold" onClick={() => answer('fold')} disabled={!!graded || pending}>フォールド <span className="kbd">F</span></button>
          <button className="btn big" onClick={() => answer('aggr')} disabled={!!graded || pending}>{aggrLabel} <span className="kbd">J</span></button>
        </div>
        {graded && (
          <div className={`feedback ${verdict}`}>
            <div className="title">
              {verdict === 'good' ? '✓ GTO 通り' : verdict === 'ok' ? '△ 小さなミス' : '✗ ミス'} — {HAND_CLASSES[graded.spot.cls].label}
            </div>
            <div>GTO: {aggrLabel} {(graded.freq * 100).toFixed(0)}% / フォールド {((1 - graded.freq) * 100).toFixed(0)}%</div>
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
          <div className="stat"><div className="k">平均EV損失</div><div className="v">{stats.hands ? (stats.evLoss / stats.hands).toFixed(3) : '—'}<small>bb/hand</small></div></div>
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
          <p className="sub">EV 損失は「最善の行動」と「選んだ行動」の期待値差（bb）。混合戦略のハンドはどちらを選んでも損失ほぼ 0 です。</p>
        )}
      </section>
    </div>
  );
}
