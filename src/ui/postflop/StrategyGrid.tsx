import type { CSSProperties } from 'react';
import { COMBO_CARDS, RANKS, SUIT_SYMBOLS } from '../../engine/cards';
import { HAND_CLASSES } from '../../engine/range';
import type { PostflopAction } from '../../solver/postflop';
import { actionColors, actionLabel, type ClassCell } from './model';

/** 選択肢が 3 つ以上ある場面の 13×13 の表。横の色の幅が選ぶ割合、高さがここまで来る量。押すと内訳を見られる。 */
export function StrategyGrid({ cells, actions, selected, highlight, onSelect }: {
  cells: (ClassCell | null)[]; actions: PostflopAction[]; selected?: number; highlight?: number; onSelect: (cls: number) => void;
}) {
  const colors = actionColors(actions);
  return (
    <>
      <div className="range-grid" role="group" aria-label="手札ごとの GTO の打ち方">
        {HAND_CLASSES.map((h) => {
          const c = cells[h.index];
          const text = c ? actions.map((a, i) => `${actionLabel(a)} ${Math.round(c.freq[i] * 100)}%`).join('、') : 'この場面には来ない';
          return (
            <button key={h.index} type="button" disabled={!c} aria-label={`${h.label}: ${text}`} title={`${h.label}: ${text}`} aria-pressed={selected === h.index}
              className={`cell strat${c ? '' : ' dim'}${selected === h.index || highlight === h.index ? ' hl' : ''}`} onClick={() => onSelect(h.index)}>
              {c && (
                <span className="bars" style={{ height: `${Math.max(12, c.presence * 100)}%`, '--w': Math.floor(h.index / 13) + (h.index % 13) } as CSSProperties}>
                  {c.freq.map((f, i) => <i key={i} style={{ width: `${f * 100}%`, background: colors[i] }} />)}
                </span>
              )}
              <span className="lbl">{h.label}</span>
            </button>
          );
        })}
      </div>
      <div className="legend">
        {actions.map((a, i) => <span key={i}><i className="swatch" style={{ background: colors[i] }} />{actionLabel(a)}</span>)}
        <span>色の高さ = その手札でここまで来る量</span>
      </div>
    </>
  );
}

/** 選んだマスの、スートごとの割合と EV。 */
export function ComboTable({ cell, label, actions, mark }: { cell: ClassCell; label: string; actions: PostflopAction[]; mark?: number }) {
  return (
    <div className="combo-table">
      <h3>{label} の内訳（選ぶ割合と EV）</h3>
      <table>
        <thead><tr><th scope="col">手札</th>{actions.map((a, i) => <th key={i} scope="col">{actionLabel(a)}</th>)}</tr></thead>
        <tbody>
          {cell.hands.map((h) => (
            <tr key={h.combo} className={h.combo === mark ? 'mine' : undefined}>
              <th scope="row"><Cards combo={h.combo} /></th>
              {h.freq.map((f, i) => <td key={i}><b>{Math.round(f * 100)}%</b> <span>{Number.isFinite(h.ev[i]) ? h.ev[i].toFixed(2) : '—'}</span></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CardText({ card }: { card: number }) {
  const s = card & 3;
  return <span className={s === 1 || s === 2 ? 'red-suit' : undefined}>{RANKS[card >> 2]}{SUIT_SYMBOLS[s]}</span>;
}
function Cards({ combo }: { combo: number }) {
  const [a, b] = COMBO_CARDS[combo];
  return <><CardText card={a} /><CardText card={b} /></>;
}
