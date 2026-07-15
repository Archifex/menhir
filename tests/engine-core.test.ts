import { describe, expect, it } from 'vitest';
import {
  CHARACTERS,
  DEFAULT_CONFIG,
  apply,
  createGame,
  menhirSpots,
} from '../src/engine';
import type {
  GameState,
  InputEvent,
  ProgramAction,
  Seat,
} from '../src/engine';

const KINDS: ['ai', 'ai', 'ai', 'ai'] = ['ai', 'ai', 'ai', 'ai'];
// Several tests below hand-verify exact board coordinates for the classic
// 7x7 layout; pin them to it explicitly so they stay correct regardless of
// what DEFAULT_CONFIG.boardSize happens to default to.
const SEVEN = { ...DEFAULT_CONFIG, boardSize: 7 };

function passProgram(): ProgramAction[] {
  return Array.from({ length: 8 }, () => ({ kind: 'pass' as const }));
}

function movesForward(n: number): ProgramAction[] {
  const p: ProgramAction[] = [];
  for (let i = 0; i < 8; i++) {
    p.push(i < n ? { kind: 'move', dir: 'forward' } : { kind: 'pass' });
  }
  return p;
}

/** Deploy round N for all seats: each seat plays its Nth dealt character on
 *  spawn spot N-1 (spots are exclusive per character — OQ10). */
function deployAll(state: GameState, round: number): void {
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const player = state.players[seat]!;
    const charId = player.hand.find((id) => !player.used.includes(id))!;
    apply(state, { type: 'deploy', seat, round, charId, spawnSpotIndex: round - 1 });
  }
}

function lockAll(state: GameState, round: number, program: () => ProgramAction[]): void {
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    apply(state, { type: 'lock', seat, round, actions: program() });
  }
}

describe('setup', () => {
  it('deals all 16 characters, 4 per seat, no repeats', () => {
    const g = createGame(DEFAULT_CONFIG, 42, KINDS);
    const all = g.players.flatMap((p) => p.hand);
    expect(all).toHaveLength(16);
    expect(new Set(all).size).toBe(16);
  });

  it('is deterministic: same seed → same deal and portals', () => {
    const a = createGame(DEFAULT_CONFIG, 7, KINDS);
    const b = createGame(DEFAULT_CONFIG, 7, KINDS);
    expect(a.players.map((p) => p.hand)).toEqual(b.players.map((p) => p.hand));
    expect(a.portals).toEqual(b.portals);
  });

  it('different seeds give different deals', () => {
    const a = createGame(DEFAULT_CONFIG, 1, KINDS);
    const b = createGame(DEFAULT_CONFIG, 2, KINDS);
    expect(a.players.map((p) => p.hand)).not.toEqual(b.players.map((p) => p.hand));
  });

  it('places 3 pairwise-separated portals in the three-portal layout', () => {
    const g = createGame(
      { ...DEFAULT_CONFIG, portalLayout: 'three-semi-random' },
      11,
      KINDS,
    );
    expect(g.portals).toHaveLength(3);
    for (const a of g.portals) {
      for (const b of g.portals) {
        if (a === b) continue;
        expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('portalPool "tight" keeps every 9x9 portal within a literal center 5x5 (designer, 2026-07-14)', () => {
    for (let seed = 0; seed < 30; seed++) {
      const g = createGame(
        { ...DEFAULT_CONFIG, boardSize: 9, portalPool: 'tight' },
        seed,
        KINDS,
      );
      for (const p of g.portals) {
        expect(p.x).toBeGreaterThanOrEqual(2);
        expect(p.x).toBeLessThanOrEqual(6);
        expect(p.y).toBeGreaterThanOrEqual(2);
        expect(p.y).toBeLessThanOrEqual(6);
      }
    }
  });

  it('portalPool "wide" (legacy) can place a 9x9 portal outside the center 5x5', () => {
    let sawWide = false;
    for (let seed = 0; seed < 30; seed++) {
      const g = createGame(
        { ...DEFAULT_CONFIG, boardSize: 9, portalPool: 'wide' },
        seed,
        KINDS,
      );
      if (g.portals.some((p) => p.x < 2 || p.x > 6 || p.y < 2 || p.y > 6)) sawWide = true;
    }
    expect(sawWide).toBe(true);
  });

  it('portalPool has no effect on the 7x7 board (already a literal 5x5 pool)', () => {
    const tight = createGame({ ...DEFAULT_CONFIG, boardSize: 7, portalPool: 'tight' }, 3, KINDS);
    const wide = createGame({ ...DEFAULT_CONFIG, boardSize: 7, portalPool: 'wide' }, 3, KINDS);
    expect(tight.portals).toEqual(wide.portals);
  });
});

describe('phase flow', () => {
  it('deploy → programming → resolution → next deploy', () => {
    const g = createGame(DEFAULT_CONFIG, 3, KINDS);
    expect(g.phase).toEqual({ name: 'deploy', round: 1 });
    deployAll(g, 1);
    expect(g.phase).toEqual({ name: 'programming', round: 1 });
    lockAll(g, 1, passProgram);
    // all-pass round resolves instantly to round 2 deploy
    expect(g.phase).toEqual({ name: 'deploy', round: 2 });
  });

  it('a full 4-round all-pass game finishes as a draw', () => {
    const g = createGame(DEFAULT_CONFIG, 3, KINDS);
    for (let round = 1; round <= 4; round++) {
      deployAll(g, round);
      lockAll(g, round, passProgram);
    }
    expect(g.phase.name).toBe('finished');
    expect(g.scores?.draw).toBe(true);
  });

  it('rejects programs that exceed the ability cap', () => {
    const g = createGame(DEFAULT_CONFIG, 3, KINDS);
    deployAll(g, 1);
    const fiveSpecials: ProgramAction[] = Array.from({ length: 8 }, (_, i) =>
      i < 5 ? { kind: 'special', dir: 'forward' } : { kind: 'pass' },
    );
    expect(() =>
      apply(g, { type: 'lock', seat: 0, round: 1, actions: fiveSpecials }),
    ).toThrow(/ability cap/);
  });
});

describe('movement', () => {
  it('moves forward, away from the home edge', () => {
    const g = createGame(SEVEN, 3, KINDS);
    deployAll(g, 1);
    apply(g, { type: 'lock', seat: 0, round: 1, actions: movesForward(2) });
    apply(g, { type: 'lock', seat: 1, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 2, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 3, round: 1, actions: passProgram() });
    const c = g.characters.find((x) => x.seat === 0)!;
    const spawn = menhirSpots(0, 7)[0]!;
    // seat 0 home edge is the bottom (y=6); forward is -y
    expect(c.pos).toEqual({ x: spawn.x, y: spawn.y - 2 });
  });

  it('is blocked by an occupied square (action spent, nothing moves)', () => {
    const g = createGame(SEVEN, 3, KINDS);
    deployAll(g, 1);
    // Seat 0 spawns at (1,6) and marches up column x=1. Seat 2's character
    // sits on its spawn spot (1,0) all game, so the march stops at y=1:
    // 5 moves land, the last 3 are blocked by the occupant.
    apply(g, { type: 'lock', seat: 0, round: 1, actions: movesForward(8) });
    apply(g, { type: 'lock', seat: 1, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 2, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 3, round: 1, actions: passProgram() });
    const c = g.characters.find((x) => x.seat === 0)!;
    expect(c.pos.y).toBe(1);
    const blocked = g.trace.filter(
      (t) => t.kind === 'blocked' && t.characterId === c.id,
    );
    expect(blocked).toHaveLength(3);
  });
});

describe('rewind-and-replay (full re-simulation)', () => {
  it('past characters return to spawn and re-execute their programs each round', () => {
    const g = createGame(DEFAULT_CONFIG, 3, KINDS);
    deployAll(g, 1);
    apply(g, { type: 'lock', seat: 0, round: 1, actions: movesForward(3) });
    apply(g, { type: 'lock', seat: 1, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 2, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 3, round: 1, actions: passProgram() });

    const r1Char = g.characters.find((x) => x.seat === 0 && x.deployedRound === 1)!;
    const posAfterR1 = { ...r1Char.pos };

    deployAll(g, 2);
    lockAll(g, 2, passProgram);

    // After round 2's replay the round-1 character re-ran the same 3 moves
    // from its spawn spot — same net position, executed TWICE total.
    expect(r1Char.pos).toEqual(posAfterR1);
    const moves = g.trace.filter(
      (t) => t.kind === 'moved' && t.characterId === r1Char.id,
    );
    expect(moves).toHaveLength(6); // 3 in round 1 + 3 replayed in round 2
  });

  it('spawn spots are exclusive: reusing a spot is rejected at deploy (OQ10)', () => {
    const g = createGame(DEFAULT_CONFIG, 3, KINDS);
    deployAll(g, 1); // everyone takes their spot 0
    lockAll(g, 1, passProgram);
    const player = g.players[0]!;
    const nextChar = player.hand.find((id) => !player.used.includes(id))!;
    expect(() =>
      apply(g, { type: 'deploy', seat: 0, round: 2, charId: nextChar, spawnSpotIndex: 0 }),
    ).toThrow(/spawn spot already used/);
  });

  it('each seat has 4 spawn spots on 7x7: home edge minus corners and center', () => {
    const spots = menhirSpots(0, 7);
    expect(spots).toEqual([
      { x: 1, y: 6 },
      { x: 2, y: 6 },
      { x: 4, y: 6 },
      { x: 5, y: 6 },
    ]);
  });

  it('each seat has 7 spawn spots on 9x9: home edge minus corners, center included', () => {
    const spots = menhirSpots(0, 9);
    expect(spots).toEqual([
      { x: 1, y: 8 },
      { x: 2, y: 8 },
      { x: 3, y: 8 },
      { x: 4, y: 8 }, // the center — allowed on 9x9, unlike 7x7
      { x: 5, y: 8 },
      { x: 6, y: 8 },
      { x: 7, y: 8 },
    ]);
  });
});

describe('late-bound decisions (Mage Teleport)', () => {
  function gameWithMageAtSeat0(): GameState | null {
    // Hunt a seed where seat 0 is dealt the mage.
    for (let seed = 1; seed < 200; seed++) {
      const g = createGame(DEFAULT_CONFIG, seed, KINDS);
      if (g.players[0]!.hand.includes('mage')) return g;
    }
    return null;
  }

  it('pauses resolution with a PendingDecision, resumes on the decision event', () => {
    const g = gameWithMageAtSeat0();
    expect(g).not.toBeNull();
    if (!g) return;

    apply(g, { type: 'deploy', seat: 0, round: 1, charId: 'mage', spawnSpotIndex: 0 });
    for (const seat of [1, 2, 3] as Seat[]) {
      const player = g.players[seat]!;
      apply(g, { type: 'deploy', seat, round: 1, charId: player.hand[0]!, spawnSpotIndex: 0 });
    }
    const special: ProgramAction[] = [
      { kind: 'special', dir: null },
      ...Array.from({ length: 7 }, () => ({ kind: 'pass' as const })),
    ];
    apply(g, { type: 'lock', seat: 0, round: 1, actions: special });
    apply(g, { type: 'lock', seat: 1, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 2, round: 1, actions: passProgram() });
    apply(g, { type: 'lock', seat: 3, round: 1, actions: passProgram() });

    expect(g.pending).not.toBeNull();
    expect(g.pending!.kind).toBe('destination');
    expect(g.pending!.options.length).toBeGreaterThan(0);

    // No other event may advance while a decision is pending.
    expect(() =>
      apply(g, { type: 'deploy', seat: 0, round: 2, charId: 'x', spawnSpotIndex: 0 }),
    ).toThrow(/decision is pending/);

    const mage = g.characters.find((c) => c.charId === 'mage')!;
    const choice = g.pending!.options[0]!;
    apply(g, { type: 'decision', seat: 0, characterId: mage.id, choice });
    expect(g.pending).toBeNull();
    expect(mage.pos).toEqual(choice);
    expect(g.phase).toEqual({ name: 'deploy', round: 2 });
  });
});

describe('resolution order toggle', () => {
  it('seat-round-robin (default): lower seat acts first regardless of character speed', () => {
    // Golem (initiative 16, slowest) in seat 0; General (initiative 1,
    // fastest) in seat 3. Under seat order, seat 0 still goes first.
    // (seat-round-robin is no longer DEFAULT_CONFIG's default as of the
    // 2026-07-12 revision, so it must be requested explicitly here.)
    const g = createGame({ ...SEVEN, resolutionOrder: 'seat-round-robin' }, 3, KINDS);
    g.players[0]!.hand = ['golem', ...g.players[0]!.hand.slice(1)];
    g.players[3]!.hand = ['general', ...g.players[3]!.hand.slice(1)];
    apply(g, { type: 'deploy', seat: 0, round: 1, charId: 'golem', spawnSpotIndex: 0 });
    apply(g, { type: 'deploy', seat: 1, round: 1, charId: g.players[1]!.hand[0]!, spawnSpotIndex: 0 });
    apply(g, { type: 'deploy', seat: 2, round: 1, charId: g.players[2]!.hand[0]!, spawnSpotIndex: 0 });
    apply(g, { type: 'deploy', seat: 3, round: 1, charId: 'general', spawnSpotIndex: 0 });
    lockAll(g, 1, () => movesForward(1));

    const golemId = g.characters.find((c) => c.charId === 'golem')!.id;
    const generalId = g.characters.find((c) => c.charId === 'general')!.id;
    const step1 = g.trace.filter((t) => t.round === 1 && t.step === 1 && t.characterId);
    const golemIdx = step1.findIndex((t) => t.characterId === golemId);
    const generalIdx = step1.findIndex((t) => t.characterId === generalId);
    expect(golemIdx).toBeLessThan(generalIdx); // seat 0 (Golem) before seat 3 (General)
  });

  it('initiative-ladder: faster character acts first regardless of seat', () => {
    const config = { ...SEVEN, resolutionOrder: 'initiative-ladder' as const };
    const g = createGame(config, 3, KINDS);
    g.players[0]!.hand = ['golem', ...g.players[0]!.hand.slice(1)];
    g.players[3]!.hand = ['general', ...g.players[3]!.hand.slice(1)];
    apply(g, { type: 'deploy', seat: 0, round: 1, charId: 'golem', spawnSpotIndex: 0 });
    apply(g, { type: 'deploy', seat: 1, round: 1, charId: g.players[1]!.hand[0]!, spawnSpotIndex: 0 });
    apply(g, { type: 'deploy', seat: 2, round: 1, charId: g.players[2]!.hand[0]!, spawnSpotIndex: 0 });
    apply(g, { type: 'deploy', seat: 3, round: 1, charId: 'general', spawnSpotIndex: 0 });
    lockAll(g, 1, () => movesForward(1));

    const golemId = g.characters.find((c) => c.charId === 'golem')!.id;
    const generalId = g.characters.find((c) => c.charId === 'general')!.id;
    const step1 = g.trace.filter((t) => t.round === 1 && t.step === 1 && t.characterId);
    const golemIdx = step1.findIndex((t) => t.characterId === golemId);
    const generalIdx = step1.findIndex((t) => t.characterId === generalId);
    expect(generalIdx).toBeLessThan(golemIdx); // General (initiative 1) before Golem (initiative 16)
  });

  it('every character has a defined initiative used by the ladder', () => {
    for (const c of CHARACTERS) {
      expect(c.initiative).toBeGreaterThanOrEqual(1);
      expect(c.initiative).toBeLessThanOrEqual(16);
    }
  });
});

describe('determinism (the architecture guard)', () => {
  it('replaying the same event log reproduces the identical final state', () => {
    const a = createGame(DEFAULT_CONFIG, 99, KINDS);
    for (let round = 1; round <= 4; round++) {
      deployAll(a, round);
      lockAll(a, round, () => movesForward(round)); // varied programs
    }
    expect(a.phase.name).toBe('finished');

    const b = createGame(DEFAULT_CONFIG, 99, KINDS);
    for (const event of [...a.log]) apply(b, event as InputEvent);

    expect(b.characters).toEqual(a.characters);
    expect(b.scores).toEqual(a.scores);
    expect(b.trace).toEqual(a.trace);
  });
});
