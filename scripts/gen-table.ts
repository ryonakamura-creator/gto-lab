/**
 * 6 人テーブルのプリフロップの答えを計算して、src/data/table-preflop.json に書き出す。
 *   npm run gen:table
 */
import { writeFileSync } from 'node:fs';
import { CLASS_COMBOS } from '../src/engine/range';
import { FLOP_GUESSES, TableSolver, type NodeAnswer } from '../src/solver/table';

/** 相手の行動がこれより少ない場面は、出題しない（めったに起きず、答えも粗い）。 */
const MIN_SHARE = 0.03;
/** 見積もりを変えたとき、同じ手が「ほぼ最善」から「はっきり損」（どちらも bb）に変わる手札は、出題しない。 */
const FINE = 0.1, WRONG = 0.25;
const share = (a: NodeAnswer, move: number) => {
  let w = 0, x = 0;
  a.reach.forEach((r, h) => { const c = r * CLASS_COMBOS[h].length; w += c; x += c * a.freq[h][move]; });
  return w > 0 ? x / w : 0;
};
const pct = (xs: number[]) => xs.map((x) => Math.round(x * 100));

const stacks = ([[10, false], [15, true], [20, true]] as const).map(([stack, small]) => {
  const t0 = performance.now();
  const solved = (small ? FLOP_GUESSES : FLOP_GUESSES.slice(0, 1)).map((flop) => {
    const solver = new TableSolver({ stack, ante: 1, small, flop });
    solver.iterate(150);
    return { gap: solver.gap(), nodes: new Map(solver.answers().map((a) => [a.id, a])) };
  });
  const main = solved[0].nodes;
  const nodes = [...main.values()].filter((a) => {
    const [kind, i, j] = a.id.split(':');
    // SB が最初に仕掛ける場面は、本当は細かいレイズの使い分けが多く、この簡単な木では答えが粗いので出さない
    if (kind === 'open') return !small || i !== '4';
    if (kind === 'raise' || kind === 'shove') { const o = main.get(`open:${i}`)!; return share(o, o.moves.indexOf(kind === 'raise' ? 'raise' : 'allin')) >= MIN_SHARE; }
    if (kind === 'reshove') return i !== '4' && share(main.get(`raise:${i}:${j}`)!, 2) >= MIN_SHARE;
    return false;
  }).map((a) => ({
    id: a.id, player: a.player, moves: a.moves,
    freq: a.freq.map(pct), ev: a.ev.map((e) => e.map((x) => Math.round(x * 100) / 100)), reach: pct(a.reach),
    ...(a.equity && { equity: pct(a.equity) }), ...(a.allIn && { folds: pct(a.allIn.folds), called: pct(a.allIn.called) }),
    sure: a.ev.map((e, h) => {
      const losses = solved.map((x) => { const v = x.nodes.get(a.id)!.ev[h]; return v.map((y) => Math.max(...v) - y); });
      return e.every((_, m) => !(losses.some((l) => l[m] <= FINE) && losses.some((l) => l[m] > WRONG))) ? 1 : 0;
    }).join(''),
  }));
  const asked = nodes.map((n) => [...n.sure].filter((x) => x === '1').length / 169);
  console.log(`${stack}bb: ${nodes.length} 場面、ずれ ${solved.map((s) => s.gap.toFixed(4)).join(' / ')}bb、答えがぶれない手札 ${(asked.reduce((a, b) => a + b, 0) / asked.length * 100).toFixed(0)}%、${((performance.now() - t0) / 1000).toFixed(1)} 秒`);
  return { stack, nodes };
});
const text = JSON.stringify({ ante: 1, raise: 2, stacks });
writeFileSync(new URL('../src/data/table-preflop.json', import.meta.url), text + '\n');
console.log(`${(text.length / 1024).toFixed(0)}KB`);
