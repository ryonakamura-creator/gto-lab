import { useState, type ReactNode } from 'react';

export interface TipState { x: number; y: number; content: ReactNode }

/** Cursor-following tooltip, flipped to stay inside the viewport. */
export function useTooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const node = tip ? (
    <div
      className="tooltip"
      role="tooltip"
      style={{
        left: Math.min(tip.x + 14, window.innerWidth - 220),
        top: tip.y + 14 + 140 > window.innerHeight ? tip.y - 140 : tip.y + 14,
      }}
    >
      {tip.content}
    </div>
  ) : null;
  return { tip: node, show: setTip, hide: () => setTip(null) };
}

export function TipRow({ k, v }: { k: string; v: ReactNode }) {
  return <div className="tr"><span>{k}</span><span>{v}</span></div>;
}
