/**
 * Stamped game logs (D7): every exported log carries the exact rule config,
 * engine version, seed, and seat kinds that produced it — so balance data can
 * be grouped by variant and logs from older engines are never silently mixed
 * with newer ones.
 */

import { ENGINE_VERSION } from './config';
import type { GameConfig } from './config';
import { apply, createGame } from './game';
import type { GameState, InputEvent, PlayerKind, Scores } from './types';

export interface GameLog {
  engineVersion: string;
  config: GameConfig;
  seed: number;
  playerKinds: [PlayerKind, PlayerKind, PlayerKind, PlayerKind];
  events: InputEvent[];
  scores: Scores | null;
  exportedAt: string;
}

export function exportGameLog(
  state: GameState,
  playerKinds: [PlayerKind, PlayerKind, PlayerKind, PlayerKind],
): GameLog {
  return {
    engineVersion: ENGINE_VERSION,
    config: state.config,
    seed: state.seed,
    playerKinds,
    events: [...state.log],
    scores: state.scores,
    exportedAt: new Date().toISOString(),
  };
}

export class VersionMismatchError extends Error {}

/** Rebuild the full game state from a stamped log. Refuses logs from other
 *  engine versions — replay semantics may have changed (D7 guard). */
export function replayGameLog(log: GameLog): GameState {
  if (log.engineVersion !== ENGINE_VERSION) {
    throw new VersionMismatchError(
      `log is from engine ${log.engineVersion}, this is ${ENGINE_VERSION}`,
    );
  }
  const state = createGame(log.config, log.seed, log.playerKinds);
  for (const event of log.events) apply(state, event);
  return state;
}
