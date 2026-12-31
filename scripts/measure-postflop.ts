/**
 * フロップへ進んだ後、手札ごとに実際どれだけ取れるかを測り、src/solver/table.ts の見積もり（FLOP_GUESSES）の数字を決める。
 *   npm run measure:postflop
 * ランダムなターンの場を本物のソルバーで解き、「最後までチェックしたときの取り分」との差を、手札どうしの勝率の式で当てはめる。
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CLASS_COMBOS, COMBO_CLASS, HAND_CLASSES, classByLabel, classWeights, rangeFromClassWeights, type Range } from '../src/engine/range';
import { mulberry32 } from '../src/engine/rng';
import { PostflopSolver, type PostflopConfig } from '../src/solver/postflop';
import { EQUITY, N, WEIGHTS } from '../src/solver/pushfold';
import { playability, STRENGTH } from '../src/solver/table';

const SECONDS = 65;
const order = [...STRENGTH.keys()].sort((a, b) => STRENGTH[b] - STRENGTH[a]);
/** 強い方から share の割合と、extra の手札 */
const top = (share: number, extra = ''): Range => {
  const w = Array<number>(N).fill(0);
  let n = 0;
  for (const h of order) { if (n >= share * 1326) break; w[h] = 1; n += CLASS_COMBOS[h].length; }
  for (const l of extra.split(' ').filter(Boolean)) w[classByLabel(l)!] = 1;
  return rangeFromClassWeights(w);
};
const SMALL = '65s 54s 76s 87s 98s T9s T8s 97s J9s A2s 33 22 44', BLUFF = 'A5s A4s A3s K9s Q9s J9s T9s 98s 87s 76s';
/** 先に行動する人と後の人のレンジ、ポット、残りのチップ */
const SPOTS: [Range, Range, number, number][] = [
  [top(0.5, SMALL), top(0.3, SMALL), 5.5, 18], // 20bb: レイズに BB がコール
  [top(0.3, SMALL), top(0.2, SMALL), 5.5, 18], // 20bb: レイズに後ろの席がコール
  [top(0.08, BLUFF), top(0.22, SMALL), 12, 15], // 20bb: レイズ返しにコール（返した人が先）
  [top(0.22, SMALL), top(0.08, BLUFF), 12, 15], // 20bb: レイズ返しにコール（返した人が後）
  [top(0.5, SMALL), top(0.3, SMALL), 5.5, 13], // 15bb
  [top(0.7), top(0.8), 3, 19], // SB がコールだけ
  [top(0.5, SMALL), top(0.3, SMALL), 5.5, 38], // 40bb: レイズに BB がコール
  [top(0.1, BLUFF), top(0.22, SMALL), 16.5, 33], // 40bb: レイズ返しにコール
  [top(0.5, SMALL), top(0.25, SMALL), 5.6, 57.7], // 60bb: レイズに BB がコール
  [top(0.5, SMALL), top(0.25, SMALL), 5.6, 97.7], // 100bb: レイズに BB がコール
  [top(0.1, BLUFF), top(0.2, SMALL), 23, 49], // 60bb: レイズ返しにコール
];
type Row = [spot: number, player: number, cls: number, count: number, value: number, checkdown: number];

function measure(spot: number, seed: number): Row[] {
  const [oop, ip, pot, stack] = SPOTS[spot], random = mulberry32(seed * 1000 + spot + 1), rows: Row[] = [], t0 = performance.now();
  while (performance.now() - t0 < SECONDS * 1000) {
    const board: number[] = [];
    while (board.length < 4) { const c = Math.floor(random() * 52); if (!board.includes(c)) board.push(c); }
    const config: PostflopConfig = { board, ranges: [oop, ip], pot, stack, betSizes: [stack > 8 * pot ? 1 : 0.5], raiseSize: 0.6, maxRaises: stack > 8 * pot ? 2 : 1 }; // 深いときは大きく賭けないと、チップを全部入れる勝負にならない
    const real = new PostflopSolver(config), check = new PostflopSolver({ ...config, stack: 0 });
    real.solve(80, 0.01);
    check.step();
    for (const p of [0, 1] as const) {
      const v = real.handValues(p), e = check.handValues(p);
      real.hands[p].forEach((c, i) => rows.push([spot, p, COMBO_CLASS[c], 1, v[i] / pot, e[i] / pot]));
    }
  }
  return rows;
}

const pair = (h: number) => Number(HAND_CLASSES[h].label.length === 2);
/** 当てはめる式の部品（h から見た、相手 j との差）。入れ替えると符号が逆になるので、2 人の合計はいつもポットと同じ。 */
const PARTS = [(h: number, j: number) => EQUITY[h * N + j] - 0.5, (h: number, j: number) => (EQUITY[h * N + j] - 0.5) ** 3, (h: number, j: number) => playability(h) - playability(j), (h: number, j: number) => pair(h) - pair(j)];

function fit(rows: Row[]) {
  const k = PARTS.length + 1, A = Array.from({ length: k }, () => Array<number>(k + 1).fill(0));
  const by = new Map<string, Row>();
  for (const r of rows) { const key = r.slice(0, 3).join(), s = by.get(key); if (s) { s[3] += r[3]; s[4] += r[4]; s[5] += r[5]; } else by.set(key, [...r]); }
  const points = [...by.values()].map(([spot, p, h, n, v, e]) => {
    const foe = classWeights(p ? SPOTS[spot][0] : SPOTS[spot][1]), w = Array.from({ length: N }, (_, j) => foe[j] * WEIGHTS[h * N + j]), total = w.reduce((a, b) => a + b, 0);
    return { spot, h, n, y: (v - e) / n, x: [...PARTS.map((f) => w.reduce((s, m, j) => s + (m ? m * f(h, j) : 0), 0) / total), p ? 1 : -1] };
  });
  for (const { n, x, y } of points) for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) A[i][j] += n * x[i] * x[j]; A[i][k] += n * x[i] * y; }
  for (let i = 0; i < k; i++) for (let r = 0; r < k; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c <= k; c++) A[r][c] -= f * A[i][c]; }
  const c = A.map((r, i) => r[k] / r[i]);
  console.log(`勝率の差 ${c[0].toFixed(3)}、その 3 乗 ${c[1].toFixed(3)}、打ちやすさ ${c[2].toFixed(3)}、ペア ${c[3].toFixed(3)}、位置 ${c[4].toFixed(3)}`);
  const sum = (f: (p: (typeof points)[number]) => number, list = points) => list.reduce((s, p) => s + p.n * f(p), 0) / list.reduce((s, p) => s + p.n, 0);
  const guess = (p: (typeof points)[number]) => p.x.reduce((s, x, i) => s + x * c[i], 0);
  SPOTS.forEach((_, spot) => {
    const list = points.filter((p) => p.spot === spot);
    const slope = sum((p) => p.y * guess(p), list) / sum((p) => guess(p) ** 2, list);
    console.log(`場面 ${spot}: 見積もりの ${slope.toFixed(2)} 倍、平均のずれ ${Math.sqrt(sum((p) => (p.y - guess(p)) ** 2, list)).toFixed(3)}（見積もりなしなら ${Math.sqrt(sum((p) => p.y ** 2, list)).toFixed(3)}）`,
      ['AA', 'KK', 'TT', '77', '22', 'AKo', 'A5s', 'KQs', 'JTs', '76s', 'K5s'].flatMap((l) => list.filter((p) => HAND_CLASSES[p.h].label === l).map((p) => `${l} ${p.y.toFixed(2)}→${guess(p).toFixed(2)}`)).join(' '));
  });
}

const [job, seed, file] = process.argv.slice(2);
if (job === 'fit') fit(process.argv.slice(3).flatMap((f) => readFileSync(f, 'utf8').trim().split('\n').map((l) => l.split(',').map(Number) as Row)));
else if (job) writeFileSync(file, measure(Number(job), Number(seed)).map((r) => r.join(',')).join('\n'));
else {
  const dir = mkdtempSync(join(tmpdir(), 'gto-lab-measure-'));
  const files = await Promise.all(SPOTS.flatMap((_, s) => (s < 4 ? [1, 2] : [1]).map(async (n) => {
    const out = join(dir, `${s}-${n}.csv`);
    await promisify(execFile)(process.execPath, ['--import', 'tsx', process.argv[1], String(s), String(n), out]);
    return readFileSync(out, 'utf8').trim().split('\n').map((l) => l.split(',').map(Number) as Row);
  })));
  fit(files.flat());
}
