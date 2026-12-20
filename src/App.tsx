import { useEffect, useState } from 'react';
import { EquityView } from './ui/EquityView';
import { SolverView } from './ui/SolverView';
import { TheoryView } from './ui/TheoryView';
import { TrainerView } from './ui/TrainerView';

const TABS = [
  { id: 'solver', label: 'ソルバー', view: SolverView },
  { id: 'trainer', label: 'トレーナー', view: TrainerView },
  { id: 'equity', label: 'エクイティ計算', view: EquityView },
  { id: 'theory', label: '理論と検証', view: TheoryView },
] as const;
type TabId = (typeof TABS)[number]['id'];

const fromHash = (): TabId => (TABS.find((t) => `#${t.id}` === location.hash)?.id ?? 'solver');

export function App() {
  const [tab, setTab] = useState<TabId>(fromHash);
  useEffect(() => {
    const onHash = () => setTab(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const View = TABS.find((t) => t.id === tab)!.view;
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><h1>♠ GTO Lab</h1><span>Poker Nash Solver</span></div>
        <nav className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => { location.hash = t.id; }}>{t.label}</button>
          ))}
        </nav>
        <div className="spacer" />
        <a className="gh" href="https://github.com/ryonakamura-creator/gto-lab" target="_blank" rel="noreferrer">GitHub ↗</a>
      </header>
      <main><View /></main>
    </div>
  );
}
