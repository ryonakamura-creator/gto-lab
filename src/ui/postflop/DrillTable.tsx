import { COMBO_CARDS } from '../../engine/cards';
import { PlayingCard } from '../PlayingCard';
import { tableAt, type Question } from './drill';
import { bb } from './model';

/** 6 人のテーブル。最初の at 回の行動まで進んだところを見せる。mine = あなたが選んだ行動（答えた後だけ）。あなたの席をいつも一番下に置き、そこから時計回りに並べる。 */
export function DrillTable({ q, at, mine }: { q: Question; at: number; mine?: string }) {
  const n = q.seats.length, me = q.seats.findIndex((s) => s.hero), { seats, pot } = tableAt(q, at);
  const turn = q.steps[at]?.seat ?? (mine ? -1 : me);
  return (
    <div className={`poker-table n${n} drill-table`}>
      <div className="center">
        {q.view.board.length > 0 && <div className="cards">{q.view.board.map((c) => <PlayingCard key={c} card={c} small />)}</div>}
        <div className="pot-chip">ポット <b>{bb(pot)}</b></div>
      </div>
      {seats.map((s, i) => {
        const angle = Math.PI / 2 + ((i - me + n) % n) * ((2 * Math.PI) / n);
        return (
          <div key={s.name} className={`seat${s.hero ? ' hero' : ''}${i === turn ? ' active' : ''}${s.folded ? ' folded' : ''}`} style={{ left: `${50 + 42 * Math.cos(angle)}%`, top: `${50 + 36 * Math.sin(angle)}%` }}>
            {!s.folded && <div className="cards">{s.hero ? COMBO_CARDS[q.combo].map((c) => <PlayingCard key={c} card={c} />) : [0, 1].map((c) => <PlayingCard key={c} hidden small />)}</div>}
            <div className="seat-info">
              <b>{s.hero ? 'あなた' : s.name}</b>{s.hero && <> <span className="pos">{s.name}</span></>}{s.button && <span className="dealer" title="ボタン">D</span>}
              {s.folded ? <div className="muted">フォールド</div> : (
                <>
                  {(s.hero && mine || s.act) && <div key={s.act} className="last-act pop">{s.hero && mine ? mine : s.act}</div>}
                  <div className="num">残り {bb(s.left)}</div>
                  {s.bet > 0 && <div key={s.bet} className="bet num pop">{bb(s.bet)}</div>}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
