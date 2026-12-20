/**
 * Precomputes the 169x169 preflop all-in equity matrix used by the push/fold
 * solver. For every pair of hand classes it samples (combo pair, board)
 * uniformly over all card-removal-consistent deals, so each entry is the true
 * class-vs-class equity up to Monte Carlo error (reported at the end).
 *
 *   npm run gen:equity -- [samplesPerPair=12000] [seed=2026]
 */
import { writeFileSync } from 'node:fs';
import { evaluate } from '../src/engine/evaluator';
import { CLASS_COMBOS, NUM_CLASSES } from '../src/engine/range';
import { mulberry32 } from '../src/engine/rng';

const K = Number(process.argv[2] ?? 12000);
const rng = mulberry32(Number(process.argv[3] ?? 2026));
const eq = new Array<number>(NUM_CLASSES * NUM_CLASSES).fill(0);
const h1 = new Int32Array(7), h2 = new Int32Array(7);
const used = new Uint8Array(52);
const t0 = Date.now();
let maxSe = 0;

for (let i = 0; i < NUM_CLASSES; i++) {
  eq[i * NUM_CLASSES + i] = 0.5; // symmetric by construction
  for (let j = i + 1; j < NUM_CLASSES; j++) {
    const ci = CLASS_COMBOS[i], cj = CLASS_COMBOS[j];
    let sum = 0, n = 0;
    while (n < K) {
      const [a, b] = ci[(rng() * ci.length) | 0];
      const [c, d] = cj[(rng() * cj.length) | 0];
      if (a === c || a === d || b === c || b === d) continue; // rejection keeps the deal uniform
      used.fill(0);
      used[a] = used[b] = used[c] = used[d] = 1;
      h1[0] = a; h1[1] = b; h2[0] = c; h2[1] = d;
      for (let k = 2; k < 7; k++) {
        let x: number;
        do x = (rng() * 52) | 0; while (used[x]);
        used[x] = 1;
        h1[k] = h2[k] = x;
      }
      const s1 = evaluate(h1, 7), s2 = evaluate(h2, 7);
      sum += s1 > s2 ? 1 : s1 === s2 ? 0.5 : 0;
      n++;
    }
    const e = sum / K;
    maxSe = Math.max(maxSe, Math.sqrt((e * (1 - e)) / K));
    eq[i * NUM_CLASSES + j] = e;
    eq[j * NUM_CLASSES + i] = 1 - e;
  }
  if (i % 13 === 12) console.log(`row ${i + 1}/169  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

const out = {
  description: 'Preflop all-in equity of hand class i vs class j, scaled by 1e4. Index i*169+j; classes ordered as the 13x13 grid (AA, AKs, ... 22).',
  samplesPerPair: K,
  maxStdError: Number(maxSe.toFixed(5)),
  equity: eq.map((x) => Math.round(x * 10000)),
};
writeFileSync(new URL('../src/solver/preflop-equity.json', import.meta.url), JSON.stringify(out));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s, max std error ${(maxSe * 100).toFixed(2)}%`);
