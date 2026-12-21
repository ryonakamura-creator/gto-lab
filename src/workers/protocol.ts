import type { Card } from '../engine/cards';
import type { Analysis, CpuDecision } from '../game/ev';
import type { CpuStyle } from '../game/cpu';
import type { HandState } from '../game/holdem';
import type { EquityResult } from '../engine/equity';
import type { CfrVariant } from '../solver/cfr';
import type { PushFoldParams, PushFoldSolution } from '../solver/pushfold';

export interface KuhnResult {
  trace: [number, number][];
  ms: number;
  value: number;
  /** [情報集合, ベット/コールの確率] */
  strategy: [string, number][];
}

export type SerializablePlayer = { kind: 'hand'; cards: [Card, Card] } | { kind: 'range'; range: number[] };

export type WorkerRequest =
  | { id: number; type: 'pushfold'; params: PushFoldParams }
  | { id: number; type: 'equity'; players: SerializablePlayer[]; board: Card[]; iterations: number }
  | { id: number; type: 'kuhn'; iterations: number; variant: CfrVariant }
  | { id: number; type: 'analyze'; state: HandState; hero: number; history: CpuDecision[]; rollouts: number; seed: number; style: CpuStyle };

export type WorkerResponse =
  | { id: number; type: 'progress'; iteration: number; value: number }
  | { id: number; type: 'pushfold'; result: PushFoldSolution }
  | { id: number; type: 'equity'; result: EquityResult }
  | { id: number; type: 'kuhn'; result: KuhnResult }
  | { id: number; type: 'analyze'; result: Analysis }
  | { id: number; type: 'error'; message: string };
