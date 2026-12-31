/// <reference lib="webworker" />
import { computeEquity, type PlayerInput } from '../engine/equity';
import { setCpuStyle } from '../game/cpu';
import { analyze } from '../game/ev';
import { CfrPlusSolver, expectedValue } from '../solver/cfr';
import { kuhnTree } from '../solver/kuhn';
import { PostflopSolver } from '../solver/postflop';
import { solvePushFold } from '../solver/pushfold';
import type { WorkerRequest, WorkerResponse } from './protocol';

/**
 * 重い計算はすべてここで実行し、UI スレッドを止めない。
 * ソルバーは進捗を逐次送り、最後に結果を送る。
 */
const post = (m: WorkerResponse) => (self as DedicatedWorkerGlobalScope).postMessage(m);

/** 最後に解いたターン・リバーの答え。 */
let postflop: PostflopSolver | null = null;

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    switch (req.type) {
      case 'pushfold': {
        let last = 0;
        const sol = solvePushFold(req.params, (it, mbb) => {
          const now = performance.now();
          if (now - last > 50) { last = now; post({ id: req.id, type: 'progress', iteration: it, value: mbb }); }
        });
        post({ id: req.id, type: 'pushfold', result: sol });
        break;
      }
      case 'equity': {
        const players: PlayerInput[] = req.players.map((p) =>
          p.kind === 'hand' ? { kind: 'hand', cards: p.cards } : { kind: 'range', range: Float32Array.from(p.range) });
        post({ id: req.id, type: 'equity', result: computeEquity(players, req.board, { iterations: req.iterations }) });
        break;
      }
      case 'postflop': {
        const t0 = performance.now();
        postflop = null; // 前の答えのメモリを先に空ける
        const s = new PostflopSolver(req.config);
        const exploitability = s.solve(req.iterations, req.target, (it, share) => post({ id: req.id, type: 'progress', iteration: it, value: share }));
        postflop = s;
        post({ id: req.id, type: 'postflop', result: { exploitability, iterations: s.iteration, ms: performance.now() - t0 } });
        break;
      }
      case 'postflop-view': {
        if (!postflop) throw new Error('先に計算してください');
        post({ id: req.id, type: 'postflop-view', result: postflop.view(req.path) });
        break;
      }
      case 'postflop-facts': {
        if (!postflop) throw new Error('先に計算してください');
        post({ id: req.id, type: 'postflop-facts', result: postflop.facts(req.path, req.combo) });
        break;
      }
      case 'postflop-line': {
        if (!postflop) throw new Error('先に計算してください');
        post({ id: req.id, type: 'postflop-line', result: postflop.follow(req.line, req.hero, req.combo) });
        break;
      }
      case 'analyze': {
        // 推定レンジもロールアウトも CPU の戦略を使うので、画面と同じタイプにそろえる
        setCpuStyle(req.style);
        post({ id: req.id, type: 'analyze', result: analyze(req.state, req.hero, req.history, req.rollouts, req.seed) });
        break;
      }
      case 'kuhn': {
        const tree = kuhnTree();
        const solver = new CfrPlusSolver(tree, req.variant);
        const trace: [number, number][] = [];
        const t0 = performance.now();
        solver.run(req.iterations, (it, ex) => trace.push([it, ex * 1000]), 5);
        const sigma = solver.averageStrategy();
        post({
          id: req.id, type: 'kuhn',
          result: {
            trace, ms: performance.now() - t0,
            value: expectedValue(tree, sigma),
            strategy: [...sigma].map(([k, v]) => [k, v[1]] as [string, number]).sort(),
          },
        });
        break;
      }
    }
  } catch (err) {
    post({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
