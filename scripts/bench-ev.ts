/**
 * EV 解析（レンジ推定＋ロールアウト）の速度を測る。
 *   npx tsx scripts/bench-ev.ts [players=2]
 */
import { formatCards } from '../src/engine/cards';
import { mulberry32 } from '../src/engine/rng';
import { policy, sample } from '../src/game/cpu';
import { analyze, type CpuDecision } from '../src/game/ev';
import { applyAction, newHand, options } from '../src/game/holdem';

const n = Number(process.argv[2] ?? 2);
const rng = mulberry32(5);
// CPU 同士で、席 0（プレイヤー）がフロップでベットに直面する場面まで進める。
for (let attempt = 0; attempt < 500; attempt++) {
  let s = newHand(n, 100, 1 % n, rng);
  const hist: CpuDecision[] = [];
  while (!s.done && !(s.toAct === 0 && s.street >= 1)) {
    const o = options(s);
    const c = s.toAct === 0 ? o.findIndex((x) => x.action.type === 'call' || x.action.type === 'check') : sample(policy(s, o), rng);
    if (s.toAct !== 0) hist.push({ state: s, choice: c });
    s = applyAction(s, o[c].action, rng);
  }
  if (s.done) continue;
  console.log(`${n} 人・相手 ${s.folded.filter((f, i) => !f && i !== 0).length} 人が残った ${['', 'フロップ', 'ターン', 'リバー'][s.street]}の場面: 手札 ${formatCards(s.holes[0])} / ボード ${formatCards(s.board)}`);
  for (const r of [500, 1500]) {
    const t0 = performance.now();
    const a = analyze(s, 0, hist, r, 1);
    console.log(`  ${r} rollouts: ${(performance.now() - t0).toFixed(0)} ms`, a.options.map((o) => `${o.id}:${o.ev.toFixed(2)}±${o.stdErr.toFixed(2)}`).join(' '), `eq ${a.equity.toFixed(2)}`);
  }
  break;
}
