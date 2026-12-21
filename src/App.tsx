import { useEffect, useState } from 'react';
import { AccountMenu } from './ui/AccountMenu';
import { AnalysisView } from './ui/AnalysisView';
import { AuthProvider } from './ui/auth';
import { EquityView } from './ui/EquityView';
import { GlossaryView } from './ui/GlossaryView';
import { PlayView } from './ui/PlayView';
import { SolverView } from './ui/SolverView';
import { TheoryView } from './ui/TheoryView';
import { TrainerView } from './ui/TrainerView';

const TABS = [
  { id: 'play', label: 'CPU対戦', view: PlayView },
  { id: 'analysis', label: '成績分析', view: AnalysisView },
  { id: 'solver', label: 'ソルバー', view: SolverView },
  { id: 'trainer', label: 'トレーナー', view: TrainerView },
  { id: 'equity', label: 'エクイティ計算', view: EquityView },
  { id: 'theory', label: '理論と検証', view: TheoryView },
  { id: 'glossary', label: '用語集', view: GlossaryView },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** URL のハッシュでタブを切り替える。"#trainer" や、用語を直接開く "#glossary/ev" など。 */
const fromHash = (): TabId => TABS.find((t) => t.id === location.hash.slice(1).split('/')[0])?.id ?? 'play';

export function App() {
  const [tab, setTab] = useState<TabId>(fromHash);
  useEffect(() => {
    const onHash = () => setTab(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { if (tab !== 'glossary') window.scrollTo(0, 0); }, [tab]);
  const View = TABS.find((t) => t.id === tab)!.view;
  return (
    <AuthProvider>
    <div className="app">
      <header className="topbar">
        <div className="brand"><h1>♠ GTO Lab</h1><span>Poker Nash Solver</span></div>
        <nav className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => { location.hash = t.id; }}>{t.label}</button>
          ))}
        </nav>
        <div className="spacer" />
        <AccountMenu />
        <a className="gh" href="https://github.com/ryonakamura-creator/gto-lab" target="_blank" rel="noreferrer">GitHub ↗</a>
      </header>
      <main><View /></main>
    </div>
    </AuthProvider>
  );
}
