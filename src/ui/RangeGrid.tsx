import type { ReactNode } from 'react';
import { HAND_CLASSES } from '../engine/range';
import { TipRow, useTooltip } from './Tooltip';

interface Props {
  /** クラスごとのアクション頻度（0..1）。 */
  values: ArrayLike<number>;
  actionLabel: string;
  highlight?: number;
  details?: (cls: number) => [string, ReactNode][];
  color?: string;
  /** 凡例: 塗られていないマスの意味と、塗りの幅の意味。 */
  restLabel?: string;
  widthNote?: string;
}

/**
 * 13×13 の戦略表。各マスの塗りの幅がアクションの頻度を表すので、
 * 混合戦略が曖昧な色の濃淡ではなく、部分的なバーとして読める。
 */
export function RangeGrid({ values, actionLabel, highlight, details, color = 'var(--series-1)', restLabel = 'Fold', widthNote = 'マスの一部だけ青 = ときどきその行動をとる（混合戦略）' }: Props) {
  const { tip, show, hide } = useTooltip();
  return (
    <>
      <div className="range-grid" onMouseLeave={hide} role="grid" aria-label={`${actionLabel} frequency by hand`}>
        {HAND_CLASSES.map((h) => {
          const f = values[h.index] ?? 0;
          return (
            <div
              key={h.index}
              role="gridcell"
              aria-label={`${h.label}: ${actionLabel} ${(f * 100).toFixed(0)}%`}
              className={`cell${f === 0 ? ' dim' : ''}${highlight === h.index ? ' hl' : ''}`}
              onMouseMove={(e) =>
                show({
                  x: e.clientX, y: e.clientY,
                  content: (
                    <>
                      <b>{h.label}</b> <span style={{ color: 'var(--text-secondary)' }}>({h.combos} combos)</span>
                      <TipRow k={actionLabel} v={`${(f * 100).toFixed(1)}%`} />
                      {details?.(h.index).map(([k, v]) => <TipRow key={k} k={k} v={v} />)}
                    </>
                  ),
                })
              }
            >
              <div className="fill" style={{ width: `${f * 100}%`, background: color }} />
              <div className="lbl">{h.label}</div>
            </div>
          );
        })}
      </div>
      <div className="legend">
        <span><i className="swatch" style={{ background: color }} />{actionLabel}</span>
        <span><i className="swatch" style={{ background: 'var(--seq-low)' }} />{restLabel}</span>
        <span>{widthNote}</span>
      </div>
      {tip}
    </>
  );
}
