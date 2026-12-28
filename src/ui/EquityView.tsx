import { useState } from 'react';
import { parseCards } from '../engine/cards';
import type { EquityResult } from '../engine/equity';
import { parseRange, rangeCombos } from '../engine/range';
import type { SerializablePlayer } from '../workers/protocol';
import { solver } from '../workers/client';
import { parseEquityHash } from './equityLink';
import { PlayingCard } from './PlayingCard';
import { Term } from './Term';

const PRESETS = [
  { label: 'AA 対 KK（最強ペア対決）', players: ['AsAh', 'KsKh'], board: '' },
  { label: 'ペア 対 2枚の強いカード', players: ['7d7c', 'AsKs'], board: '' },
  { label: 'フロップでフラッシュを狙う', players: ['AhKh', 'QsQc'], board: 'Th7h2c' },
  { label: 'AK 対 強いレンジ', players: ['AhKh', 'QQ+, AKs, AKo'], board: '' },
  { label: '3人でオールイン', players: ['AsAh', 'KdKc', 'Ts9s'], board: '' },
];

const HAND_RE = /^([2-9TJQKA][cdhs]){2}$/i;

function parsePlayer(text: string): { player: SerializablePlayer; desc: string } {
  const t = text.trim();
  if (HAND_RE.test(t.replace(/\s/g, ''))) {
    const cards = parseCards(t);
    return { player: { kind: 'hand', cards: [cards[0], cards[1]] }, desc: 'ハンド' };
  }
  const r = /^(random|any|100%)$/i.test(t) ? parseRange('22+, A2s+, K2s+, Q2s+, J2s+, T2s+, 92s+, 82s+, 72s+, 62s+, 52s+, 42s+, 32s, A2o+, K2o+, Q2o+, J2o+, T2o+, 92o+, 82o+, 72o+, 62o+, 52o+, 42o+, 32o') : parseRange(t);
  const n = rangeCombos(r);
  if (n === 0) throw new Error(`"${t}" は空のレンジです`);
  return { player: { kind: 'range', range: Array.from(r) }, desc: `${n.toFixed(0)} combos` };
}

export function EquityView() {
  // 解説ページのリンクから来たときは、その場面を入力した状態で始める
  const [linked] = useState(() => parseEquityHash(location.hash));
  const [inputs, setInputs] = useState(linked?.players ?? ['AhKh', 'QQ+, AKs, AKo']);
  const [board, setBoard] = useState(linked?.board ?? '');
  const [result, setResult] = useState<EquityResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ms, setMs] = useState(0);

  const parsed = inputs.map((t) => { try { return parsePlayer(t); } catch (e) { return { error: (e as Error).message }; } });
  let boardCards: number[] = [];
  let boardError = '';
  try { boardCards = board.trim() ? parseCards(board) : []; if (boardCards.length > 5) boardError = 'ボードは最大5枚'; } catch (e) { boardError = (e as Error).message; }

  const calc = async () => {
    setError(''); setBusy(true);
    const t0 = performance.now();
    try {
      const players = parsed.map((p) => { if ('error' in p) throw new Error(p.error); return p.player; });
      if (boardError) throw new Error(boardError);
      setResult(await solver.equity(players, boardCards, 300_000));
      setMs(performance.now() - t0);
    } catch (e) {
      setError((e as Error).message); setResult(null);
    } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <details className="guide" open>
        <summary>使い方：オールインしたら何%勝てる？</summary>
        <ol>
          <li>各プレイヤーの手札を入力します。<b>カードは「ランク＋マーク」</b>で書きます（<Term id="card-notation">h=♥ d=♦ c=♣ s=♠、T=10</Term>）。例：<code>AhKh</code> = A♥K♥</li>
          <li>相手の手札が分からないときは、<Term id="range">レンジ</Term>（ありそうな手札の範囲）で入力できます。例：<code>QQ+, AK</code> =「QQ・KK・AA・AK のどれか」。<Term id="range-notation">書き方の詳細</Term></li>
          <li>場のカード（<Term id="board">ボード</Term>）があれば入力し、「計算」を押すと、それぞれの<Term id="equity">勝率（エクイティ）</Term>が出ます。</li>
        </ol>
        <p>下の例をクリックすると、入力が自動で入ります。</p>
        <div className="presets" style={{ marginTop: 8 }}>
          {PRESETS.map((p) => (
            <button key={p.label} className="chip" onClick={() => { setInputs(p.players); setBoard(p.board); setResult(null); setError(''); }}>{p.label}</button>
          ))}
        </div>
      </details>
      <section className="panel">
        <h2><Term id="equity">エクイティ</Term>計算機</h2>
        <p className="sub">
          全員が手札指定で組み合わせが少なければ全通りを調べて厳密に計算、それ以外は<Term id="card-removal">カード除去</Term>を考慮した<Term id="montecarlo">モンテカルロ法</Term>（標準誤差つき）で計算します。
        </p>
        {inputs.map((t, i) => {
          const p = parsed[i];
          const eq = result?.equity[i];
          return (
            <div className="player-row" key={i}>
              <b>Player {i + 1}</b>
              <div>
                <input type="text" value={t} style={{ width: '100%' }} aria-label={`Player ${i + 1} hand or range`}
                  onChange={(e) => { const next = [...inputs]; next[i] = e.target.value; setInputs(next); setResult(null); }} />
                <div style={{ fontSize: 11, color: 'error' in p ? 'var(--critical)' : 'var(--text-muted)', marginTop: 2 }}>{'error' in p ? p.error : p.desc}</div>
              </div>
              <div>
                {result && eq !== undefined ? (
                  <>
                    <div className="eq-num">{(eq * 100).toFixed(2)}%</div>
                    <div className="bar-track" title={`Win ${(result.win[i] * 100).toFixed(2)}% / Tie ${(result.tie[i] * 100).toFixed(2)}%`}>
                      <div className="bar-win" style={{ width: `${result.win[i] * 100}%` }} />
                      {result.tie[i] > 0.0005 && <div className="bar-tie" style={{ width: `${result.tie[i] * 100}%` }} />}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }} className="num">Win {(result.win[i] * 100).toFixed(2)}% · Tie {(result.tie[i] * 100).toFixed(2)}%</div>
                  </>
                ) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
              </div>
              <button className="x" aria-label="remove player" disabled={inputs.length <= 2} onClick={() => { setInputs(inputs.filter((_, k) => k !== i)); setResult(null); }}>×</button>
            </div>
          );
        })}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn secondary" disabled={inputs.length >= 6} onClick={() => { setInputs([...inputs, 'random']); setResult(null); }}>+ プレイヤー追加</button>
        </div>
        <div className="controls" style={{ marginTop: 16 }}>
          <div className="field">
            <label htmlFor="board">ボード（0〜5枚）</label>
            <input id="board" type="text" placeholder="例: Ks7h2c" value={board} onChange={(e) => { setBoard(e.target.value); setResult(null); }} />
          </div>
          <div className="cards" style={{ justifyContent: 'start', minHeight: 56 }}>{boardCards.map((c) => <PlayingCard key={c} card={c} small />)}</div>
          <button className="btn" onClick={calc} disabled={busy}>{busy ? '計算中…' : '計算'}</button>
        </div>
        {(error || boardError) && <p className="error">{error || boardError}</p>}
        {result && (
          <div className="legend">
            <span><i className="swatch" style={{ background: 'var(--series-1)' }} />Win</span>
            <span><i className="swatch" style={{ background: 'var(--series-2)' }} />Tie</span>
            <span className="num">
              {result.exact ? `全列挙 ${result.samples.toLocaleString()} ボード（厳密）` : `モンテカルロ ${result.samples.toLocaleString()} 試行 · 標準誤差 ±${(result.stdError * 100).toFixed(2)}%`} · {ms.toFixed(0)} ms
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
