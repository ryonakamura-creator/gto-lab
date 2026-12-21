/**
 * CPU 同士を対戦させて、プレイの傾向を数字で確認する。
 *
 * - VPIP（自分からお金を入れて参加した割合）・PFR（プリフロップでレイズした割合）
 * - プリフロップでオープンに対して降りた割合
 * - フロップ以降、ベットに対して降りた割合（ベットサイズ別）と、理論上の目安 MDF との比較
 *   MDF（ミニマム・ディフェンス頻度）= ポット /（ポット + ベット）。これより大きく降りると、
 *   どんな手でもベットすれば儲かってしまう（ブラフし放題）。
 * - ポジションごとの収支（bb/100 ハンド）
 *
 *   npx tsx scripts/cpu-stats.ts [players=6] [hands=20000]
 */
import { mulberry32 } from '../src/engine/rng';
import { TUNE, policy, sample, setCpuStyle, type CpuStyle } from '../src/game/cpu';
import { BB, STREET_NAMES, applyAction, newHand, options, pot, positionName, raisesThisStreet, toCall } from '../src/game/holdem';

const n = Number(process.argv[2] ?? 6);
const N = Number(process.argv[3] ?? 20000);
const rng = mulberry32(7);
// 例: TUNE='{"callBase":0.42}' npx tsx scripts/cpu-stats.ts でパラメータを試せる
// 例: STYLE=loose npx tsx scripts/cpu-stats.ts 5 で練習向けのタイプを測れる
if (process.env.STYLE) setCpuStyle(process.env.STYLE as CpuStyle);
if (process.env.TUNE) Object.assign(TUNE, JSON.parse(process.env.TUNE));

const vpip = new Array(n).fill(0), pfr = new Array(n).fill(0), profit = new Array(n).fill(0);
let facingOpen = 0, foldOpen = 0;
const buckets = ['〜40%', '40〜80%', '80%〜'];
const faced = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], folded = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
const mdfSum = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
let showdowns = 0, sawFlop = 0;

for (let h = 0; h < N; h++) {
  const button = h % n;
  let s = newHand(n, 100, button, rng);
  const vol = new Array(n).fill(false), raised = new Array(n).fill(false);
  while (!s.done) {
    const p = s.toAct, o = options(s);
    const a = o[sample(policy(s, o), rng)].action;
    const tc = toCall(s);
    if (s.street === 0) {
      if (a.type === 'call' || a.type === 'raise') vol[p] = true;
      if (a.type === 'raise') raised[p] = true;
      if (raisesThisStreet(s) === 1 && tc > 0) { facingOpen++; if (a.type === 'fold') foldOpen++; }
    } else if (tc > 0) {
      const before = pot(s) - tc; // ベット前のポット（概算）
      const ratio = tc / Math.max(before, 1);
      const b = ratio <= 0.4 ? 0 : ratio <= 0.8 ? 1 : 2;
      faced[s.street][b]++; mdfSum[s.street][b] += before / (before + tc);
      if (a.type === 'fold') folded[s.street][b]++;
    }
    const wasPre = s.street === 0;
    s = applyAction(s, a, rng);
    if (wasPre && s.street > 0 && !s.done) sawFlop++;
  }
  if (s.showdown) showdowns++;
  for (let i = 0; i < n; i++) {
    const pos = (i - button + n) % n;
    profit[pos] += (s.stacks[i] - 100 * BB) / BB;
    if (vol[i]) vpip[pos]++;
    if (raised[i]) pfr[pos]++;
  }
}

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(0)}%` : '—');
console.log(`${n} 人 × ${N} ハンド`);
console.log('\nポジション  VPIP  PFR   収支(bb/100)');
for (let pos = 0; pos < n; pos++) {
  const name = positionName({ n, button: 0 }, pos).padEnd(8);
  console.log(`${name}  ${pct(vpip[pos], N).padStart(4)}  ${pct(pfr[pos], N).padStart(4)}  ${((profit[pos] / N) * 100).toFixed(1).padStart(7)}`);
}
console.log(`\nオープンに対するフォールド率: ${pct(foldOpen, facingOpen)}（${facingOpen} 回）`);
console.log(`フロップを見た割合: ${pct(sawFlop, N)} / ショーダウン: ${pct(showdowns, N)}`);
console.log('\nベットに対するフォールド率（目安は 1 − MDF。これより大きいと降りすぎ）');
for (let st = 1; st <= 3; st++) {
  const row = buckets.map((b, i) => `${b}: ${pct(folded[st][i], faced[st][i])}（目安 ${faced[st][i] ? ((1 - mdfSum[st][i] / faced[st][i]) * 100).toFixed(0) : '—'}%）`);
  console.log(`  ${STREET_NAMES[st]}  ${row.join('  ')}`);
}
