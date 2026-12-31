import { useMemo, useState } from 'react';
import { formatCards, parseCards } from '../../engine/cards';
import { HAND_CLASSES, parseRange } from '../../engine/range';
import type { SpotView } from '../../solver/postflop';
import { postflopSolver } from '../../workers/client';
import type { PostflopResult } from '../../workers/protocol';
import { PlayingCard } from '../PlayingCard';
import { Term } from '../Term';
import { PRESETS, SIZE_CHOICES, actionColors, actionLabel, bb, classCells, configFor, deal, targetFor } from './model';
import { CardText, ComboTable, StrategyGrid } from './StrategyGrid';

interface Step { label: string; path: number[] }
interface Solved { result: PostflopResult; names: [string, string] }

function readBoard(text: string): number[] {
  let cards: number[];
  try { cards = parseCards(text); } catch { throw new Error('場のカードを読み取れません。「Ks 8d 3c 7h」のように、重ならないカードを書いてください'); }
  if (cards.length !== 4 && cards.length !== 5) throw new Error('場のカードは、ターンなら 4 枚、リバーなら 5 枚にしてください');
  return cards;
}
function readRange(text: string, name: string) {
  try { return parseRange(text); } catch { throw new Error(`${name} のレンジを読み取れません。「TT+, AQs+, KQo」のように書いてください`); }
}

/** 2 人のターン・リバーを解いて、ベットの流れに沿って GTO の打ち方を見る画面。 */
export function PostflopView() {
  const [preset, setPreset] = useState(PRESETS[0]);
  const [board, setBoard] = useState('Ks 8d 3c 7h Qs');
  const [oop, setOop] = useState(preset.oop);
  const [ip, setIp] = useState(preset.ip);
  const [pot, setPot] = useState(preset.pot);
  const [stack, setStack] = useState(preset.stack);
  const [size, setSize] = useState<string>('two');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState('');
  const [solved, setSolved] = useState<Solved | null>(null);
  const [view, setView] = useState<SpotView | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [selected, setSelected] = useState<number>();

  const choose = (id: string) => {
    const p = PRESETS.find((x) => x.id === id)!;
    setPreset(p); setOop(p.oop); setIp(p.ip); setPot(p.pot); setStack(p.stack);
  };

  const run = async () => {
    setError(''); setBusy(true); setProgress(null); setSolved(null); setView(null); setSteps([]); setSelected(undefined);
    try {
      const cards = readBoard(board);
      const config = configFor(cards, readRange(oop, preset.oopName), readRange(ip, preset.ipName), pot, stack, SIZE_CHOICES.find((s) => s.id === size)!.sizes);
      const { iterations, target } = targetFor(cards.length);
      const result = await postflopSolver.postflop(config, iterations, target, (it, share) => setProgress([it, share]));
      const root = await postflopSolver.postflopView([]);
      setSolved({ result, names: [preset.oopName, preset.ipName] });
      setView(root);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const go = async (next: Step[]) => {
    setError('');
    try {
      const v = await postflopSolver.postflopView(next.at(-1)?.path ?? []);
      setView(v); setSteps(next); setSelected(undefined);
    } catch (e) { setError((e as Error).message); }
  };
  const path = steps.at(-1)?.path ?? [];
  const cells = useMemo(() => (view?.type === 'action' ? classCells(view) : []), [view]);
  const cell = selected === undefined ? null : cells[selected];

  return (
    <div className="stack">
      <details className="guide" open>
        <summary>はじめての方へ：この画面で分かること</summary>
        <p>
          <Term id="headsup">1 対 1</Term> のターンかリバーで、<b>どの手札をどのくらいの割合でベットし、コールし、降りればいいか</b>を計算します。
          答えは、相手にどう対策されてもほとんど損しない打ち方（<Term id="gto">GTO</Term>）です。CPU 対戦の採点とは違い、特定の相手のクセには合わせていません。
        </p>
        <ol>
          <li><b>場面を選んで「計算する」を押す</b>：リバーは 1 秒ほど、ターンはベットの大きさが 1 種類なら、パソコンで 10 秒前後（スマホではもっと）かかります。</li>
          <li><b>表を見る</b>：色の幅が、その手を選ぶ割合です。マスを押すと、<Term id="ev">EV</Term> とスートごとの違いが出ます。</li>
          <li><b>「次に進む」で選択肢を押す</b>：そのあと相手がどう打つべきかを見られます。</li>
        </ol>
      </details>

      <section className="panel">
        <h2>ターン・リバーの <Term id="solver">ソルバー</Term></h2>
        <p className="sub">場面の例のレンジは、よくある形を手で書いたものです。レンジが変わると答えも変わるので、自由に書き換えてください。</p>
        <div className="controls">
          <div className="field">
            <label htmlFor="pf-preset">場面の例</label>
            <select id="pf-preset" value={preset.id} onChange={(e) => choose(e.target.value)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
          </div>
          <div className="field">
            <label htmlFor="pf-board">場のカード（4 枚か 5 枚）</label>
            <input id="pf-board" type="text" value={board} onChange={(e) => setBoard(e.target.value)} />
          </div>
          <button className="btn secondary" type="button" onClick={() => { setBoard(formatCards(deal(preset, 4, Math.random).board)); setSize('one'); }}>ターンを配る</button>
          <button className="btn secondary" type="button" onClick={() => setBoard(formatCards(deal(preset, 5, Math.random).board))}>リバーまで配る</button>
        </div>
        <div className="controls" style={{ marginTop: 14 }}>
          <div className="field"><label htmlFor="pf-pot">ポット（bb）</label><input id="pf-pot" type="number" min={1} max={400} step={0.5} value={pot} style={{ width: 90 }} onChange={(e) => setPot(Number(e.target.value))} /></div>
          <div className="field"><label htmlFor="pf-stack">残りのチップ（bb）</label><input id="pf-stack" type="number" min={0} max={400} step={0.5} value={stack} style={{ width: 90 }} onChange={(e) => setStack(Number(e.target.value))} /></div>
          <div className="field"><label htmlFor="pf-size">ベットの大きさ</label>
            <select id="pf-size" value={size} onChange={(e) => setSize(e.target.value)}>{SIZE_CHOICES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          </div>
          <button className="btn" onClick={() => void run()} disabled={busy}>{busy ? '計算中…' : '計算する'}</button>
        </div>
        {size !== 'one' && board.replace(/[\s,]/g, '').length === 8 && <p className="hint">ターンで 2 種類以上にすると、計算が何倍も長くなります。急ぐときは 1 種類にしてください。</p>}
        <details className="pf-ranges">
          <summary>2 人の <Term id="range">レンジ</Term> を書き換える</summary>
          <div className="field"><label htmlFor="pf-oop">{preset.oopName}（先に行動する人）</label><textarea id="pf-oop" rows={3} value={oop} onChange={(e) => setOop(e.target.value)} /></div>
          <div className="field"><label htmlFor="pf-ip">{preset.ipName}（後の人）</label><textarea id="pf-ip" rows={3} value={ip} onChange={(e) => setIp(e.target.value)} /></div>
        </details>
        {busy && <p className="hint" role="status">{progress ? `${progress[0]} 回計算しました。今の誤差: ポットの ${(progress[1] * 100).toFixed(1)}%` : '準備しています…'}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </section>

      {solved && view && (
        <section className="panel">
          <div className="pf-steps">
            <button className="bar-btn" aria-current={steps.length === 0} onClick={() => void go([])}>最初</button>
            {steps.map((s, i) => <button key={i} className="bar-btn" aria-current={i === steps.length - 1} onClick={() => void go(steps.slice(0, i + 1))}>{s.label}</button>)}
          </div>
          <div className="row pf-spot">
            <div className="row" style={{ gap: 6 }}>{view.board.map((c) => <PlayingCard key={c} card={c} small />)}</div>
            <div className="hint">ポット {bb(view.pot)} ・ 残り {solved.names[0]} {bb(view.stacks[0])} / {solved.names[1]} {bb(view.stacks[1])}</div>
          </div>

          {view.type === 'action' && (
            <>
              <h3 className="pf-turn">{solved.names[view.player]} の番{view.toCall > 0 && `（コールに ${bb(view.toCall)}）`}。次に進む:</h3>
              <div className="row" style={{ gap: 8 }}>
                {view.actions.map((a, i) => (
                  <button key={i} className="btn act pf-act" style={{ borderColor: actionColors(view.actions)[i] }}
                    onClick={() => void go([...steps, { label: `${solved.names[view.player]} ${actionLabel(a)}`, path: [...path, i] }])}>
                    <span>{actionLabel(a)}</span><span className="ev">全体の {(view.share[i] * 100).toFixed(1)}%</span>
                  </button>
                ))}
              </div>
              <div className="pf-result">
                <div><StrategyGrid cells={cells} actions={view.actions} selected={selected} onSelect={setSelected} /></div>
                {cell ? <ComboTable cell={cell} label={HAND_CLASSES[selected!].label} actions={view.actions} /> : <p className="sub">表のマスを押すと、スートごとの割合と EV（bb）が出ます。</p>}
              </div>
            </>
          )}
          {view.type === 'chance' && (
            <>
              <h3 className="pf-turn">リバーのカードを選ぶ:</h3>
              <div className="pf-deck">
                {[...view.cards].reverse().map((c) => <button key={c} className="bar-btn" onClick={() => void go([...steps, { label: `リバー ${formatCards([c])}`, path: [...path, c] }])}><CardText card={c} /></button>)}
              </div>
            </>
          )}
          {view.type === 'end' && <p>{view.winner === null ? 'ここでショーダウンです。手札を見せ合って、強い方がポットを取ります。' : `${solved.names[view.winner]} がポットを取って終わりです。`}</p>}
          <p className="hint" style={{ marginTop: 14 }}>
            <Term id="exploit">精度</Term>: 相手に最善の対策をされても、平均でポットの {(Math.max(0, solved.result.exploitability) * 100).toFixed(2)}% しか損しません（{solved.result.iterations} 回、{(solved.result.ms / 1000).toFixed(1)} 秒）。
            入力したレンジとベットの大きさだけを使った場合の答えです。
          </p>
        </section>
      )}
    </div>
  );
}
