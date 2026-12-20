/**
 * CPU 戦略のパラメータをセルフプレイで評価する。
 * ボタン（SB）側の 1 ハンドあたりの収支を表示する。実際のヘッズアップでも
 * ボタンは有利だが、極端に大きい値は戦略が偏っている（片方が搾取されている）サイン。
 *
 *   npx tsx scripts/tune-cpu.ts [hands=20000]
 */
import { TUNE } from '../src/game/cpu';
import { playout } from '../src/game/ev';
import { BB, newHand } from '../src/game/holdem';
import { mulberry32 } from '../src/engine/rng';

const N = Number(process.argv[2] ?? 20000);
const grid = [
  { callBase: 0.5, callSlope: 0.12, bluffFreq: 0.15 },
  { callBase: 0.55, callSlope: 0.12, bluffFreq: 0.15 },
  { callBase: 0.5, callSlope: 0.12, bluffFreq: 0.25 },
  { callBase: 0.55, callSlope: 0.15, bluffFreq: 0.25 },
  { callBase: 0.6, callSlope: 0.15, bluffFreq: 0.3 },
];
for (const g of grid) {
  Object.assign(TUNE, g);
  const rng = mulberry32(9);
  let sum = 0, sq = 0;
  for (let i = 0; i < N; i++) { const v = (playout(newHand(100, 0, rng), rng).stacks[0] - 100 * BB) / BB; sum += v; sq += v * v; }
  const m = sum / N;
  console.log(JSON.stringify(g), `button ${m.toFixed(3)} ± ${Math.sqrt((sq / N - m * m) / N).toFixed(3)} bb/hand`);
}
