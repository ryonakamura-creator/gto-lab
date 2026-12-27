import { useEffect, useState } from 'react';
import { CONTACT_URL, REPO_URL } from './links';
import { AccountMenu } from './ui/AccountMenu';
import { AnalysisView } from './ui/AnalysisView';
import { AuthProvider } from './ui/auth';
import { EquityView } from './ui/EquityView';
import { GlossaryView } from './ui/GlossaryView';
import { PlayView } from './ui/PlayView';
import { PrivacyView } from './ui/PrivacyView';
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
/** タブには出さず、フッターのリンクから開くページ */
const PAGES = [...TABS, { id: 'privacy', label: '個人情報の扱い', view: PrivacyView }] as const;
type TabId = (typeof PAGES)[number]['id'];

/** URL のハッシュでタブを切り替える。"#trainer" や、用語を直接開く "#glossary/ev" など。 */
const fromHash = (): TabId => PAGES.find((t) => t.id === location.hash.slice(1).split('/')[0])?.id ?? 'play';

export function App() {
  const [tab, setTab] = useState<TabId>(fromHash);
  useEffect(() => {
    const onHash = () => setTab(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { if (tab !== 'glossary') window.scrollTo(0, 0); }, [tab]);
  const View = PAGES.find((t) => t.id === tab)!.view;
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
        <a className="gh" href={REPO_URL} target="_blank" rel="noreferrer">GitHub ↗</a>
      </header>
      <main><View /></main>
      <footer className="footer">
        <a href="#privacy">個人情報の扱い</a>
        <a href={CONTACT_URL} target="_blank" rel="noreferrer">お問い合わせ ↗</a>
        <span>練習用のアプリです。お金は賭けません。</span>
      </footer>
    </div>
    </AuthProvider>
  );
}
