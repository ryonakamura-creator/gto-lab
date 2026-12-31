import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccountMenu } from './ui/AccountMenu';
import { AnalysisView } from './ui/AnalysisView';
import { AuthProvider } from './ui/auth';
import { DailyView } from './ui/DailyView';
import { EquityView } from './ui/EquityView';
import { GlossaryView } from './ui/GlossaryView';
import { PlayView } from './ui/PlayView';
import { PrivacyView } from './ui/PrivacyView';
import { ResetPasswordView } from './ui/ResetPasswordView';
import { SolverView } from './ui/SolverView';
import { TheoryView } from './ui/TheoryView';
import { TrainerView } from './ui/TrainerView';
import { VisitsView } from './ui/VisitsView';

const TABS = [
  { id: 'play', label: 'CPU対戦', view: PlayView },
  { id: 'daily', label: '今日の1問', view: DailyView },
  { id: 'analysis', label: '成績分析', view: AnalysisView },
  { id: 'solver', label: 'ソルバー', view: SolverView },
  { id: 'trainer', label: 'トレーナー', view: TrainerView },
  { id: 'equity', label: 'エクイティ計算', view: EquityView },
  { id: 'theory', label: '理論と検証', view: TheoryView },
  { id: 'glossary', label: '用語集', view: GlossaryView },
] as const;
/** タブには出さず、右上のメニューや再設定のメールから開くページ */
const PAGES = [...TABS, { id: 'privacy', label: '個人情報の扱い', view: PrivacyView }, { id: 'reset', label: 'パスワードの再設定', view: ResetPasswordView }, { id: 'visits', label: '利用者数', view: VisitsView }] as const;
type TabId = (typeof PAGES)[number]['id'];

/** URL のハッシュでタブを切り替える。"#trainer" や、用語を直接開く "#glossary/ev" など。 */
const fromHash = (): TabId => PAGES.find((t) => t.id === location.hash.slice(1).split('/')[0])?.id ?? 'play';

export function App() {
  const [tab, setTab] = useState<TabId>(fromHash);
  // 対戦画面は一度開いたら消さずに隠す。用語集などを見て戻っても、同じハンドの続きから遊べる。
  const [playOpened, setPlayOpened] = useState(tab === 'play');
  const shownTab = useRef(tab);
  const playScroll = useRef(0);
  useEffect(() => {
    const onHash = () => {
      const next = fromHash();
      if (shownTab.current === 'play' && next !== 'play') playScroll.current = window.scrollY;
      shownTab.current = next;
      if (next === 'play') setPlayOpened(true);
      setTab(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // 対戦画面は離れたときの位置に戻し、ほかの画面は一番上から見せる（用語を直接開いたときは、GlossaryView が用語の位置へ動かす）
  useLayoutEffect(() => { if (!location.hash.startsWith('#glossary/')) window.scrollTo(0, tab === 'play' ? playScroll.current : 0); }, [tab]);
  const View = PAGES.find((t) => t.id === tab)!.view;
  return (
    <AuthProvider>
    <div className="app">
      <header className="topbar">
        <div className="brand"><h1>♠ GTO Lab</h1><span>ポーカー練習アプリ</span></div>
        <nav className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => { location.hash = t.id; }}>{t.label}</button>
          ))}
        </nav>
        <div className="spacer" />
        <AccountMenu />
      </header>
      <main>
        {playOpened && <div hidden={tab !== 'play'}><PlayView /></div>}
        {tab !== 'play' && <View />}
      </main>
      <footer className="footer">
        <span>練習用のアプリです。お金は賭けません。</span>
      </footer>
    </div>
    </AuthProvider>
  );
}
