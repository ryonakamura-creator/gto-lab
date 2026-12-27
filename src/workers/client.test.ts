import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** 本物の代わりに使う、返事を手で返せるワーカー。 */
class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: WorkerRequest[] = [];
  terminate = vi.fn();
  constructor() { FakeWorker.made.push(this); }
  postMessage(m: WorkerRequest) { this.sent.push(m); }
}

describe('SolverClient', () => {
  beforeEach(() => {
    vi.resetModules();
    FakeWorker.made = [];
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('ワーカーがエラーを返したら、その依頼を失敗にする', async () => {
    const { solver } = await import('./client');
    const p = solver.kuhn(10, 'dcfr');
    const w = FakeWorker.made[0];
    w.onmessage!({ data: { id: w.sent[0].id, type: 'error', message: 'だめでした' } });
    await expect(p).rejects.toThrow('だめでした');
  });

  it('ワーカーを読み込めなければ、待っている依頼をすべて失敗にし、次の依頼で作り直す', async () => {
    const { solver } = await import('./client');
    const waiting = [solver.kuhn(10, 'dcfr'), solver.pushFold({ stack: 10 })];
    const settled = Promise.allSettled(waiting);
    FakeWorker.made[0].onerror!();
    expect((await settled).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(FakeWorker.made[0].terminate).toHaveBeenCalled();

    void solver.pushFold({ stack: 10 });
    expect(FakeWorker.made).toHaveLength(2);
    expect(FakeWorker.made[1].sent).toHaveLength(1);
  });
});
