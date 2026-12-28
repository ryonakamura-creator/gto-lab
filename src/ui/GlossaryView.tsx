import { useEffect, useMemo, useState } from 'react';
import { GUIDES } from '../guides';
import { CATEGORIES, TERMS, type Category } from './glossary';

const targetFromHash = () => location.hash.split('/')[1] ?? '';

export function GlossaryView() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [target, setTarget] = useState(targetFromHash);

  useEffect(() => {
    const onHash = () => { setTarget(targetFromHash()); setQ(''); setCat('all'); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (target) document.getElementById(`term-${target}`)?.scrollIntoView({ block: 'center' });
  }, [target]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return TERMS.filter((t) => (cat === 'all' || t.category === cat) &&
      (!s || [t.word, t.reading ?? '', t.short, t.long].some((x) => x.toLowerCase().includes(s))));
  }, [q, cat]);

  return (
    <div className="stack">
      <section className="panel">
        <h2>用語集</h2>
        <p className="sub">ポーカーと GTO の用語をやさしく解説します。各画面の点線の下線がついた言葉にカーソルを当てても意味が出ます。</p>
        <p className="sub">くわしい解説：{GUIDES.map((g, i) => <span key={g.slug}>{i > 0 && ' / '}<a href={`./guide/${g.slug}/`}>{g.label}</a></span>)}</p>
        <div className="glossary-tools">
          <input type="text" placeholder="用語を検索（例: レンジ、EV）" value={q} onChange={(e) => setQ(e.target.value)} aria-label="用語を検索" />
        </div>
        <div className="presets" style={{ marginTop: 10 }}>
          {(['all', ...CATEGORIES] as const).map((c) => (
            <button key={c} className="chip" style={cat === c ? { color: 'var(--text-primary)', borderColor: 'var(--series-1)' } : undefined} onClick={() => setCat(c)}>
              {c === 'all' ? 'すべて' : c}
            </button>
          ))}
        </div>
      </section>

      {CATEGORIES.map((c) => {
        const items = filtered.filter((t) => t.category === c);
        if (!items.length) return null;
        return (
          <section key={c} className="glossary-section">
            <h2>{c}</h2>
            <div className="glossary-list">
              {items.map((t) => (
                <article key={t.id} id={`term-${t.id}`} className={`gterm${t.id === target ? ' target' : ''}`}>
                  <h3>{t.word}</h3>
                  {t.reading && <div className="reading">{t.reading}</div>}
                  <p className="short">{t.short}</p>
                  <p className="long">{t.long}</p>
                  {t.example && <div className="ex">例: {t.example}</div>}
                </article>
              ))}
            </div>
          </section>
        );
      })}
      {!filtered.length && <p className="sub">「{q}」に一致する用語はありません。</p>}
    </div>
  );
}
