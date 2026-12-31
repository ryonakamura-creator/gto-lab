import type { Card } from '../engine/cards';
import type { Analysis, CpuDecision } from '../game/ev';
import type { CpuStyle } from '../game/cpu';
import type { HandState } from '../game/holdem';
import type { EquityResult } from '../engine/equity';
import type { CfrVariant } from '../solver/cfr';
import type { LineMove, LineView, Player, PostflopConfig, SpotFacts, SpotView } from '../solver/postflop';
import type { PushFoldParams, PushFoldSolution } from '../solver/pushfold';

export interface KuhnResult {
  trace: [number, number][];
  ms: number;
  value: number;
  /** [情報集合, ベット/コールの確率] */
  strategy: [string, number][];
}

export interface PostflopResult {
  /** 最善の対策をされたときの損（ポットに対する割合）。 */
  exploitability: number;
  iterations: number;
  ms: number;
}

export type SerializablePlayer = { kind: 'hand'; cards: [Card, Card] } | { kind: 'range'; range: number[] };

export type WorkerRequest =
  | { id: number; type: 'pushfold'; params: PushFoldParams }
  | { id: number; type: 'equity'; players: SerializablePlayer[]; board: Card[]; iterations: number }
  | { id: number; type: 'kuhn'; iterations: number; variant: CfrVariant }
  /** ターン・リバーを解く。答えは大きいのでワーカーの中に置き、見る場面だけを postflop-view で受け取る。 */
  | { id: number; type: 'postflop'; config: PostflopConfig; iterations: number; target: number }
  | { id: number; type: 'postflop-view'; path: number[] }
  | { id: number; type: 'postflop-facts'; path: number[]; combo: number }
  | { id: number; type: 'postflop-line'; line: LineMove[]; hero: Player; combo: number }
  | { id: number; type: 'analyze'; state: HandState; hero: number; history: CpuDecision[]; rollouts: number; seed: number; style: CpuStyle };

export type WorkerResponse =
  | { id: number; type: 'progress'; iteration: number; value: number }
  | { id: number; type: 'pushfold'; result: PushFoldSolution }
  | { id: number; type: 'equity'; result: EquityResult }
  | { id: number; type: 'kuhn'; result: KuhnResult }
  | { id: number; type: 'postflop'; result: PostflopResult }
  | { id: number; type: 'postflop-view'; result: SpotView }
  | { id: number; type: 'postflop-facts'; result: SpotFacts }
  | { id: number; type: 'postflop-line'; result: LineView }
  | { id: number; type: 'analyze'; result: Analysis }
  | { id: number; type: 'error'; message: string };
