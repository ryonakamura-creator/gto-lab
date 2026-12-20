/** Spot-checks the precomputed matrix against exact enumeration for random class pairs. */
import data from '../src/solver/preflop-equity.json';
import { computeEquity } from '../src/engine/equity';
import { CLASS_COMBOS, HAND_CLASSES } from '../src/engine/range';
import { mulberry32 } from '../src/engine/rng';

const rng = mulberry32(7);
for (let t = 0; t < Number(process.argv[2] ?? 6); t++) {
  const i = (rng() * 169) | 0, j = (rng() * 169) | 0;
  if (i === j) continue;
  let sum = 0, n = 0;
  for (const [a, b] of CLASS_COMBOS[i]) for (const [c, d] of CLASS_COMBOS[j]) {
    if (a === c || a === d || b === c || b === d) continue;
    if (rng() > 8 / (CLASS_COMBOS[i].length * CLASS_COMBOS[j].length)) continue; // subsample combo pairs
    sum += computeEquity([{ kind: 'hand', cards: [a, b] }, { kind: 'hand', cards: [c, d] }]).equity[0];
    n++;
  }
  console.log(`${HAND_CLASSES[i].label} vs ${HAND_CLASSES[j].label}: matrix ${(data.equity[i * 169 + j] / 100).toFixed(2)}%  exact(subsample ${n}) ${(sum / n * 100).toFixed(2)}%`);
}
