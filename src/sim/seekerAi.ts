/**
 * Seeker AI (designer, 2026-07-14): first cut of a smarter tier above the
 * random-legal-move "Beginner" AI. Scoped-down per designer agreement — the
 * full "evaluate contested portals, dislodge or take the next one, protect
 * or disrupt with the fourth character" spec is a later tier. This first cut
 * only changes movement targeting: greedily approach the nearest portal
 * every step. No contest/dislodge/protect logic, no smarter character or
 * ability choice yet.
 */

import { CHARACTERS, directionVector, menhirSpots, samePos } from '../engine';
import type {
  GameState,
  Pos,
  ProgramAction,
  RelativeDirection,
  Rng,
  Seat,
} from '../engine';

const DIRS: RelativeDirection[] = ['forward', 'left', 'right'];

function chebyshev(a: Pos, b: Pos): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function nearestPortal(from: Pos, portals: Pos[]): Pos {
  let best = portals[0]!;
  let bestDist = chebyshev(from, best);
  for (const p of portals.slice(1)) {
    const d = chebyshev(from, p);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/** Which relative direction (if any) makes progress toward `target`, given
 *  movement is only ever forward/left/right — there is no "backward" in
 *  this game. Chebyshev distance only drops when the DOMINANT axis (the one
 *  with the larger remaining delta) moves; picking a step that only shrinks
 *  the tied/smaller axis looks like a no-op one step at a time and an
 *  earlier version of this heuristic gave up and passed forever whenever
 *  dx and dy were exactly tied. Fixing this: always attack whichever axis
 *  is currently >= the other (falling back to the other axis if the wanted
 *  absolute direction isn't reachable this seat's relative set) — this
 *  still needs two steps to shave a tied max down by one, but it always
 *  makes real progress instead of stalling. */
export function stepToward(pos: Pos, target: Pos, seat: Seat): RelativeDirection | null {
  const dx = target.x - pos.x;
  const dy = target.y - pos.y;
  if (dx === 0 && dy === 0) return null;
  const wantX = Math.abs(dx) >= Math.abs(dy) && dx !== 0;
  const primary = wantX ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
  for (const d of DIRS) {
    const v = directionVector(seat, d);
    if (v.x === primary.x && v.y === primary.y) return d;
  }
  // The wanted absolute direction is this seat's "backward" — unreachable.
  // Fall back to the other axis instead of stalling.
  const fallback = wantX ? { x: 0, y: Math.sign(dy) } : { x: Math.sign(dx), y: 0 };
  if (fallback.x === 0 && fallback.y === 0) return null;
  for (const d of DIRS) {
    const v = directionVector(seat, d);
    if (v.x === fallback.x && v.y === fallback.y) return d;
  }
  return null;
}

/** Character choice stays random (character-strategy is a later tier); the
 *  spawn spot is chosen to minimize distance to the nearest portal — directly
 *  serving "get your first character onto the closest portal". */
export function seekerDeploy(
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
  const spots = menhirSpots(seat, state.config.boardSize);
  const freeIdx = spots.map((_, i) => i).filter((i) => !usedSpots.includes(i));

  let bestIdx = freeIdx[0]!;
  let bestDist = chebyshev(spots[bestIdx]!, nearestPortal(spots[bestIdx]!, state.portals));
  for (const i of freeIdx.slice(1)) {
    const d = chebyshev(spots[i]!, nearestPortal(spots[i]!, state.portals));
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return {
    charId: available[rng.int(available.length)]!,
    spawnSpotIndex: bestIdx,
  };
}

/** Greedily move toward the portal nearest this character's spawn spot, one
 *  relative direction at a time; stays put once arrived. Specials keep the
 *  same random cadence/cap as the Beginner AI — only movement targeting
 *  changes for this first cut. */
export function seekerProgram(
  state: GameState,
  charId: string,
  seat: Seat,
  spawnSpotIndex: number,
  rng: Rng,
): ProgramAction[] {
  const def = CHARACTERS.find((c) => c.id === charId)!;
  const capped = state.config.abilityCap === 'limited';
  const max = state.config.abilityCapMax;
  let pos = menhirSpots(seat, state.config.boardSize)[spawnSpotIndex]!;
  const target = nearestPortal(pos, state.portals);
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
      continue;
    }
    if (samePos(pos, target)) {
      out.push({ kind: 'pass' });
      continue;
    }
    const dir = stepToward(pos, target, seat);
    if (dir) {
      out.push({ kind: 'move', dir });
      const v = directionVector(seat, dir);
      pos = { x: pos.x + v.x, y: pos.y + v.y };
    } else {
      out.push({ kind: 'pass' });
    }
  }
  return out;
}
