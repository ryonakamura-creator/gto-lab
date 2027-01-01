import type { CSSProperties } from 'react';
import { describeAction, fmtBb, positionName, type HandState } from '../../game/holdem';
import { FlipCard, PlayingCard } from '../PlayingCard';
import { toward } from '../seating';
import { HERO } from './model';

/** テーブルの楕円の上に席を並べる。あなたは常に一番下で、そこから時計回り。 */
function seatStyle(n: number, p: number): CSSProperties {
  const k = (p - HERO + n) % n, angle = Math.PI / 2 + k * ((2 * Math.PI) / n);
  return { left: `${50 + 42 * Math.cos(angle)}%`, top: `${50 + 36 * Math.sin(angle)}%`, ...toward(k * (360 / n)), '--k': k } as CSSProperties;
}

export function Seat({ state, p, reveal, handName }: { state: HandState; p: number; reveal: boolean; handName: string }) {
  const isButton = state.button === p;
  const toAct = !state.done && state.toAct === p;
  const lastAct = [...state.log].reverse().find((e) => e.player === p && e.street === state.street);
  /** 最後にチップを出した行動。変わるたびに、チップが 1 回だけ飛ぶ */
  const paid = state.log.reduce((last, e, i) => (e.player === p && e.amount > 0 ? i : last), -1);
  const justFolded = state.folded[p] && state.log.at(-1)?.player === p;
  const won = state.done && state.winners?.includes(p);
  return (
    <div className={`seat${p === HERO ? ' hero' : ''}${toAct ? ' active' : ''}${state.folded[p] ? ' folded' : ''}${won ? ' won' : ''}`} style={seatStyle(state.n, p)}>
      {justFolded && p !== HERO && <div className="muck" aria-hidden="true"><i /><i /></div>}
      {!state.folded[p] && state.invested[p] > 0 && <i key={`c${paid}`} className="chip-fly" aria-hidden="true" />}
      {(!state.folded[p] || p === HERO) && <div className="cards">{state.holes[p].map((c, i) => (reveal && p !== HERO ? <FlipCard key={i} card={c} /> : <PlayingCard key={i} card={c} hidden={!reveal} small={p !== HERO} />))}</div>}
      <div className="seat-info">
        <b>{p === HERO ? 'あなた' : `CPU${p}`}</b> <span className="pos">{positionName(state, p)}</span>{isButton && <span className="dealer" title="ボタン">D</span>}
        {state.folded[p] && <div className="muted" style={{ fontSize: 12 }}>フォールド</div>}
        {!state.folded[p] && lastAct && !state.done && <div key={state.log.indexOf(lastAct)} className="last-act pop">{describeAction(lastAct)}</div>}
        <div className="num">残り {fmtBb(state.stacks[p])}</div>
        {state.committed[p] > 0 && !state.done && <div key={`b${state.committed[p]}`} className="bet num pop">ベット {fmtBb(state.committed[p])}</div>}
        {handName && <div className="muted" style={{ fontSize: 12 }}>{handName}</div>}
      </div>
    </div>
  );
}
