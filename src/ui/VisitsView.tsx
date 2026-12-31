import { useEffect, useState } from 'react';
import { fetchVisits, type VisitReport } from '../api/client';
import { useAuth } from './auth';

/** 有料化を考える前の目標（週に CPU 対戦で遊んだ人数） */
const GOAL = 30;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const mdw = (d: string) => `${md(d)}（${WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`;

/** 運営者だけが見る、利用者数のページ。 */
export function VisitsView() {
  const { backend, user } = useAuth();
  const [report, setReport] = useState<VisitReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const owner = !!user?.owner;

  useEffect(() => {
    if (!owner) return;
    let alive = true;
    setFailed(false);
    fetchVisits().then((r) => { if (alive) setReport(r); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [owner, retry]);

  if (!owner) {
    return <section className="panel"><h2>利用者数</h2><p className="sub">{backend === 'checking' ? 'サーバーに確認しています…' : '運営者としてログインすると見られます。'}</p></section>;
  }
  if (failed) {
    return <section className="panel"><h2>利用者数</h2><p className="error" role="alert">読み込めませんでした。</p><button className="btn secondary" onClick={() => setRetry((n) => n + 1)}>もう一度読み込む</button></section>;
  }
  if (!report) return <section className="panel"><h2>利用者数</h2><p className="sub">読み込み中…</p></section>;

  const today = report.days[0], week = report.weeks[0];
  return (
    <section className="panel stack">
      <div>
        <h2>利用者数</h2>
        <p className="sub">「CPU 対戦」は、自分で 1 回以上判断して、ハンドを最後まで終えた人です。「ドリル」は、問題ドリルに 1 問以上答えた人です。両方した人は、両方に入ります。</p>
      </div>
      <div className="stats">
        <div className="stat"><div className="k">今週 CPU 対戦をした人（目標 {GOAL} 人）</div><div className="v">{week.play}<small>人</small></div></div>
        <div className="stat"><div className="k">今週ドリルを解いた人</div><div className="v">{week.drill ?? 0}<small>人</small></div></div>
        <div className="stat"><div className="k">今週開いた人</div><div className="v">{week.open}<small>人</small></div></div>
        <div className="stat"><div className="k">今日 CPU 対戦をした人</div><div className="v">{today.play}<small>人</small></div></div>
        <div className="stat"><div className="k">今日ドリルを解いた人</div><div className="v">{today.drill ?? 0}<small>人</small></div></div>
        <div className="stat"><div className="k">今日開いた人</div><div className="v">{today.open}<small>人</small></div></div>
      </div>
      <div>
        <h3>日ごと</h3>
        <table className="data">
          <thead><tr><th>日</th><th className="n">開いた</th><th className="n">うち、また来た人</th><th className="n">CPU 対戦</th><th className="n">ドリル</th></tr></thead>
          <tbody>{report.days.map((d) => <tr key={d.date}><td>{mdw(d.date)}</td><td className="n">{d.open}</td><td className="n">{d.repeaters}</td><td className="n">{d.play}</td><td className="n">{d.drill ?? 0}</td></tr>)}</tbody>
        </table>
      </div>
      <div>
        <h3>週ごと</h3>
        <table className="data">
          <thead><tr><th>月曜日から</th><th className="n">開いた</th><th className="n">CPU 対戦</th><th className="n">ドリル</th></tr></thead>
          <tbody>{report.weeks.map((w) => <tr key={w.start}><td>{md(w.start)}〜</td><td className="n">{w.open}</td><td className="n">{w.play}</td><td className="n">{w.drill ?? 0}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="hint">数字は目安です。ドリルを数え始める前の日は、ドリルが 0 になります。端末やブラウザが違うと別の人として数えます。サーバーの起動中（約 1 分）に閉じた人は、漏れることがあります。解説ページだけを見た人は入りません。運営者でログインしたこのブラウザは、以後数えません。</p>
    </section>
  );
}
