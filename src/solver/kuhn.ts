import type { GameNode } from './cfr';

/**
 * Kuhn poker: 3-card deck (J, Q, K), 1-chip ante, one bet of 1 chip.
 * The game value for the first player is exactly -1/18 at equilibrium,
 * which makes it the standard sanity check for CFR implementations.
 */
const CARDS = ['J', 'Q', 'K'];

export function kuhnTree(): GameNode {
  const outcomes: { prob: number; node: GameNode }[] = [];
  for (let c0 = 0; c0 < 3; c0++)
    for (let c1 = 0; c1 < 3; c1++) if (c0 !== c1) outcomes.push({ prob: 1 / 6, node: history(c0, c1, '') });
  return { type: 'chance', outcomes };
}

function history(c0: number, c1: number, h: string): GameNode {
  const showdown = (amount: number): GameNode => ({ type: 'terminal', utility: c0 > c1 ? amount : -amount });
  switch (h) {
    case 'pp': return showdown(1);
    case 'bb': case 'pbb': return showdown(2);
    case 'bp': return { type: 'terminal', utility: 1 };
    case 'pbp': return { type: 'terminal', utility: -1 };
  }
  const player = (h.length % 2) as 0 | 1;
  const card = player === 0 ? c0 : c1;
  return {
    type: 'decision',
    player,
    infoset: `${CARDS[card]}:${h}`,
    actions: ['pass', 'bet'],
    children: [history(c0, c1, h + 'p'), history(c0, c1, h + 'b')],
  };
}
