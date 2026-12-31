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
/** 席からテーブルの真ん中へ向かう動きの幅（px）。チップや、降りた手札が飛ぶ向きに使う。 */
const toward = (degree: number): CSSProperties => {
  const a = ((90 + degree) * Math.PI) / 180;
  return { '--dx': `${Math.round(-110 * Math.cos(a))}px`, '--dy': `${Math.round(-80 * Math.sin(a))}px` } as CSSProperties;
};
/** スマホでは、あなたの席に重ならないよう、隣の席をこの角度まで離す（人数ごと）。少ない人数なら、同じ間隔でも重ならない */
const WIDE: Record<number, number> = { 6: 72, 7: 66, 8: 62 };

/** テーブル。最初の at 回の行動まで進んだところを見せる。after = 答えた後の行動（答えた後だけ）、open = ほかの人の手札も見せるか。あなたの席をいつも一番下に置き、そこから時計回りに並べる。 */
export function DrillTable({ q, at, after, open }: { q: Question; at: number; after?: readonly Step[]; open?: boolean }) {
  const n = q.seats.length, me = q.seats.findIndex((s) => s.hero), { seats, pot } = tableAt(q, at, after);
  const wide = WIDE[n] ?? 360 / n;
  const turn = q.steps[at]?.seat ?? (after ? -1 : me);
  const last = (after?.length ? after : q.steps.slice(0, at)).at(-1);
  /** 全員が降りて、あなたがポットを取ったか */
  const won = !!open && !seats[me].folded && seats.every((s) => s.hero || s.folded);
  return (
    <div className={`poker-table n${n} drill-table`}>
      <div className="center">
        {q.view.board.length > 0 && <div className="cards">{q.view.board.map((c) => <PlayingCard key={c} card={c} small />)}</div>}
        <div className="pot-chip">ポット <b key={pot} className="pot-num">{bb(pot)}</b></div>
        {won && <div className="pot-win" aria-hidden="true"><i /><i /><i /></div>}
      </div>
      {seats.map((s, i) => {
        const k = (i - me + n) % n;
        return (
          <div key={s.name} className={`seat${s.hero ? ' hero' : ''}${i === turn ? ' active' : ''}${s.folded ? ' folded' : ''}${s.hero && won ? ' won' : ''}`} style={{ ...toward((360 / n) * k), '--k': k, ...place('', (360 / n) * k), ...place('phone-', k && wide + ((360 - 2 * wide) / (n - 2)) * (k - 1)) } as CSSProperties}>
            {s.folded && !s.hero && last?.seat === i && <div className="muck" aria-hidden="true"><i /><i /></div>}
            {!s.folded && s.bet > 0 && <i key={`c${s.bet}`} className="chip-fly" aria-hidden="true" />}
            {(!s.folded || (s.hero && after)) && <div className="cards">{s.hero ? COMBO_CARDS[q.combo].map((c) => <PlayingCard key={c} card={c} />) : open && q.others[i] != null ? COMBO_CARDS[q.others[i]].map((c) => <Flip key={c} card={c} />) : [0, 1].map((c) => <PlayingCard key={c} hidden small />)}</div>}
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

/** 裏から表へめくれるカード。動きを減らす設定の人には、表だけを見せる。 */
function Flip({ card }: { card: number }) {
  return <div className="flip"><PlayingCard card={card} small /><i className="flip-back" aria-hidden="true" /></div>;
}
