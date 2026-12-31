import { useEffect, useMemo, useState } from 'react';
import { HAND_CLASSES, formatClassRange } from '../engine/range';
import type { PushFoldSolution } from '../solver/pushfold';
import { solver } from '../workers/client';
import { ConvergenceChart } from './ConvergenceChart';
import { HandGtoView } from './postflop/HandGtoView';
import { HAND_HASH, openedSpot } from './postflop/handSpot';
import { PostflopView } from './postflop/PostflopView';
import { RangeGrid } from './RangeGrid';
import { Switcher } from './Switcher';
import { Term } from './Term';

const comboShare = (s: ArrayLike<number>) => HAND_CLASSES.reduce((a, h) => a + s[h.index] * h.combos, 0) / 1326;
const bb = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(3)} bb`;
const fmtMbb = (v: number) => (v >= 1 ? v.toFixed(v >= 10 ? 0 : 1) : v.toExponential(0));

export function SolverView() {
  // 対戦の振り返りから開いたときは、その場面を見せる（読み込み直すと場面は消えるので、いつもの画面になる）
  const read = () => (location.hash === HAND_HASH ? openedSpot() : null);
  const [spot, setSpot] = useState(read);
  useEffect(() => {
    const onHash = () => setSpot(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (spot) return <HandGtoView spot={spot} />;
  return <Switcher label="ソルバーの種類" items={[{ label: 'プリフロップ（オールイン）', view: () => <PushFoldView /> }, { label: 'ターン・リバー', view: () => <PostflopView /> }]} />;
}

function PushFoldView() {
  const [stack, setStack] = useState(10);
  const [ante, setAnte] = useState(0);
  const [iterations, setIterations] = useState(500);
  const [sol, setSol] = useState<PushFoldSolution | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    setBusy(true); setError(''); setProgress(0);
    try {
      setSol(await solver.pushFold({ stack, ante, iterations }, (it) => setProgress(it / iterations)));
      setProgress(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // ページが空にならないよう、表示時に一度解いておく。
  useEffect(() => { void run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sbText = useMemo(() => (sol ? formatClassRange(sol.push) : ''), [sol]);
  const bbText = useMemo(() => (sol ? formatClassRange(sol.call) : ''), [sol]);

  return (
    <div className="stack">
      <details className="guide" open>
        <summary>はじめての方へ：この画面で分かること</summary>
        <p>
          チップが少ないとき（<Term id="stack">スタック</Term>が浅いとき）のポーカーは、「<Term id="push">全部賭ける</Term>か、<Term id="fold">降りる</Term>か」の 2 択で戦うのが基本です。
          この画面は、<Term id="headsup">1 対 1</Term> の勝負で<b>どの手札なら全部賭けるべきか</b>を、数学的に最適な答え（<Term id="gto">GTO</Term>）として計算します。
        </p>
        <ol>
          <li><b>スタックを選ぶ</b>：スライダーで「お互いが持っているチップの量」を決めます（単位は <Term id="bb">bb</Term>）。</li>
          <li><b>「ソルブ」を押す</b>：コンピュータが何百回も自分同士で対戦して、最適な戦略を探します（1 秒以内）。</li>
          <li><b>表を見る</b>：<Term id="grid">13×13 の表</Term>は手札の一覧です。<b>青いマス＝全部賭ける（またはコールする）手札</b>、灰色＝降りる手札です。マスにカーソルを当てると、その手の<Term id="ev">期待値</Term>が分かります。</li>
        </ol>
        <p>左の表は先に行動する <Term id="sb">SB</Term> の「全部賭ける手札」、右の表は <Term id="bb-pos">BB</Term> が相手の全部賭けを「受けて立つ手札」です。スタックを減らすと、どんどん青い範囲が広がるのが分かります。</p>
      </details>

      <section className="panel">
        <h2>Heads-up <Term id="pushfold">Push/Fold</Term> ナッシュ均衡ソルバー</h2>
        <p className="sub">
          SB はオールインかフォールド、BB はコールかフォールド。169×169 の手札クラス対戦を <Term id="cfr">CFR</Term>（Discounted CFR）で解き、
          <Term id="br">ベストレスポンス</Term>で <Term id="exploit">exploitability</Term> を厳密に計測します。
        </p>
        <div className="controls">
          <div className="field">
            <label htmlFor="stack"><Term id="effective">有効スタック</Term>: <b className="num">{stack} bb</b></label>
            <input id="stack" type="range" min={1} max={30} step={0.5} value={stack} onChange={(e) => setStack(Number(e.target.value))} />
            <div className="hint">お互いが持っているチップ量（ビッグブラインド何個分か）</div>
          </div>
          <div className="field">
            <label htmlFor="ante"><Term id="ante">アンティ</Term> (bb)</label>
            <input id="ante" type="number" min={0} max={1} step={0.05} value={ante} style={{ width: 90 }} onChange={(e) => setAnte(Math.max(0, Number(e.target.value)))} />
            <div className="hint">分からなければ 0 のままで OK</div>
          </div>
          <div className="field">
            <label htmlFor="its"><Term id="iteration">イテレーション</Term></label>
            <select id="its" value={iterations} onChange={(e) => setIterations(Number(e.target.value))}>
              {[50, 100, 250, 500, 1000, 2000].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <button className="btn" onClick={run} disabled={busy}>{busy ? '計算中…' : 'ソルブ'}</button>
        </div>
        <div className="progress" style={{ marginTop: 14, visibility: busy ? 'visible' : 'hidden' }}><div style={{ width: `${progress * 100}%` }} /></div>
        {error && <p className="error">{error}</p>}
      </section>

      {sol && (
        <>
          <section className="stats">
            <div className="stat"><div className="k">SB が全部賭ける割合</div><div className="v">{(comboShare(sol.push) * 100).toFixed(1)}<small>%</small></div><div className="hint">配られる手札のうち</div></div>
            <div className="stat"><div className="k">BB がコールする割合</div><div className="v">{(comboShare(sol.call) * 100).toFixed(1)}<small>%</small></div><div className="hint">相手が全部賭けたとき</div></div>
            <div className="stat"><div className="k">SB の <Term id="ev">期待値</Term></div><div className="v">{sol.gameValue.toFixed(3)}<small>bb</small></div><div className="hint">1 ハンドあたりの平均損得</div></div>
            <div className="stat"><div className="k"><Term id="exploit">精度（Exploitability）</Term></div><div className="v">{sol.exploitabilityMbb < 0.001 ? sol.exploitabilityMbb.toExponential(1) : sol.exploitabilityMbb.toFixed(3)}<small><Term id="mbb">mbb/hand</Term></small></div><div className="hint">0 に近いほど完璧な GTO</div></div>
            <div className="stat"><div className="k">計算時間</div><div className="v">{sol.ms.toFixed(0)}<small>ms · {sol.iterations} 回</small></div></div>
          </section>

          <div className="grid-2">
            <section className="panel">
              <h3>SB — 全部賭ける手札（Push <Term id="range">レンジ</Term>・{sol.params.stack}bb）</h3>
              <RangeGrid
                values={sol.push}
                actionLabel="Push"
                details={(c) => [
                  ['EV(Push)', bb(sol.evPush[c])],
                  ['EV(Fold)', bb(sol.evFold[c])],
                  ['差分', bb(sol.evPush[c] - sol.evFold[c])],
                ]}
              />
              <div className="range-text" style={{ marginTop: 12 }}>{sbText || '—'}</div>
            </section>
            <section className="panel">
              <h3>BB — 相手の全部賭けを受ける手札（Call <Term id="range">レンジ</Term>）</h3>
              <RangeGrid
                values={sol.call}
                actionLabel="Call"
                details={(c) => [
                  ['EV(Call)', bb(sol.evCall[c])],
                  ['EV(Fold)', bb(sol.evBbFold[c])],
                  ['差分', bb(sol.evCall[c] - sol.evBbFold[c])],
                ]}
              />
              <div className="range-text" style={{ marginTop: 12 }}>{bbText || '—'}</div>
            </section>
          </div>

          <section className="panel">
            <h3>計算の進み具合（縦: 精度 mbb/hand・対数軸 / 横: 計算回数）</h3>
            <ConvergenceChart data={sol.trace} yLabel="mbb/hand" fmt={fmtMbb} />
            <p className="sub" style={{ marginTop: 8, marginBottom: 0 }}>
              計算を繰り返すほど線が下がる＝答えが正確になっていく様子です。縦軸は「相手に最善の対策をされたときの損」で、0 なら<Term id="nash">ナッシュ均衡</Term>（完璧な GTO）。
            </p>
          </section>
        </>
      )}
    </div>
  );
}
