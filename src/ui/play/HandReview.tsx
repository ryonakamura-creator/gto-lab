import { formatCards } from '../../engine/cards';
import { STREET_NAMES } from '../../game/holdem';
import { canSolve } from '../postflop/handSpot';
import { grade, sign, type Decision } from './model';

/** 1 回の判断の答え合わせ（最善手との差）。 */
export function Feedback({ d }: { d: Decision }) {
  const g = grade(d);
  // 大きすぎるオールインと一番乗りのリンプは、EV が高く出ても「ほぼ最善」とは言わない
  const close = g.chosen.oversized ? '△ この CPU には通りますが、大きすぎるオールインです' : g.chosen.openLimp ? '△ この CPU には通りますが、一番乗りはレイズかフォールドが基本です' : '△ ほぼ最善（誤差の範囲）';
  return (
    <div className={`feedback ${g.kind === 'best' ? 'good' : g.kind === 'close' ? 'ok' : 'bad'}`}>
      <div className="title">{g.kind === 'best' ? '✓ 最善のアクション' : g.kind === 'close' ? close : '✗ もっと良いアクションがありました'}</div>
      <div className="num">
        あなた: {d.chosenLabel}（EV {sign(g.chosen.ev)}bb） · 最善: {g.best.label}（EV {sign(g.best.ev)}bb）
        {g.loss > 0.005 && <> · 損失 <b>{g.loss.toFixed(2)}bb</b></>}
      </div>
    </div>
  );
}

/** ハンド終了後の振り返り（そのハンドの全判断）。2 人のターンとリバーは、GTO の答えも見られる。 */
export function Review({ decisions, onGto }: { decisions: Decision[]; onGto: (d: Decision) => void }) {
  if (!decisions.length) return <p className="sub">このハンドではあなたの判断はありませんでした。</p>;
  return (
    <table className="data review">
      <thead><tr><th>場面</th><th>あなたの選択</th><th>最善</th><th style={{ textAlign: 'right' }}>損失</th><th /></tr></thead>
      <tbody>
        {decisions.map((d, i) => {
          const g = grade(d);
          return (
            <tr key={i}>
              <td>{STREET_NAMES[d.street]} {d.board.length ? formatCards(d.board) : ''}{canSolve(d.state) && <button className="btn secondary gto-link" onClick={() => onGto(d)}>GTO で見る</button>}</td>
              <td data-label="あなた">{d.chosenLabel} <span className="muted">({sign(g.chosen.ev)})</span></td>
              <td data-label="最善">{g.best.label} <span className="muted">({sign(g.best.ev)})</span></td>
              <td className="n" data-label="損失">{g.loss.toFixed(2)}bb</td>
              <td>{g.kind === 'best' ? '✓' : g.kind === 'close' ? '△' : '✗'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
