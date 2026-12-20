import { useEffect, useMemo, useState } from 'react';
import { HAND_CLASSES, formatClassRange } from '../engine/range';
import type { PushFoldSolution } from '../solver/pushfold';
import { solver } from '../workers/client';
import { ConvergenceChart } from './ConvergenceChart';
import { RangeGrid } from './RangeGrid';

const comboShare = (s: ArrayLike<number>) => HAND_CLASSES.reduce((a, h) => a + s[h.index] * h.combos, 0) / 1326;
const bb = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(3)} bb`;
const fmtMbb = (v: number) => (v >= 1 ? v.toFixed(v >= 10 ? 0 : 1) : v.toExponential(0));

export function SolverView() {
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
  // Solve once on load so the page is never empty.
  useEffect(() => { void run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sbText = useMemo(() => (sol ? formatClassRange(sol.push) : ''), [sol]);
  const bbText = useMemo(() => (sol ? formatClassRange(sol.call) : ''), [sol]);

  return (
    <div className="stack">
      <section className="panel">
        <h2>Heads-up Push/Fold ナッシュ均衡ソルバー</h2>
        <p className="sub">
          SBはオールインかフォールド、BBはコールかフォールド。169×169 の手札クラス対戦を Discounted CFR で解き、
          ベストレスポンスで搾取可能性（exploitability）を厳密に計測します。
        </p>
        <div className="controls">
          <div className="field">
            <label htmlFor="stack">有効スタック: <b className="num">{stack} bb</b></label>
            <input id="stack" type="range" min={1} max={30} step={0.5} value={stack} onChange={(e) => setStack(Number(e.target.value))} />
          </div>
          <div className="field">
            <label htmlFor="ante">アンティ (bb)</label>
            <input id="ante" type="number" min={0} max={1} step={0.05} value={ante} style={{ width: 90 }} onChange={(e) => setAnte(Math.max(0, Number(e.target.value)))} />
          </div>
          <div className="field">
            <label htmlFor="its">イテレーション</label>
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
            <div className="stat"><div className="k">SB Push 頻度</div><div className="v">{(comboShare(sol.push) * 100).toFixed(1)}<small>%</small></div></div>
            <div className="stat"><div className="k">BB Call 頻度</div><div className="v">{(comboShare(sol.call) * 100).toFixed(1)}<small>%</small></div></div>
            <div className="stat"><div className="k">SB 期待値 / hand</div><div className="v">{sol.gameValue.toFixed(3)}<small>bb</small></div></div>
            <div className="stat"><div className="k">Exploitability</div><div className="v">{sol.exploitabilityMbb < 0.001 ? sol.exploitabilityMbb.toExponential(1) : sol.exploitabilityMbb.toFixed(3)}<small>mbb/hand</small></div></div>
            <div className="stat"><div className="k">計算時間</div><div className="v">{sol.ms.toFixed(0)}<small>ms · {sol.iterations} it</small></div></div>
          </section>

          <div className="grid-2">
            <section className="panel">
              <h3>SB — Push レンジ（{sol.params.stack}bb）</h3>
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
              <h3>BB — Call レンジ（Push に対して）</h3>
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
            <h3>収束：平均戦略の Exploitability（縦: mbb/hand・対数軸 / 横: イテレーション）</h3>
            <ConvergenceChart data={sol.trace} yLabel="mbb/hand" fmt={fmtMbb} />
            <p className="sub" style={{ marginTop: 8, marginBottom: 0 }}>
              Exploitability = 両プレイヤーがベストレスポンスで得られる利得の平均。0 ならナッシュ均衡。
            </p>
          </section>
        </>
      )}
    </div>
  );
}
