import type { ReactNode } from 'react';
import { TERM_BY_ID } from './glossary';
import { useTooltip } from './Tooltip';

/**
 * Inline glossary term: dotted underline, a hover/focus tip with the short
 * definition, and a click-through to the full glossary entry.
 */
export function Term({ id, children }: { id: string; children?: ReactNode }) {
  const t = TERM_BY_ID.get(id);
  const { tip, show, hide } = useTooltip();
  if (!t) return <>{children}</>;
  const open = (x: number, y: number) =>
    show({ x, y, content: <div style={{ maxWidth: 260 }}><b>{t.word}</b><div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>{t.short}</div><div style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 6 }}>クリックで用語集へ</div></div> });
  return (
    <>
      <a
        className="term"
        href={`#glossary/${t.id}`}
        onMouseMove={(e) => open(e.clientX, e.clientY)}
        onMouseLeave={hide}
        onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); open(r.left, r.bottom); }}
        onBlur={hide}
      >
        {children ?? t.word}
      </a>
      {tip}
    </>
  );
}
