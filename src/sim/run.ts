/**
 * The headless game runner: plays one full AI game from a seed, guarding
 * against softlocks (an unanswered PendingDecision or a stuck phase is a
 * BUG, never a shrug — the run records it and moves on).
 */

import { apply, createGame } from '../engine';
import type { GameConfig, GameState, Seat } from '../engine';
import { createRng } from '../engine';
import { randomDecision, randomDeploy, randomProgram } from './randomAi';

export interface GameResult {
  seed: number;
  ok: boolean;
  error?: string;
  winner: Seat | null; // null = draw (or error)
  draw: boolean;
  /** Character ids deployed by the winning seat ([] on draw/error). */
  winningCharacters: string[];
  decisions: number;
  traceLength: number;
  /** Final state, only when requested via keepState (tests, exports). */
  state?: GameState;
}

const SEATS: Seat[] = [0, 1, 2, 3];

export function runGame(
  config: GameConfig,
  seed: number,
  keepState = false,
): GameResult {
  const aiRng = createRng(seed ^ 0x5eed);
  let state: GameState;
  let decisions = 0;
  try {
    state = createGame(config, seed, ['ai', 'ai', 'ai', 'ai']);
    let safety = 10_000;
    while (state.phase.name !== 'finished') {
      if (--safety <= 0) throw new Error('softlock: game did not finish');
      if (state.pending) {
        decisions += 1;
        apply(state, randomDecision(state, aiRng));
        continue;
      }
      if (state.phase.name === 'deploy') {
        const round = state.phase.round;
        for (const seat of SEATS) {
          const already = state.characters.some(
            (c) => c.seat === seat && c.deployedRound === round,
          );
          if (already) continue;
          const d = randomDeploy(state, seat, round, aiRng);
          apply(state, { type: 'deploy', seat, round, ...d });
          if (state.pending) break; // impossible during deploy, but be safe
        }
        continue;
      }
      if (state.phase.name === 'programming') {
        const round = state.phase.round;
        for (const seat of SEATS) {
          const player = state.players[seat]!;
          if (player.lockedRound >= round) continue;
          const instance = state.characters.find(
            (c) => c.seat === seat && c.deployedRound === round,
          )!;
          apply(state, {
            type: 'lock',
            seat,
            round,
            actions: randomProgram(state, instance.charId, aiRng),
          });
          if (state.pending) break; // resolution may start on the last lock
        }
        continue;
      }
      // phase 'resolution' without pending should never persist — advance()
      // only exits resolution on pending, round end, or game end.
      throw new Error(`softlock: stuck in ${state.phase.name}`);
    }
  } catch (err) {
    return {
      seed,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      winner: null,
      draw: false,
      winningCharacters: [],
      decisions,
      traceLength: 0,
    };
  }

  const winner = state.scores?.winners[0] ?? null;
  return {
    seed,
    ok: true,
    winner,
    draw: state.scores?.draw ?? true,
    winningCharacters:
      winner === null ? [] : state.players[winner]!.used.slice(),
    decisions,
    traceLength: state.trace.length,
    ...(keepState ? { state } : {}),
  };
}
