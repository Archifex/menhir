/**
 * Core engine types.
 *
 * EVENT-SOURCING MODEL (design doc "Engineering decisions" 1, 5):
 *
 *   input events ──► reducer (mutates ONE live state, appends to log)
 *                        │
 *                        ├─► PendingDecision? caller must supply a
 *                        │   'decision' event before anything else advances
 *                        │
 *                        └─► trace (derived per-tick effects — what the UI
 *                            animates and diffs for divergence pacing)
 *
 * Replay = createGame(same config/seed/seats) + re-apply the same events.
 * The determinism test guards this equivalence.
 */

import type { GameConfig } from './config';
import type { Pos, RelativeDirection, Seat } from './board';

export type PlayerKind = 'human' | 'ai';

export type ProgramAction =
  | { kind: 'move'; dir: RelativeDirection }
  | { kind: 'special'; dir: RelativeDirection | null }
  | { kind: 'pass' };

/** A deployed character. Live fields reset every round (full re-simulation). */
export interface CharacterInstance {
  /** Unique per game: `${seat}:${deployedRound}`. */
  id: string;
  charId: string;
  seat: Seat;
  deployedRound: number;
  /** Index (0-3) into the owner's four menhir spots. Exclusive: one spot per
   *  character (OQ10), so rewinds never collide. */
  spawnSpotIndex: number;
  /** Locked 8-action program. Never changes after lock — the past is locked. */
  program: ProgramAction[];
  // ---- live state, wiped at every round start ----
  pos: Pos;
  alive: boolean;
  /** Stun inserts a pause: the flagged step executes nothing and the cursor
   *  does not advance, so the final programmed action falls off the end. */
  stunned: boolean;
  /** Next program index to execute (advances only when an action executes). */
  cursor: number;
  /** Action steps consumed this round (stun consumes a step without advancing
   *  the cursor — that offset is exactly the stun shift). */
  consumedSteps: number;
}

export type EntityType = 'fire' | 'entangle';

/** Cell-occupying board entities. Wiped at round start; re-created by replay. */
export interface CellEntity {
  type: EntityType;
  pos: Pos;
  /** Action steps remaining (fire: 2, entangle: 2 — durations are in steps). */
  stepsRemaining: number;
  ownerSeat: Seat;
}

/** Walls occupy an EDGE between a cell and one absolute direction. */
export interface WallEntity {
  pos: Pos;
  /** Absolute unit vector pointing across the blocked edge. */
  side: Pos;
}

export type InputEvent =
  | { type: 'draft'; seat: Seat; charId: string }
  | { type: 'deploy'; seat: Seat; round: number; charId: string; spawnSpotIndex: number }
  | { type: 'lock'; seat: Seat; round: number; actions: ProgramAction[] }
  | { type: 'decision'; seat: Seat; characterId: string; choice: Pos };

export interface PendingDecision {
  seat: Seat;
  characterId: string;
  kind:
    | 'destination' // Mage: teleport square
    | 'target-in-line' // Sharpshooter: which character in the line
    | 'target-adjacent' // Troll: which orthogonally-adjacent character to slam
    | 'space-in-row' // Druid: which square gets the entangle
    | 'target-in-row' // Nymph: which character to pull
    | 'target-friendly'; // General: which friendly character to rally
  /** Legal choices, precomputed by the engine. Never empty (empty = fizzle,
   *  which the engine resolves itself without asking). */
  options: Pos[];
  /** Absolute direction vector carried from the programmed special, when the
   *  effect needs it after the choice (e.g. Troll's throw direction). */
  vector?: Pos;
  prompt: string;
}

export type Phase =
  | { name: 'draft'; pickIndex: number }
  | { name: 'deploy'; round: number }
  | { name: 'programming'; round: number }
  | { name: 'resolution'; round: number; step: number }
  | { name: 'finished' };

export type TraceKind =
  | 'round-start'
  | 'moved'
  | 'blocked'
  | 'passed'
  | 'stun-pause'
  | 'special'
  | 'fizzled'
  | 'damaged'
  | 'killed'
  | 'returned-to-start'
  | 'entity-expired'
  | 'round-end'
  | 'game-end';

/** Derived, append-only record of what happened — the UI's animation feed.
 *  Divergence pacing diffs trace entries for the same (round, step, character)
 *  against the previous round's replay. */
export interface TraceEvent {
  round: number;
  step: number;
  kind: TraceKind;
  characterId?: string;
  from?: Pos;
  to?: Pos;
  detail?: string;
}

export interface PlayerState {
  seat: Seat;
  kind: PlayerKind;
  /** Character ids this seat holds. Under 'random-deal' these are dealt (4,
   *  secret from other seats in UI terms) before play starts. Under
   *  'snake-draft' this fills in one at a time as draft events resolve
   *  (public — everyone sees every pick as it happens). */
  hand: string[];
  /** Character ids already deployed in earlier rounds. */
  used: string[];
  lockedRound: number;
}

export interface Scores {
  /** Portals controlled per seat at the end of the final replay. */
  portalsBySeat: number[];
  winners: Seat[];
  draw: boolean;
}

export interface GameState {
  config: GameConfig;
  seed: number;
  players: PlayerState[];
  /** Character ids not yet drafted ('snake-draft' mode only — empty and
   *  unused under 'random-deal', which fills all hands upfront). */
  draftPool: string[];
  portals: Pos[];
  characters: CharacterInstance[];
  cellEntities: CellEntity[];
  walls: WallEntity[];
  phase: Phase;
  pending: PendingDecision | null;
  /** Character ids whose reactive special (Cleric/Monk/Paladin) is armed for
   *  the CURRENT action step — computed at step start, before anyone acts
   *  (OQ6: in effect for the whole step, even ticks before their own). */
  armedThisStep: string[];
  log: InputEvent[];
  trace: TraceEvent[];
  scores: Scores | null;
}
