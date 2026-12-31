import { useEffect, useState } from 'react';
import { COMBO_CARDS } from '../../engine/cards';
import { COMBO_CLASS, HAND_CLASSES } from '../../engine/range';
import type { LineView } from '../../solver/postflop';
import { postflopSolver } from '../../workers/client';
import type { PostflopResult } from '../../workers/protocol';
import { PlayingCard } from '../PlayingCard';
import { Term } from '../Term';
import { StrategyGrid, ComboTable } from './StrategyGrid';
import type { HandSpot } from './handSpot';
import { actionLabel, bb, classCells, gradeChoice, targetFor } from './model';

const VERDICT = { good: '✓ GTO 通り', ok: '△ 小さなミス', bad: '✗ ミス' };

/** CPU 対戦の 1 場面を GTO で解き、自分の選んだ手と比べる画面。場面は対戦から受け取るので、入力はいらない。 */
export function HandGtoView({ spot }: { spot: HandSpot }) {
  const [solved, setSolved] = useState<{ result: PostflopResult; line: LineView } | null>(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState(COMBO_CLASS[spot.combo]);
  const river = spot.config.board.length === 5;

  useEffect(() => {
    let alive = true;
    setSolved(null); setError(''); setProgress('');
    const { iterations, target } = targetFor(spot.config.board.length);
    // 開いてすぐ離れたときは、重い計算を始めない
    const t = setTimeout(() => {
      void (async () => {
        try {
          const result = await postflopSolver.postflop(spot.config, iterations, target, (it, share) => { if (alive) setProgress(`（${it} 回、誤差 ${(share * 100).toFixed(1)}%）`); });
          if (!alive) return;
          const line = await postflopSolver.postflopLine(spot.line, spot.hero, spot.combo);
          if (alive) setSolved({ result, line });
        } catch (e) { if (alive) setError((e as Error).message); }
      })();
    }, 0);
    return () => { alive = false; clearTimeout(t); };
  }, [spot, retry]);

  const v = solved?.line.view;
  const mine = v?.hands.find((h) => h.combo === spot.combo);
  const choice = solved?.line.choice ?? 0;
  const grade = v && mine && gradeChoice(mine, choice, v.pot);
  const cells = v ? classCells(v) : [];
  const cell = cells[selected];

  return (
    <div className="stack">
      <div className="row">
        <a className="btn secondary" href="#play">← 対戦に戻る</a>
        <a className="btn secondary" href="#solver">自分で場面を決める</a>
      </div>
      <section className="panel">
        <h2>あなたのハンドを <Term id="gto">GTO</Term> で見る</h2>
        <div className="pf-cards">
          <div><div className="hint">あなたの手札</div><div className="row">{COMBO_CARDS[spot.combo].map((c) => <PlayingCard key={c} card={c} small />)}</div></div>
          <div><div className="hint">場のカード（{river ? 'リバー' : 'ターン'}）</div><div className="row">{spot.config.board.map((c) => <PlayingCard key={c} card={c} small />)}</div></div>
        </div>
        <p className="hint">{spot.names[0]} 対 {spot.names[1]} ・ {river ? 'リバー' : 'ターン'}が始まったときのポット {bb(spot.config.pot)}、残り {bb(spot.config.stack)}</p>
        <p className="pf-log">{[...spot.story, 'あなたの番'].join(' → ')}</p>

        {!solved && !error && <p className="hint" role="status">{river ? '計算しています…' : '計算しています。ターンはパソコンで 10〜20 秒、スマホではもっとかかります…'}{progress}</p>}
        {error && <div className="row"><p className="error" role="alert">{error}</p><button className="btn secondary" onClick={() => setRetry((n) => n + 1)}>もう一度計算する</button></div>}
        {v && !mine && <p className="error" role="alert">この手札の答えは出せませんでした。</p>}

        {v && mine && grade && (
          <>
            <table className="data gto-choices">
              <thead><tr><th>選択肢</th><th className="n">GTO が選ぶ割合</th><th className="n"><Term id="ev">EV</Term></th></tr></thead>
              <tbody>
                {v.actions.map((a, i) => (
                  <tr key={i} className={i === choice ? 'mine' : undefined}>
                    <td>{actionLabel(a)}{i === choice && <b> ← あなた</b>}</td><td className="n">{Math.round(mine.freq[i] * 100)}%</td><td className="n">{mine.ev[i].toFixed(2)}bb</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className={`feedback ${solved.line.rare ? '' : grade.kind}`} style={{ marginTop: 14 }}>
              <div className="title">{solved.line.rare ? '参考: GTO ではほとんど起きない流れです' : VERDICT[grade.kind]}</div>
              <div>
                {solved.line.rare && 'ここまでの打ち方が GTO とかなり違うので、この先の答えは正確でないことがあります。'}
                {choice === grade.bestId ? '一番いい手です。' : grade.loss < 0.005 ? '一番いい手と EV が同じです。' : `一番いい「${actionLabel(v.actions[grade.bestId])}」より ${grade.loss.toFixed(2)}bb（ポットの ${(grade.share * 100).toFixed(1)}%）少ない手です。`}
                {grade.kind === 'good' && grade.loss >= 0.005 && 'この差は計算の誤差の範囲とみなします。'}
              </div>
            </div>
            {solved.line.approx && <p className="hint">実際のベットと同じ大きさがなかったので、近い大きさで計算しました。</p>}
          </>
        )}
      </section>

      {v && mine && (
        <section className="panel">
          <h3>この場面の、あなたのレンジ全体の GTO（白枠があなたの手札）</h3>
          <div className="pf-result">
            <div><StrategyGrid cells={cells} actions={v.actions} selected={selected} highlight={COMBO_CLASS[spot.combo]} onSelect={setSelected} /></div>
            {cell && <ComboTable cell={cell} label={HAND_CLASSES[selected].label} actions={v.actions} mark={spot.combo} />}
          </div>
        </section>
      )}

      <details className="guide" open>
        <summary>対戦の採点と答えが違うことがあるのは、なぜ？</summary>
        <p>対戦の採点は「<b>この CPU に</b>一番得な手」です。ここの答えは「<b>どんな相手にも</b>付け込まれない手」（GTO）です。CPU がよくコールするなら、対戦ではブラフが損でも、GTO ではときどきブラフするのが正解になります。</p>
        <p>
          2 人の<Term id="range">レンジ</Term>は、{river ? 'ターン' : 'フロップ'}までの行動から推定したものです。あなたのレンジも「CPU と同じ打ち方をした人」として推定しています。レンジが変わると、答えも変わります。
          {!river && 'ターンは計算が重いので、ベットの大きさは 1 種類だけです。'}
          {solved && `計算の精度: 相手に最善の対策をされても、平均でポットの ${(Math.max(0, solved.result.exploitability) * 100).toFixed(2)}% しか損しません（${(solved.result.ms / 1000).toFixed(1)} 秒）。`}
        </p>
      </details>
    </div>
  );
}
