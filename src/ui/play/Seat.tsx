import type { CSSProperties } from 'react';
import { describeAction, fmtBb, positionName, type HandState } from '../../game/holdem';
import { PlayingCard } from '../PlayingCard';
import { HERO } from './model';

/** テーブルの楕円の上に席を並べる。あなたは常に一番下で、そこから時計回り。 */
function seatStyle(n: number, p: number): CSSProperties {
  const angle = Math.PI / 2 + ((p - HERO + n) % n) * ((2 * Math.PI) / n);
  return { left: `${50 + 42 * Math.cos(angle)}%`, top: `${50 + 36 * Math.sin(angle)}%` };
}

export function Seat({ state, p, reveal, handName }: { state: HandState; p: number; reveal: boolean; handName: string }) {
  const isButton = state.button === p;
  const toAct = !state.done && state.toAct === p;
  const lastAct = [...state.log].reverse().find((e) => e.player === p && e.street === state.street);
  const won = state.done && state.winners?.includes(p);
  return (
    <div className={`seat${p === HERO ? ' hero' : ''}${toAct ? ' active' : ''}${state.folded[p] ? ' folded' : ''}${won ? ' won' : ''}`} style={seatStyle(state.n, p)}>
      <div className="cards">{state.holes[p].map((c, i) => <PlayingCard key={i} card={c} hidden={!reveal} small={p !== HERO} />)}</div>
      <div className="seat-info">
        <b>{p === HERO ? 'あなた' : `CPU${p}`}</b> <span className="pos">{positionName(state, p)}</span>{isButton && <span className="dealer" title="ボタン">D</span>}
        {state.folded[p] && <div className="muted" style={{ fontSize: 12 }}>フォールド</div>}
        {!state.folded[p] && lastAct && !state.done && <div className="last-act">{describeAction(lastAct)}</div>}
        <div className="num">残り {fmtBb(state.stacks[p])}</div>
        {state.committed[p] > 0 && !state.done && <div className="bet num">ベット {fmtBb(state.committed[p])}</div>}
        {handName && <div className="muted" style={{ fontSize: 12 }}>{handName}</div>}
      </div>
    </div>
  );
}
