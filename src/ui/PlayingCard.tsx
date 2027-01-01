import { RANKS, SUIT_SYMBOLS, rankOf, suitOf, type Card } from '../engine/cards';

export function PlayingCard({ card, small, hidden }: { card?: Card; small?: boolean; hidden?: boolean }) {
  if (hidden || card === undefined) return <div className={`pcard back${small ? ' sm' : ''}`} aria-label="伏せたカード" />;
  const s = suitOf(card);
  const r = RANKS[rankOf(card)];
  return (
    <div className={`pcard${s === 1 || s === 2 ? ' red' : ''}${small ? ' sm' : ''}`} aria-label={`${r}${'cdhs'[s]}`}>
      <span className="r">{r === 'T' ? '10' : r}</span>
      <span className="s">{SUIT_SYMBOLS[s]}</span>
    </div>
  );
}

/** 裏から表へめくれる小さいカード。動きを減らす設定の人には、表だけを見せる。 */
export function FlipCard({ card }: { card: Card }) {
  return <div className="flip"><PlayingCard card={card} small /><i className="flip-back" aria-hidden="true" /></div>;
}
