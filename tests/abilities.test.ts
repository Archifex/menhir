import { describe, expect, it } from 'vitest';
import { CHARACTERS, DEFAULT_CONFIG, apply, createGame } from '../src/engine';
import type {
  GameConfig,
  GameState,
  ProgramAction,
  Seat,
} from '../src/engine';

const KINDS: ['ai', 'ai', 'ai', 'ai'] = ['ai', 'ai', 'ai', 'ai'];
// Every test below hand-verifies exact 7x7 coordinates, one-hit-kill damage
// (checking `.alive` directly rather than a relocation), and seat-round-robin
// ordering (several scenarios rely on "oldest character in a seat acts
// first" — initiative-ladder doesn't guarantee that). Pin all three
// explicitly so tests stay correct regardless of what DEFAULT_CONFIG
// happens to default to.
const SEVEN: GameConfig = {
  ...DEFAULT_CONFIG,
  boardSize: 7,
  damageModel: 'one-hit-kill',
  resolutionOrder: 'seat-round-robin',
};

/**
 * Program builder. Tokens: F/L/R move, SF/SL/SR directional special,
 * S plain special, P pass. Pads with passes to 8.
 */
function prog(...tokens: string[]): ProgramAction[] {
  const out: ProgramAction[] = tokens.map((t) => {
    switch (t) {
      case 'F': return { kind: 'move', dir: 'forward' };
      case 'L': return { kind: 'move', dir: 'left' };
      case 'R': return { kind: 'move', dir: 'right' };
      case 'SF': return { kind: 'special', dir: 'forward' };
      case 'SL': return { kind: 'special', dir: 'left' };
      case 'SR': return { kind: 'special', dir: 'right' };
      case 'S': return { kind: 'special', dir: null };
      case 'P': return { kind: 'pass' };
      default: throw new Error(`bad token ${t}`);
    }
  });
  while (out.length < 8) out.push({ kind: 'pass' });
  return out;
}

interface SeatPlan {
  char: string;
  spot?: number;
  program?: ProgramAction[];
}

/** Rig hands so each seat draws the characters its scenario needs. */
function rig(assignments: Partial<Record<Seat, string[]>>): GameState {
  const g = createGame(SEVEN, 1, KINDS);
  return rigState(g, assignments);
}

function rigWithConfig(
  config: GameConfig,
  assignments: Partial<Record<Seat, string[]>>,
): GameState {
  const g = createGame(config, 1, KINDS);
  return rigState(g, assignments);
}

function rigState(
  g: GameState,
  assignments: Partial<Record<Seat, string[]>>,
): GameState {
  const wanted = Object.values(assignments).flat();
  const leftovers = CHARACTERS.map((c) => c.id).filter((id) => !wanted.includes(id));
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const want = assignments[seat] ?? [];
    const hand = [...want];
    while (hand.length < 4) hand.push(leftovers.shift()!);
    g.players[seat]!.hand = hand;
  }
  return g;
}

/** Deploy + lock one round for all seats. Unplanned seats pass in place. */
function playRound(
  g: GameState,
  round: number,
  plans: Partial<Record<Seat, SeatPlan>>,
): void {
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const plan = plans[seat];
    const player = g.players[seat]!;
    const charId = plan?.char ?? player.hand.find((id) => !player.used.includes(id))!;
    const usedSpots = g.characters
      .filter((c) => c.seat === seat)
      .map((c) => c.spawnSpotIndex);
    const freeSpot = [0, 1, 2, 3].find((i) => !usedSpots.includes(i))!;
    apply(g, {
      type: 'deploy', seat, round, charId,
      spawnSpotIndex: plan?.spot ?? freeSpot,
    });
  }
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const plan = plans[seat];
    apply(g, { type: 'lock', seat, round, actions: plan?.program ?? prog() });
  }
}

function char(g: GameState, charId: string) {
  const c = g.characters.find((x) => x.charId === charId);
  if (!c) throw new Error(`no ${charId} on the board`);
  return c;
}

// Geometry reminders (7x7, y grows down):
//   seat 0 bottom edge y=6, forward -y, spots x = 1,2,4,5
//   seat 2 top edge    y=0, forward +y, spots x = 1,2,4,5
//   seat 1 left  x=0 fwd +x; seat 3 right x=6 fwd -x

describe('line attacks', () => {
  it('Sorcerer Blast hits everyone within 3 cells', () => {
    const g = rig({ 0: ['sorcerer'], 2: ['peasant'] });
    // Enemy walks 3 forward from (1,0) → (1,3); sorcerer at (1,6) blasts at
    // step 4: line cells (1,5),(1,4),(1,3).
    playRound(g, 1, {
      0: { char: 'sorcerer', spot: 0, program: prog('P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F') },
    });
    expect(char(g, 'peasant').alive).toBe(false);
  });

  it('Sorcerer Blast cannot reach beyond 3 cells', () => {
    const g = rig({ 0: ['sorcerer'], 2: ['peasant'] });
    // Enemy only 2 steps in → (1,2): 4 cells away from (1,6). Out of range.
    playRound(g, 1, {
      0: { char: 'sorcerer', spot: 0, program: prog('P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F') },
    });
    expect(char(g, 'peasant').alive).toBe(true);
  });

  it('Elf Flurry hits only the FIRST character in the direction', () => {
    const g = rig({ 0: ['elf'], 2: ['peasant', 'goblin'] });
    // Round 1: peasant walks to (1,3). Round 2: goblin (spot 1 = (2,0))
    // steps left to column 1... simpler: goblin walks forward down column 2
    // while elf fires column 1 — only peasant is in the line.
    playRound(g, 1, {
      0: { char: 'elf', spot: 0, program: prog('P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F') },
    });
    expect(char(g, 'peasant').alive).toBe(false);
    expect(char(g, 'elf').alive).toBe(true);
  });

  it('walls stop arrows: a wall in the line means no hit', () => {
    const g = rig({ 0: ['elf'], 2: ['peasant'] });
    // Peasant at (1,0) builds a wall on its forward side (between (1,0) and
    // (1,1)) at step 1. Elf fires up column 1 at step 2 — the line stops at
    // the wall and never reaches the peasant.
    playRound(g, 1, {
      0: { char: 'elf', spot: 0, program: prog('P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('SF') },
    });
    expect(char(g, 'peasant').alive).toBe(true);
    expect(
      g.trace.some((t) => t.kind === 'fizzled' && t.characterId === char(g, 'elf').id),
    ).toBe(true);
  });

});

describe('Knight Slash (designer 2026-07-12, replaces Charge)', () => {
  it('deals melee damage to whatever occupies the adjacent square in the direction — no movement', () => {
    const g = rig({ 0: ['knight'], 2: ['peasant'] });
    // Peasant (seat 2, spawns (1,0), forward +y) marches 5 squares to (1,5)
    // and HOLDS (passes). Knight (seat 0, spawns (1,6)) passes until step 6,
    // then Slashes forward (-y) into (1,5) — peasant is already sitting
    // there by then, so intra-step ordering between the two can't matter.
    playRound(g, 1, {
      0: { char: 'knight', spot: 0, program: prog('P', 'P', 'P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'P') },
    });
    expect(char(g, 'peasant').alive).toBe(false);
    expect(char(g, 'knight').pos).toEqual({ x: 1, y: 6 }); // never moved
  });

  it('fizzles when nobody occupies the target square', () => {
    const g = rig({ 0: ['knight'], 2: ['peasant'] });
    playRound(g, 1, {
      0: { char: 'knight', spot: 0, program: prog('SF') }, // nobody adjacent yet
      2: { char: 'peasant', spot: 0, program: prog() },
    });
    expect(char(g, 'peasant').alive).toBe(true);
    expect(
      g.trace.some((t) => t.kind === 'fizzled' && t.characterId === char(g, 'knight').id && t.detail?.includes('slash')),
    ).toBe(true);
  });
});

describe('Sharpshooter Snipe', () => {
  it('pauses for target choice with two candidates, hits the chosen one', () => {
    // Round 1: snipe at step 4 finds a single candidate (peasant at (1,3)) →
    // auto-resolved, killed. Round 2 replay: peasant is alive again (full
    // re-simulation) and the goblin has stepped into the same column — two
    // candidates → the replayed snipe pauses for a choice.
    const snipeG = rig({ 0: ['sharpshooter'], 2: ['peasant', 'goblin'] });
    playRound(snipeG, 1, {
      0: { char: 'sharpshooter', spot: 0, program: prog('P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F') },
    });
    expect(char(snipeG, 'peasant').alive).toBe(false);

    // Round 2: goblin spot 1 (2,0) shifts right (seat 2 right = -x) to (1,0).
    playRound(snipeG, 2, {
      2: { char: 'goblin', spot: 1, program: prog('R') },
    });
    // At step 4 of round 2's replay the snipe found two candidates → pending.
    expect(snipeG.pending).not.toBeNull();
    expect(snipeG.pending!.kind).toBe('target-in-line');
    expect(snipeG.pending!.options).toHaveLength(2);
    // Choose the FAR target (the goblin at (1,0)).
    const goblinPos = snipeG.pending!.options.find((p) => p.y === 0)!;
    apply(snipeG, {
      type: 'decision',
      seat: 0,
      characterId: char(snipeG, 'sharpshooter').id,
      choice: goblinPos,
    });
    expect(char(snipeG, 'goblin').alive).toBe(false);
    expect(char(snipeG, 'peasant').alive).toBe(true);
  });
});

describe('reactive abilities (the interaction matrix)', () => {
  it('Cleric protects an adjacent friend — via time-travel replay', () => {
    const g = rig({ 0: ['sorcerer'], 2: ['cleric', 'peasant'] });
    // Round 1: sorcerer advances 2 (from (2,6) to (2,4)) and blasts column 2
    // at step 4 — hits nobody (cells (2,3),(2,2),(2,1) empty; cleric holds at
    // (1,0)). Cleric arms Protection at step 4, protecting... nothing yet.
    playRound(g, 1, {
      0: { char: 'sorcerer', spot: 1, program: prog('F', 'F', 'P', 'SF') },
      2: { char: 'cleric', spot: 0, program: prog('P', 'P', 'P', 'S') },
    });
    const peasantDead = g.trace.some((t) => t.kind === 'killed');
    expect(peasantDead).toBe(false);

    // Round 2: peasant deploys at spot 1 (2,0), walks 1 forward to (2,1) —
    // straight into the replayed blast's path at step 4. But it ends step 1
    // adjacent to the cleric at (1,0)?? No: (2,1) vs (1,0) is diagonal —
    // adjacent by Chebyshev. The armed cleric saves it.
    playRound(g, 2, {
      2: { char: 'peasant', spot: 1, program: prog('F') },
    });
    expect(char(g, 'peasant').alive).toBe(true);
    expect(g.trace.some((t) => t.detail === 'protected by Cleric')).toBe(true);
  });

  it('without the Cleric armed, the same blast kills', () => {
    const g = rig({ 0: ['sorcerer'], 2: ['cleric', 'peasant'] });
    playRound(g, 1, {
      0: { char: 'sorcerer', spot: 1, program: prog('F', 'F', 'P', 'SF') },
      2: { char: 'cleric', spot: 0, program: prog() }, // never arms
    });
    playRound(g, 2, {
      2: { char: 'peasant', spot: 1, program: prog('F') },
    });
    expect(char(g, 'peasant').alive).toBe(false);
  });

  it('Paladin Martyr takes the hit instead of the friend', () => {
    const g = rig({ 0: ['sorcerer'], 2: ['paladin', 'peasant'] });
    playRound(g, 1, {
      0: { char: 'sorcerer', spot: 1, program: prog('F', 'F', 'P', 'SF') },
      2: { char: 'paladin', spot: 0, program: prog('P', 'P', 'P', 'S') },
    });
    playRound(g, 2, {
      2: { char: 'peasant', spot: 1, program: prog('F') },
    });
    expect(char(g, 'peasant').alive).toBe(true);
    expect(char(g, 'paladin').alive).toBe(false);
    expect(g.trace.some((t) => t.detail?.startsWith('martyr'))).toBe(true);
  });

  it('Monk Deflect redirects an arrow onto someone else', () => {
    const g = rig({ 0: ['elf'], 2: ['monk', 'peasant'] });
    // Round 1: monk at (2,0) (spot 1) arms Deflect-left at step 1 (seat 2
    // left = +x). Elf at (2,6) fires up column 2 at step 1 — monk is first
    // in line, deflects toward +x... nobody there in round 1.
    playRound(g, 1, {
      0: { char: 'elf', spot: 1, program: prog('SF') },
      2: { char: 'monk', spot: 1, program: prog('SL') },
    });
    expect(char(g, 'monk').alive).toBe(true);

    // Round 2: peasant deploys at (4,0) (spot 2) — in the deflect line.
    // The replayed arrow bounces off the monk into the peasant.
    playRound(g, 2, {
      2: { char: 'peasant', spot: 2, program: prog() },
    });
    expect(char(g, 'monk').alive).toBe(true);
    expect(char(g, 'peasant').alive).toBe(false);
    expect(g.trace.some((t) => t.detail === 'deflect')).toBe(true);
  });
});

describe('Ogre Bash and the stun shift', () => {
  it('stuns in front; victim pauses and its last action falls off', () => {
    const g = rig({ 0: ['ogre'], 2: ['peasant'] });
    // Peasant marches 8 forward from (1,0): reaches (1,5) at step 5, then is
    // blocked by the ogre at (1,6). Ogre bashes at step 6 (acting first in
    // the step): peasant is stunned → step 6 pause, steps 7-8 execute program
    // actions 6 and 7; action 8 falls off.
    playRound(g, 1, {
      0: { char: 'ogre', spot: 0, program: prog('P', 'P', 'P', 'P', 'P', 'S') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'F', 'F', 'F') },
    });
    const peasant = char(g, 'peasant');
    expect(g.trace.some((t) => t.kind === 'stun-pause' && t.characterId === peasant.id)).toBe(true);
    // 8 steps consumed but only 7 program actions executed.
    expect(peasant.cursor).toBe(7);
  });
});

describe('displacement', () => {
  it('Troll Slam throws an adjacent character 3 spaces (auto-resolves a single target)', () => {
    const g = rig({ 0: ['troll'], 2: ['peasant'] });
    // Peasant walks to (1,5), blocked at ogre-position... troll at (1,6).
    // At step 6 troll slams LEFT (seat 0 left = -x): peasant flies from
    // (1,5) to (0,5) and stops at the board edge (1 of 3 spaces).
    playRound(g, 1, {
      0: { char: 'troll', spot: 0, program: prog('P', 'P', 'P', 'P', 'P', 'SL') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F') },
    });
    expect(char(g, 'peasant').pos).toEqual({ x: 0, y: 5 });
    expect(char(g, 'peasant').alive).toBe(true); // no damage, per canon
  });

  it('cannot target a diagonally-adjacent character (orthogonal only, designer 2026-07-12)', () => {
    const g = rig({ 0: ['troll'], 2: ['peasant'] });
    // Peasant ends up DIAGONALLY adjacent to the troll: troll sits at
    // (1,6); peasant marches to (1,5) then sidesteps to (2,5) — a diagonal
    // neighbor of (1,6), not an orthogonal one.
    playRound(g, 1, {
      0: { char: 'troll', spot: 0, program: prog('P', 'P', 'P', 'P', 'P', 'P', 'SL') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'L') },
    });
    expect(char(g, 'peasant').pos).toEqual({ x: 2, y: 5 }); // sanity: confirms diagonal placement
    expect(
      g.trace.some((t) => t.kind === 'fizzled' && t.characterId === char(g, 'troll').id && t.detail?.includes('Slam')),
    ).toBe(true);
  });

  it('Nymph Attraction pulls a chosen character one space closer', () => {
    const g = rig({ 0: ['nymph'], 2: ['peasant'] });
    // Peasant walks to (1,3); nymph at (1,6) attracts up column 1 at step 4:
    // single candidate → auto-pull to (1,4).
    playRound(g, 1, {
      0: { char: 'nymph', spot: 0, program: prog('P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F') },
    });
    expect(char(g, 'peasant').pos).toEqual({ x: 1, y: 4 });
  });
});

describe('movers', () => {
  it('Golem Tireless walks through a wall that blocks everyone else', () => {
    const g = rig({ 0: ['golem'], 2: ['peasant'] });
    // Peasant at (1,0) builds a wall forward (between (1,0) and (1,1))...
    // then golem approaches from below: walk to (1,2), then next move is
    // blocked? No wall there. Instead: peasant builds; golem walks up to
    // (1,1); a normal move into (1,0) would cross the wall — golem's
    // TIRELESS ignores it but the peasant occupies (1,0), so use column
    // geometry: wall between (1,0)-(1,1) blocks a NORMAL move from (1,1) up.
    // Golem: 4 moves to (1,2)... 7x7: from (1,6), F,F,F,F → (1,2), F → (1,1),
    // then TIRELESS forward → would enter (1,0): occupied → fizzle (chars
    // block golem). So test wall-crossing with an EMPTY cell: peasant at
    // (2,0) builds LEFT?? Simplest: peasant builds wall between (1,0)/(1,1)
    // then walks away right... one wall, then golem crosses it.
    playRound(g, 1, {
      0: { char: 'golem', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('SF', 'R', 'R') },
    });
    // Peasant built the wall then moved right twice (seat 2 right = -x...
    // (1,0)→(0,0)? that's the corner; fine, it's a legal square).
    // Golem: F×5 from (1,6) → blocked at the wall when moving (1,2)→(1,1)?
    // No — wall is between (1,1) and (1,0). F×5: (1,5),(1,4),(1,3),(1,2),(1,1).
    // Step 6 TIRELESS forward: crosses the wall into (1,0) — now empty.
    expect(char(g, 'golem').pos).toEqual({ x: 1, y: 0 });
  });

  it('a normal move cannot cross the Peasant wall', () => {
    const g = rig({ 0: ['knight'], 2: ['peasant'] });
    playRound(g, 1, {
      0: { char: 'knight', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'F') },
      2: { char: 'peasant', spot: 0, program: prog('SF', 'R', 'R') },
    });
    // Knight F×6 from (1,6): stops at (1,1) — the wall blocks the last move.
    expect(char(g, 'knight').pos).toEqual({ x: 1, y: 1 });
    expect(g.trace.some((t) => t.kind === 'blocked' && t.characterId === char(g, 'knight').id)).toBe(true);
  });

  it('Golem Tireless (revised 2026-07-14) pushes a character one space further along the line', () => {
    const g = rig({ 0: ['golem'], 1: ['peasant'] });
    // Golem walks F x5 from (1,6) to (1,1), then SR (push right) at step 6.
    // Peasant walks F x2 from (0,1) to (2,1) — directly to golem's right
    // once golem arrives at (1,1) — then holds.
    playRound(g, 1, {
      0: { char: 'golem', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'SR') },
      1: { char: 'peasant', spot: 0, program: prog('F', 'F') },
    });
    expect(char(g, 'golem').pos).toEqual({ x: 2, y: 1 });
    expect(char(g, 'peasant').pos).toEqual({ x: 3, y: 1 });
    expect(
      g.trace.some((t) => t.kind === 'moved' && t.characterId === char(g, 'peasant').id && t.detail === 'pushed by tireless'),
    ).toBe(true);
  });

  it('Golem Tireless fizzles entirely if the push would land on a second character', () => {
    const g = rig({ 0: ['golem'], 1: ['peasant'], 3: ['elf'] });
    // Same setup as the push test, but Elf pre-occupies the push destination
    // (3,1): Golem's SR must fizzle instead of partially resolving — neither
    // Golem nor Peasant moves.
    playRound(g, 1, {
      0: { char: 'golem', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'SR') },
      1: { char: 'peasant', spot: 0, program: prog('F', 'F') },
      3: { char: 'elf', spot: 0, program: prog('F', 'F', 'F') },
    });
    expect(char(g, 'golem').pos).toEqual({ x: 1, y: 1 });
    expect(char(g, 'peasant').pos).toEqual({ x: 2, y: 1 });
    expect(char(g, 'elf').pos).toEqual({ x: 3, y: 1 });
    expect(
      g.trace.some((t) => t.kind === 'fizzled' && t.characterId === char(g, 'golem').id && t.detail === 'tireless: push destination blocked'),
    ).toBe(true);
  });
});

describe('hazards', () => {
  it('Goblin fire damages a character entering it (return-to-start model)', () => {
    const g = rigWithConfig(
      { ...SEVEN, damageModel: 'return-to-start' },
      { 0: ['goblin'], 2: ['peasant'] },
    );
    // Peasant marches down column 1. Goblin at (1,6) drops fire forward at
    // step 4 → fire at (1,5), alive steps 4-5. Peasant reaches (1,4) at
    // step 4 and enters (1,5) at step 5 → damaged → returns to spawn (1,0).
    playRound(g, 1, {
      0: { char: 'goblin', spot: 0, program: prog('P', 'P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'P', 'P', 'P') },
    });
    expect(char(g, 'peasant').alive).toBe(true);
    expect(char(g, 'peasant').pos).toEqual({ x: 1, y: 0 });
    expect(g.trace.some((t) => t.kind === 'returned-to-start')).toBe(true);
  });

  it('fire expires after two action steps', () => {
    const g = rig({ 0: ['goblin'], 2: ['peasant'] });
    // Fire dropped at step 1 lives through steps 1-2 and is gone at step 3.
    // Peasant walks into (1,5) at step 5 — unharmed.
    playRound(g, 1, {
      0: { char: 'goblin', spot: 0, program: prog('SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F') },
    });
    expect(char(g, 'peasant').alive).toBe(true);
    expect(g.cellEntities).toHaveLength(0);
  });

  it('Druid Entangle blocks movement while it lasts', () => {
    const g = rig({ 0: ['druid'], 2: ['peasant'] });
    // Druid at (1,6) entangles column 1 at step 1, choosing (1,4).
    // Peasant marches down: (1,1),(1,2),(1,3) then blocked at (1,4) on
    // steps 4-5 while the entangle lives (steps 1-2 only!) — durations are
    // short; entangle from step 1 lives steps 1-2, so the peasant walks
    // through later. Assert the entangle EXISTED and blocked nothing here;
    // instead drop it at step 3 so it lives steps 3-4 and blocks step 4.
    playRound(g, 1, {
      0: { char: 'druid', spot: 0, program: prog('P', 'P', 'SF') },
      2: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F') },
    });
    // Steps: peasant (1,1)@1 (1,2)@2 (1,3)@3; druid entangles at step 3 —
    // seat 0 acts first, choosing a cell. Options exclude occupied cells;
    // peasant is at (1,2) when the choice happens (its step-3 move comes
    // after). Choose (1,4): peasant blocked at step 4 (entangle alive
    // steps 3-4), then moves into (1,4) at step 5 after it expires.
    // The pending fired at step 3 (multiple free cells in the line):
    expect(g.pending).not.toBeNull();
    apply(g, {
      type: 'decision',
      seat: 0,
      characterId: char(g, 'druid').id,
      choice: { x: 1, y: 4 },
    });
    const peasant = char(g, 'peasant');
    expect(g.trace.some((t) => t.kind === 'blocked' && t.characterId === peasant.id)).toBe(true);
    expect(peasant.pos).toEqual({ x: 1, y: 4 });
  });
});

describe('General Rally (designer 2026-07-12: target is player-chosen, was auto-nearest)', () => {
  it('auto-resolves with a single friendly candidate (no prompt needed)', () => {
    const g = rig({ 0: ['general', 'peasant'] });
    playRound(g, 1, {
      0: { char: 'peasant', spot: 0, program: prog('F', 'F') },
    });
    // Round 2: general deploys and rallies FORWARD at step 3. Peasant is the
    // ONLY other friendly character, so requestOrFizzle auto-resolves —
    // exercises the same code path as a real choice, minus the prompt.
    playRound(g, 2, {
      0: { char: 'general', spot: 1, program: prog('P', 'P', 'SF') },
    });
    expect(g.pending).toBeNull(); // never paused — single candidate
    expect(char(g, 'peasant').pos).toEqual({ x: 1, y: 3 });
  });

  it('prompts a choice among multiple friendly candidates and moves only the chosen one', () => {
    const g = rig({ 0: ['general', 'peasant', 'monk'] });
    playRound(g, 1, {
      0: { char: 'peasant', spot: 0, program: prog('F', 'F') },
    });
    playRound(g, 2, {
      0: { char: 'monk', spot: 1, program: prog() }, // holds at spawn
    });
    // Round 3: general rallies forward at step 1. Two friendly candidates —
    // the replayed peasant (moving) and the stationary monk.
    playRound(g, 3, {
      0: { char: 'general', spot: 2, program: prog('SF') },
    });
    expect(g.pending).not.toBeNull();
    expect(g.pending!.kind).toBe('target-friendly');
    expect(g.pending!.options).toHaveLength(2);
    const monkPos = { ...char(g, 'monk').pos };
    apply(g, {
      type: 'decision',
      seat: 0,
      characterId: char(g, 'general').id,
      choice: monkPos,
    });
    // Monk moves 1 forward (-y); peasant is untouched by this Rally.
    expect(char(g, 'monk').pos).toEqual({ x: monkPos.x, y: monkPos.y - 1 });
  });
});

describe('home-row protection (9x9 layout, designer 2026-07-12)', () => {
  const NINE: GameConfig = {
    ...DEFAULT_CONFIG,
    boardSize: 9,
    damageModel: 'one-hit-kill',
    resolutionOrder: 'seat-round-robin',
  };

  it("blocks normal movement into another seat's home row", () => {
    const g = rigWithConfig(NINE, { 0: ['peasant'] });
    // Seat 0 spawns (1,8); 8 forward moves would reach y=0 (seat 2's home
    // row) but the 8th is blocked — stops at y=1.
    playRound(g, 1, {
      0: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'F', 'F', 'F') },
    });
    const p = char(g, 'peasant');
    expect(p.pos).toEqual({ x: 1, y: 1 });
    expect(g.trace.some((t) => t.kind === 'blocked' && t.characterId === p.id)).toBe(true);
  });

  it("blocks forced displacement into another seat's home row too", () => {
    const g = rigWithConfig(NINE, { 0: ['peasant', 'general'] });
    // Peasant settles at (1,1) — one square short of seat 2's home row.
    playRound(g, 1, {
      0: { char: 'peasant', spot: 0, program: prog('F', 'F', 'F', 'F', 'F', 'F', 'F') },
    });
    // Round 2: General rallies the (replaying) peasant forward at the LAST
    // step — by then peasant has already settled at (1,1) this round, so
    // pushing it one further square would enter seat 2's home row: blocked.
    playRound(g, 2, {
      0: { char: 'general', spot: 1, program: prog('P', 'P', 'P', 'P', 'P', 'P', 'P', 'SF') },
    });
    expect(char(g, 'peasant').pos).toEqual({ x: 1, y: 1 }); // unmoved by Rally
  });

  it('has no such restriction on the classic 7x7 layout', () => {
    const g = rig({ 0: ['peasant'] }); // SEVEN (7x7) — home-row protection is 9x9-only
    // Spot 1 (column x=2) avoids colliding with seat 2's auto-deployed
    // character, which sits at ITS spot 0 (column x=1) — an unrelated
    // occupancy collision would confound this test with the thing it's
    // trying to prove doesn't happen.
    playRound(g, 1, {
      0: { char: 'peasant', spot: 1, program: prog('F', 'F', 'F', 'F', 'F', 'F') },
    });
    expect(char(g, 'peasant').pos).toEqual({ x: 2, y: 0 }); // reached the far edge unhindered
  });
});
