import type { Card } from '../engine/cards';
import type { EquityResult } from '../engine/equity';
import type { CpuStyle } from '../game/cpu';
import type { Analysis, CpuDecision } from '../game/ev';
import type { HandState } from '../game/holdem';
import type { CfrVariant } from '../solver/cfr';
import type { PushFoldParams, PushFoldSolution } from '../solver/pushfold';
import type { KuhnResult, SerializablePlayer, WorkerRequest, WorkerResponse } from './protocol';

type Pending = { resolve: (v: never) => void; reject: (e: Error) => void; onProgress?: (it: number, v: number) => void };
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/** 1 つの Web Worker を Promise で呼び出す RPC。 */
class SolverClient {
  private worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private cache = new Map<string, Promise<PushFoldSolution>>();

  constructor() {
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.type === 'progress') return p.onProgress?.(m.iteration, m.value);
      this.pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(m.message));
      else p.resolve(m.result as never);
    };
  }

  private call<T>(req: DistributiveOmit<WorkerRequest, 'id'>, onProgress?: Pending['onProgress']): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending['resolve'], reject, onProgress });
      this.worker.postMessage({ ...req, id });
    });
  }

  /** 解は (スタック, アンティ) ごとにメモ化し、トレーナーでハンドをまたいで再利用する。 */
  pushFold(params: PushFoldParams, onProgress?: Pending['onProgress']): Promise<PushFoldSolution> {
    const key = `${params.stack}|${params.ante ?? 0}|${params.iterations ?? 400}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.call<PushFoldSolution>({ type: 'pushfold', params }, onProgress);
      p.catch(() => this.cache.delete(key));
      this.cache.set(key, p);
    }
    return p;
  }

  equity(players: SerializablePlayer[], board: Card[], iterations = 200_000): Promise<EquityResult> {
    return this.call({ type: 'equity', players, board, iterations });
  }

  /** 対戦中の 1 場面について、各アクションの EV と推定レンジを計算する。 */
  analyze(state: HandState, hero: number, history: CpuDecision[], rollouts = 2500, seed = 1, style: CpuStyle = 'loose'): Promise<Analysis> {
    return this.call({ type: 'analyze', state, hero, history, rollouts, seed, style });
  }

  kuhn(iterations: number, variant: CfrVariant): Promise<KuhnResult> {
    return this.call({ type: 'kuhn', iterations, variant });
  }
}

export const solver = new SolverClient();
