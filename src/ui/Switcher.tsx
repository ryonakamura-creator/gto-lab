import { useState, type ReactNode } from 'react';

/** 1 つのタブの中で、画面を切り替えるボタン。 */
export function Switcher({ label, items }: { label: string; items: { label: string; view: () => ReactNode }[] }) {
  const [at, setAt] = useState(0);
  return (
    <div className="stack">
      <div className="seg switcher" role="group" aria-label={label}>
        {items.map((x, i) => <button key={x.label} aria-pressed={i === at} onClick={() => setAt(i)}>{x.label}</button>)}
      </div>
      {items[at].view()}
    </div>
  );
}
