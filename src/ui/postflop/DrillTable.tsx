import type { CSSProperties } from 'react';
import { COMBO_CARDS } from '../../engine/cards';
import { PlayingCard } from '../PlayingCard';
import { tableAt, type Question, type Step } from './drill';
import { bb } from './model';

/** 一番下から時計回りの角度（度）を、テーブルの中の位置にする。画面の広さで使い分けるので、CSS の変数で渡す。 */
const place = (name: string, degree: number): CSSProperties => {
  const a = ((90 + degree) * Math.PI) / 180;
  return { [`--${name}x`]: `${50 + 42 * Math.cos(a)}%`, [`--${name}y`]: `${50 + 36 * Math.sin(a)}%` };
};
/** スマホでは、あなたの席に重ならないよう、隣の席をこの角度まで離す */
const WIDE = 62;

/** 8 人のテーブル。最初の at 回の行動まで進んだところを見せる。after = 答えた後の行動（答えた後だけ）、open = ほかの人の手札も見せるか。あなたの席をいつも一番下に置き、そこから時計回りに並べる。 */
export function DrillTable({ q, at, after, open }: { q: Question; at: number; after?: readonly Step[]; open?: boolean }) {
  const n = q.seats.length, me = q.seats.findIndex((s) => s.hero), { seats, pot } = tableAt(q, at, after);
  const turn = q.steps[at]?.seat ?? (after ? -1 : me);
  return (
    <div className={`poker-table n${n} drill-table`}>
      <div className="center">
        {q.view.board.length > 0 && <div className="cards">{q.view.board.map((c) => <PlayingCard key={c} card={c} small />)}</div>}
        <div className="pot-chip">ポット <b>{bb(pot)}</b></div>
      </div>
      {seats.map((s, i) => {
        const k = (i - me + n) % n;
        return (
          <div key={s.name} className={`seat${s.hero ? ' hero' : ''}${i === turn ? ' active' : ''}${s.folded ? ' folded' : ''}`} style={{ ...place('', (360 / n) * k), ...place('phone-', k && WIDE + ((360 - 2 * WIDE) / (n - 2)) * (k - 1)) }}>
            {(!s.folded || (s.hero && after)) && <div className="cards">{s.hero ? COMBO_CARDS[q.combo].map((c) => <PlayingCard key={c} card={c} />) : open && q.others[i] != null ? COMBO_CARDS[q.others[i]].map((c) => <PlayingCard key={c} card={c} small />) : [0, 1].map((c) => <PlayingCard key={c} hidden small />)}</div>}
            <div className="seat-info">
              <b>{s.hero ? 'あなた' : s.name}</b>{s.hero && <> <span className="pos">{s.name}</span></>}{s.button && <span className="dealer" title="ボタン">D</span>}
              {s.folded ? <div className="muted">フォールド</div> : (
                <>
                  {s.act && <div key={s.act} className="last-act pop">{s.act}</div>}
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
