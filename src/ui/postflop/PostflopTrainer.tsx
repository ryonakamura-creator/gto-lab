import { useEffect, useRef, useState } from 'react';
import { COMBO_CARDS } from '../../engine/cards';
import { COMBO_CLASS, HAND_CLASSES, parseRange } from '../../engine/range';
import type { HandView, Player, SpotView } from '../../solver/postflop';
import { postflopTrainer } from '../../workers/client';
import { PlayingCard } from '../PlayingCard';
import { Term } from '../Term';
import { PRESETS, actionLabel, bb, classCells, configFor, deal, gradeChoice, pickWeighted, targetFor, type Deal, type Grade, type Preset } from './model';
import { ComboTable, StrategyGrid } from './StrategyGrid';

type ActionSpot = SpotView & { type: 'action' };
interface Hand { preset: Preset; hero: Player; deal: Deal }
interface Answer { spot: ActionSpot; hand: HandView; choice: number; grade: Grade }
interface Stats { n: number; good: number; loss: number }

const KEY = 'gto-lab:postflop-stats';
const EMPTY: Stats = { n: 0, good: 0, loss: 0 };
const loadStats = (): Stats => { try { return { ...EMPTY, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Stats>) }; } catch { return EMPTY; } };
const VERDICT = { good: '✓ GTO 通り', ok: '△ 小さなミス', bad: '✗ ミス' } as const;

/** GTO で打つ相手と、ターンかリバーから最後まで打つ練習。1 手ごとに GTO との EV の差で採点する。 */
export function PostflopTrainer() {
  const [from, setFrom] = useState<4 | 5>(5);
  const [hand, setHand] = useState<Hand | null>(null);
  const [path, setPath] = useState<number[]>([]);
  const [spot, setSpot] = useState<SpotView | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [stats, setStats] = useState(loadStats);
  const [selected, setSelected] = useState<number>();
  /** 画面を離れた後や、次のハンドを始めた後に届いた答えを捨てるための番号 */
  const turn = useRef(0);
  useEffect(() => () => { turn.current++; }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(stats)); } catch { /* 保存できなくても練習はできる */ } }, [stats]);

  const names = (h: Hand): [string, string] => [h.preset.oopName, h.preset.ipName];

  /** 自分の番か、ハンドの終わりまで進める。相手は GTO の割合どおりに選ぶ。 */
  const advance = async (h: Hand, start: number[], lines: string[], id: number) => {
    let at = start;
    const out = [...lines];
    for (;;) {
      const v = await postflopTrainer.postflopView(at);
      if (turn.current !== id) return;
      if (v.type === 'end' || (v.type === 'action' && v.player === h.hero)) { setPath(at); setSpot(v); setLog(out); return; }
      if (v.type === 'chance') {
        const used = h.deal.combos.flatMap((c) => [...COMBO_CARDS[c]]);
        const cards = v.cards.filter((c) => !used.includes(c));
        at = [...at, cards[Math.floor(Math.random() * cards.length)]];
        out.push('リバーが配られた');
        continue;
      }
      const theirs = v.hands.find((x) => x.combo === h.deal.combos[v.player]);
      const a = theirs ? pickWeighted(theirs.freq, Math.random) : 0;
      out.push(`${names(h)[v.player]} が${actionLabel(v.actions[a])}`);
      at = [...at, a];
    }
  };

  const start = async () => {
    const id = ++turn.current;
    const preset = PRESETS[Math.floor(Math.random() * PRESETS.length)];
    const h: Hand = { preset, hero: Math.random() < 0.5 ? 0 : 1, deal: deal(preset, from, Math.random) };
    setHand(h); setSpot(null); setAnswer(null); setLog([]); setPath([]); setError(''); setSelected(undefined); setBusy(true); setProgress('答えを計算しています…');
    try {
      const config = configFor(h.deal.board, parseRange(preset.oop), parseRange(preset.ip), preset.pot, preset.stack, from === 5 ? [0.33, 0.75] : [0.66]);
      const { iterations, target } = targetFor(from);
      await postflopTrainer.postflop(config, iterations, target, (it, share) => { if (turn.current === id) setProgress(`答えを計算しています…（${it} 回、誤差 ${(share * 100).toFixed(1)}%）`); });
      if (turn.current === id) await advance(h, [], [], id);
    } catch (e) { if (turn.current === id) setError((e as Error).message); } finally { if (turn.current === id) setBusy(false); }
  };

  const choose = (choice: number) => {
    if (answer || busy || !hand || spot?.type !== 'action') return;
    const mine = spot.hands.find((x) => x.combo === hand.deal.combos[hand.hero]);
    if (!mine) { setError('この場面は採点できませんでした。次のハンドに進んでください。'); return; }
    const grade = gradeChoice(mine, choice, spot.pot);
    setAnswer({ spot, hand: mine, choice, grade });
    setSelected(COMBO_CLASS[mine.combo]);
    setStats((s) => ({ n: s.n + 1, good: s.good + (grade.kind === 'good' ? 1 : 0), loss: s.loss + grade.loss }));
  };

  const next = async () => {
    if (!answer || !hand) return;
    const id = turn.current, { choice } = answer;
    const line = `あなたが${actionLabel(answer.spot.actions[choice])}`;
    setAnswer(null); setBusy(true); setProgress('');
    try { await advance(hand, [...path, choice], [...log, line], id); } catch (e) { setError((e as Error).message); } finally { if (turn.current === id) setBusy(false); }
  };

  const cells = answer ? classCells(answer.spot) : [];
  const cell = selected === undefined ? null : cells[selected];
  const seats = hand && names(hand);

  return (
    <div className="stack">
      <details className="guide" open={stats.n < 3}>
        <summary>遊び方</summary>
        <p>
          <Term id="gto">GTO</Term> で打つ相手と 1 対 1 で、ターンかリバーから最後まで打ちます。1 手ごとに、GTO の答えと比べて<Term id="evloss">どれだけ損したか</Term>が出ます。
          GTO では「ときどきベット、ときどきチェック」のような手札も多く、その場合はどちらを選んでも正解です。
        </p>
        <p>それまでのストリートは、2 人ともチェックしたという設定です。2 人のレンジは、よくある形を手で書いた例です。</p>
      </details>

      <div className="row">
        <div className="seg" role="group" aria-label="どこから始めるか">
          <button aria-pressed={from === 5} disabled={busy} onClick={() => setFrom(5)}>リバーから（すぐ始まる）</button>
          <button aria-pressed={from === 4} disabled={busy} onClick={() => setFrom(4)}>ターンから（準備に 10 秒以上）</button>
        </div>
        <button className="btn" onClick={() => void start()} disabled={busy}>{hand ? '新しいハンド' : '始める'}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {busy && progress && <p className="hint" role="status">{progress}</p>}

      {hand && seats && spot && (
        <section className="panel">
          <p className="sub">{hand.preset.label} ・ あなたは <b>{seats[hand.hero]}</b>（{hand.hero === 0 ? '先に行動' : '後で行動'}）</p>
          <div className="pf-cards">
            <div><div className="hint">あなたの手札</div><div className="row">{COMBO_CARDS[hand.deal.combos[hand.hero]].map((c) => <PlayingCard key={c} card={c} small />)}</div></div>
            <div><div className="hint">場のカード</div><div className="row">{spot.board.map((c) => <PlayingCard key={c} card={c} small />)}</div></div>
          </div>
          <p className="hint">ポット {bb(spot.pot)} ・ あなたの残り {bb(spot.stacks[hand.hero])}{spot.type === 'action' && spot.toCall > 0 && ` ・ コールに ${bb(spot.toCall)}`}</p>
          {log.length > 0 && <p className="pf-log">{log.join(' → ')}</p>}

          {spot.type === 'action' && (
            <div className="row" style={{ gap: 8 }}>
              {spot.actions.map((a, i) => (
                <button key={i} className={`btn pf-choice${!answer ? '' : i === answer.grade.bestId ? ' good-btn' : i === answer.choice ? (answer.grade.kind === 'good' ? ' good-btn' : ' bad-btn') : ' secondary'}`} disabled={!!answer || busy} onClick={() => choose(i)}>
                  {actionLabel(a)}{answer && <span className="ev-chip">{Math.round(answer.hand.freq[i] * 100)}%・{answer.hand.ev[i].toFixed(2)}</span>}
                </button>
              ))}
            </div>
          )}
          {answer && (
            <div className={`feedback ${answer.grade.kind}`} style={{ marginTop: 14 }} role="status">
              <div className="title">{VERDICT[answer.grade.kind]}</div>
              <div>{answer.grade.loss < 0.005 ? '一番いい手と EV が同じです。' : `一番いい「${actionLabel(answer.spot.actions[answer.grade.bestId])}」より ${answer.grade.loss.toFixed(2)}bb（ポットの ${(answer.grade.share * 100).toFixed(1)}%）少ない手です。`}{answer.grade.kind === 'good' && answer.grade.loss >= 0.005 && 'この差は計算の誤差の範囲とみなします。'}</div>
              <div className="hint">ボタンの数字は、GTO がその手を選ぶ割合と EV（bb）です。</div>
              <button className="btn" style={{ marginTop: 10 }} onClick={() => void next()}>続ける</button>
            </div>
          )}
          {spot.type === 'end' && (
            <div className="feedback" role="status">
              <div className="title">{spot.winner === null ? 'ショーダウン' : spot.winner === hand.hero ? 'あなたがポットを取りました' : '相手がポットを取りました'}</div>
              <div className="row"><span>相手の手札</span><div className="row" style={{ gap: 6 }}>{COMBO_CARDS[hand.deal.combos[1 - hand.hero]].map((c) => <PlayingCard key={c} card={c} small />)}</div></div>
              <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void start()}>次のハンド</button>
            </div>
          )}
        </section>
      )}

      {answer && (
        <section className="panel">
          <h3>この場面の、あなたのレンジ全体の GTO（白枠があなたの手札）</h3>
          <div className="pf-result">
            <div><StrategyGrid cells={cells} actions={answer.spot.actions} selected={selected} highlight={COMBO_CLASS[answer.hand.combo]} onSelect={setSelected} /></div>
            {cell && <ComboTable cell={cell} label={HAND_CLASSES[selected!].label} actions={answer.spot.actions} mark={answer.hand.combo} />}
          </div>
        </section>
      )}

      <section className="stats">
        <div className="stat"><div className="k">答えた数</div><div className="v">{stats.n}</div></div>
        <div className="stat"><div className="k">GTO 通り</div><div className="v">{stats.n ? Math.round((stats.good / stats.n) * 100) : '—'}<small>%</small></div></div>
        <div className="stat"><div className="k">1 回の平均損失</div><div className="v">{stats.n ? (stats.loss / stats.n).toFixed(2) : '—'}<small>bb</small></div></div>
      </section>
      <button className="btn secondary" style={{ alignSelf: 'start' }} onClick={() => setStats(EMPTY)}>成績をリセット</button>
    </div>
  );
}
