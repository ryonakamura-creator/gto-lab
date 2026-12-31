import { CLASS_COMBOS, HAND_CLASSES } from '../engine/range';
import { EQUITY, N, WEIGHTS } from './pushfold';

/**
 * 6 人テーブルの、短いスタックでのプリフロップの均衡（近似）。
 *
 * 全員が同時に戦略を直していく CFR で解く。人数が多いとゲーム木が大きくなりすぎるので、次のように簡単にしている。
 * - 最後まで争うのは 2 人だけ。3 人目がコールで加わる展開は考えない（レイズとコールの後のオールインは考える）
 * - オールインにならずにフロップへ進んだら、そこから先は計算せず、勝率・位置・手札の打ちやすさから取り分を見積もる
 * - フォールドした人の手札が、残りのカードに与える影響は、1 人ずつ別々に考える
 * どれも考えなくてよい 2 人のオールイン勝負では、pushfold.ts と同じ答えになる（テストで確かめている）。
 */
export const SEATS = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'] as const;
const SB = 4, BB = 5, SEAT_COUNT = 6;
const RAISE = 2;

/** 勝率のうち、フロップから先で実際に取れる分の見積もり。base = 弱い手、slope = 強い手ほど増える量、position = 後で行動する人の得。 */
export interface FlopGuess { base: number; slope: number; position: number }
/** 真ん中の見積もりで出題し、残りの 2 つでも答えが変わらない手札だけを問題にする。 */
export const FLOP_GUESSES: readonly [FlopGuess, FlopGuess, FlopGuess] = [
  { base: 0.3, slope: 1.4, position: 0.3 }, { base: 0.35, slope: 1.1, position: 0.25 }, { base: 0.25, slope: 1.5, position: 0.35 },
];

export type TableMove = 'fold' | 'check' | 'call' | 'raise' | 'allin';
export interface TableConfig {
  stack: number;
  /** BB が 1 人で払うアンティ（最初からポットにある） */
  ante: number;
  /** 2bb のレイズ、コール、SB のリンプを使うか。false ならオールインかフォールドだけ */
  small: boolean;
  /** フロップから先の取り分の見積もり方 */
  flop?: FlopGuess;
  /** 最初に行動する席（それより前の席はいない） */
  first?: number;
}

interface ActNode { type: 'act'; id: string; player: number; moves: TableMove[]; next: Node[]; regret: Float64Array; sum: Float64Array }
interface EndNode { type: 'end'; winner: number; paid: number[] }
interface DuelNode { type: 'duel'; a: number; b: number; paid: number[]; allIn: boolean }
type Node = ActNode | EndNode | DuelNode;

/** ランダムな手札への勝率（手札の強さの目安）。 */
const STRENGTH = Float64Array.from({ length: N }, (_, i) => {
  let e = 0, w = 0;
  for (let j = 0; j < N; j++) { e += WEIGHTS[i * N + j] * EQUITY[i * N + j]; w += WEIGHTS[i * N + j]; }
  return e / w;
});
/** フロップから先で、勝率のうちどれだけを実際に取れるか。強い手、スーテッド、つながった手ほど大きい。 */
const realize = (guess: FlopGuess) => HAND_CLASSES.map((h, i) => {
  const [a, b] = CLASS_COMBOS[i][0].map((c) => c >> 2), gap = Math.abs(a - b);
  const suited = h.label.endsWith('s'), near = gap === 0 ? 0.04 : Math.max(0, 0.08 - 0.02 * (gap - 1)) * (suited ? 1 : 0.5);
  return Math.min(1.1, guess.base + guess.slope * (STRENGTH[i] - 0.35) + (suited ? 0.12 : 0) + near);
});

/** 行の手札から見た、1 組あたりの重み（合計 1）と、重み × 勝率。 */
const MASS = new Float64Array(N * N), WIN = new Float64Array(N * N);
for (let i = 0; i < N; i++) {
  const total = CLASS_COMBOS[i].length * 1225;
  for (let j = 0; j < N; j++) { MASS[i * N + j] = WEIGHTS[i * N + j] / total; WIN[i * N + j] = MASS[i * N + j] * EQUITY[i * N + j]; }
}

function times(m: Float64Array, v: Float64Array): Float64Array {
  const out = new Float64Array(N);
  for (let j = 0; j < N; j++) {
    const x = v[j];
    if (x > 0) for (let i = 0; i < N; i++) out[i] += m[j * N + i] * x;
  }
  return out;
}
const transpose = (m: Float64Array) => { const t = new Float64Array(N * N); for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) t[j * N + i] = m[i * N + j]; return t; };
const MASS_T = transpose(MASS), WIN_T = transpose(WIN);

export interface NodeAnswer {
  id: string; player: number; moves: TableMove[];
  /** [手札の種類][選択肢] */
  freq: number[][];
  /** フォールド（なければチェック）を 0 としたときの EV（bb） */
  ev: number[][];
  /** この場面まで来る割合（手札の種類ごと、0〜1） */
  reach: number[];
  /** 賭けられている場面での、相手のレンジへの勝率 */
  equity: number[] | null;
  /** オールインしたとき、全員が降りる割合と、コールされたときの勝率 */
  allIn: { folds: number[]; called: number[] } | null;
}

export class TableSolver {
  readonly nodes: ActNode[] = [];
  private readonly root: Node;
  private readonly shares = new Map<string, Float64Array>();
  private t = 0;
  private readonly flop: FlopGuess;
  private readonly real: number[];

  constructor(readonly config: TableConfig) {
    this.flop = config.flop ?? FLOP_GUESSES[0];
    this.real = realize(this.flop);
    this.root = this.unopened(config.first ?? 0);
  }

  // ---- ゲーム木 ----
  private act(id: string, player: number, options: [TableMove, () => Node][]): ActNode {
    const k = options.length;
    const node: ActNode = { type: 'act', id, player, moves: options.map((o) => o[0]), next: [], regret: new Float64Array(k * N), sum: new Float64Array(k * N) };
    this.nodes.push(node);
    node.next = options.map((o) => o[1]());
    return node;
  }
  /** 席ごとの、ポットに入れた額。書いていない席はブラインドのまま。 */
  private paid(over: Record<number, number>): number[] { return Array.from({ length: SEAT_COUNT }, (_, s) => over[s] ?? (s === SB ? 0.5 : s === BB ? 1 : 0)); }
  private end(winner: number, over: Record<number, number>): EndNode { return { type: 'end', winner, paid: this.paid(over) }; }
  private duel(a: number, b: number, over: Record<number, number>, allIn: boolean): DuelNode { return { type: 'duel', a, b, paid: this.paid(over), allIn }; }

  private unopened(i: number): Node {
    const { stack, small } = this.config;
    if (i === BB) return this.end(BB, {});
    const options: [TableMove, () => Node][] = [['fold', () => this.unopened(i + 1)]];
    if (small && i === SB) options.push(['call', () => this.limped()]);
    if (small) options.push(['raise', () => this.raised(i, i + 1)]);
    options.push(['allin', () => this.shoved(i, i + 1, { [i]: stack })]);
    return this.act(`open:${i}`, i, options);
  }
  private limped(): Node {
    const S = this.config.stack;
    return this.act('limp', BB, [
      ['check', () => this.duel(SB, BB, { [SB]: 1 }, false)],
      ['allin', () => this.act('limp-shove', SB, [['fold', () => this.end(BB, { [SB]: 1, [BB]: S })], ['call', () => this.duel(SB, BB, { [SB]: S, [BB]: S }, true)]])],
    ]);
  }
  /** i のオールインに、j から順に答える */
  private shoved(i: number, j: number, paid: Record<number, number>): Node {
    if (j > BB) return this.end(i, paid);
    return this.act(`shove:${i}:${j}`, j, [['fold', () => this.shoved(i, j + 1, paid)], ['call', () => this.duel(i, j, { ...paid, [j]: this.config.stack }, true)]]);
  }
  /** i のレイズに、j から順に答える */
  private raised(i: number, j: number): Node {
    if (j > BB) return this.end(i, { [i]: RAISE });
    const S = this.config.stack;
    return this.act(`raise:${i}:${j}`, j, [
      ['fold', () => this.raised(i, j + 1)],
      ['call', () => this.squeeze(i, j, j + 1)],
      ['allin', () => this.act(`reshove:${i}:${j}`, i, [['fold', () => this.end(j, { [i]: RAISE, [j]: S })], ['call', () => this.duel(i, j, { [i]: S, [j]: S }, true)]])],
    ]);
  }
  /** i のレイズに j がコールした後、k から後ろは、オールインだけできる */
  private squeeze(i: number, j: number, k: number): Node {
    if (k > BB) return this.duel(i, j, { [i]: RAISE, [j]: RAISE }, false);
    const S = this.config.stack, id = `${i}:${j}:${k}`;
    return this.act(`squeeze:${id}`, k, [
      ['fold', () => this.squeeze(i, j, k + 1)],
      ['allin', () => this.act(`squeezed:${id}`, i, [
        ['fold', () => this.act(`squeezed2:${id}`, j, [['fold', () => this.end(k, { [i]: RAISE, [j]: RAISE, [k]: S })], ['call', () => this.duel(j, k, { [i]: RAISE, [j]: S, [k]: S }, true)]])],
        ['call', () => this.duel(i, k, { [i]: S, [j]: RAISE, [k]: S }, true)],
      ])],
    ]);
  }

  // ---- 値の計算 ----
  /** p から見た、重み × 取り分の行列（転置済み）。 */
  private share(p: number, q: number, node: DuelNode): Float64Array {
    if (node.allIn) return WIN_T;
    const later = (s: number) => (s + 2) % SEAT_COUNT; // フロップから先の順番（SB が最初）
    const pot = node.paid.reduce((a, b) => a + b, this.config.ante), spr = (this.config.stack - node.paid[p]) / pot;
    const inPosition = later(p) > later(q), k = Math.min(1, spr / 3), key = `${inPosition}:${k.toFixed(3)}`;
    let m = this.shares.get(key);
    if (!m) {
      m = new Float64Array(N * N);
      const real = (h: number, ip: boolean) => 1 + (this.real[h] + (ip ? this.flop.position : 0) - 1) * k;
      for (let h = 0; h < N; h++) for (let j = 0; j < N; j++) {
        const e = EQUITY[h * N + j], mine = e * real(h, inPosition), theirs = (1 - e) * real(j, !inPosition);
        m[j * N + h] = MASS[h * N + j] * mine / (mine + theirs);
      }
      this.shares.set(key, m);
    }
    return m;
  }

  private strategy(node: ActNode, src: Float64Array): Float64Array {
    const k = node.moves.length, out = new Float64Array(k * N);
    for (let h = 0; h < N; h++) {
      let total = 0;
      for (let a = 0; a < k; a++) total += Math.max(0, src[a * N + h]);
      for (let a = 0; a < k; a++) out[a * N + h] = total > 0 ? Math.max(0, src[a * N + h]) / total : 1 / k;
    }
    return out;
  }

  /** 手札ごとの、p の価値（相手がここまで来る確率を掛けた bb）。mass[q] は、p の手札ごとの、q がここまで来る確率。 */
  private walk(node: Node, p: number, reach: Float64Array[], mass: Float64Array[], mode: 'train' | 'average' | 'best', visit?: (n: ActNode, values: Float64Array[], mass: Float64Array[], reach: Float64Array[]) => void): Float64Array {
    const out = new Float64Array(N);
    if (node.type !== 'act') {
      const q = node.type === 'duel' ? (node.a === p ? node.b : node.b === p ? node.a : -1) : -1;
      const others = new Float64Array(N).fill(1);
      for (let s = 0; s < SEAT_COUNT; s++) if (s !== p && s !== q) for (let h = 0; h < N; h++) others[h] *= mass[s][h];
      const pot = node.paid.reduce((a, b) => a + b, this.config.ante);
      if (q < 0) {
        const gain = (node.type === 'end' && node.winner === p ? pot : 0) - node.paid[p];
        for (let h = 0; h < N; h++) out[h] = others[h] * gain;
      } else {
        const won = times(this.share(p, q, node as DuelNode), reach[q]);
        for (let h = 0; h < N; h++) out[h] = others[h] * (pot * won[h] - node.paid[p] * mass[q][h]);
      }
      return out;
    }
    const k = node.moves.length, me = node.player;
    const sigma = this.strategy(node, mode === 'train' ? node.regret : node.sum);
    const values = node.next.map((child, a) => {
      const r = reach.slice(), m = mass.slice();
      r[me] = reach[me].map((x, h) => x * sigma[a * N + h]);
      if (me !== p) m[me] = times(MASS_T, r[me]);
      return this.walk(child, p, r, m, mode, visit);
    });
    if (me !== p) { for (const v of values) for (let h = 0; h < N; h++) out[h] += v[h]; return out; }
    visit?.(node, values, mass, reach);
    for (let h = 0; h < N; h++) {
      if (mode === 'best') out[h] = Math.max(...values.map((v) => v[h]));
      else for (let a = 0; a < k; a++) out[h] += sigma[a * N + h] * values[a][h];
    }
    if (mode === 'train') {
      const pos = this.t ** 1.5 / (this.t ** 1.5 + 1), avg = (this.t / (this.t + 1)) ** 2;
      for (let a = 0; a < k; a++) for (let h = 0; h < N; h++) {
        const x = a * N + h, r = node.regret[x] + values[a][h] - out[h];
        node.regret[x] = r * (r > 0 ? pos : 0.5);
        node.sum[x] = (node.sum[x] + reach[p][h] * sigma[x]) * avg;
      }
    }
    return out;
  }
  private ones() { return Array.from({ length: SEAT_COUNT }, () => new Float64Array(N).fill(1)); }

  iterate(count: number): void {
    for (let i = 0; i < count; i++) {
      this.t++;
      for (let p = this.config.first ?? 0; p < SEAT_COUNT; p++) this.walk(this.root, p, this.ones(), this.ones(), 'train');
    }
  }

  /** 1 人だけが最善に打ち方を変えたときの得（1 ハンドあたり bb）の、一番大きい人の値。0 に近いほど均衡に近い。 */
  gap(): number {
    let worst = 0;
    for (let p = this.config.first ?? 0; p < SEAT_COUNT; p++) {
      const best = this.walk(this.root, p, this.ones(), this.ones(), 'best'), now = this.walk(this.root, p, this.ones(), this.ones(), 'average');
      worst = Math.max(worst, best.reduce((s, b, h) => s + (b - now[h]) * CLASS_COMBOS[h].length, 0) / 1326);
    }
    return worst;
  }

  /** 場面ごとの答え。 */
  answers(): NodeAnswer[] {
    const out = new Map<string, NodeAnswer>();
    for (let p = this.config.first ?? 0; p < SEAT_COUNT; p++) {
      this.walk(this.root, p, this.ones(), this.ones(), 'average', (node, values, mass, reach) => {
        const sigma = this.strategy(node, node.sum), k = node.moves.length;
        const here = new Float64Array(N).fill(1);
        for (let s = 0; s < SEAT_COUNT; s++) if (s !== p) for (let h = 0; h < N; h++) here[h] *= mass[s][h];
        const per = (f: (h: number, a: number) => number) => Array.from({ length: N }, (_, h) => Array.from({ length: k }, (_, a) => f(h, a)));
        // 賭けてきた相手（id の 2 つ目が席の番号。reshove は、後からオールインした 3 つ目）
        const part = node.id.split(':'), foe = part[0] === 'shove' || part[0] === 'raise' ? Number(part[1]) : part[0] === 'reshove' ? Number(part[2]) : node.id === 'limp-shove' ? BB : node.id === 'limp' ? SB : -1;
        const allInAt = node.moves.indexOf('allin');
        out.set(node.id, {
          id: node.id, player: p, moves: node.moves,
          freq: per((h, a) => sigma[a * N + h]), ev: per((h, a) => (values[a][h] - values[0][h]) / here[h]), reach: Array.from(reach[p]),
          equity: foe < 0 ? null : Array.from(times(WIN_T, reach[foe]), (w, h) => w / mass[foe][h]),
          allIn: allInAt < 0 ? null : this.called(node.next[allInAt], p, reach, mass, here),
        });
      });
    }
    return [...out.values()];
  }
  private called(node: Node, p: number, reach: Float64Array[], mass: Float64Array[], here: Float64Array): { folds: number[]; called: number[] } {
    const folds = new Float64Array(N), win = new Float64Array(N);
    const go = (n: Node, r: Float64Array[], m: Float64Array[]) => {
      if (n.type === 'act') {
        const sigma = this.strategy(n, n.sum);
        n.next.forEach((child, a) => {
          const r2 = r.slice(), m2 = m.slice();
          r2[n.player] = r[n.player].map((x, h) => x * sigma[a * N + h]);
          m2[n.player] = times(MASS_T, r2[n.player]);
          go(child, r2, m2);
        });
        return;
      }
      const q = n.type === 'duel' ? (n.a === p ? n.b : n.a) : -1, w = q < 0 ? null : times(WIN_T, r[q]);
      for (let h = 0; h < N; h++) {
        let o = 1;
        for (let s = 0; s < SEAT_COUNT; s++) if (s !== p && s !== q) o *= m[s][h];
        if (w) win[h] += o * w[h]; else folds[h] += o;
      }
    };
    go(node, reach, mass);
    return { folds: Array.from(folds, (f, h) => f / here[h]), called: Array.from(win, (w, h) => { const c = here[h] - folds[h]; return c > 1e-9 ? w / c : 0; }) };
  }
}
