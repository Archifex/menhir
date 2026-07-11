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
  PlayerKind,
  ProgramAction,
  TraceEvent,
} from './types';

export class RulesError extends Error {}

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
  );
  const ids = rng.shuffle(CHARACTERS.map((c) => c.id));
  const players = SEATS.map((seat) => ({
    seat,
    kind: playerKinds[seat],
    hand: ids.slice(seat * 4, seat * 4 + 4),
    used: [],
    lockedRound: 0,
  }));

  return {
    config,
    seed,
    players,
    portals,
    characters: [],
    cellEntities: [],
    walls: [],
    phase: { name: 'deploy', round: 1 },
    pending: null,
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
  // Rewind in deployment order (oldest first). PROVISIONAL RULE (OQ10): a
  // player has up to 4 characters but only 2 menhir spots, so rewind targets
  // can collide. Fallback mirrors the return-to-start damage rule: chosen
  // spot → owner's other spot → nearest free square along the home edge.
  const byAge = [...state.characters].sort(
    (a, b) => a.deployedRound - b.deployedRound || a.seat - b.seat,
  );
  for (const c of byAge) {
    c.pos = rewindTarget(state, c);
  }
  state.phase = { name: 'resolution', round, step: 1 };
  trace(state, { round, step: 0, kind: 'round-start' });
  advance(state);
}

function rewindTarget(state: GameState, c: CharacterInstance): Pos {
  const spots = menhirSpots(c.seat, state.config.boardSize);
  const preferred = spots[c.spawnSpotIndex];
  const other = spots[c.spawnSpotIndex === 0 ? 1 : 0];
  for (const candidate of [preferred, other]) {
    if (!occupantAt(state, candidate)) return { ...candidate };
  }
  // Both spots taken: nearest free square scanning outward along the home edge.
  const size = state.config.boardSize;
  for (let radius = 1; radius < size; radius++) {
    for (const dx of [-radius, radius]) {
      const p = edgeNeighbor(preferred, dx, c.seat, size);
      if (p && inBounds(p, size) && !occupantAt(state, p)) return p;
    }
  }
  throw new RulesError('no free rewind square (board full?)');
}

function edgeNeighbor(base: Pos, offset: number, seat: Seat, size: number): Pos | null {
  // Home edges are horizontal for seats 0/2 (vary x) and vertical for 1/3 (vary y).
  const p =
    seat === 0 || seat === 2
      ? { x: base.x + offset, y: base.y }
      : { x: base.x, y: base.y + offset };
  return inBounds(p, size) ? p : null;
}

function occupantAt(state: GameState, pos: Pos): CharacterInstance | undefined {
  return state.characters.find((c) => c.alive && c.pos.x >= 0 && samePos(c.pos, pos));
}

/** Characters participating in the current round's replay, in execution order. */
function executionOrder(state: GameState, round: number): CharacterInstance[] {
  const active = state.characters.filter((c) => c.deployedRound <= round);
  // seat-round-robin: seats 0..3, oldest character first within a seat.
  // (initiative-ladder ordering lands with T6.b once speeds are assigned.)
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

/** Blocked by: off-board, occupied square, wall on the crossed edge, entangle. */
function canEnter(state: GameState, c: CharacterInstance, from: Pos, to: Pos): boolean {
  if (!inBounds(to, state.config.boardSize)) return false;
  if (occupantAt(state, to)) return false;
  if (wallBetween(state, from, to)) return false;
  if (state.cellEntities.some((e) => e.type === 'entangle' && samePos(e.pos, to))) {
    return false;
  }
  return true;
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

/**
 * T2 implements the decisions plumbing with Mage Teleport (the fully
 * late-bound special). The remaining primitives land in T3/T4; until then
 * other specials fizzle with an explicit trace so playtests can't silently
 * mistake a missing feature for a rule.
 */
function executeSpecial(
  state: GameState,
  c: CharacterInstance,
  action: Extract<ProgramAction, { kind: 'special' }>,
  round: number,
  step: number,
): void {
  const def = charDef(c.charId);
  if (def.id === 'mage') {
    const options = adjacentFree(state, c);
    if (options.length === 0) {
      // Fizzle rule (D5): zero legal choices — the action is spent, no effect.
      trace(state, { round, step, kind: 'fizzled', characterId: c.id, detail: 'teleport: no legal destination' });
      return;
    }
    state.pending = {
      seat: c.seat,
      characterId: c.id,
      kind: 'destination',
      options,
      prompt: 'Choose a Teleport destination',
    };
    return;
  }
  trace(state, {
    round,
    step,
    kind: 'fizzled',
    characterId: c.id,
    detail: `${def.abilityName}: not implemented yet (T3/T4)`,
  });
}

function adjacentFree(state: GameState, c: CharacterInstance): Pos[] {
  const out: Pos[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const p = { x: c.pos.x + dx, y: c.pos.y + dy };
      if (inBounds(p, state.config.boardSize) && !occupantAt(state, p)) out.push(p);
    }
  }
  return out;
}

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
  const c = state.characters.find((x) => x.id === pending.characterId);
  if (!c) throw new RulesError('pending character vanished');

  const { round, step } = mustResolution(state);
  if (pending.kind === 'destination') {
    const from = { ...c.pos };
    c.pos = { ...event.choice };
    trace(state, { round, step, kind: 'special', characterId: c.id, from, to: c.pos, detail: 'teleport' });
    state.pending = null;
    onEnterCell(state, c, round, step);
  } else {
    // target-in-line / space-in-row / target-in-row arrive with T3/T4.
    state.pending = null;
  }
  advance(state);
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
  // return-to-start: back to spawn (chosen spot → other spot → stays put).
  const spots = menhirSpots(c.seat, state.config.boardSize);
  const preferred = spots[c.spawnSpotIndex];
  const other = spots[c.spawnSpotIndex === 0 ? 1 : 0];
  const target = !occupantAt(state, preferred)
    ? preferred
    : !occupantAt(state, other)
      ? other
      : null;
  if (target) {
    const from = { ...c.pos };
    c.pos = { ...target };
    trace(state, { round, step, kind: 'returned-to-start', characterId: c.id, from, to: c.pos, detail: source });
  } else {
    trace(state, { round, step, kind: 'damaged', characterId: c.id, detail: `${source}: both spawn spots occupied — stays put` });
  }
}

function tickEntityDurations(state: GameState): void {
  for (const e of state.cellEntities) e.stepsRemaining -= 1;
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
