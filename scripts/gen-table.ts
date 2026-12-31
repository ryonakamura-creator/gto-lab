/**
 * 6 人テーブルのプリフロップの答えを計算して、src/data/table-preflop.json に書き出す。
 *   npm run gen:table
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CLASS_COMBOS } from '../src/engine/range';
import { FLOP_GUESSES, TableSolver, threeBet, type NodeAnswer } from '../src/solver/table';
import { tripleTable } from '../src/solver/triple';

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

const STACKS = [10, 15, 20, 30, 40];
/** 10bb はオールインかフォールドだけなので、見積もりがいらない */
const TASKS = STACKS.flatMap((stack): [stack: number, small: boolean, guess: 0 | 1 | 2][] => (stack === 10 ? [[stack, false, 0]] : ([0, 1, 2] as const).map((g) => [stack, true, g])));
interface Solved { gap: number; answers: NodeAnswer[] }

// ---- 重い計算は、このスクリプト自身を何個も同時に動かして分担する ----
const PARTS = 10, DEALS = 200, ITERATIONS = 100, AT_ONCE = 7;
const dir = join(tmpdir(), `gto-lab-table-${DEALS}`), at = (name: string) => join(dir, name);
const [job, no] = process.argv.slice(2);
const spawn = (kind: string, n: number) => promisify(execFile)(process.execPath, ['--import', 'tsx', process.argv[1], kind, String(n)]);
const bytes = (x: Float32Array) => new Uint8Array(x.buffer);
const floats = (file: string) => { const b = readFileSync(at(file)); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };

if (job === 'triple') {
  writeFileSync(at(`hero-${no}`), bytes(tripleTable(DEALS, Number(no), PARTS).hero));
} else if (job === 'solve') {
  const [stack, small, guess] = TASKS[Number(no)];
  const solver = new TableSolver({ stack, ante: 1, small, flop: FLOP_GUESSES[guess], triple: { hero: floats('hero') } });
  solver.iterate(ITERATIONS);
  writeFileSync(at(`solved-${no}.json`), JSON.stringify({ gap: solver.gap(), answers: solver.answers() } satisfies Solved));
} else await main(job === 'build');

async function solveAll() {
  // 3 人の取り分の表は、スタックが変わっても同じなので、一度作ったら使い回す
  if (!existsSync(at('hero'))) {
    await Promise.all(Array.from({ length: PARTS }, (_, k) => spawn('triple', k)));
    const sum = floats('hero-0').slice();
    for (let k = 1; k < PARTS; k++) floats(`hero-${k}`).forEach((x, i) => { sum[i] += x; });
    writeFileSync(at('hero'), bytes(sum));
  }
  // メモリと CPU を使いすぎないよう、同時に解く数を決めておく
  const left = TASKS.map((_, n) => n).reverse();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let n = left.shift(); n !== undefined; n = left.shift()) await spawn('solve', n); }));
}

/** build だけなら、前に解いた結果から書き出しだけをやり直す（npm run gen:table build） */
async function main(onlyBuild: boolean) {
  mkdirSync(dir, { recursive: true });
  if (!onlyBuild) await solveAll();
  const all = TASKS.map((t, n) => ({ task: t, ...(JSON.parse(readFileSync(at(`solved-${n}.json`), 'utf8')) as Solved) }));
  const stacks = STACKS.map((stack) => build(stack, all.filter((x) => x.task[0] === stack)));
  const text = JSON.stringify({ ante: 1, stacks });
  writeFileSync(new URL('../src/data/table-preflop.json', import.meta.url), text + '\n');
  console.log(`${(text.length / 1024).toFixed(0)}KB`);
}

function build(stack: number, runs: Solved[]) {
  const small = stack > 10;
  const solved = runs.map((r) => ({ gap: r.gap, nodes: new Map(r.answers.map((a) => [a.id, a])) }));
  const main = solved[0].nodes;
  /** その行動が、出題してよいくらい起きるか */
  const often = (id: string, move: string) => { const a = main.get(id); return !!a && a.moves.includes(move as never) && share(a, a.moves.indexOf(move as never)) >= MIN_SHARE; };
  const nodes = [...main.values()].filter((a) => {
    const [kind, i, j, k] = a.id.split(':'), raised = kind === 'shove' ? 'allin' : 'raise';
    // SB が最初に仕掛ける場面は、本当は細かいレイズの使い分けが多く、この簡単な木では答えが粗いので出さない
    if (kind === 'open') return !small || i !== '4';
    if (kind === 'raise' || kind === 'shove') return often(`open:${i}`, raised) && (k === undefined || (a.id.split(':').length === 4 && often(`${kind}:${i}:${j}`, 'call')));
    // 小さいレイズ返しを受ける場面は、このスタックではめったに起きない（どの席でも 2% ほど）ので出さない
    if (kind === 'reshove') return i !== '4' && often(`raise:${i}:${j}`, 'allin');
    return false;
  }).map((a) => ({
    id: a.id, player: a.player, moves: a.moves, seen: Number(a.seen.toPrecision(3)),
    ...(a.moves.includes('raise') && { to: a.id.startsWith('open') ? 2 : threeBet(a.id.split(':').length - 3, stack) }),
    freq: a.freq.map(pct), ev: a.ev.map((e) => e.map((x) => Math.round(x * 100) / 100)), reach: pct(a.reach),
    ...(a.equity && { equity: pct(a.equity) }), ...(a.allIn && { folds: pct(a.allIn.folds), called: pct(a.allIn.called) }),
    sure: a.ev.map((e, h) => {
      const losses = solved.map((x) => { const v = x.nodes.get(a.id)!.ev[h]; return v.map((y) => Math.max(...v) - y); });
      // 深いスタックで「小さいレイズ返しよりオールインがいい」と出る手札は、フロップから先の見積もりしだいなので、採点しない
      const raise = a.moves.indexOf('raise'), shove = a.moves.indexOf('allin'), best = Math.max(...e);
      if (stack > 20 && a.id.startsWith('raise') && e[shove] === best && best - e[raise] > FINE && e.every((x, m) => m === shove || x <= e[raise])) return 0;
      return e.every((_, m) => !(losses.some((l) => l[m] <= FINE) && losses.some((l) => l[m] > WRONG))) ? 1 : 0;
    }).join(''),
  }));
  const asked = nodes.map((n) => [...n.sure].filter((x) => x === '1').length / 169);
  console.log(`${stack}bb: ${nodes.length} 場面、ずれ ${solved.map((s) => s.gap.toFixed(4)).join(' / ')}bb、答えがぶれない手札 ${(asked.reduce((a, b) => a + b, 0) / asked.length * 100).toFixed(0)}%`);
  return { stack, nodes };
}
