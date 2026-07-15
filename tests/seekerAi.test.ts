import { describe, expect, it } from 'vitest';
import { createGame, createRng, DEFAULT_CONFIG, directionVector, menhirSpots } from '../src/engine';
import { seekerDeploy, seekerProgram, stepToward } from '../src/sim/seekerAi';

const KINDS: ['ai', 'ai', 'ai', 'ai'] = ['ai', 'ai', 'ai', 'ai'];

function chebyshev(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

describe('seeker AI (first cut, designer 2026-07-14)', () => {
  it('seekerDeploy picks the free spawn spot closest to the nearest portal', () => {
    const g = createGame({ ...DEFAULT_CONFIG, boardSize: 9, portalPool: 'tight' }, 5, KINDS);
    const rng = createRng(99);
    const { spawnSpotIndex } = seekerDeploy(g, 0, 1, rng);
    const spots = menhirSpots(0, 9);
    const nearestPortalDist = (p: { x: number; y: number }) =>
      Math.min(...g.portals.map((q) => chebyshev(p, q)));
    const chosenDist = nearestPortalDist(spots[spawnSpotIndex]!);
    for (const s of spots) {
      expect(nearestPortalDist(s)).toBeGreaterThanOrEqual(chosenDist);
    }
  });

  it('stepToward never picks a direction that moves further from the target', () => {
    for (const seat of [0, 1, 2, 3] as const) {
      for (let tx = -3; tx <= 3; tx++) {
        for (let ty = -3; ty <= 3; ty++) {
          const pos = { x: 0, y: 0 };
          const target = { x: tx, y: ty };
          const dir = stepToward(pos, target, seat);
          if (!dir) continue;
          const v = directionVector(seat, dir);
          const next = { x: pos.x + v.x, y: pos.y + v.y };
          expect(chebyshev(next, target)).toBeLessThanOrEqual(chebyshev(pos, target));
        }
      }
    }
  });

  it('regression: does not stall into all-passes when dx and dy are exactly tied', () => {
    // The original one-step "strictly closer" lookahead found no single
    // move that reduced Chebyshev distance whenever dx === dy (any move
    // along one axis leaves the OTHER axis still dominant, so the max is
    // unchanged for that one step) and gave up, passing every step —
    // observed live for a Paladin spawned 3 diagonal from its target
    // portal. stepToward must instead commit to the dominant (here: tied,
    // so either) axis and keep making real progress every step.
    const pos = { x: 0, y: 1 };
    const target = { x: 3, y: 4 }; // dx = 3, dy = 3 from seat 1's spawn
    const seat = 1;
    expect(chebyshev(pos, target)).toBe(3);
    const dir = stepToward(pos, target, seat);
    expect(dir).not.toBeNull();
    // Walk it out fully and confirm it actually reaches the target well
    // within a round's 8 actions (a stalled AI would never move at all).
    let cur = { ...pos };
    let steps = 0;
    while (!(cur.x === target.x && cur.y === target.y) && steps < 8) {
      const d = stepToward(cur, target, seat)!;
      const v = directionVector(seat, d);
      cur = { x: cur.x + v.x, y: cur.y + v.y };
      steps++;
    }
    expect(cur).toEqual(target);
    expect(steps).toBeLessThanOrEqual(8);
  });

  it('seekerProgram never lets a move step increase distance to the nearest portal', () => {
    const g = createGame({ ...DEFAULT_CONFIG, boardSize: 9, portalPool: 'tight' }, 5, KINDS);
    const rng = createRng(42);
    const seat = 0;
    const spawnSpotIndex = 0;
    const spot = menhirSpots(seat, 9)[spawnSpotIndex]!;
    const target = g.portals.reduce((best, p) =>
      chebyshev(spot, p) < chebyshev(spot, best) ? p : best,
    );

    const program = seekerProgram(g, 'peasant', seat, spawnSpotIndex, rng);
    expect(program).toHaveLength(8);

    let pos = { ...spot };
    let moveCount = 0;
    for (const action of program) {
      if (action.kind !== 'move') continue;
      moveCount++;
      const v = directionVector(seat, action.dir);
      const next = { x: pos.x + v.x, y: pos.y + v.y };
      expect(chebyshev(next, target)).toBeLessThanOrEqual(chebyshev(pos, target));
      pos = next;
    }
    expect(moveCount).toBeGreaterThan(0);
    expect(chebyshev(pos, target)).toBeLessThan(chebyshev(spot, target));
  });
});
