import { COMBO_CARDS, NUM_COMBOS, type Card } from '../engine/cards';
import { evaluate } from '../engine/evaluator';

/**
 * ターンとリバーを、2 人の GTO（ナッシュ均衡）で解くソルバー。
 *
 * 汎用の CFR（cfr.ts）は手札の組ごとに木をたどるので、レンジ同士の対戦では遅すぎる。
 * ここでは公開情報（ベットの流れと場のカード）だけの木をたどり、各地点で
 * 「全部の手札の価値」をまとめて 1 本の配列で計算する（ベクトル化 CFR）。
 * ショーダウンは手札を強い順に並べて 2 回なめるだけで、カードの重なりも正しく除ける。
 *
 * 金額の単位は bb。価値は「この場面から先の増減」で、勝った人は最初のポットも受け取る。
 * 2 人の価値の合計はいつも最初のポットに等しい（定数和ゲーム）。
 */
export type Player = 0 | 1; // 0 = 先に行動する人（OOP）、1 = 後の人（IP）

export interface PostflopConfig {
  /** 場のカード。4 枚ならターンから、5 枚ならリバーから解く。 */
  board: Card[];
  /** 1326 通りの重み（先に行動する人、後の人）。 */
  ranges: [ArrayLike<number>, ArrayLike<number>];
  pot: number;
  /** 2 人が残しているチップ（同じ量）。 */
  stack: number;
  /** ベットの大きさ（ポットに対する割合）。 */
  betSizes: number[];
  /** 解き始めより後のストリートでの、ベットの大きさ。なければ betSizes と同じ。 */
  laterBetSizes?: number[];
  /** レイズの大きさ（コールした後のポットに対する割合）。 */
  raiseSize: number;
  /** 残りのチップのこの割合以上を賭けるなら、オールインにまとめる（なければ 2/3）。 */
  allInShare?: number;
  /** 1 つのストリートでのレイズの上限（ベットは数えない）。 */
  maxRaises: number;
}

export type ActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise';
export interface PostflopAction {
  kind: ActionKind;
  /** ベット・レイズ・コールの後、このストリートで出している合計（bb）。 */
  to: number;
  allIn: boolean;
  /** 画面に出す呼び名（「3ベット」など）。なければ「ベット」か「レイズ」 */
  name?: string;
  /** 押せるが、答えの計算に入っていない手。GTO が選ばない理由を書く（EV はない） */
  off?: string;
}

/** 実際に打たれた手。kind の raise はベットも含み、to はこのストリートで出している合計（bb）。 */
export interface LineMove { player: Player; kind: 'fold' | 'check' | 'call' | 'raise'; to: number }

interface ActionNode {
  type: 'action'; player: Player; actions: PostflopAction[]; children: Node[];
  spent: [number, number]; toCall: number;
  /** アクション × 手札 の順に並べた、累積後悔と戦略の合計 */
  regret: Float32Array; sum: Float32Array;
}
interface ChanceNode { type: 'chance'; cards: Card[]; children: Node[]; spent: [number, number] }
interface FoldNode { type: 'fold'; winner: Player; spent: [number, number] }
interface ShowdownNode { type: 'showdown'; river: River; spent: [number, number] }
type Node = ActionNode | ChanceNode | FoldNode | ShowdownNode;

/** 1 通りのリバーの、手札の強さの順番。 */
interface River { order: [Int32Array, Int32Array]; strength: [Int32Array, Int32Array] }

/** allInShare を決めないときの値。 */
const ALL_IN_SHARE = 2 / 3;
/** 後悔と戦略の配列の合計（個）。1 個 4 バイトなので、約 200MB まで。 */
const MAX_CELLS = 50_000_000;

const enum Mode { Train, Average, Best }

export class PostflopSolver {
  /** 重みがあり、場のカードと重ならない手札（コンボ番号）。 */
  readonly hands: [Int32Array, Int32Array];
  readonly root: Node;
  iteration = 0;
  cells = 0;
  private readonly weights: [Float64Array, Float64Array];
  /** 手札の 2 枚（hand * 2, hand * 2 + 1）。 */
  private readonly cards: [Uint8Array, Uint8Array];
  /** 同じ 2 枚が、相手の手札の何番目か（なければ -1）。 */
  private readonly same: [Int32Array, Int32Array];
  private readonly rivers = new Map<Card, River>();
  private readonly pool: [Float64Array[], Float64Array[]] = [[], []];
  private readonly sigmas = new Map<number, Float64Array[]>();
  private readonly byCard = new Float64Array(52);
  private posDiscount = 1;
  private sumDiscount = 1;

  constructor(readonly config: PostflopConfig) {
    const { board, ranges, pot, stack } = config;
    if (board.length !== 4 && board.length !== 5) throw new Error('場のカードは 4 枚か 5 枚にしてください');
    if (new Set(board).size !== board.length) throw new Error('場に同じカードがあります');
    if (!(pot > 0) || !(stack >= 0)) throw new Error('ポットとチップの量を確かめてください');
    const pick = (r: ArrayLike<number>) => {
      const list: number[] = [];
      for (let i = 0; i < NUM_COMBOS; i++) if (r[i] > 0 && !board.includes(COMBO_CARDS[i][0]) && !board.includes(COMBO_CARDS[i][1])) list.push(i);
      return Int32Array.from(list);
    };
    this.hands = [pick(ranges[0]), pick(ranges[1])];
    this.weights = [0, 1].map((p) => Float64Array.from(this.hands[p], (c) => ranges[p][c])) as [Float64Array, Float64Array];
    this.cards = this.hands.map((h) => Uint8Array.from([...h].flatMap((c) => [...COMBO_CARDS[c]]))) as [Uint8Array, Uint8Array];
    this.same = [0, 1].map((p) => {
      const index = new Map([...this.hands[1 - p]].map((c, i) => [c, i]));
      return Int32Array.from(this.hands[p], (c) => index.get(c) ?? -1);
    }) as [Int32Array, Int32Array];
    if (!(this.mass() > 0)) throw new Error('2 人の手札の組み合わせがありません。レンジを確かめてください');
    this.root = stack > 0 ? this.street(board, [0, 0]) : this.next(board, [0, 0]);
  }

  // ---- 木を作る ----

  private street(board: Card[], spent: [number, number]): Node {
    return this.decide(board, spent, spent[0], 0, 0, false);
  }

  /** start はこのストリートの前までに出した額、raises はレイズの回数、acted は相手がもうチェックしたか。 */
  private decide(board: Card[], spent: [number, number], start: number, player: Player, raises: number, acted: boolean): Node {
    const { pot, stack, raiseSize, maxRaises, allInShare = ALL_IN_SHARE } = this.config;
    const betSizes = board.length > this.config.board.length ? this.config.laterBetSizes ?? this.config.betSizes : this.config.betSizes;
    const opp = (1 - player) as Player;
    const mine = spent[player], theirs = spent[opp], toCall = theirs - mine;
    const total = pot + spent[0] + spent[1];
    const actions: PostflopAction[] = [], children: Node[] = [];
    const add = (kind: ActionKind, spentTo: number, child: Node) => {
      actions.push({ kind, to: spentTo - start, allIn: (kind === 'bet' || kind === 'raise' || kind === 'call') && spentTo >= stack - 1e-9 });
      children.push(child);
    };
    const put = (to: number): [number, number] => (player === 0 ? [to, theirs] : [theirs, to]);
    /** 賭ける額の候補を、オールインにまとめてから重複を除く */
    const sizes = (list: number[]) => [...new Set(list.map((to) => (to - mine >= (stack - mine) * allInShare - 1e-9 ? stack : to)))].sort((a, b) => a - b);

    if (toCall > 1e-9) {
      add('fold', mine, { type: 'fold', winner: opp, spent });
      add('call', theirs, this.next(board, put(theirs)));
      if (theirs < stack - 1e-9 && raises < maxRaises) {
        const to = theirs + raiseSize * (total + toCall);
        for (const t of sizes([to])) add('raise', t, this.decide(board, put(t), start, opp, raises + 1, false));
      }
    } else {
      add('check', mine, acted ? this.next(board, spent) : this.decide(board, spent, start, opp, raises, true));
      for (const t of sizes(betSizes.map((f) => mine + f * total))) add('bet', t, this.decide(board, put(t), start, opp, raises, false));
    }
    const size = actions.length * this.hands[player].length;
    this.cells += size * 2;
    if (this.cells > MAX_CELLS) throw new Error('計算が大きすぎます。レンジをせまくするか、ベットの種類を減らしてください');
    return { type: 'action', player, actions, children, spent, toCall, regret: new Float32Array(size), sum: new Float32Array(size) };
  }

  /** ベットが終わった後: 次のカード、またはショーダウン。 */
  private next(board: Card[], spent: [number, number]): Node {
    if (board.length === 5) return { type: 'showdown', river: this.river(board), spent };
    const cards: Card[] = [], children: Node[] = [];
    for (let c = 0; c < 52; c++) {
      if (board.includes(c)) continue;
      cards.push(c);
      const b = [...board, c];
      children.push(spent[0] >= this.config.stack - 1e-9 ? this.next(b, spent) : this.street(b, spent));
    }
    return { type: 'chance', cards, children, spent };
  }

  private river(board: Card[]): River {
    const key = board[4];
    let r = this.rivers.get(key);
    if (!r) {
      const strength = this.hands.map((hs) => Int32Array.from(hs, (h) => {
        const [a, b] = COMBO_CARDS[h];
        return board.includes(a) || board.includes(b) ? -1 : evaluate([a, b, ...board]);
      })) as [Int32Array, Int32Array];
      const order = strength.map((s) => Int32Array.from([...s.keys()].filter((i) => s[i] >= 0).sort((a, b) => s[a] - s[b]))) as [Int32Array, Int32Array];
      r = { order, strength };
      this.rivers.set(key, r);
    }
    return r;
  }

  // ---- 計算 ----

  private take(p: Player): Float64Array { return this.pool[p].pop() ?? new Float64Array(this.hands[p].length); }

  /** 手札ごとに、カードが重ならない相手の手札の重みの合計を out に入れる。 */
  private compatible(p: Player, reach: Float64Array, out: Float64Array): void {
    const q = (1 - p) as Player, by = this.byCard.fill(0), oc = this.cards[q], mc = this.cards[p], same = this.same[p];
    let total = 0;
    for (let i = 0; i < reach.length; i++) { const w = reach[i]; if (w === 0) continue; total += w; by[oc[2 * i]] += w; by[oc[2 * i + 1]] += w; }
    for (let h = 0; h < out.length; h++) out[h] = total - by[mc[2 * h]] - by[mc[2 * h + 1]] + (same[h] >= 0 ? reach[same[h]] : 0);
  }

  private showdown(p: Player, node: ShowdownNode, reach: Float64Array, out: Float64Array): void {
    const q = (1 - p) as Player, { order, strength } = node.river;
    const mine = order[p], opp = order[q], ms = strength[p], os = strength[q], mc = this.cards[p], oc = this.cards[q];
    const win = this.config.pot + node.spent[q], lose = node.spent[p], tie = this.config.pot / 2;
    const same = this.same[p], by = this.byCard.fill(0);
    let total = 0, j = 0;
    const add = (o: number) => { const w = reach[o]; if (w !== 0) { total += w; by[oc[2 * o]] += w; by[oc[2 * o + 1]] += w; } };
    out.fill(0);
    // 弱い順: 自分より弱い相手の重みに、勝ったときの額をかける（引き分けとの差で数える）
    for (let i = 0; i < mine.length; i++) {
      const h = mine[i], s = ms[h];
      while (j < opp.length && os[opp[j]] < s) add(opp[j++]);
      out[h] = (total - by[mc[2 * h]] - by[mc[2 * h + 1]]) * (win - tie);
    }
    while (j < opp.length) add(opp[j++]);
    // 全員と引き分けたときの額
    for (let i = 0; i < mine.length; i++) {
      const h = mine[i];
      out[h] += (total - by[mc[2 * h]] - by[mc[2 * h + 1]] + (same[h] >= 0 ? reach[same[h]] : 0)) * tie;
    }
    // 強い順: 自分より強い相手の重みに、負けたときの額をかける
    by.fill(0); total = 0; j = opp.length - 1;
    for (let i = mine.length - 1; i >= 0; i--) {
      const h = mine[i], s = ms[h];
      while (j >= 0 && os[opp[j]] > s) add(opp[j--]);
      out[h] -= (total - by[mc[2 * h]] - by[mc[2 * h + 1]]) * (lose + tie);
    }
  }

  /** 後悔（または戦略の合計）を、手札ごとに合計 1 の確率に直す。 */
  private static normalize(src: Float32Array, actions: number, n: number, out: Float64Array): void {
    for (let h = 0; h < n; h++) {
      let total = 0;
      for (let a = 0; a < actions; a++) { const x = src[a * n + h]; if (x > 0) total += x; }
      for (let a = 0; a < actions; a++) { const x = src[a * n + h]; out[a * n + h] = total > 0 ? (x > 0 ? x / total : 0) : 1 / actions; }
    }
  }

  /**
   * p の手札ごとの価値を out に入れる。reach は相手がここまで来る確率（手札ごと）で、
   * 価値はその合計がかかった値になる（あとで重みの合計で割る）。
   */
  private walk(node: Node, p: Player, reach: Float64Array, out: Float64Array, mode: Mode): void {
    if (node.type === 'fold') {
      this.compatible(p, reach, out);
      const v = node.winner === p ? this.config.pot + node.spent[1 - p] : -node.spent[p];
      for (let h = 0; h < out.length; h++) out[h] *= v;
      return;
    }
    if (node.type === 'showdown') return this.showdown(p, node, reach, out);
    const q = (1 - p) as Player;
    if (node.type === 'chance') {
      out.fill(0);
      const r = this.take(q), v = this.take(p), mc = this.cards[p], oc = this.cards[q];
      const share = 1 / (52 - this.config.board.length - 4);
      for (let k = 0; k < node.cards.length; k++) {
        const c = node.cards[k];
        for (let i = 0; i < r.length; i++) r[i] = oc[2 * i] === c || oc[2 * i + 1] === c ? 0 : reach[i];
        this.walk(node.children[k], p, r, v, mode);
        for (let h = 0; h < out.length; h++) if (mc[2 * h] !== c && mc[2 * h + 1] !== c) out[h] += v[h] * share;
      }
      this.pool[q].push(r); this.pool[p].push(v);
      return;
    }
    const k = node.actions.length, n = this.hands[node.player].length;
    let free = this.sigmas.get(k * n);
    if (!free) this.sigmas.set(k * n, free = []);
    const sigma = free.pop() ?? new Float64Array(k * n);
    PostflopSolver.normalize(mode === Mode.Train ? node.regret : node.sum, k, n, sigma);

    if (node.player === q) {
      out.fill(0);
      const r = this.take(q), v = this.take(p);
      for (let a = 0; a < k; a++) {
        const base = a * n;
        let any = false;
        for (let i = 0; i < n; i++) { r[i] = reach[i] * sigma[base + i]; if (r[i] !== 0) any = true; }
        if (mode === Mode.Train) for (let i = 0; i < n; i++) node.sum[base + i] = (node.sum[base + i] + r[i]) * this.sumDiscount;
        if (!any) continue;
        this.walk(node.children[a], p, r, v, mode);
        for (let h = 0; h < out.length; h++) out[h] += v[h];
      }
      this.pool[q].push(r); this.pool[p].push(v); free.push(sigma);
      return;
    }

    const values: Float64Array[] = [];
    for (let a = 0; a < k; a++) { const v = this.take(p); this.walk(node.children[a], p, reach, v, mode); values.push(v); }
    if (mode === Mode.Best) {
      out.fill(-Infinity);
      for (const v of values) for (let h = 0; h < n; h++) if (v[h] > out[h]) out[h] = v[h];
    } else {
      out.fill(0);
      for (let a = 0; a < k; a++) for (let h = 0; h < n; h++) out[h] += sigma[a * n + h] * values[a][h];
      if (mode === Mode.Train) for (let a = 0; a < k; a++) for (let h = 0; h < n; h++) {
        const r = node.regret[a * n + h] + values[a][h] - out[h];
        node.regret[a * n + h] = r * (r > 0 ? this.posDiscount : 0.5);
      }
    }
    for (const v of values) this.pool[p].push(v);
    free.push(sigma);
  }

  /** 1 回分の計算（2 人を交互に更新）。割引 CFR（α=1.5 β=0 γ=2）。 */
  step(): void {
    const t = ++this.iteration;
    this.posDiscount = t ** 1.5 / (t ** 1.5 + 1);
    this.sumDiscount = (t / (t + 1)) ** 2;
    for (const p of [0, 1] as const) {
      const out = this.take(p);
      this.walk(this.root, p, this.weights[1 - p], out, Mode.Train);
      this.pool[p].push(out);
    }
  }

  /** 起こりうる 2 人の手札の組み合わせの重みの合計。 */
  private mass(): number {
    const out = new Float64Array(this.hands[0].length);
    this.compatible(0, this.weights[1], out);
    return out.reduce((s, x, h) => s + x * this.weights[0][h], 0);
  }

  private valueOf(p: Player, mode: Mode): number {
    const out = new Float64Array(this.hands[p].length);
    this.walk(this.root, p, this.weights[1 - p], out, mode);
    return out.reduce((s, x, h) => s + x * this.weights[p][h], 0) / this.mass();
  }

  /** p の手札（hands[p] の順）ごとの、平均の取り分（bb）。 */
  handValues(p: Player): Float64Array {
    const out = new Float64Array(this.hands[p].length), mass = new Float64Array(this.hands[p].length);
    this.walk(this.root, p, this.weights[1 - p], out, Mode.Average);
    this.compatible(p, this.weights[1 - p], mass);
    return out.map((x, h) => (mass[h] > 0 ? x / mass[h] : 0));
  }

  /** p の平均の取り分（bb）。 */
  value(p: Player): number { return this.valueOf(p, Mode.Average); }

  /** 相手に最善の対策をされたとき、平均で何 bb 損するか。0 なら完全な GTO。 */
  exploitability(): number {
    return (this.valueOf(0, Mode.Best) + this.valueOf(1, Mode.Best) - this.config.pot) / 2;
  }

  /** 精度がポットの target 倍より良くなるか、最大の回数になるまで計算する。 */
  solve(maxIterations: number, target: number, onProgress?: (it: number, share: number) => void): number {
    let ex = Infinity;
    while (this.iteration < maxIterations) {
      this.step();
      if (this.iteration % 20 === 0 || this.iteration === maxIterations) {
        ex = this.exploitability() / this.config.pot;
        onProgress?.(this.iteration, ex);
        if (ex <= target) break;
      }
    }
    return ex;
  }

  // ---- 画面に見せる ----

  /** その場面で「なぜその手がいいか」を説明するための数字。combo は、これから行動する人の手札。 */
  facts(path: number[], combo: number): SpotFacts {
    const { node, board, reach } = this.reachAt(path);
    if (node.type !== 'action') throw new Error('行動する場面ではありません');
    const q = (1 - node.player) as Player, n = this.hands[q].length;
    const mine = COMBO_CARDS[combo], dead = [...board, ...mine];
    // 相手の手札ごとの、最後まで見たときの勝率（引き分けは半分）。カードが重なる手札は除く
    const hit = Float64Array.from(reach[q], (r, h) => (r > 0 && !dead.includes(this.cards[q][2 * h]) && !dead.includes(this.cards[q][2 * h + 1]) ? r : 0));
    const won = new Float64Array(n), seen = new Float64Array(n);
    const boards = board.length === 5 ? [board] : Array.from({ length: 52 }, (_, c) => c).filter((c) => !dead.includes(c)).map((c) => [...board, c]);
    for (const b of boards) {
      const my = evaluate([...mine, ...b]);
      for (let h = 0; h < n; h++) {
        const x = this.cards[q][2 * h], y = this.cards[q][2 * h + 1];
        if (!hit[h] || (b.length > board.length && (x === b[4] || y === b[4]))) continue;
        const theirs = evaluate([x, y, ...b]);
        won[h] += my > theirs ? 1 : my === theirs ? 0.5 : 0;
        seen[h]++;
      }
    }
    /** 手札ごとの重みを keep 倍したレンジの、重みの合計と勝率 */
    const against = (keep: (h: number) => number) => {
      let mass = 0, win = 0;
      for (let h = 0; h < n; h++) if (hit[h]) { const w = hit[h] * keep(h); mass += w; win += w * won[h] / seen[h]; }
      return { mass, equity: mass > 0 ? win / mass : 0 };
    };
    const all = against(() => 1);
    return {
      equity: all.equity,
      need: node.toCall > 0 ? node.toCall / (this.config.pot + node.spent[0] + node.spent[1] + node.toCall) : 0,
      bets: node.actions.map((a, i) => {
        const child = node.children[i];
        if ((a.kind !== 'bet' && a.kind !== 'raise') || child.type !== 'action') return null;
        const sigma = new Float64Array(n * child.actions.length), fold = child.actions.findIndex((x) => x.kind === 'fold');
        PostflopSolver.normalize(child.sum, child.actions.length, n, sigma);
        const on = against((h) => 1 - sigma[fold * n + h]);
        return { folds: 1 - on.mass / all.mass, called: on.equity };
      }),
    };
  }

  /** 実際に打たれた手を順にたどる。同じ大きさのベットが木になければ、一番近いものとみなす。 */
  follow(line: LineMove[], hero: Player, combo: number): LineView {
    const path: number[] = [];
    let rare = false, approx = false;
    for (let i = 0; ; i++) {
      const view = this.view(path), move = line[i];
      if (view.type !== 'action' || view.player !== move.player) throw new Error('この場面は、2 人のソルバーではたどれませんでした');
      let choice = -1, gap = Infinity;
      view.actions.forEach((a, k) => {
        const kind = a.kind === 'bet' ? 'raise' : a.kind;
        const d = move.kind === 'raise' ? Math.abs(a.to - move.to) : 0;
        if (kind === move.kind && d < gap) { choice = k; gap = d; }
      });
      if (choice < 0) throw new Error('この場面は、2 人のソルバーではたどれませんでした');
      if (gap > move.to * 0.1) approx = true;
      if (i === line.length - 1) return { path, choice, view, rare, approx };
      const share = view.player === hero ? view.hands.find((h) => h.combo === combo)?.freq[choice] ?? 0 : view.share[choice];
      if (share < 0.02) rare = true;
      path.push(choice);
    }
  }

  /** 選択肢をたどり、着いた地点と、2 人がそこまで来る重みを返す。 */
  private reachAt(path: number[]) {
    let node = this.root;
    let board = [...this.config.board], start = 0;
    const reach: [Float64Array, Float64Array] = [this.weights[0].slice(), this.weights[1].slice()];
    for (const step of path) {
      if (node.type === 'action') {
        const p = node.player, n = this.hands[p].length, sigma = new Float64Array(n * node.actions.length);
        if (!node.children[step]) throw new Error('その選択肢はありません');
        PostflopSolver.normalize(node.sum, node.actions.length, n, sigma);
        for (let h = 0; h < n; h++) reach[p][h] *= sigma[step * n + h];
        node = node.children[step];
      } else if (node.type === 'chance') {
        const at = node.cards.indexOf(step);
        if (at < 0) throw new Error('そのカードは配れません');
        for (const p of [0, 1] as const) for (let h = 0; h < reach[p].length; h++) if (this.cards[p][2 * h] === step || this.cards[p][2 * h + 1] === step) reach[p][h] = 0;
        board = [...board, step];
        start = node.spent[0];
        node = node.children[at];
      } else throw new Error('この先はありません');
    }
    return { node, board, start, reach };
  }

  /** path は、たどった選択肢の番号（配られたカードの所は、カードの番号）。 */
  view(path: number[]): SpotView {
    const { node, board, start, reach } = this.reachAt(path);
    const spent = node.spent;
    const common = { board, pot: this.config.pot + spent[0] + spent[1], stacks: [this.config.stack - spent[0], this.config.stack - spent[1]] as [number, number], street: [spent[0] - start, spent[1] - start] as [number, number] };
    if (node.type === 'chance') return { ...common, type: 'chance', cards: node.cards };
    if (node.type === 'fold') return { ...common, type: 'end', winner: node.winner };
    if (node.type === 'showdown') return { ...common, type: 'end', winner: null };

    const p = node.player, q = (1 - p) as Player, n = this.hands[p].length, k = node.actions.length;
    const sigma = new Float64Array(k * n), mass = new Float64Array(n);
    PostflopSolver.normalize(node.sum, k, n, sigma);
    this.compatible(p, reach[q], mass);
    const evs = node.children.map((child) => {
      const v = new Float64Array(n);
      this.walk(child, p, reach[q], v, Mode.Average);
      // もう出したチップは戻らないので、ここから先の増減に直す（フォールドが 0 になる）
      return v.map((x, h) => (mass[h] > 1e-12 ? x / mass[h] + spent[p] : 0));
    });
    const hands: HandView[] = [];
    for (let h = 0; h < n; h++) {
      if (!(mass[h] > 1e-12) || board.includes(this.cards[p][2 * h]) || board.includes(this.cards[p][2 * h + 1])) continue;
      hands.push({
        combo: this.hands[p][h], weight: reach[p][h],
        freq: node.actions.map((_, a) => sigma[a * n + h]), ev: evs.map((v) => v[h]),
      });
    }
    // 全体の割合は、相手と重ならない組み合わせの数で重み付けする
    const share = node.actions.map((_, a) => { let s = 0; for (let h = 0; h < n; h++) s += reach[p][h] * mass[h] * sigma[a * n + h]; return s; });
    const all = share.reduce((a, b) => a + b, 0);
    return { ...common, type: 'action', player: p, toCall: node.toCall, actions: node.actions, share: share.map((s) => (all > 0 ? s / all : 0)), hands };
  }
}

/** 実際の手を木の上でたどった結果。最後の手を選ぶ場面（view）と、その手の番号（choice）。 */
export interface LineView {
  path: number[]; choice: number;
  view: SpotView & { type: 'action' };
  /** GTO ではほとんど起きない流れを通った。その先は計算で詰められていないので、答えは目安。 */
  rare: boolean;
  /** 同じ大きさのベットが木になく、離れた大きさで代わりに計算した。 */
  approx: boolean;
}
/** 場面の説明に使う数字（すべて 0〜1）。 */
export interface SpotFacts {
  /** 相手がここまで来る手札に対する、最後まで見たときの勝率 */
  equity: number;
  /** コールで損しないために必要な勝率（コールがなければ 0） */
  need: number;
  /** 選択肢ごとの、賭けたときに相手が降りる割合と、降りなかった相手への勝率。賭けない手は null */
  bets: ({ folds: number; called: number } | null)[];
}
export interface HandView {
  /** コンボ番号（COMBO_CARDS） */
  combo: number;
  /** この場面まで来る重み */
  weight: number;
  /** 選択肢ごとの、選ぶ割合と EV（bb。フォールドが 0） */
  freq: number[];
  ev: number[];
}
interface SpotCommon {
  board: Card[]; pot: number;
  /** 残りのチップと、このストリートで出した額 */
  stacks: [number, number]; street: [number, number];
}
export type SpotView = SpotCommon & (
  | { type: 'action'; player: Player; toCall: number; actions: PostflopAction[]; share: number[]; hands: HandView[] }
  | { type: 'chance'; cards: Card[] }
  /** winner が null ならショーダウン */
  | { type: 'end'; winner: Player | null });
