/**
 * Generic CFR+ for two-player zero-sum extensive-form games with an explicit
 * game tree, plus an exact best-response / exploitability computation.
 *
 * Used for small reference games (Kuhn poker) whose Nash equilibria are known
 * analytically, which lets the test suite verify the algorithm itself.
 *
 * References:
 *   Zinkevich et al., "Regret Minimization in Games with Incomplete Information" (NeurIPS 2007)
 *   Tammelin, "Solving Large Imperfect Information Games Using CFR+" (2014)
 */
export type GameNode =
  | { type: 'terminal'; utility: number } // payoff to player 0
  | { type: 'chance'; outcomes: { prob: number; node: GameNode }[] }
  | { type: 'decision'; player: 0 | 1; infoset: string; actions: string[]; children: GameNode[] };

interface InfoSet {
  key: string;
  player: 0 | 1;
  actions: string[];
  regret: Float64Array;
  strategySum: Float64Array;
}

export type Strategy = Map<string, Float64Array>;

/**
 * 'cfr+' : regret matching+ with linear averaging (Tammelin 2014)
 * 'dcfr' : Discounted CFR, α=1.5 β=0 γ=2 (Brown & Sandholm, AAAI 2019)
 */
export type CfrVariant = 'cfr+' | 'dcfr';

export class CfrPlusSolver {
  readonly infosets = new Map<string, InfoSet>();
  iteration = 0;

  constructor(readonly root: GameNode, readonly variant: CfrVariant = 'dcfr') {
    const visit = (n: GameNode) => {
      if (n.type === 'chance') n.outcomes.forEach((o) => visit(o.node));
      else if (n.type === 'decision') {
        if (!this.infosets.has(n.infoset)) {
          const k = n.actions.length;
          this.infosets.set(n.infoset, { key: n.infoset, player: n.player, actions: n.actions, regret: new Float64Array(k), strategySum: new Float64Array(k) });
        }
        n.children.forEach(visit);
      }
    };
    visit(root);
  }

  /** Regret matching: play actions in proportion to positive cumulative regret. */
  private current(is: InfoSet): Float64Array {
    const k = is.actions.length;
    const s = new Float64Array(k);
    let total = 0;
    for (let a = 0; a < k; a++) if (is.regret[a] > 0) total += is.regret[a];
    for (let a = 0; a < k; a++) s[a] = total > 0 ? Math.max(is.regret[a], 0) / total : 1 / k;
    return s;
  }

  private cfr(node: GameNode, p: 0 | 1, reachP: number, reachOpp: number): number {
    if (node.type === 'terminal') return p === 0 ? node.utility : -node.utility;
    if (node.type === 'chance') {
      let v = 0;
      for (const o of node.outcomes) v += o.prob * this.cfr(o.node, p, reachP, reachOpp * o.prob);
      return v;
    }
    const is = this.infosets.get(node.infoset)!;
    const sigma = this.current(is);
    const k = sigma.length;
    if (node.player !== p) {
      let v = 0;
      for (let a = 0; a < k; a++) if (sigma[a] > 0) v += sigma[a] * this.cfr(node.children[a], p, reachP, reachOpp * sigma[a]);
      return v;
    }
    const va = new Float64Array(k);
    let v = 0;
    for (let a = 0; a < k; a++) {
      va[a] = this.cfr(node.children[a], p, reachP * sigma[a], reachOpp);
      v += sigma[a] * va[a];
    }
    const t = this.iteration;
    if (this.variant === 'cfr+') {
      for (let a = 0; a < k; a++) {
        is.regret[a] = Math.max(0, is.regret[a] + reachOpp * (va[a] - v));
        is.strategySum[a] += t * reachP * sigma[a]; // linear averaging
      }
    } else {
      const pos = t ** 1.5 / (t ** 1.5 + 1), avg = (t / (t + 1)) ** 2;
      for (let a = 0; a < k; a++) {
        const r = is.regret[a] + reachOpp * (va[a] - v);
        is.regret[a] = r * (r > 0 ? pos : 0.5);
        is.strategySum[a] = (is.strategySum[a] + reachP * sigma[a]) * avg;
      }
    }
    return v;
  }

  /** One CFR+ iteration with alternating updates. */
  step(): void {
    this.iteration++;
    this.cfr(this.root, 0, 1, 1);
    this.cfr(this.root, 1, 1, 1);
  }

  run(iterations: number, onCheckpoint?: (it: number, exploitability: number) => void, every = 10): void {
    for (let i = 0; i < iterations; i++) {
      this.step();
      if (onCheckpoint && (this.iteration % every === 0 || i === iterations - 1)) onCheckpoint(this.iteration, exploitability(this.root, this.averageStrategy()));
    }
  }

  averageStrategy(): Strategy {
    const out: Strategy = new Map();
    for (const is of this.infosets.values()) {
      const total = is.strategySum.reduce((a, b) => a + b, 0);
      out.set(is.key, is.strategySum.map((x) => (total > 0 ? x / total : 1 / is.actions.length)));
    }
    return out;
  }
}

/** Expected utility to player 0 when both players follow `strategy`. */
export function expectedValue(node: GameNode, strategy: Strategy): number {
  if (node.type === 'terminal') return node.utility;
  if (node.type === 'chance') return node.outcomes.reduce((v, o) => v + o.prob * expectedValue(o.node, strategy), 0);
  const s = strategy.get(node.infoset)!;
  return node.children.reduce((v, c, a) => v + (s[a] > 0 ? s[a] * expectedValue(c, strategy) : 0), 0);
}

/**
 * Value player `p` achieves by best-responding to the opponent's fixed strategy.
 *
 * In a perfect-recall game, any infoset of p that is reachable after infoset I
 * has strictly more of p's own actions on its path, so deciding infosets in
 * descending order of "own actions taken" guarantees each decision sees its
 * future choices already fixed. Each infoset picks the action maximising the
 * opponent- and chance-reach-weighted value summed over all its histories.
 */
export function bestResponseValue(root: GameNode, strategy: Strategy, p: 0 | 1): number {
  const members = new Map<string, { node: GameNode & { type: 'decision' }; reach: number }[]>();
  const ownDepth = new Map<string, number>();
  const collect = (n: GameNode, reach: number, depth: number) => {
    if (n.type === 'terminal') return;
    if (n.type === 'chance') return n.outcomes.forEach((o) => collect(o.node, reach * o.prob, depth));
    if (n.player === p) {
      if (!members.has(n.infoset)) members.set(n.infoset, []);
      members.get(n.infoset)!.push({ node: n, reach });
      ownDepth.set(n.infoset, depth);
      n.children.forEach((c) => collect(c, reach, depth + 1));
    } else {
      const s = strategy.get(n.infoset)!;
      n.children.forEach((c, a) => collect(c, reach * s[a], depth));
    }
  };
  collect(root, 1, 0);

  const choice = new Map<string, number>();
  const sign = p === 0 ? 1 : -1;
  const value = (n: GameNode): number => {
    if (n.type === 'terminal') return sign * n.utility;
    if (n.type === 'chance') return n.outcomes.reduce((v, o) => v + o.prob * value(o.node), 0);
    if (n.player === p) return value(n.children[choice.get(n.infoset)!]);
    const s = strategy.get(n.infoset)!;
    return n.children.reduce((v, c, a) => v + (s[a] > 0 ? s[a] * value(c) : 0), 0);
  };

  const order = [...members.keys()].sort((a, b) => ownDepth.get(b)! - ownDepth.get(a)!);
  for (const key of order) {
    const hs = members.get(key)!;
    const k = hs[0].node.actions.length;
    let best = 0, bestV = -Infinity;
    for (let a = 0; a < k; a++) {
      let v = 0;
      for (const { node, reach } of hs) if (reach > 0) v += reach * value(node.children[a]);
      if (v > bestV) { bestV = v; best = a; }
    }
    choice.set(key, best);
  }
  return value(root);
}

/** Average gain of a best-responding opponent; 0 exactly at a Nash equilibrium. */
export function exploitability(root: GameNode, strategy: Strategy): number {
  return (bestResponseValue(root, strategy, 0) + bestResponseValue(root, strategy, 1)) / 2;
}
