import { evaluate } from '../src/engine/evaluator';
import { mulberry32 } from '../src/engine/rng';

const rng = mulberry32(1);
const N = 5_000_000;
const hands = new Int32Array(7 * 1000);
for (let h = 0; h < 1000; h++) {
  const used = new Set<number>();
  for (let k = 0; k < 7; k++) { let c; do c = (rng() * 52) | 0; while (used.has(c)); used.add(c); hands[h * 7 + k] = c; }
}
const buf = new Int32Array(7);
let x = 0;
const t0 = performance.now();
for (let i = 0; i < N; i++) {
  const o = (i % 1000) * 7;
  for (let k = 0; k < 7; k++) buf[k] = hands[o + k];
  x ^= evaluate(buf, 7);
}
const ms = performance.now() - t0;
console.log(`${N.toLocaleString()} 7-card evaluations in ${ms.toFixed(0)} ms → ${(N / ms / 1000).toFixed(1)} M hands/s (checksum ${x})`);
