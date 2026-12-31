import { RANKS, SUIT_SYMBOLS, rankOf, suitOf, type Card } from '../engine/cards';

export function PlayingCard({ card, small, hidden }: { card?: Card; small?: boolean; hidden?: boolean }) {
  if (hidden || card === undefined) return <div className={`pcard back${small ? ' sm' : ''}`} aria-label="伏せたカード" />;
  const s = suitOf(card);
  const r = RANKS[rankOf(card)];
  const rank = r === 'T' ? '10' : r;
  const suit = SUIT_SYMBOLS[s];
  const face = r === 'J' || r === 'Q' || r === 'K';
  return (
    <div className={`pcard${s === 1 || s === 2 ? ' red' : ''}${small ? ' sm' : ''}${face ? ' face' : ''}${r === 'A' ? ' ace' : ''}${rank === '10' ? ' ten' : ''}`} aria-label={`${r}${'cdhs'[s]}`}>
      <span className="idx"><span className="r">{rank}</span><span className="s">{suit}</span></span>
      <span className="pip" aria-hidden="true">{face ? rank : suit}</span>
      {face && <span className="pip-suit" aria-hidden="true">{suit}</span>}
      <span className="idx br" aria-hidden="true"><span className="r">{rank}</span><span className="s">{suit}</span></span>
    </div>
  );
}
