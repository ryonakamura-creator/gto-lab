import { CLASS_COMBOS, HAND_CLASSES } from '../engine/range';
import { EQUITY, N, WEIGHTS } from './pushfold';
import { BB, SB, SEATS, canLimp, canOpenShove, canShove, fourTo, openTo, raiseTo } from './sizes';
import type { TripleTable } from './triple';

/**
 * 8 人テーブルの、プリフロップの均衡（近似）。賭ける額は sizes.ts にまとめてある。
 *
 * 全員が同時に戦略を直していく CFR で解く。人数が多いとゲーム木が大きくなりすぎるので、次のように簡単にしている。
 * - 最後まで争うのは 3 人まで。4 人目がコールで加わる展開は考えない
 * - レイズの大きさは、場面ごとに 1 種類とオールインだけ。5 回目のレイズはオールインだけ
 * - 深いスタックでのいきなりのオールインは、使わない手とみなす（割合は 0%）。選んだときの EV だけは、損の少ない手札ほどオールインしやすいと思って相手が答えるものとして計算する
 * - ほとんど選ばれない行動の先でも答えが決まるように、全員が、ときどき（1% まで）間違えると考える。損の小さい間違いほど起きやすい
 * - レイズが返されたら、そこから新しく加わる人はいない（すでに参加している人だけが答える）
 * - オールインにならずにフロップへ進んだら、そこから先は計算せず、ターンのソルバーで測った式で取り分を見積もる
 * - フォールドした人の手札が、残りのカードに与える影響は、1 人ずつ別々に考える
 * どれも考えなくてよい 2 人のオールイン勝負では、pushfold.ts と同じ答えになる（テストで確かめている）。
 */
const SEAT_COUNT = SEATS.length;

/**
 * フロップから先の取り分の見積もり方。勝率どおりの取り分に、「強い手は残りのチップも取れる」分などを足し引きする。
 * scale = 足し引きの大きさ（1 が実際に測った値）、position = 後で行動する人の得（ポットに対する割合）。
 */
export interface FlopGuess { scale: number; position: number }
/** 真ん中の見積もりで出題し、残りの 2 つでも答えが変わらない手札だけを問題にする。 */
export const FLOP_GUESSES: readonly [FlopGuess, FlopGuess, FlopGuess] = [{ scale: 1, position: 0.04 }, { scale: 0.6, position: 0.03 }, { scale: 1.4, position: 0.08 }];
/** ターンから先をソルバーで解いて測った値（scripts/measure-postflop.ts）。勝率の差、その 3 乗、打ちやすさの差、ペアかどうかの差にかける。 */
const MEASURED = [-0.48, 12.3, 0.094, 0.083] as const;

export type TableMove = 'fold' | 'check' | 'call' | 'raise' | 'allin';
export interface TableConfig {
  stack: number;
  /** BB が 1 人で払うアンティ（最初からポットにある） */
  ante: number;
  /** レイズ、コール、リンプを使うか。false ならオールインかフォールドだけ */
  small: boolean;
  /** 3 人の取り分の表。なければ、争うのは 2 人まで（3 人目のコールを考えない） */
  triple?: TripleTable;
  /** フロップから先の取り分の見積もり方 */
  flop?: FlopGuess;
  /** 最初に行動する席（それより前の席はいない） */
  first?: number;
}

/** 誰が、いくらまで出したか */
type Bet = [seat: number, to: number];
interface Spot { player: number; /** ここまでの、フォールド以外の行動（順番どおり） */ line: Bet[]; /** 争っている相手 */ foes: number[]; /** レイズの額 */ to?: number }
interface ActNode extends Spot { type: 'act'; id: string; moves: TableMove[]; /** 使わずに、EV だけを計算する選択肢の番号（なければ -1） */ probe: number; next: Node[]; regret: Float64Array; sum: Float64Array; /** 手札ごとの、間違えてその選択肢を選ぶ割合（probe だけは、その行動をした人が持っていそうな手札の重み） */ slip: Float64Array }
interface EndNode { type: 'end'; winner: number; paid: number[] }
/** 2 人か 3 人で最後まで争う */
interface DuelNode { type: 'duel'; ins: number[]; paid: number[]; allIn: boolean }
type Node = ActNode | EndNode | DuelNode;

/** ランダムな手札への勝率（手札の強さの目安）。 */
export const STRENGTH = Float64Array.from({ length: N }, (_, i) => {
  let e = 0, w = 0;
  for (let j = 0; j < N; j++) { e += WEIGHTS[i * N + j] * EQUITY[i * N + j]; w += WEIGHTS[i * N + j]; }
  return e / w;
});
/** 手札の打ちやすさ（0〜1）。スーテッドで、数字がつながっているほど大きい。 */
export const playability = (h: number) => {
  const [a, b] = CLASS_COMBOS[h][0].map((c) => c >> 2), gap = Math.abs(a - b);
  return (HAND_CLASSES[h].label.endsWith('s') ? 0.5 : 0) + (gap ? Math.max(0, 0.5 - 0.125 * (gap - 1)) : 0);
};

/** 行の手札から見た、1 組あたりの重み（合計 1）と、重み × 勝率。 */
const MASS = new Float64Array(N * N), WIN = new Float64Array(N * N);
for (let i = 0; i < N; i++) {
  const total = CLASS_COMBOS[i].length * 1225;
  for (let j = 0; j < N; j++) { MASS[i * N + j] = WEIGHTS[i * N + j] / total; WIN[i * N + j] = MASS[i * N + j] * EQUITY[i * N + j]; }
}

/** フロップから先で、勝率どおりより多く（少なく）取れる分。h と j を入れ替えると符号が逆になる。 */
const EXTRA = new Float64Array(N * N);
{
  const pair = (h: number) => Number(HAND_CLASSES[h].label.length === 2), [a, b, c, d] = MEASURED;
  for (let h = 0; h < N; h++) for (let j = 0; j < N; j++) {
    const x = (EQUITY[h * N + j] - EQUITY[j * N + h]) / 2; // ほぼ「勝率 - 0.5」。表の小さな誤差で、2 人の合計がずれないようにする
    EXTRA[h * N + j] = a * x + b * x ** 3 + c * (playability(h) - playability(j)) + d * (pair(h) - pair(j));
  }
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

/** フロップから先の順番（SB が最初） */
const later = (s: number) => (s + 2) % SEAT_COUNT;
/** 間違える割合の上限と、損（bb）がこれだけ増えるごとに約 1/3 に減る幅 */
const SLIP = 0.01, SLIP_WIDTH = 0.25;
/** 相手 2 人がそろってここまで来る確率がこれより小さい手札の組は、0 とみなす */
const TINY = 1e-6;

export interface NodeAnswer extends Spot {
  id: string; moves: TableMove[]; probe: number;
  /** 選択肢ごとの、次の場面（そこでハンドが決まるなら null） */
  next: (string | null)[];
  /** [手札の種類][選択肢] */
  freq: number[][];
  /** フォールド（なければチェック）を 0 としたときの EV（bb） */
  ev: number[][];
  /** この場面まで来る割合（手札の種類ごと、0〜1） */
  reach: number[];
  /** 普通に配って打ったとき、この場面が起きる確率 */
  seen: number;
  /** 賭けられている場面での、相手のレンジへの勝率 */
  equity: number[] | null;
  /** オールインしたとき、全員が降りる割合と、コールされたときの勝率 */
  allIn: { folds: number[]; called: number[] } | null;
}

export class TableSolver {
  readonly nodes: ActNode[] = [];
  private readonly root: Node;
  private readonly shares = new Map<string, Float64Array>();
  /** 3 人の、重み × 取り分 */
  private readonly tripleWin?: Float32Array;
  private t = 0;
  private readonly flop: FlopGuess;

  constructor(readonly config: TableConfig) {
    this.flop = config.flop ?? FLOP_GUESSES[0];
    if (config.triple) this.tripleWin = config.triple.hero.map((e, at) => { const h = at % N, i = Math.floor(at / N) % N, j = Math.floor(at / N / N); return e * MASS[h * N + j] * MASS[h * N + i]; });
    this.root = this.unopened(config.first ?? 0);
  }

  // ---- ゲーム木 ----
  private act(id: string, spot: Spot, options: ([move: TableMove, next: () => Node, probe?: boolean] | false)[]): ActNode {
    const real = options.filter((o) => o !== false), k = real.length;
    const node: ActNode = { type: 'act', id, ...spot, moves: real.map((o) => o[0]), probe: real.findIndex((o) => o[2]), next: [], regret: new Float64Array(k * N), sum: new Float64Array(k * N), slip: new Float64Array(k * N) };
    if (node.probe >= 0) node.slip.fill(1, node.probe * N, (node.probe + 1) * N);
    this.nodes.push(node);
    node.next = real.map((o) => o[1]());
    return node;
  }
  /** 席ごとの、ポットに入れた額。行動していない席はブラインドのまま。 */
  private paid(line: Bet[]): number[] { const over = new Map(line); return SEATS.map((_, s) => over.get(s) ?? (s === SB ? 0.5 : s === BB ? 1 : 0)); }
  private end(winner: number, line: Bet[]): EndNode { return { type: 'end', winner, paid: this.paid(line) }; }
  private duel(ins: number[], line: Bet[], allIn = false): DuelNode { return { type: 'duel', ins, paid: this.paid(line), allIn }; }

  private unopened(i: number): Node {
    const { small, stack } = this.config;
    if (i === BB) return this.end(BB, []);
    const to = openTo(stack, i);
    return this.act(`open:${i}`, { player: i, line: [], foes: [], to }, [
      ['fold', () => this.unopened(i + 1)],
      small && canLimp(stack, i) && ['call', () => this.entered([i], i + 1, 1)],
      small && ['raise', () => this.entered([i], i + 1, to)],
      ['allin', () => this.shoved([i], i + 1), small && !canOpenShove(stack)],
    ]);
  }
  private get most() { return this.config.triple ? 3 : 2; }
  /** ins（最初の人がオールイン）に、k から順に答える */
  private shoved(ins: number[], k: number): Node {
    const line = ins.map((s): Bet => [s, this.config.stack]);
    if (k > BB || ins.length === this.most) return ins.length === 1 ? this.end(ins[0], line) : this.duel(ins, line, true);
    return this.act(['shove', ...ins, k].join(':'), { player: k, line, foes: ins }, [['fold', () => this.shoved(ins, k + 1)], ['call', () => this.shoved([...ins, k], k + 1)]]);
  }
  /** ins（最初の人が open までレイズか、1bb のリンプ。残りはコール）に、k から順に答える */
  private entered(ins: number[], k: number, open: number): Node {
    const { stack, triple } = this.config, line = ins.map((s): Bet => [s, open]), limp = open === 1;
    if (k > BB) return ins.length === 1 ? this.end(ins[0], line) : this.duel(ins, line);
    // リンプには BB がただで参加できるので、その 1 人分を空けておく
    const free = limp && k === BB, room = this.most - (limp && !free ? 1 : 0);
    const to = triple ? raiseTo(stack, ins[0], open, k, ins.length - 1) : 0;
    return this.act([limp ? 'limp' : 'raise', ...ins, k].join(':'), { player: k, line, foes: ins, to: to || undefined }, [
      free ? ['check', () => this.duel([...ins, BB], line)] : ['fold', () => this.entered(ins, k + 1, open)],
      !free && ins.length < room && ['call', () => this.entered([...ins, k], k + 1, open)],
      to > 0 && ['raise', () => this.reraised(ins, k, open, to, ins)],
      ['allin', () => this.answer(ins, open, [k], ins), to > 0 && !canShove(stack)],
    ]);
  }
  /** k のレイズ返し（to まで）に、参加している人（ins）のうち、まだの人（left）が順に答える。誰かがコールしたら、残りの人は降りる */
  private reraised(ins: number[], k: number, open: number, to: number, left: number[]): Node {
    const S = this.config.stack, line: Bet[] = [...ins.map((s): Bet => [s, open]), [k, to]];
    if (!left.length) return this.end(k, line);
    const [me, ...rest] = left, id = [open === 1 ? 'iso' : 'three', ins.join(''), k, me].join(':'), four = fourTo(S, to);
    const back = (x: number, name: string) => () => this.act(`${name}:${id}`, { player: k, line: [...line, [me, x]], foes: [me] }, [
      ['fold', () => this.end(me, [...line, [me, x]])],
      ['call', () => this.duel([me, k], [...line, [me, x], [k, x]], x === S)],
      x < S && ['allin', () => this.act(`five:${id}`, { player: me, line: [...line, [me, x], [k, S]], foes: [k] }, [
        ['fold', () => this.end(k, [...line, [me, x], [k, S]])],
        ['call', () => this.duel([me, k], [...line, [me, S], [k, S]], true)],
      ])],
    ]);
    return this.act(id, { player: me, line, foes: [k], to: four || undefined }, [
      ['fold', () => this.reraised(ins, k, open, to, rest)],
      ['call', () => this.duel([me, k], [...line, [me, to]])],
      four > 0 && ['raise', back(four, 'four')],
      ['allin', back(S, 'jam'), four > 0],
    ]);
  }
  /** 参加している人（ins）のうち、まだの人（left）が、オールイン（all の最初の人）に順に答える */
  private answer(ins: number[], open: number, all: number[], left: number[]): Node {
    const S = this.config.stack, line: Bet[] = [...ins.map((s): Bet => [s, open]), ...all.map((s): Bet => [s, S])];
    if (!left.length || all.length === this.most) return all.length === 1 ? this.end(all[0], line) : this.duel(all, line, true);
    const [me, ...rest] = left;
    return this.act(['answer', open === 1 ? 'limp' : 'raise', ins.join(''), all.join(''), me].join(':'), { player: me, line, foes: all }, [
      ['fold', () => this.answer(ins, open, all, rest)],
      ['call', () => this.answer(ins, open, [...all, me], rest)],
    ]);
  }

  // ---- 値の計算 ----
  /** 見積もりの足し引きを、どれだけ効かせるか。残りのチップがポットより少ないと、取れる分も減る。 */
  private depth(node: DuelNode): number { return node.allIn ? 0 : Math.min(1, (this.config.stack - node.paid[node.ins[0]]) / node.paid.reduce((a, b) => a + b, this.config.ante)); }

  /** p から見た、重み × 取り分の行列（転置済み）。 */
  private share(p: number, q: number, k: number): Float64Array {
    if (!k) return WIN_T;
    const side = later(p) > later(q) ? 1 : -1, key = `${side}:${k.toFixed(3)}`;
    let m = this.shares.get(key);
    if (!m) {
      m = new Float64Array(N * N);
      for (let h = 0; h < N; h++) for (let j = 0; j < N; j++) m[j * N + h] = WIN[h * N + j] + MASS[h * N + j] * k * (this.flop.scale * EXTRA[h * N + j] + side * this.flop.position);
      this.shares.set(key, m);
    }
    return m;
  }

  /** 争う 1 人か 2 人（foes）に対する、p の手札ごとの、重み × 取り分。 */
  private won(foes: number[], p: number, reach: Float64Array[], mass: Float64Array[], k: number): Float64Array {
    const [q, r] = foes;
    if (r === undefined) return times(this.share(p, q, k), reach[q]);
    const out = new Float64Array(N), win = this.tripleWin!;
    // 相手 2 人の手札を入れ替えても取り分は同じなので、半分だけ足せばよい
    for (let j = 0; j < N; j++) for (let i = j; i < N; i++) {
      const w = reach[q][j] * reach[r][i] + (i === j ? 0 : reach[q][i] * reach[r][j]), at = (j * N + i) * N;
      if (w >= TINY) for (let h = 0; h < N; h++) out[h] += w * win[at + h];
    }
    // 3 人のときの足し引きは、相手 1 人ずつとの分を半分にして足す
    if (k) for (const [x, y] of [[q, r], [r, q]]) {
      const real = times(this.share(p, x, k), reach[x]), plain = times(WIN_T, reach[x]);
      for (let h = 0; h < N; h++) out[h] += (real[h] - plain[h]) * mass[y][h] / 2;
    }
    return out;
  }

  private strategy(node: ActNode, src: Float64Array): Float64Array {
    const k = node.moves.length, out = new Float64Array(k * N), use = node.moves.map((_, a) => a).filter((a) => a !== node.probe);
    for (let h = 0; h < N; h++) {
      let total = 0;
      for (const a of use) total += Math.max(0, src[a * N + h]);
      for (const a of use) out[a * N + h] = total > 0 ? Math.max(0, src[a * N + h]) / total : 1 / use.length;
    }
    return out;
  }

  /** ほかの人から見た行動の割合。ときどき間違える分を足す。 */
  private slipped(node: ActNode, sigma: Float64Array): Float64Array {
    const k = node.moves.length, out = new Float64Array(k * N);
    for (let h = 0; h < N; h++) {
      let total = 1;
      for (let a = 0; a < k; a++) if (a !== node.probe) total += node.slip[a * N + h];
      for (let a = 0; a < k; a++) if (a !== node.probe) out[a * N + h] = (sigma[a * N + h] + node.slip[a * N + h]) / total;
    }
    return out;
  }
  /**
   * p の手札ごとの、ほかの全員がここまで来る確率。
   * 後悔の量をこれで割ると、めったに来ない場面でも同じ速さで学び直せる。割らないと、最初の数回の大きな値がいつまでも残り、雑な答えのまま固まる。
   */
  private chance(p: number, mass: Float64Array[]): Float64Array {
    return new Float64Array(N).map((_, h) => { let x = 1; for (let s = 0; s < SEAT_COUNT; s++) if (s !== p) x *= mass[s][h]; return Math.max(x, 1e-12); });
  }
  private learnSlip(node: ActNode, values: Float64Array[], here: Float64Array): void {
    for (let h = 0; h < N; h++) {
      let best = -Infinity;
      values.forEach((v, a) => { if (a !== node.probe) best = Math.max(best, v[h]); });
      values.forEach((v, a) => {
        const x = a * N + h, loss = (best - v[h]) / here[h] / SLIP_WIDTH;
        // 相手の答えと互いに影響しあうので、少しずつ動かす
        node.slip[x] = a === node.probe ? 0.8 * node.slip[x] + 0.2 * Math.exp(Math.min(5, -loss)) : SLIP * Math.exp(-loss);
      });
    }
  }

  /** 手札ごとの、p の価値（相手がここまで来る確率を掛けた bb）。mass[q] は、p の手札ごとの、q がここまで来る確率。 */
  private walk(node: Node, p: number, reach: Float64Array[], mass: Float64Array[], mode: 'train' | 'average' | 'best', visit?: (n: ActNode, values: Float64Array[], mass: Float64Array[], reach: Float64Array[]) => void): Float64Array {
    const out = new Float64Array(N);
    if (node.type !== 'act') {
      const foes = node.type === 'duel' && node.ins.includes(p) ? node.ins.filter((s) => s !== p) : [];
      const others = new Float64Array(N).fill(1);
      for (let s = 0; s < SEAT_COUNT; s++) if (s !== p && !foes.includes(s)) for (let h = 0; h < N; h++) others[h] *= mass[s][h];
      const pot = node.paid.reduce((a, b) => a + b, this.config.ante);
      if (!foes.length) {
        const gain = (node.type === 'end' && node.winner === p ? pot : 0) - node.paid[p];
        for (let h = 0; h < N; h++) out[h] = others[h] * gain;
      } else {
        const won = this.won(foes, p, reach, mass, this.depth(node as DuelNode));
        for (let h = 0; h < N; h++) out[h] = others[h] * (pot * won[h] - node.paid[p] * foes.reduce((m, f) => m * mass[f][h], 1));
      }
      return out;
    }
    const { probe, player: me } = node, used = node.moves.map((_, a) => a).filter((a) => a !== probe);
    const sigma = this.strategy(node, mode === 'train' ? node.regret : node.sum), acts = me === p ? sigma : this.slipped(node, sigma);
    const values = node.next.map((child, a) => {
      const r = reach.slice(), m = mass.slice();
      r[me] = reach[me].map((x, h) => x * (a === probe ? node.slip : acts)[a * N + h]);
      if (me !== p) m[me] = times(MASS_T, r[me]);
      return this.walk(child, p, r, m, mode, visit);
    });
    if (me !== p) { for (const a of used) for (let h = 0; h < N; h++) out[h] += values[a][h]; return out; }
    visit?.(node, values, mass, reach);
    for (let h = 0; h < N; h++) {
      if (mode === 'best') out[h] = Math.max(...used.map((a) => values[a][h]));
      else for (const a of used) out[h] += sigma[a * N + h] * values[a][h];
    }
    if (mode === 'train') {
      const here = this.config.small ? this.chance(p, mass) : null;
      if (here) this.learnSlip(node, values, here);
      const pos = this.t ** 1.5 / (this.t ** 1.5 + 1), avg = (this.t / (this.t + 1)) ** 2;
      for (const a of used) for (let h = 0; h < N; h++) {
        const x = a * N + h, r = node.regret[x] + (values[a][h] - out[h]) / (here ? here[h] : 1);
        node.regret[x] = r * (r > 0 ? pos : 0.5);
        node.sum[x] = (node.sum[x] + (reach[p][h] + (here ? 0.01 : 0)) * sigma[x]) * avg;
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
        const { foes, line, to } = node, versus = foes.length ? this.won(foes, p, reach, mass, 0) : null;
        const allInAt = node.moves.indexOf('allin');
        out.set(node.id, {
          id: node.id, player: p, moves: node.moves, probe: node.probe, next: node.next.map((n) => (n.type === 'act' ? n.id : null)), line, foes, to,
          freq: per((h, a) => sigma[a * N + h]), ev: per((h, a) => (values[a][h] - values[0][h]) / here[h]), reach: Array.from(reach[p]), seen: CLASS_COMBOS.reduce((s, c, h) => s + (c.length / 1326) * reach[p][h] * here[h], 0),
          equity: versus && Array.from(versus, (w, h) => w / foes.reduce((m, f) => m * mass[f][h], 1)),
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
        const sigma = this.slipped(n, this.strategy(n, n.sum));
        n.next.forEach((child, a) => {
          const r2 = r.slice(), m2 = m.slice();
          r2[n.player] = r[n.player].map((x, h) => x * sigma[a * N + h]);
          m2[n.player] = times(MASS_T, r2[n.player]);
          go(child, r2, m2);
        });
        return;
      }
      const foes = n.type === 'duel' ? n.ins.filter((s) => s !== p) : [], w = foes.length ? this.won(foes, p, r, m, 0) : null;
      for (let h = 0; h < N; h++) {
        let o = 1;
        for (let s = 0; s < SEAT_COUNT; s++) if (s !== p && !foes.includes(s)) o *= m[s][h];
        if (w) win[h] += o * w[h]; else folds[h] += o;
      }
    };
    go(node, reach, mass);
    return { folds: Array.from(folds, (f, h) => f / here[h]), called: Array.from(win, (w, h) => { const c = here[h] - folds[h]; return c > 1e-9 ? w / c : 0; }) };
  }
}
