/**
 * Random-legal-move AI: the engine's stress tester and the balance lab's
 * noise floor. It plays legally and instantly — deploys, programs within the
 * ability cap, and answers every PendingDecision — but with zero intent.
 * Character win rates under random play detect gross outliers only.
 */

import { CHARACTERS, menhirSpots } from '../engine';
import type {
  GameState,
  ProgramAction,
  RelativeDirection,
  Rng,
  Seat,
} from '../engine';

const DIRS: RelativeDirection[] = ['forward', 'left', 'right'];

/** Draft picks stay random-from-remaining regardless of AI tier (designer,
 *  2026-07-14) — smarter drafting is a later tier's concern, not this one's. */
export function randomDraftPick(state: GameState, rng: Rng): string {
  return state.draftPool[rng.int(state.draftPool.length)]!;
}

export function randomDeploy(
  state: GameState,
  seat: Seat,
  round: number,
  rng: Rng,
): { charId: string; spawnSpotIndex: number } {
  const player = state.players[seat]!;
  const available = player.hand.filter((id) => !player.used.includes(id));
  const usedSpots = state.characters
    .filter((c) => c.seat === seat)
    .map((c) => c.spawnSpotIndex);
  const spotCount = menhirSpots(seat, state.config.boardSize).length;
  const freeSpots = Array.from({ length: spotCount }, (_, i) => i).filter(
    (i) => !usedSpots.includes(i),
  );
  return {
    charId: available[rng.int(available.length)]!,
    spawnSpotIndex: freeSpots[rng.int(freeSpots.length)]!,
  };
}

export function randomProgram(
  state: GameState,
  charId: string,
  rng: Rng,
): ProgramAction[] {
  const def = CHARACTERS.find((c) => c.id === charId)!;
  const capped = state.config.abilityCap === 'limited';
  const max = state.config.abilityCapMax;
  const out: ProgramAction[] = [];
  let specials = 0;
  for (let i = 0; i < state.config.actionsPerRound; i++) {
    const roll = rng.next();
    if (roll < 0.25 && (!capped || specials < max)) {
      specials += 1;
      out.push({
        kind: 'special',
        dir: def.direction === 'programmed' ? DIRS[rng.int(3)]! : null,
      });
    } else if (roll < 0.85) {
      // Forward-biased movement so random games actually go somewhere.
      out.push({ kind: 'move', dir: rng.next() < 0.6 ? 'forward' : DIRS[rng.int(3)]! });
    } else {
      out.push({ kind: 'pass' });
    }
  }
  return out;
}

/** Answer the current PendingDecision with a random legal option. */
export function randomDecision(state: GameState, rng: Rng) {
  const pending = state.pending!;
  return {
    type: 'decision' as const,
    seat: pending.seat,
    characterId: pending.characterId,
    choice: pending.options[rng.int(pending.options.length)]!,
  };
}
