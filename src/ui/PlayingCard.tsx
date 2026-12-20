import { RANKS, SUIT_SYMBOLS, rankOf, suitOf, type Card } from '../engine/cards';

export function PlayingCard({ card, small }: { card: Card; small?: boolean }) {
  const s = suitOf(card);
  return (
    <div className={`pcard${s === 1 || s === 2 ? ' red' : ''}${small ? ' sm' : ''}`} aria-label={`${RANKS[rankOf(card)]}${'cdhs'[s]}`}>
      <span className="r">{RANKS[rankOf(card)] === 'T' ? '10' : RANKS[rankOf(card)]}</span>
      <span className="s">{SUIT_SYMBOLS[s]}</span>
    </div>
  );
}
