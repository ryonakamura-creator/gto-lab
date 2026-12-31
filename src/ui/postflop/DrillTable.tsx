import { COMBO_CARDS } from '../../engine/cards';
import { PlayingCard } from '../PlayingCard';
import type { Question } from './drill';
import { bb } from './model';

/** 6 人のテーブル。あなたの席をいつも一番下に置き、そこから時計回りに並べる。 */
export function DrillTable({ q, asking }: { q: Question; asking: boolean }) {
  const n = q.seats.length, me = q.seats.findIndex((s) => s.hero);
  return (
    <div className={`poker-table n${n} drill-table`}>
      <div className="center">
        {q.view.board.length > 0 && <div className="cards">{q.view.board.map((c) => <PlayingCard key={c} card={c} small />)}</div>}
        <div className="pot-chip">ポット <b>{bb(q.view.pot)}</b></div>
      </div>
      {q.seats.map((s, i) => {
        const angle = Math.PI / 2 + ((i - me + n) % n) * ((2 * Math.PI) / n);
        return (
          <div key={s.name} className={`seat${s.hero ? ' hero' : ''}${s.hero && asking ? ' active' : ''}${s.folded ? ' folded' : ''}`} style={{ left: `${50 + 42 * Math.cos(angle)}%`, top: `${50 + 36 * Math.sin(angle)}%` }}>
            {!s.folded && <div className="cards">{s.hero ? COMBO_CARDS[q.combo].map((c) => <PlayingCard key={c} card={c} />) : [0, 1].map((c) => <PlayingCard key={c} hidden small />)}</div>}
            <div className="seat-info">
              <b>{s.hero ? 'あなた' : s.name}</b>{s.hero && <> <span className="pos">{s.name}</span></>}{s.button && <span className="dealer" title="ボタン">D</span>}
              {s.folded ? <div className="muted">フォールド</div> : (
                <>
                  {s.act && <div className="last-act">{s.act}</div>}
                  <div className="num">残り {bb(s.left)}</div>
                  {s.bet > 0 && <div className="bet num">{bb(s.bet)}</div>}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
