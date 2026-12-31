/**
 * 8 人テーブルのプリフロップの答えを計算して、src/data/table/ に、スタックごとのファイルで書き出す。
 *   npm run gen:table
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CLASS_COMBOS } from '../src/engine/range';
import { FLOP_GUESSES, TableSolver, type NodeAnswer } from '../src/solver/table';
import { SB, STACKS, canOpenShove, gradePot } from '../src/solver/sizes';
import { tripleTable } from '../src/solver/triple';

/** 途中の行動がこれより少ない割合でしか選ばれない場面と、全体でこれより起きにくい場面は、出題しない（めったに起きず、答えも粗い）。 */
const MIN_SHARE = 0.03, MIN_SEEN = 0.0005;
/** 見積もりを変えたとき、同じ手が「ほぼ最善」から「はっきり損」（どちらも bb）に変わる手札は、出題しない。 */
const FINE = 0.1, WRONG = 0.25;
/** ブラインド以外の席で、レイズ返しがコールよりこれだけ得なら、信用して採点する（bb） */
const TRUST = 2.5;
const share = (a: NodeAnswer, move: number) => {
  let w = 0, x = 0;
  a.reach.forEach((r, h) => { const c = r * CLASS_COMBOS[h].length; w += c; x += c * a.freq[h][move]; });
  return w > 0 ? x / w : 0;
};
/** 答えた後の続きだけに使う場面の割合。最後の選択肢を除いて、手札 1 つを 1 文字（0〜z = 0〜100%）にする。 */
const short = (a: NodeAnswer) => a.moves.slice(1).map((_, m) => a.freq.map((f) => Math.round(f[m] * 35).toString(36)).join(''));
const pct = (xs: number[]) => xs.map((x) => Math.round(x * 100));

const TASKS = STACKS.flatMap((stack) => FLOP_GUESSES.map((flop) => ({ stack, flop })));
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
  const solver = new TableSolver({ ...TASKS[Number(no)], ante: 1, small: true, triple: { hero: floats('hero') } });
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

/** build だけなら、前に解いた結果から書き出しだけをやり直す（npm run gen:table build）。スタックを続けて書くと、そのスタックだけ */
async function main(onlyBuild: boolean) {
  mkdirSync(dir, { recursive: true });
  if (!onlyBuild) await solveAll();
  for (const stack of STACKS.filter((s) => !no || s === Number(no))) {
    const runs = TASKS.flatMap((t, n) => (t.stack === stack ? [JSON.parse(readFileSync(at(`solved-${n}.json`), 'utf8')) as Solved] : []));
    writeFileSync(new URL(`../src/data/table/${stack}.json`, import.meta.url), JSON.stringify(build(stack, runs)) + '\n');
  }
}

function build(stack: number, runs: Solved[]) {
  const solved = runs.map((r) => new Map(r.answers.map((a) => [a.id, a]))), main = solved[0];
  // 最初の場面からたどり、途中でめったに選ばれない行動を通る場面を除く
  const usual: NodeAnswer[] = [], asks = new Set<string>(), visit = (id: string, ask: boolean) => {
    const a = main.get(id)!;
    if (a.seen < MIN_SEEN) return;
    // SB が最初に仕掛ける場面は、浅いスタックでは細かい使い分けが多く、この簡単な木だとオールインが多く出すぎるので出さない
    // もう 2 人が参加していて、3 人までの計算ではコールを選べない場面と、その先も出さない
    const whole = a.moves.includes('call') || a.moves.includes('check') || !a.foes.length;
    usual.push(a);
    if (ask && whole && (id !== 'open:6' || !canOpenShove(stack))) asks.add(id);
    a.next.forEach((n, m) => { if (n && (a.moves[m] === 'fold' || share(a, m) >= MIN_SHARE)) visit(n, ask && (whole || a.moves[m] === 'fold')); });
  };
  visit('open:0', true);
  // 答えた後の続きで使う場面。誰も来ないはずの場面は、答えが決まっていないので入れない
  const have = new Set(usual.map((a) => a.id)), rest: NodeAnswer[] = [], follow = (id: string) => {
    const a = main.get(id)!;
    if (have.has(id) || a.seen < 1e-7) return;
    have.add(id);
    rest.push(a);
    a.next.forEach((n, m) => { if (n && (a.moves[m] === 'fold' || share(a, m) >= MIN_SHARE)) follow(n); });
  };
  for (const a of usual) if (asks.has(a.id)) for (const n of a.next) if (n) follow(n);
  const nodes = usual.map((a) => {
    // フロップへ進むことがある大きいポットでは、見積もりの誤差も大きいので、その分だけ基準をゆるめる（画面の採点と同じ）
    const wide = gradePot(a.line, stack) / 5;
    const raise = a.moves.indexOf('raise'), shove = a.moves.indexOf('allin');
    return {
      id: a.id, player: a.player, line: a.line, moves: a.moves, next: a.next, seen: Number(a.seen.toPrecision(3)), ...(raise >= 0 && { to: a.to }),
      freq: a.freq.map(pct), ev: a.ev.map((e) => e.map((x) => Math.round(x * 100) / 100)), reach: pct(a.reach),
      ...(a.equity && { equity: pct(a.equity) }), ...(a.allIn && { folds: pct(a.allIn.folds), called: pct(a.allIn.called) }),
      sure: a.ev.map((e, h) => {
        if (!asks.has(a.id)) return 0;
        const losses = solved.map((x) => { const v = x.get(a.id)!.ev[h]; return v.map((y) => Math.max(...v) - y); }), best = Math.max(...e);
        // よく選ばれるのに損と出る手札は、まだ計算が落ち着いていないので出題しない
        if (a.freq[h].some((f, m) => f > 0.2 && best - e[m] > 0.9 * FINE * wide)) return 0;
        // 「小さいレイズ返しよりオールインがいい」と出る手札は、フロップから先の見積もりしだいなので、採点しない
        if (stack > 12 && a.foes.length && raise >= 0 && shove >= 0 && e[shove] === best && best - e[raise] > FINE && e.every((x, m) => m === shove || x <= e[raise])) return 0;
        // ブラインド以外の席では、コールもできる手札のレイズ返しを、動画の値より約 1bb 高く見積もっている。差が小さいときは、コールを不正解にしない
        const call = a.moves.indexOf('call');
        if (a.id.startsWith('raise') && a.player < SB && e[call] > FINE && best - e[call] > FINE && best - e[call] < TRUST) return 0;
        // GTO は使わないはずのオールインが一番いいと出る手札も、同じ理由で採点しない
        if (a.probe >= 0 && e[a.probe] === best) return 0;
        return e.every((_, m) => !(losses.some((l) => l[m] <= FINE * wide) && losses.some((l) => l[m] > WRONG * wide))) ? 1 : 0;
      }).join(''),
    };
  });
  const asked = nodes.filter((n) => asks.has(n.id)).map((n) => [...n.sure].filter((x) => x === '1').length / 169);
  console.log(`${stack}bb: ${asked.length} 場面（続きだけの ${rest.length} 場面）、ずれ ${runs.map((r) => r.gap.toFixed(4)).join(' / ')}bb、答えがぶれない手札 ${(asked.reduce((a, b) => a + b, 0) / asked.length * 100).toFixed(0)}%`);
  return { ante: 1, stack, nodes, rest: rest.map((a) => ({ id: a.id, player: a.player, moves: a.moves, next: a.next, ...(a.moves.includes('raise') && { to: a.to }), play: short(a) })) };
}
