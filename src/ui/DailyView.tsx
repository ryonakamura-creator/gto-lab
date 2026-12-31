import { useEffect, useState } from 'react';
import { parseCards } from '../engine/cards';
import { STREET_NAMES } from '../game/holdem';
import { answerDaily, loadDaily, questionOf, today } from './daily';
import { PlayingCard } from './PlayingCard';
import { WhyBest } from './play/AnalysisPanel';
import { sign } from './play/model';

/** 今日の 1 問: 登録なしで、毎日 1 問だけ解ける。答えは 1 日 1 回だけ選べる。 */
export function DailyView() {
  const [day, setDay] = useState(today);
  const [record, setRecord] = useState(loadDaily);
  // 開いたまま日付が変わったら、戻ってきたときに次の問題へ切り替える
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') setDay(today()); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const { no, question: q } = questionOf(day);
  const best = q.options.find((o) => o.id === q.bestId)!;
  const chosen = record?.day === day ? q.options.find((o) => o.id === record.choiceId) : undefined;
  const correct = chosen === best;

  return (
    <div className="stack daily">
      <section className="panel">
        <h2>今日の 1 問 <span className="muted">第 {no} 問</span></h2>
        <p className="sub">毎日 0 時に新しい問題が出ます。登録はいりません。</p>
        <div className="review-spot">
          <div>
            <div className="hint">{STREET_NAMES[q.street]} ・ {q.players} 人で対戦 ・ あなたは {q.position}</div>
            <div className="daily-cards">
              <div><div className="hint">あなたの手札</div><div className="row">{parseCards(q.holeCards).map((c) => <PlayingCard key={c} card={c} small />)}</div></div>
              {q.board && <div><div className="hint">ボード</div><div className="row">{parseCards(q.board).map((c) => <PlayingCard key={c} card={c} small />)}</div></div>}
            </div>
          </div>
          <div className="hint">ポット {q.potBb.toFixed(1)}bb{q.toCallBb > 0 && ` ・ コールに ${q.toCallBb.toFixed(1)}bb`}<br />残っている相手 {q.opponents} 人 ・ 開始時のチップ {q.stackBb}bb</div>
        </div>
        {q.story.length > 0 && <ul className="daily-story">{q.story.map((line) => <li key={line}>{line}</li>)}</ul>}
        <p className="daily-ask">あなたならどうしますか？</p>
        <div className="row" style={{ gap: 8 }}>
          {q.options.map((o) => (
            <button key={o.id} className={`btn${!chosen ? '' : o === best ? ' good-btn' : o === chosen ? ' bad-btn' : ' secondary'}`} disabled={!!chosen}
              onClick={() => setRecord(answerDaily(record, day, o.id))}>
              {o.label}{chosen && <span className="ev-chip">{sign(o.ev)}</span>}
            </button>
          ))}
        </div>
        {chosen && record && (
          <div className={`feedback ${correct ? 'good' : 'bad'}`} style={{ marginTop: 14 }} role="status">
            <div className="title">{correct ? '正解！' : `不正解。最善は「${best.label}」です`}</div>
            {!correct && <div>あなたの「{chosen.label}」は、最善より {(best.ev - chosen.ev).toFixed(2)}bb 損です。</div>}
            <div className="muted">{record.streak} 日連続 ・ これまで {record.answered} 問中 {record.correct} 問正解。次の問題は明日の 0 時に出ます。</div>
          </div>
        )}
      </section>
      {chosen && (
        <>
          <WhyBest label={best.label} ex={q} />
          <p className="hint">ボタンの数字は EV（平均で増減するチップ、単位は bb）です。この CPU を相手にした計算上の答えなので、一般的な定石とは違うことがあります。</p>
          <div className="row"><a className="btn" href="#play">CPU 対戦で練習する</a></div>
        </>
      )}
    </div>
  );
}
