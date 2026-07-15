/**
 * Board geometry: seats, relative directions, menhir spawn spots, portals.
 *
 *        seat 2 (top, forward = +y)
 *      ┌─────────────────────────┐
 *      │  .  m2 .  .  .  m2 .    │   y=0
 *      │  .  .  .  .  .  .  .    │
 * seat │  m1 .  .  .  .  .  m3   │   seat 3
 *  1   │  .  .  .  P  .  .  .    │   (right,
 * (left│  m1 .  .  .  .  .  m3   │   forward = -x)
 *  fwd │  .  .  .  .  .  .  .    │
 *  +x) │  .  m0 .  .  .  m0 .    │   y=6
 *      └─────────────────────────┘
 *        seat 0 (bottom, forward = -y)
 *
 * Coordinates: x grows right, y grows DOWN (matches typical UI rendering).
 * "Forward" for a seat points away from its home edge toward the far side.
 * Left/right are from the seat's own perspective facing forward.
 */

import type { Rng } from './rng';

export type Seat = 0 | 1 | 2 | 3;
export const SEATS: readonly Seat[] = [0, 1, 2, 3];

export interface Pos {
  x: number;
  y: number;
}

export type RelativeDirection = 'forward' | 'left' | 'right';

/** Unit vector of `forward` for each seat (seat 0 sits at the bottom edge). */
const FORWARD: Record<Seat, Pos> = {
  0: { x: 0, y: -1 },
  1: { x: 1, y: 0 },
  2: { x: 0, y: 1 },
  3: { x: -1, y: 0 },
};

/** Rotate a vector 90° counterclockwise in screen coords (y down): left of facing. */
function leftOf(v: Pos): Pos {
  return { x: v.y, y: -v.x };
}

export function directionVector(seat: Seat, dir: RelativeDirection): Pos {
  const f = FORWARD[seat];
  if (dir === 'forward') return f;
  const l = leftOf(f);
  return dir === 'left' ? l : { x: -l.x, y: -l.y };
}

export function add(a: Pos, b: Pos): Pos {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function samePos(a: Pos, b: Pos): boolean {
  return a.x === b.x && a.y === b.y;
}

export function inBounds(p: Pos, size: number): boolean {
  return p.x >= 0 && p.x < size && p.y >= 0 && p.y < size;
}

/**
 * Each seat's menhir spawn spots sit on its home edge — one per character,
 * exclusive, so rewind-and-replay never collides and each character's
 * claimed spot is exactly where return-to-start sends it (OQ10, 2026-07-10).
 *
 * Classic 7x7: every home-edge square EXCEPT the two corners AND the center
 * — 4 spots (offsets 1, 2, 4, 5).
 *
 * 9x9 protected-home-row layout (designer, 2026-07-12): every home-edge
 * square except the two corners — the CENTER IS ALLOWED (opposite of the
 * 7x7 rule) — 7 spots (offsets 1-7). This layout also blocks any non-owner
 * character from entering the row at all (see game.ts isProtectedHomeRow),
 * so the wider spawn pool doesn't collide with an old exclusion designed
 * for a board with no such protection.
 */
export function menhirSpots(seat: Seat, size: number): Pos[] {
  const offsets: number[] = [];
  if (size === 7) {
    const mid = Math.floor(size / 2);
    for (let i = 1; i < size - 1; i++) if (i !== mid) offsets.push(i);
  } else {
    for (let i = 1; i < size - 1; i++) offsets.push(i);
  }
  switch (seat) {
    case 0:
      return offsets.map((o) => ({ x: o, y: size - 1 }));
    case 1:
      return offsets.map((o) => ({ x: 0, y: o }));
    case 2:
      return offsets.map((o) => ({ x: o, y: 0 }));
    case 3:
      return offsets.map((o) => ({ x: size - 1, y: o }));
  }
}

/**
 * Portal placement. Single-center: the middle cell. Three-semi-random: three
 * seeded cells from the interior, pairwise at least Chebyshev distance 2
 * apart so they don't clump (provisional "semi-random" reading — a lab knob
 * to refine with the designer).
 *
 * The interior pool's margin from each edge depends on `pool` (designer,
 * 2026-07-14, after playtest data showed the 9x9 board's original "one ring
 * excluded" pool put 53% of portals just one square off a home row):
 *   'tight' — always a literal 5x5 center, regardless of board size.
 *   'wide'  — excludes exactly one ring (5x5 on 7x7, 7x7 on 9x9) — the
 *             original 2026-07-12 formula, kept for the sim CLI to A/B.
 * On the 7x7 board both settle to the same margin (1), so 'tight' vs 'wide'
 * only visibly differs on 9x9+.
 */
export function placePortals(
  layout: 'single-center' | 'three-semi-random',
  size: number,
  rng: Rng,
  pool: 'tight' | 'wide' = 'wide',
): Pos[] {
  const mid = Math.floor(size / 2);
  if (layout === 'single-center') return [{ x: mid, y: mid }];

  const margin = pool === 'tight' ? Math.floor((size - 5) / 2) : 1;
  const candidates: Pos[] = [];
  for (let x = margin; x < size - margin; x++) {
    for (let y = margin; y < size - margin; y++) {
      candidates.push({ x, y });
    }
  }
  rng.shuffle(candidates);
  const chosen: Pos[] = [];
  for (const c of candidates) {
    const farEnough = chosen.every(
      (p) => Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y)) >= 2,
    );
    if (farEnough) {
      chosen.push(c);
      if (chosen.length === 3) break;
    }
  }
  return chosen;
}
