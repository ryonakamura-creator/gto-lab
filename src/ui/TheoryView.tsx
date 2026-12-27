import { useState } from 'react';
import type { CfrVariant } from '../solver/cfr';
import type { KuhnResult } from '../workers/protocol';
import { solver } from '../workers/client';
import { ConvergenceChart } from './ConvergenceChart';
import { Term } from './Term';

/** Kuhn ポーカーの解析的な均衡（Kuhn 1950）。α ∈ [0, 1/3] でパラメータ化される。 */
const ANALYTIC: Record<string, (alpha: number) => number> = {
  'J:': (a) => a, 'Q:': () => 0, 'K:': (a) => 3 * a,
  'J:pb': () => 0, 'Q:pb': (a) => a + 1 / 3, 'K:pb': () => 1,
  'J:p': () => 1 / 3, 'Q:p': () => 0, 'K:p': () => 1,
  'J:b': () => 0, 'Q:b': () => 1 / 3, 'K:b': () => 1,
};
const describe = (k: string) => {
  const [card, h] = k.split(':');
  const who = h.length % 2 === 0 ? 'P1' : 'P2';
  const what = h === '' ? 'ベット' : h === 'p' ? 'ベット（チェック後）' : 'コール';
  return `${who} ${card} — ${what}`;
};

export function TheoryView() {
  const [variant, setVariant] = useState<CfrVariant>('dcfr');
  const [res, setRes] = useState<KuhnResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async () => {
    setBusy(true); setFailed(false);
    try { setRes(await solver.kuhn(3000, variant)); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const alpha = res ? res.strategy.find(([k]) => k === 'J:')![1] : 0;

  return (
    <div className="grid-2" style={{ alignItems: 'start' }}>
      <article className="prose">
        <details className="guide" open>
          <summary>3 行でいうと</summary>
          <ul>
            <li><Term id="gto">GTO</Term> は「相手がどんなに上手くても、長い目で見て負けない」戦略です。</li>
            <li>コンピュータに自分同士で何百回も対戦させ、「あのときこうしていれば…」という後悔を減らしていくと、その戦略に近づきます（<Term id="cfr">CFR</Term>）。</li>
            <li>右側では、答えが数式で分かっている小さなポーカー（<Term id="kuhn">Kuhn ポーカー</Term>）を実際に解いて、計算結果が正解と一致することを確かめられます。</li>
          </ul>
        </details>
        <h2>GTO とナッシュ均衡</h2>
        <p>
          2人ゼロサムゲームでは、<strong>ナッシュ均衡戦略</strong>はどんな相手に対しても均衡値以上を保証します。
          ポーカーでいう「GTO」はこの戦略のこと。指標として使うのが <strong>exploitability</strong>（相手が最善応答したときに失う期待値）で、0 なら完全な均衡です。
        </p>
        <h2>CFR（Counterfactual Regret Minimization）</h2>
        <p>各情報集合 <code>I</code> の各アクション <code>a</code> について「その時にそれを選んでいれば得られた価値との差（後悔）」を、相手と偶然手番の到達確率で重み付けして累積します。</p>
        <div className="math">R<sup>T</sup>(I,a) = Σ<sub>t</sub> π<sub>−i</sub><sup>σ<sup>t</sup></sup>(I) · ( v<sup>σ<sup>t</sup></sup>(I,a) − v<sup>σ<sup>t</sup></sup>(I) )</div>
        <p>次の戦略は正の後悔に比例して選ぶ（Regret Matching）。<strong>平均戦略</strong>はナッシュ均衡に収束します。</p>
        <div className="math">σ<sup>T+1</sup>(I,a) = R<sup>T,+</sup>(I,a) / Σ<sub>b</sub> R<sup>T,+</sup>(I,b)</div>
        <p>
          本アプリでは <strong>CFR+</strong>（負の後悔を 0 に切り捨て＋線形平均）と、
          <strong>Discounted CFR</strong>（α=1.5, β=0, γ=2 で過去の後悔を割り引く：Brown &amp; Sandholm 2019）を実装しています。
        </p>
        <h2>Push/Fold の解き方</h2>
        <p>
          ゲーム木は「SB: push/fold → BB: call/fold」だけですが、偶然手番は 169×169 のクラス対戦。
          木を辿らずに <strong>行列形式で CFR を回す</strong>ことで、1イテレーション＝169×169 の密な演算 2 回になり、ブラウザで数百ミリ秒で解けます。
          クラス対戦の確率は<strong>カード除去</strong>（例：AA 対 AA は 6 通りしかない）を正確に数えた重みを使います。
        </p>
        <h2>検証</h2>
        <p>
          ソルバーの正しさは、解析解が知られている <strong>Kuhn ポーカー</strong>（J/Q/K の 3 枚）で検証しています。
          均衡のゲーム値は先手にとって厳密に <code>−1/18</code>。右のボタンでブラウザ内で実際に解けます。
          ユニットテストでは役判定の全 2,598,960 通りの頻度、厳密エクイティ（AsAh vs KsKh = 82.64%）なども確認しています。
        </p>
      </article>

      <section className="panel">
        <h2>ライブ検証: Kuhn ポーカー</h2>
        <p className="sub">汎用ゲーム木 CFR ソルバーで 3,000 イテレーション。解析解（α でパラメータ化された均衡族）と比較します。</p>
        <div className="row">
          <select value={variant} onChange={(e) => setVariant(e.target.value as CfrVariant)} aria-label="CFR variant">
            <option value="dcfr">Discounted CFR</option>
            <option value="cfr+">CFR+</option>
          </select>
          <button className="btn" onClick={run} disabled={busy}>{busy ? '計算中…' : '解く'}</button>
          {failed && <span className="error" role="alert">計算できませんでした。もう一度押してください。</span>}
        </div>
        {res && (
          <div className="stack" style={{ marginTop: 16 }}>
            <div className="stats">
              <div className="stat"><div className="k">ゲーム値</div><div className="v">{res.value.toFixed(4)}</div></div>
              <div className="stat"><div className="k">解析解 −1/18</div><div className="v">{(-1 / 18).toFixed(4)}</div></div>
              <div className="stat"><div className="k">時間</div><div className="v">{res.ms.toFixed(0)}<small>ms</small></div></div>
            </div>
            <div>
              <h3>Exploitability（縦: milli-chips/hand・対数軸 / 横: イテレーション）</h3>
              <ConvergenceChart data={res.trace} yLabel="mchips" fmt={(v) => (v >= 1 ? v.toFixed(0) : v.toPrecision(1))} />
            </div>
            <table className="data">
              <thead><tr><th>情報集合</th><th style={{ textAlign: 'right' }}>ソルバー</th><th style={{ textAlign: 'right' }}>解析解 (α={alpha.toFixed(3)})</th></tr></thead>
              <tbody>
                {res.strategy.map(([k, p]) => (
                  <tr key={k}><td>{describe(k)}</td><td className="n">{(p * 100).toFixed(1)}%</td><td className="n">{(ANALYTIC[k](alpha) * 100).toFixed(1)}%</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
