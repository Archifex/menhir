import { describe, expect, it } from 'vitest';
import {
  CHARACTERS,
  DEFAULT_CONFIG,
  RulesError,
  SNAKE_DRAFT_ORDER,
  apply,
  createGame,
} from '../src/engine';
import type { Seat } from '../src/engine';

const KINDS: ['ai', 'ai', 'ai', 'ai'] = ['ai', 'ai', 'ai', 'ai'];
const DRAFT = { ...DEFAULT_CONFIG, draftMode: 'snake-draft' as const };

function draftAllInPoolOrder(g: ReturnType<typeof createGame>): void {
  while (g.draftPool.length > 0) {
    if (g.phase.name !== 'draft') throw new Error('draft ended early');
    const seat = SNAKE_DRAFT_ORDER[g.phase.pickIndex]!;
    apply(g, { type: 'draft', seat, charId: g.draftPool[0]! });
  }
}

describe('snake draft', () => {
  it('random-deal (default) fills all hands immediately, no draft phase', () => {
    const g = createGame(DEFAULT_CONFIG, 1, KINDS);
    expect(g.phase.name).toBe('deploy');
    expect(g.draftPool).toEqual([]);
    for (const p of g.players) expect(p.hand).toHaveLength(4);
  });

  it('snake-draft starts with empty hands, a full pool, and a draft phase', () => {
    const g = createGame(DRAFT, 1, KINDS);
    expect(g.phase).toEqual({ name: 'draft', pickIndex: 0 });
    expect(g.draftPool).toHaveLength(16);
    for (const p of g.players) expect(p.hand).toHaveLength(0);
  });

  it("follows the designer's exact pick order — 1,2,3,4,4,3,2,1 twice, not alternating rounds", () => {
    expect(SNAKE_DRAFT_ORDER).toEqual([
      0, 1, 2, 3, 3, 2, 1, 0,
      0, 1, 2, 3, 3, 2, 1, 0,
    ]);
  });

  it('rejects a pick from the wrong seat', () => {
    const g = createGame(DRAFT, 1, KINDS);
    const wrongSeat = ((SNAKE_DRAFT_ORDER[0]! + 1) % 4) as Seat;
    expect(() =>
      apply(g, { type: 'draft', seat: wrongSeat, charId: g.draftPool[0]! }),
    ).toThrow(RulesError);
  });

  it('rejects a character not in the pool', () => {
    const g = createGame(DRAFT, 1, KINDS);
    const seat = SNAKE_DRAFT_ORDER[0]!;
    const alreadyGone = CHARACTERS.map((c) => c.id).find((id) => !g.draftPool.includes(id));
    expect(alreadyGone).toBeUndefined(); // sanity: pool starts full
    expect(() =>
      apply(g, { type: 'draft', seat, charId: 'not-a-real-character' }),
    ).toThrow(RulesError);
  });

  it('after 16 picks every seat has exactly 4 characters, whole roster dealt, and phase moves to deploy', () => {
    const g = createGame(DRAFT, 1, KINDS);
    draftAllInPoolOrder(g);
    expect(g.phase).toEqual({ name: 'deploy', round: 1 });
    expect(g.draftPool).toEqual([]);
    const all = g.players.flatMap((p) => p.hand);
    expect(all).toHaveLength(16);
    expect(new Set(all).size).toBe(16);
    for (const p of g.players) expect(p.hand).toHaveLength(4);
  });

  it('a drafted game plays deploy/lock exactly like a random-deal game once the draft completes', () => {
    const g = createGame(DRAFT, 1, KINDS);
    draftAllInPoolOrder(g);
    const charId = g.players[0]!.hand[0]!;
    apply(g, { type: 'deploy', seat: 0, round: 1, charId, spawnSpotIndex: 0 });
    expect(g.characters).toHaveLength(1);
    expect(g.characters[0]!.charId).toBe(charId);
  });
});
