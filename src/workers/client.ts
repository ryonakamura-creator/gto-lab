import type { Card } from '../engine/cards';
import type { EquityResult } from '../engine/equity';
import type { CpuStyle } from '../game/cpu';
import type { Analysis, CpuDecision } from '../game/ev';
import type { HandState } from '../game/holdem';
import type { CfrVariant } from '../solver/cfr';
import type { LineMove, LineView, Player, PostflopConfig, SpotFacts, SpotView } from '../solver/postflop';
import type { PushFoldParams, PushFoldSolution } from '../solver/pushfold';
import type { KuhnResult, PostflopResult, SerializablePlayer, WorkerRequest, WorkerResponse } from './protocol';

type Pending = { resolve: (v: never) => void; reject: (e: Error) => void; onProgress?: (it: number, v: number) => void };
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/** 1 つの Web Worker を Promise で呼び出す RPC。 */
class SolverClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private cache = new Map<string, Promise<PushFoldSolution>>();

  /** eager なら、最初の依頼を待たずにワーカーを読み込んでおく。 */
  constructor(eager: boolean) { if (eager) this.worker = this.start(); }

  private start(): Worker {
    const worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.type === 'progress') return p.onProgress?.(m.iteration, m.value);
      this.pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(m.message));
      else p.resolve(m.result as never);
    };
    // ワーカーの読み込みに失敗すると、返事は永遠に来ない。待っている依頼をすべて失敗にし、次の依頼で作り直す。
    worker.onerror = () => {
      worker.terminate();
      this.worker = null;
      const waiting = [...this.pending.values()];
      this.pending.clear();
      for (const p of waiting) p.reject(new Error('計算プログラムを読み込めませんでした'));
    };
    return worker;
  }

  private call<T>(req: DistributiveOmit<WorkerRequest, 'id'>, onProgress?: Pending['onProgress']): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.worker ??= this.start();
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

  /** ターン・リバーを解く。精度がポットの target 倍になるか、iterations 回で終わる。 */
  postflop(config: PostflopConfig, iterations: number, target: number, onProgress?: Pending['onProgress']): Promise<PostflopResult> {
    return this.call({ type: 'postflop', config, iterations, target }, onProgress);
  }

  /** 最後に解いた答えの、1 つの場面を見る。 */
  postflopView(path: number[]): Promise<SpotView> {
    return this.call({ type: 'postflop-view', path });
  }

  /** 最後に解いた答えの、その場面の説明に使う数字。 */
  postflopFacts(path: number[], combo: number): Promise<SpotFacts> {
    return this.call({ type: 'postflop-facts', path, combo });
  }

  /** 最後に解いた答えの上で、実際に打たれた手をたどる。 */
  postflopLine(line: LineMove[], hero: Player, combo: number): Promise<LineView> {
    return this.call({ type: 'postflop-line', line, hero, combo });
  }

  kuhn(iterations: number, variant: CfrVariant): Promise<KuhnResult> {
    return this.call({ type: 'kuhn', iterations, variant });
  }
}

export const solver = new SolverClient(true);
/** ターン・リバーの計算は長く、答えも 1 つずつしか持てないので、画面ごとに別のワーカーを使う（使うまで読み込まない）。 */
export const postflopSolver = new SolverClient(false);
export const postflopTrainer = new SolverClient(false);
export const postflopDrill = new SolverClient(false);
