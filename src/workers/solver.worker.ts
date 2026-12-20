/// <reference lib="webworker" />
import { computeEquity, type PlayerInput } from '../engine/equity';
import { CfrPlusSolver, expectedValue } from '../solver/cfr';
import { kuhnTree } from '../solver/kuhn';
import { solvePushFold } from '../solver/pushfold';
import type { WorkerRequest, WorkerResponse } from './protocol';

/**
 * All heavy computation runs here so the UI thread never blocks:
 * the solver streams progress messages, then posts the final result.
 */
const post = (m: WorkerResponse) => (self as DedicatedWorkerGlobalScope).postMessage(m);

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
