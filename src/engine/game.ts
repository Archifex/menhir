/**
 * The Menhir reducer: createGame + apply.
 *
 * ROUND LIFECYCLE (full re-simulation, design doc OQ1/OQ8):
 *
 *   deploy(round) ──► programming(round) ──► resolution(round)
 *        ▲                                        │
 *        │            round start: board wipes,   │  8 action steps,
 *        │            ALL characters rewind to    │  pausing on
 *        │            spawn spots, cursors reset  │  PendingDecision
 *        │                                        ▼
 *        └──────────── next round ◄─────── round-end
 *                                          (after round 4: scoring, finished)
 *
 * Within a step: seats in round-robin order, oldest character first
 * (seat-round-robin default; initiative-ladder is the toggle's other setting).
 */

import type { GameConfig } from './config';
import { CHARACTERS } from './characters';
import type { CharacterDef } from './characters';
import {
  SEATS,
  add,
  directionVector,
  inBounds,
  menhirSpots,
  placePortals,
  samePos,
} from './board';
import type { Pos, Seat } from './board';
import { createRng } from './rng';
import type {
  CharacterInstance,
  GameState,
  InputEvent,
  PendingDecision,
  PlayerKind,
  ProgramAction,
  TraceEvent,
} from './types';

export class RulesError extends Error {}

/** Snake-draft pick order (designer, 2026-07-14): "1,2,3,4,4,3,2,1,1,2,3,4,
 *  4,3,2,1" mapped to seat indices — two back-and-forth cycles, NOT the
 *  textbook alternating-direction snake. 16 picks = 4 characters/seat. */
export const SNAKE_DRAFT_ORDER: readonly Seat[] = [
  0, 1, 2, 3, 3, 2, 1, 0,
  0, 1, 2, 3, 3, 2, 1, 0,
];

const charDef = (charId: string): CharacterDef => {
  const def = CHARACTERS.find((c) => c.id === charId);
  if (!def) throw new RulesError(`unknown character: ${charId}`);
  return def;
};

export function createGame(
  config: GameConfig,
  seed: number,
  playerKinds: [PlayerKind, PlayerKind, PlayerKind, PlayerKind],
): GameState {
  const rng = createRng(seed);
  // Deterministic setup order: portals first, then the deal.
  const portals = placePortals(
    config.portalLayout === 'single-center' ? 'single-center' : 'three-semi-random',
    config.boardSize,
    rng,
    config.portalPool,
  );
  const ids = rng.shuffle(CHARACTERS.map((c) => c.id));
  const drafting = config.draftMode === 'snake-draft';
  const players = SEATS.map((seat) => ({
    seat,
    kind: playerKinds[seat],
    hand: drafting ? [] : ids.slice(seat * 4, seat * 4 + 4),
    used: [],
    lockedRound: 0,
  }));

  return {
    config,
    seed,
    players,
    draftPool: drafting ? ids : [],
    portals,
    characters: [],
    cellEntities: [],
    walls: [],
    phase: drafting ? { name: 'draft', pickIndex: 0 } : { name: 'deploy', round: 1 },
    pending: null,
    armedThisStep: [],
    log: [],
    trace: [],
    scores: null,
  };
}

/** Apply one input event. Mutates and returns the same state object. */
export function apply(state: GameState, event: InputEvent): GameState {
  if (state.pending && event.type !== 'decision') {
    throw new RulesError('a decision is pending; no other event may advance the game');
  }
  switch (event.type) {
    case 'draft':
      applyDraft(state, event);
      break;
    case 'deploy':
      applyDeploy(state, event);
      break;
    case 'lock':
      applyLock(state, event);
      break;
    case 'decision':
      applyDecision(state, event);
      break;
  }
  state.log.push(event);
  return state;
}

// ---------------------------------------------------------------- draft ----

function applyDraft(
  state: GameState,
  event: Extract<InputEvent, { type: 'draft' }>,
): void {
  const phase = state.phase;
  if (phase.name !== 'draft') throw new RulesError(`cannot draft during ${phase.name}`);
  const expectedSeat = SNAKE_DRAFT_ORDER[phase.pickIndex];
  if (expectedSeat === undefined) throw new RulesError('draft already complete');
  if (event.seat !== expectedSeat) throw new RulesError("not this seat's pick");
  if (!state.draftPool.includes(event.charId)) {
    throw new RulesError('character not available in the draft pool');
  }
  const player = state.players[event.seat]!;
  player.hand.push(event.charId);
  state.draftPool = state.draftPool.filter((id) => id !== event.charId);

  const nextIndex = phase.pickIndex + 1;
  state.phase =
    nextIndex >= SNAKE_DRAFT_ORDER.length
      ? { name: 'deploy', round: 1 }
      : { name: 'draft', pickIndex: nextIndex };
}

// ---------------------------------------------------------------- deploy ----

function applyDeploy(
  state: GameState,
  event: Extract<InputEvent, { type: 'deploy' }>,
): void {
  const phase = state.phase;
  if (phase.name !== 'deploy') throw new RulesError(`cannot deploy during ${phase.name}`);
  if (event.round !== phase.round) throw new RulesError('deploy round mismatch');
  const player = state.players[event.seat];
  if (!player) throw new RulesError('bad seat');
  if (state.characters.some((c) => c.seat === event.seat && c.deployedRound === phase.round)) {
    throw new RulesError('seat already deployed this round');
  }
  if (!player.hand.includes(event.charId) || player.used.includes(event.charId)) {
    throw new RulesError('character not available in hand');
  }
  const spots = menhirSpots(event.seat, state.config.boardSize);
  if (event.spawnSpotIndex < 0 || event.spawnSpotIndex >= spots.length) {
    throw new RulesError('invalid spawn spot');
  }
  // One spot per character (OQ10): spawn spots are exclusive, so rewinds
  // never collide.
  if (
    state.characters.some(
      (c) => c.seat === event.seat && c.spawnSpotIndex === event.spawnSpotIndex,
    )
  ) {
    throw new RulesError('spawn spot already used by another of your characters');
  }

  player.used.push(event.charId);
  state.characters.push({
    id: `${event.seat}:${phase.round}`,
    charId: event.charId,
    seat: event.seat,
    deployedRound: phase.round,
    spawnSpotIndex: event.spawnSpotIndex,
    program: [],
    pos: { x: -1, y: -1 }, // placed at round start
    alive: true,
    stunned: false,
    cursor: 0,
    consumedSteps: 0,
  });

  const allDeployed = SEATS.every((s) =>
    state.characters.some((c) => c.seat === s && c.deployedRound === phase.round),
  );
  if (allDeployed) state.phase = { name: 'programming', round: phase.round };
}

// ------------------------------------------------------------------ lock ----

function applyLock(
  state: GameState,
  event: Extract<InputEvent, { type: 'lock' }>,
): void {
  const phase = state.phase;
  if (phase.name !== 'programming') throw new RulesError(`cannot lock during ${phase.name}`);
  if (event.round !== phase.round) throw new RulesError('lock round mismatch');
  const player = state.players[event.seat];
  if (!player) throw new RulesError('bad seat');
  if (player.lockedRound >= phase.round) throw new RulesError('already locked this round');

  validateProgram(state.config, event.seat, phase.round, event.actions);

  const instance = state.characters.find(
    (c) => c.seat === event.seat && c.deployedRound === phase.round,
  );
  if (!instance) throw new RulesError('no character deployed this round');
  instance.program = event.actions;
  player.lockedRound = phase.round;

  const allLocked = state.players.every((p) => p.lockedRound >= phase.round);
  if (allLocked) startResolution(state, phase.round);
}

function validateProgram(
  config: GameConfig,
  seat: Seat,
  round: number,
  actions: ProgramAction[],
): void {
  if (actions.length !== config.actionsPerRound) {
    throw new RulesError(`program must have exactly ${config.actionsPerRound} actions`);
  }
  const specials = actions.filter((a) => a.kind === 'special').length;
  if (config.abilityCap === 'limited' && specials > config.abilityCapMax) {
    throw new RulesError(
      `ability cap: at most ${config.abilityCapMax} specials per program (got ${specials})`,
    );
  }
}

// ------------------------------------------------------------ resolution ----

function trace(state: GameState, e: TraceEvent): void {
  state.trace.push(e);
}

function startResolution(state: GameState, round: number): void {
  // FULL RE-SIMULATION: wipe the world, rewind everyone, replay everything.
  state.cellEntities = [];
  state.walls = [];
  for (const c of state.characters) {
    c.alive = true;
    c.stunned = false;
    c.cursor = 0;
    c.consumedSteps = 0;
    c.pos = { x: -1, y: -1 };
  }
  // Rewind: every character returns to its own exclusive spawn spot (OQ10 —
  // 4 spots per player, one per character, so collisions cannot happen).
  for (const c of state.characters) {
    const spot = menhirSpots(c.seat, state.config.boardSize)[c.spawnSpotIndex];
    if (!spot) throw new RulesError('character has an invalid spawn spot');
    c.pos = { ...spot };
  }
  state.phase = { name: 'resolution', round, step: 1 };
  trace(state, { round, step: 0, kind: 'round-start' });
  computeArmed(state, round);
  advance(state);
}

/**
 * Reactive specials (Cleric Protection, Monk Deflect, Paladin Martyr) arm at
 * the START of the action step where they were programmed and stay in effect
 * for the entire step — including other characters' ticks that resolve before
 * their own (OQ6). A stunned character's inserted pause means its special
 * shifts a step later, and this computation reflects that automatically.
 */
function computeArmed(state: GameState, round: number): void {
  state.armedThisStep = state.characters
    .filter((c) => {
      if (!c.alive || c.deployedRound > round || c.stunned) return false;
      const action = c.program[c.cursor];
      if (!action || action.kind !== 'special') return false;
      return charDef(c.charId).primitive === 'protect-redirect';
    })
    .map((c) => c.id);
}

function occupantAt(state: GameState, pos: Pos): CharacterInstance | undefined {
  return state.characters.find((c) => c.alive && c.pos.x >= 0 && samePos(c.pos, pos));
}

/** Characters participating in the current round's replay, in execution order. */
function executionOrder(state: GameState, round: number): CharacterInstance[] {
  const active = state.characters.filter((c) => c.deployedRound <= round);
  if (state.config.resolutionOrder === 'initiative-ladder') {
    // Lower initiative acts first; ties (shouldn't occur — values are meant
    // to be unique) fall back to seat then deployment order for determinism.
    return active.sort(
      (a, b) =>
        charDef(a.charId).initiative - charDef(b.charId).initiative ||
        a.seat - b.seat ||
        a.deployedRound - b.deployedRound,
    );
  }
  // seat-round-robin (default): seats 0..3, oldest character first within a seat.
  return active.sort(
    (a, b) => a.seat - b.seat || a.deployedRound - b.deployedRound,
  );
}

/**
 * Advance the resolution loop until a decision is needed, or the round (or
 * game) ends. Steps and per-step order are recomputed from phase state so the
 * loop is resumable after a decision event.
 */
function advance(state: GameState): void {
  while (state.phase.name === 'resolution' && !state.pending) {
    const { round, step } = state.phase;
    const order = executionOrder(state, round);
    const next = order.find((c) => c.alive && c.consumedSteps < step);
    if (next) {
      executeStep(state, next, round, step);
      continue;
    }
    // Everyone has acted this step.
    tickEntityDurations(state);
    if (step < state.config.actionsPerRound) {
      state.phase = { name: 'resolution', round, step: step + 1 };
      computeArmed(state, round);
      continue;
    }
    trace(state, { round, step, kind: 'round-end' });
    if (round < state.config.rounds) {
      state.phase = { name: 'deploy', round: round + 1 };
      return;
    }
    finishGame(state, round, step);
    return;
  }
}

function executeStep(
  state: GameState,
  c: CharacterInstance,
  round: number,
  step: number,
): void {
  c.consumedSteps += 1;
  if (c.stunned) {
    // Stun inserts a pause: no action, cursor does NOT advance — the program
    // shifts and its final action falls off the end of the round (OQ5).
    c.stunned = false;
    trace(state, { round, step, kind: 'stun-pause', characterId: c.id });
    return;
  }
  const action = c.program[c.cursor];
  c.cursor += 1;
  if (!action || action.kind === 'pass') {
    trace(state, { round, step, kind: 'passed', characterId: c.id });
    return;
  }
  if (action.kind === 'move') {
    executeMove(state, c, action.dir, round, step);
    return;
  }
  executeSpecial(state, c, action, round, step);
}

function executeMove(
  state: GameState,
  c: CharacterInstance,
  dir: 'forward' | 'left' | 'right',
  round: number,
  step: number,
): void {
  const from = { ...c.pos };
  const to = add(c.pos, directionVector(c.seat, dir));
  if (!canEnter(state, c, from, to)) {
    trace(state, { round, step, kind: 'blocked', characterId: c.id, from, to });
    return;
  }
  c.pos = to;
  trace(state, { round, step, kind: 'moved', characterId: c.id, from, to });
  onEnterCell(state, c, round, step);
}

/** Blocked by: off-board, occupied square, wall on the crossed edge, entangle,
 *  or another seat's protected home row (9x9 layout only — see isProtectedHomeRow). */
function canEnter(state: GameState, c: CharacterInstance, from: Pos, to: Pos): boolean {
  if (!inBounds(to, state.config.boardSize)) return false;
  if (occupantAt(state, to)) return false;
  if (wallBetween(state, from, to)) return false;
  if (state.cellEntities.some((e) => e.type === 'entangle' && samePos(e.pos, to))) {
    return false;
  }
  if (isProtectedHomeRow(state, to, c.seat)) return false;
  return true;
}

/** True if `pos` sits on `seat`'s home edge (the row/column it spawns along). */
function isHomeRow(pos: Pos, seat: Seat, size: number): boolean {
  switch (seat) {
    case 0: return pos.y === size - 1;
    case 1: return pos.x === 0;
    case 2: return pos.y === 0;
    case 3: return pos.x === size - 1;
  }
}

/**
 * Home-row protection (9x9 layout, designer 2026-07-12): no character may
 * ever move — or be forcibly displaced — into another seat's home row. Only
 * active on the 9x9 board; the classic 7x7 layout has no such rule. Applies
 * uniformly to normal movement and forced displacement because both funnel
 * through canEnter(); Golem's Tireless and Mage's Teleport bypass canEnter()
 * entirely and check this separately.
 */
function isProtectedHomeRow(state: GameState, pos: Pos, moverSeat: Seat): boolean {
  if (state.config.boardSize === 7) return false;
  return SEATS.some((seat) => seat !== moverSeat && isHomeRow(pos, seat, state.config.boardSize));
}

function wallBetween(state: GameState, from: Pos, to: Pos): boolean {
  const side = { x: to.x - from.x, y: to.y - from.y };
  return state.walls.some(
    (w) =>
      (samePos(w.pos, from) && samePos(w.side, side)) ||
      (samePos(w.pos, to) && w.side.x === -side.x && w.side.y === -side.y),
  );
}

/** Fire (and future cell hazards) trigger when a character enters. */
function onEnterCell(state: GameState, c: CharacterInstance, round: number, step: number): void {
  const fire = state.cellEntities.find(
    (e) => e.type === 'fire' && samePos(e.pos, c.pos),
  );
  if (fire) damage(state, c, round, step, 'fire');
}

// ---- specials ----------------------------------------------------------
//
// EFFECT PRIMITIVES (D6): each character's special is data over one of six
// primitives. Attacks flow through resolveAttack, which applies the reactive
// pipeline in designer priority order (OQ6): Cleric → Monk → Paladin.
//
//   attack on target
//        │
//        ├─ enemy ability + armed friendly Cleric adjacent? ──► PROTECTED
//        ├─ damage + target IS an armed Monk? ──► DEFLECT: first character
//        │      in the Monk's programmed direction becomes the new target
//        │      (recursive, depth-capped — deflect chains are legal)
//        ├─ damage + armed friendly Paladin elsewhere? ──► Paladin SUFFERS
//        └─ otherwise ──► effect lands (damage / stun / displace)

type AttackEffect =
  | { type: 'damage' }
  | { type: 'stun' }
  | { type: 'displace'; vector: Pos; distance: number };

function executeSpecial(
  state: GameState,
  c: CharacterInstance,
  action: Extract<ProgramAction, { kind: 'special' }>,
  round: number,
  step: number,
): void {
  const def = charDef(c.charId);
  const vector = action.dir ? directionVector(c.seat, action.dir) : null;

  switch (def.id) {
    case 'mage': {
      const options = adjacentSquares(state, c.pos).filter(
        (p) => !occupantAt(state, p) && !isProtectedHomeRow(state, p, c.seat),
      );
      if (!requestOrFizzle(state, c, round, step, 'destination', options, null, 'Choose a Teleport destination')) return;
      return;
    }
    case 'sorcerer': {
      // Blast: ALL characters within the first 3 cells of the line.
      if (!vector) return fizzle(state, c, round, step, 'blast: no direction');
      const targets = lineCharacters(state, c.pos, vector, 3);
      if (targets.length === 0) return fizzle(state, c, round, step, 'blast: nobody in the line');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'blast' });
      for (const t of targets) resolveAttack(state, c, t, { type: 'damage' }, round, step, 0);
      return;
    }
    case 'elf': {
      // Flurry: the FIRST character in the direction.
      if (!vector) return fizzle(state, c, round, step, 'flurry: no direction');
      const first = lineCharacters(state, c.pos, vector, Infinity)[0];
      if (!first) return fizzle(state, c, round, step, 'flurry: nobody in the line');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'flurry of arrows' });
      resolveAttack(state, c, first, { type: 'damage' }, round, step, 0);
      return;
    }
    case 'sharpshooter': {
      // Snipe: ONE CHOSEN character in the line (late-bound target).
      if (!vector) return fizzle(state, c, round, step, 'snipe: no direction');
      const candidates = lineCharacters(state, c.pos, vector, Infinity).map((t) => t.pos);
      requestOrFizzle(state, c, round, step, 'target-in-line', candidates, vector, 'Choose a Snipe target');
      return;
    }
    case 'troll': {
      // Slam: an orthogonally-adjacent character thrown 3 spaces (designer
      // 2026-07-12: diagonal targets are not selectable). Late-bound when
      // more than one candidate; auto when exactly one.
      if (!vector) return fizzle(state, c, round, step, 'slam: no direction');
      const adj = orthogonalNeighbors(state, c.pos)
        .map((p) => occupantAt(state, p))
        .filter((t): t is CharacterInstance => !!t)
        .map((t) => t.pos);
      requestOrFizzle(state, c, round, step, 'target-adjacent', adj, vector, 'Choose who to Slam');
      return;
    }
    case 'goblin': {
      // Immolate: fire in the adjacent square in the programmed direction.
      if (!vector) return fizzle(state, c, round, step, 'immolate: no direction');
      const target = add(c.pos, vector);
      if (!inBounds(target, state.config.boardSize)) {
        return fizzle(state, c, round, step, 'immolate: off board');
      }
      state.cellEntities.push({ type: 'fire', pos: target, stepsRemaining: 2, ownerSeat: c.seat });
      trace(state, { round, step, kind: 'special', characterId: c.id, to: target, detail: 'immolate' });
      const victim = occupantAt(state, target);
      if (victim) resolveAttack(state, c, victim, { type: 'damage' }, round, step, 0);
      return;
    }
    case 'peasant': {
      // Build: wall on the edge between the Peasant and the adjacent square
      // in the programmed direction.
      if (!vector) return fizzle(state, c, round, step, 'build: no direction');
      const across = add(c.pos, vector);
      if (!inBounds(across, state.config.boardSize)) {
        return fizzle(state, c, round, step, 'build: off board');
      }
      if (wallBetween(state, c.pos, across)) {
        return fizzle(state, c, round, step, 'build: wall already there');
      }
      state.walls.push({ pos: { ...c.pos }, side: vector });
      trace(state, { round, step, kind: 'special', characterId: c.id, to: across, detail: 'build wall' });
      return;
    }
    case 'druid': {
      // Entangle: 2-turn obstacle on a chosen empty space in the line.
      if (!vector) return fizzle(state, c, round, step, 'entangle: no direction');
      const cells = lineCells(state, c.pos, vector).filter(
        (p) =>
          !occupantAt(state, p) &&
          !state.cellEntities.some((e) => samePos(e.pos, p)),
      );
      requestOrFizzle(state, c, round, step, 'space-in-row', cells, vector, 'Choose where to Entangle');
      return;
    }
    case 'nymph': {
      // Attraction: pull one chosen character in the line one space closer.
      if (!vector) return fizzle(state, c, round, step, 'attraction: no direction');
      const candidates = lineCharacters(state, c.pos, vector, Infinity).map((t) => t.pos);
      requestOrFizzle(state, c, round, step, 'target-in-row', candidates, vector, 'Choose who to Attract');
      return;
    }
    case 'ogre': {
      // Bash: stun adjacent forward + left + right (OQ9 provisional — not behind).
      const dirs = (['forward', 'left', 'right'] as const).map((d) =>
        directionVector(c.seat, d),
      );
      const victims = dirs
        .map((v) => occupantAt(state, add(c.pos, v)))
        .filter((t): t is CharacterInstance => !!t);
      if (victims.length === 0) return fizzle(state, c, round, step, 'bash: nobody adjacent');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'bash' });
      for (const v of victims) resolveAttack(state, c, v, { type: 'stun' }, round, step, 0);
      return;
    }
    case 'knight': {
      // Slash (designer 2026-07-12, replaces Charge): melee damage to
      // whatever occupies the adjacent square in the selected direction.
      // Range 1, no movement — Charge's frequent "immediately blocked"
      // fizzle (measured ~37% in real playtests) is gone by construction.
      if (!vector) return fizzle(state, c, round, step, 'slash: no direction');
      const target = occupantAt(state, add(c.pos, vector));
      if (!target) return fizzle(state, c, round, step, 'slash: nobody there');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'slash' });
      resolveAttack(state, c, target, { type: 'damage' }, round, step, 0);
      return;
    }
    case 'golem': {
      // Tireless (revised, designer 2026-07-14): ignores terrain, walls, and
      // fire as before, and now ignores characters too — a character in the
      // way gets pushed one square further along the same line of travel.
      // All-or-nothing: if that push would land them off-board, through a
      // wall, into entangle, into another seat's protected home row, or on
      // top of a SECOND character, the whole action fizzles instead of
      // partially resolving (Golem doesn't move either).
      if (!vector) return fizzle(state, c, round, step, 'tireless: no direction');
      const to = add(c.pos, vector);
      if (!inBounds(to, state.config.boardSize) || isProtectedHomeRow(state, to, c.seat)) {
        return fizzle(state, c, round, step, 'tireless: blocked by edge or protected row');
      }
      const occupant = occupantAt(state, to);
      if (occupant) {
        const pushTo = add(to, vector);
        if (
          !inBounds(pushTo, state.config.boardSize) ||
          occupantAt(state, pushTo) ||
          wallBetween(state, to, pushTo) ||
          state.cellEntities.some((e) => e.type === 'entangle' && samePos(e.pos, pushTo)) ||
          isProtectedHomeRow(state, pushTo, occupant.seat)
        ) {
          return fizzle(state, c, round, step, 'tireless: push destination blocked');
        }
        const pushFrom = { ...occupant.pos };
        occupant.pos = pushTo;
        trace(state, { round, step, kind: 'moved', characterId: occupant.id, from: pushFrom, to: pushTo, detail: 'pushed by tireless' });
        onEnterCell(state, occupant, round, step);
      }
      const from = { ...c.pos };
      c.pos = to;
      trace(state, { round, step, kind: 'special', characterId: c.id, from, to, detail: 'tireless (ignores obstacles and characters)' });
      return; // deliberately NO onEnterCell for Golem itself: ignores fire
    }
    case 'general': {
      // Rally (designer 2026-07-12: target is player-chosen, was auto-nearest).
      // Direction stays programmed; WHICH friendly character moves is late-bound.
      if (!vector) return fizzle(state, c, round, step, 'rally: no direction');
      const friends = state.characters
        .filter((x) => x.alive && x.seat === c.seat && x.id !== c.id && x.deployedRound <= round)
        .map((x) => x.pos);
      requestOrFizzle(state, c, round, step, 'target-friendly', friends, vector, 'Choose who to Rally');
      return;
    }
    case 'cleric':
    case 'paladin':
    case 'monk': {
      // Reactive specials do nothing on their own tick — they armed at the
      // start of this step (computeArmed) and trigger as interrupts (OQ6).
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: `${def.abilityName.toLowerCase()} armed this step` });
      return;
    }
    default:
      fizzle(state, c, round, step, `${def.abilityName}: not implemented`);
  }
}

function fizzle(
  state: GameState,
  c: CharacterInstance,
  round: number,
  step: number,
  detail: string,
): void {
  // Fizzle rule (D5): the action is spent, nothing happens, explicitly traced.
  trace(state, { round, step, kind: 'fizzled', characterId: c.id, detail });
}

/** Set a PendingDecision, auto-resolve a single option, or fizzle on none.
 *  Returns false when it fizzled. */
function requestOrFizzle(
  state: GameState,
  c: CharacterInstance,
  round: number,
  step: number,
  kind: PendingDecision['kind'],
  options: Pos[],
  vector: Pos | null,
  prompt: string,
): boolean {
  if (options.length === 0) {
    fizzle(state, c, round, step, `${prompt}: no legal option`);
    return false;
  }
  state.pending = {
    seat: c.seat,
    characterId: c.id,
    kind,
    options,
    ...(vector ? { vector } : {}),
    prompt,
  };
  if (options.length === 1) {
    // Exactly one legal choice: resolve it inline, no prompt needed.
    resolvePendingChoice(state, options[0]!, round, step);
  }
  return true;
}

function adjacentSquares(state: GameState, pos: Pos): Pos[] {
  const out: Pos[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const p = { x: pos.x + dx, y: pos.y + dy };
      if (inBounds(p, state.config.boardSize)) out.push(p);
    }
  }
  return out;
}

/** The 4 orthogonal (non-diagonal) neighbors. Troll's Slam target pool
 *  (designer 2026-07-12) — diagonal targets are not selectable. */
function orthogonalNeighbors(state: GameState, pos: Pos): Pos[] {
  const deltas = [{ x: 0, y: -1 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 1, y: 0 }];
  return deltas.map((d) => add(pos, d)).filter((p) => inBounds(p, state.config.boardSize));
}

/** Cells along a line from origin (exclusive) until the wall/edge stops it. */
function lineCells(state: GameState, origin: Pos, vector: Pos): Pos[] {
  const out: Pos[] = [];
  let prev = origin;
  let cur = add(origin, vector);
  while (inBounds(cur, state.config.boardSize) && !wallBetween(state, prev, cur)) {
    out.push(cur);
    prev = cur;
    cur = add(cur, vector);
  }
  return out;
}

/** Characters along a line, nearest first. Walls stop the line; characters do
 *  NOT stop it (Sorcerer hits all three in his 3-cell line). */
function lineCharacters(
  state: GameState,
  origin: Pos,
  vector: Pos,
  range: number,
): CharacterInstance[] {
  return lineCells(state, origin, vector)
    .slice(0, range === Infinity ? undefined : range)
    .map((p) => occupantAt(state, p))
    .filter((t): t is CharacterInstance => !!t);
}

function isArmed(state: GameState, c: CharacterInstance): boolean {
  return state.armedThisStep.includes(c.id);
}

/**
 * The reactive pipeline (OQ6 priority: Cleric → Monk → Paladin). Cleric blocks
 * any ENEMY ability effect on protected friends; Monk and Paladin react to
 * damage ("attacks") only. Depth caps deflect chains.
 */
function resolveAttack(
  state: GameState,
  source: CharacterInstance,
  target: CharacterInstance,
  effect: AttackEffect,
  round: number,
  step: number,
  depth: number,
): void {
  if (depth > 4) {
    trace(state, { round, step, kind: 'fizzled', characterId: target.id, detail: 'deflect chain exhausted' });
    return;
  }
  const isEnemyAbility = source.seat !== target.seat;

  // 1. Cleric: protects friendly characters adjacent to an armed Cleric from
  //    enemy abilities (all effect types). The Cleric does not protect itself.
  if (isEnemyAbility) {
    const protectedByCleric = state.characters.some(
      (cl) =>
        cl.alive &&
        cl.seat === target.seat &&
        cl.id !== target.id &&
        charDef(cl.charId).id === 'cleric' &&
        isArmed(state, cl) &&
        manhattanAdjacent(cl.pos, target.pos),
    );
    if (protectedByCleric) {
      trace(state, { round, step, kind: 'special', characterId: target.id, detail: 'protected by Cleric' });
      return;
    }
  }

  if (effect.type === 'damage') {
    // 2. Monk: an armed Monk hit by an attack redirects it.
    if (charDef(target.charId).id === 'monk' && isArmed(state, target)) {
      const dir = monkDeflectVector(state, target);
      if (dir) {
        trace(state, { round, step, kind: 'special', characterId: target.id, detail: 'deflect' });
        const next = lineCharacters(state, target.pos, dir, Infinity)[0];
        if (next) {
          resolveAttack(state, source, next, effect, round, step, depth + 1);
        }
        return; // Monk is unaffected either way
      }
    }
    // 3. Paladin: an armed friendly Paladin suffers the attack instead.
    const paladin = state.characters.find(
      (p) =>
        p.alive &&
        p.seat === target.seat &&
        p.id !== target.id &&
        charDef(p.charId).id === 'paladin' &&
        isArmed(state, p),
    );
    if (paladin) {
      trace(state, { round, step, kind: 'special', characterId: paladin.id, detail: `martyr for ${target.id}` });
      damage(state, paladin, round, step, 'martyr');
      return;
    }
    damage(state, target, round, step, charDef(source.charId).abilityName.toLowerCase());
    return;
  }

  if (effect.type === 'stun') {
    target.stunned = true;
    trace(state, { round, step, kind: 'special', characterId: target.id, detail: 'stunned' });
    return;
  }

  forcedMove(state, target, effect.vector, effect.distance, round, step);
}

function manhattanAdjacent(a: Pos, b: Pos): boolean {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;
}

/** The Monk's programmed deflect direction for its armed special this step. */
function monkDeflectVector(state: GameState, monk: CharacterInstance): Pos | null {
  const action = monk.program[monk.cursor];
  if (action && action.kind === 'special' && action.dir) {
    return directionVector(monk.seat, action.dir);
  }
  // If the Monk already acted this step, the armed action is the one behind
  // the cursor.
  const prev = monk.program[monk.cursor - 1];
  if (prev && prev.kind === 'special' && prev.dir) {
    return directionVector(monk.seat, prev.dir);
  }
  return null;
}

/** Displacement: one cell at a time, stopping short of edge/wall/occupied/
 *  entangle; fire triggers on each entered cell. No damage from the move. */
function forcedMove(
  state: GameState,
  target: CharacterInstance,
  vector: Pos,
  distance: number,
  round: number,
  step: number,
): void {
  for (let i = 0; i < distance; i++) {
    const to = add(target.pos, vector);
    if (!canEnter(state, target, target.pos, to)) break;
    const from = { ...target.pos };
    target.pos = to;
    trace(state, { round, step, kind: 'moved', characterId: target.id, from, to, detail: 'forced' });
    onEnterCell(state, target, round, step);
    if (!target.alive) return;
  }
}

// ---- decisions ----------------------------------------------------------

function applyDecision(
  state: GameState,
  event: Extract<InputEvent, { type: 'decision' }>,
): void {
  const pending = state.pending;
  if (!pending) throw new RulesError('no decision pending');
  if (pending.seat !== event.seat || pending.characterId !== event.characterId) {
    throw new RulesError('decision does not match the pending request');
  }
  if (!pending.options.some((o) => samePos(o, event.choice))) {
    throw new RulesError('choice is not among the legal options');
  }
  const { round, step } = mustResolution(state);
  resolvePendingChoice(state, event.choice, round, step);
  advance(state);
}

/** Apply the chosen option of the current PendingDecision and clear it. */
function resolvePendingChoice(
  state: GameState,
  choice: Pos,
  round: number,
  step: number,
): void {
  const pending = state.pending;
  if (!pending) throw new RulesError('no decision pending');
  const c = state.characters.find((x) => x.id === pending.characterId);
  if (!c) throw new RulesError('pending character vanished');
  state.pending = null;

  switch (pending.kind) {
    case 'destination': {
      const from = { ...c.pos };
      c.pos = { ...choice };
      trace(state, { round, step, kind: 'special', characterId: c.id, from, to: c.pos, detail: 'teleport' });
      onEnterCell(state, c, round, step);
      return;
    }
    case 'target-in-line': {
      const target = occupantAt(state, choice);
      if (!target) return fizzle(state, c, round, step, 'snipe: target vanished');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'snipe' });
      resolveAttack(state, c, target, { type: 'damage' }, round, step, 0);
      return;
    }
    case 'target-adjacent': {
      const target = occupantAt(state, choice);
      if (!target || !pending.vector) return fizzle(state, c, round, step, 'slam: target vanished');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'slam' });
      resolveAttack(
        state, c, target,
        { type: 'displace', vector: pending.vector, distance: 3 },
        round, step, 0,
      );
      return;
    }
    case 'space-in-row': {
      state.cellEntities.push({ type: 'entangle', pos: { ...choice }, stepsRemaining: 2, ownerSeat: c.seat });
      trace(state, { round, step, kind: 'special', characterId: c.id, to: choice, detail: 'entangle' });
      return;
    }
    case 'target-in-row': {
      const target = occupantAt(state, choice);
      if (!target) return fizzle(state, c, round, step, 'attraction: target vanished');
      // Pull one space TOWARD the Nymph: opposite of the outgoing line vector.
      const v = pending.vector;
      if (!v) return fizzle(state, c, round, step, 'attraction: no direction');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: 'attraction' });
      resolveAttack(
        state, c, target,
        { type: 'displace', vector: { x: -v.x, y: -v.y }, distance: 1 },
        round, step, 0,
      );
      return;
    }
    case 'target-friendly': {
      const target = occupantAt(state, choice);
      if (!target || !pending.vector) return fizzle(state, c, round, step, 'rally: target vanished');
      trace(state, { round, step, kind: 'special', characterId: c.id, detail: `rally ${target.id}` });
      resolveAttack(
        state, c, target,
        { type: 'displace', vector: pending.vector, distance: 1 },
        round, step, 0,
      );
      return;
    }
  }
}

function mustResolution(state: GameState): { round: number; step: number } {
  if (state.phase.name !== 'resolution') throw new RulesError('not resolving');
  return state.phase;
}

// ---- damage, durations, scoring ----------------------------------------

function damage(
  state: GameState,
  c: CharacterInstance,
  round: number,
  step: number,
  source: string,
): void {
  if (state.config.damageModel === 'one-hit-kill') {
    c.alive = false;
    trace(state, { round, step, kind: 'killed', characterId: c.id, detail: source });
    return;
  }
  // return-to-start: back to your own spawn spot; if something is standing
  // on it mid-round, the first free one of your other spots; else stay put.
  const spots = menhirSpots(c.seat, state.config.boardSize);
  const ordered = [
    spots[c.spawnSpotIndex],
    ...spots.filter((_, i) => i !== c.spawnSpotIndex),
  ];
  const target = ordered.find((s) => s && !occupantAt(state, s)) ?? null;
  if (target) {
    const from = { ...c.pos };
    c.pos = { ...target };
    trace(state, { round, step, kind: 'returned-to-start', characterId: c.id, from, to: c.pos, detail: source });
  } else {
    trace(state, { round, step, kind: 'damaged', characterId: c.id, detail: `${source}: both spawn spots occupied — stays put` });
  }
}

function tickEntityDurations(state: GameState): void {
  const { round, step } = mustResolution(state);
  for (const e of state.cellEntities) e.stepsRemaining -= 1;
  for (const e of state.cellEntities) {
    if (e.stepsRemaining <= 0) {
      trace(state, { round, step, kind: 'entity-expired', to: e.pos, detail: e.type });
    }
  }
  state.cellEntities = state.cellEntities.filter((e) => e.stepsRemaining > 0);
}

function finishGame(state: GameState, round: number, step: number): void {
  const portalsBySeat = [0, 0, 0, 0];
  for (const portal of state.portals) {
    const occupant = occupantAt(state, portal);
    if (occupant) portalsBySeat[occupant.seat] = (portalsBySeat[occupant.seat] ?? 0) + 1;
  }
  const max = Math.max(...portalsBySeat);
  const leaders = SEATS.filter((s) => portalsBySeat[s] === max && max > 0);
  const winners = leaders.length === 1 ? leaders : [];
  state.scores = { portalsBySeat, winners, draw: winners.length === 0 };
  state.phase = { name: 'finished' };
  trace(state, { round, step, kind: 'game-end', detail: winners.length ? `winner: seat ${winners[0]}` : 'draw — play again' });
}
