/** EV 解析（レンジ推定＋ロールアウト）の速度を測る。 */
import { analyze } from '../src/game/ev';
import { applyAction, newHand, options } from '../src/game/holdem';
import { mulberry32 } from '../src/engine/rng';

const rng = mulberry32(5);
let s = newHand(100, 1, rng);
const hist = [];
// CPU (button) opens, hero calls, flop: CPU bets 66%
hist.push({ state: s, choice: options(s).findIndex((o) => o.id === 'open25') });
s = applyAction(s, options(s).find((o) => o.id === 'open25')!.action, rng);
s = applyAction(s, { type: 'call' }, rng);
s = applyAction(s, { type: 'check' }, rng); // hero (BB) checks
hist.push({ state: s, choice: options(s).findIndex((o) => o.id === 'b66') });
s = applyAction(s, options(s).find((o) => o.id === 'b66')!.action, rng);
for (const n of [1000, 3000]) {
  const t0 = performance.now();
  const a = analyze(s, 0, hist, n, 1);
  console.log(`${n} rollouts: ${(performance.now() - t0).toFixed(0)} ms`, a.options.map((o) => `${o.id}:${o.ev.toFixed(2)}±${o.stdErr.toFixed(2)}`).join(' '), `eq ${a.equity.toFixed(2)} combos ${a.rangeCombos.toFixed(0)}`);
}
