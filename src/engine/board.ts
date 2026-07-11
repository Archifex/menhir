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
 * Each seat's FOUR menhir spawn spots sit on its home edge — every square
 * except the two corners and the center (designer ruling OQ10, 2026-07-10:
 * one spot per character, so rewinds never collide). On a 7-wide edge that
 * is offsets 1, 2, 4, 5.
 */
export function menhirSpots(seat: Seat, size: number): Pos[] {
  const mid = Math.floor(size / 2);
  const offsets: number[] = [];
  for (let i = 1; i < size - 1; i++) {
    if (i !== mid) offsets.push(i);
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
 * seeded cells from the interior 5x5, pairwise at least Chebyshev distance 2
 * apart so they don't clump (provisional "semi-random" reading — a lab knob
 * to refine with the designer).
 */
export function placePortals(
  layout: 'single-center' | 'three-semi-random',
  size: number,
  rng: Rng,
): Pos[] {
  const mid = Math.floor(size / 2);
  if (layout === 'single-center') return [{ x: mid, y: mid }];

  const candidates: Pos[] = [];
  for (let x = 1; x < size - 1; x++) {
    for (let y = 1; y < size - 1; y++) {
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
