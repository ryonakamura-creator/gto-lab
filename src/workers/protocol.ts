import type { Card } from '../engine/cards';
import type { EquityResult } from '../engine/equity';
import type { CfrVariant } from '../solver/cfr';
import type { PushFoldParams, PushFoldSolution } from '../solver/pushfold';

export interface KuhnResult {
  trace: [number, number][];
  ms: number;
  value: number;
  /** [infoset, probability of bet/call] */
  strategy: [string, number][];
}

export type SerializablePlayer = { kind: 'hand'; cards: [Card, Card] } | { kind: 'range'; range: number[] };

export type WorkerRequest =
  | { id: number; type: 'pushfold'; params: PushFoldParams }
  | { id: number; type: 'equity'; players: SerializablePlayer[]; board: Card[]; iterations: number }
  | { id: number; type: 'kuhn'; iterations: number; variant: CfrVariant };

export type WorkerResponse =
  | { id: number; type: 'progress'; iteration: number; value: number }
  | { id: number; type: 'pushfold'; result: PushFoldSolution }
  | { id: number; type: 'equity'; result: EquityResult }
  | { id: number; type: 'kuhn'; result: KuhnResult }
  | { id: number; type: 'error'; message: string };
