/**
 * Trace-driven visual board.
 *
 * The engine resolves a whole round synchronously; the UI replays the trace
 * as an animation. This module keeps a VISUAL model of the board (what the
 * player currently sees) that advances one trace event at a time — including
 * the reveal: characters only appear when their first round-start plays.
 *
 * Divergence-aware pacing (T3): an event that matches the same character's
 * outcome at the same step of the PREVIOUS round is a rerun — it plays fast.
 * Divergences, deaths, portal moments, and specials play slow.
 */

import { CHARACTERS, menhirSpots } from '../engine';
import type { GameState, Pos, Seat, TraceEvent } from '../engine';

export interface VisualChar {
  id: string;
  charId: string;
  seat: Seat;
  pos: Pos;
  alive: boolean;
  revealed: boolean;
}

export interface VisualEntity {
  type: 'fire' | 'entangle';
  pos: Pos;
}

export interface VisualWall {
  pos: Pos;
  side: Pos;
}

export type Pace = 'fast' | 'slow' | 'instant';

export class VisualBoard {
  chars = new Map<string, VisualChar>();
  entities: VisualEntity[] = [];
  walls: VisualWall[] = [];
  cursor = 0; // next trace index to animate
  lastEvent: TraceEvent | null = null;

  constructor(private state: GameState) {}

  hasPendingEvents(): boolean {
    return this.cursor < this.state.trace.length;
  }

  /** Advance the visual model by one trace event. Returns the event and its
   *  pace, or null when caught up. */
  step(): { event: TraceEvent; pace: Pace } | null {
    const event = this.state.trace[this.cursor];
    if (!event) return null;
    this.cursor += 1;
    this.applyEvent(event);
    this.lastEvent = event;
    return { event, pace: this.paceOf(event) };
  }

  private applyEvent(e: TraceEvent): void {
    switch (e.kind) {
      case 'round-start': {
        // Full re-simulation: wipe entities/walls, rewind everyone, reveal
        // this round's new characters — the reveal moment.
        this.entities = [];
        this.walls = [];
        for (const c of this.state.characters) {
          if (c.deployedRound > e.round) continue;
          const spot = menhirSpots(c.seat, this.state.config.boardSize)[c.spawnSpotIndex]!;
          this.chars.set(c.id, {
            id: c.id,
            charId: c.charId,
            seat: c.seat,
            pos: { ...spot },
            alive: true,
            revealed: true,
          });
        }
        return;
      }
      case 'moved':
      case 'returned-to-start': {
        const vc = e.characterId ? this.chars.get(e.characterId) : undefined;
        if (vc && e.to) vc.pos = { ...e.to };
        return;
      }
      case 'special': {
        const vc = e.characterId ? this.chars.get(e.characterId) : undefined;
        if (vc && e.to && (e.detail === 'teleport' || e.detail === 'charge' || e.detail?.startsWith('tireless'))) {
          vc.pos = { ...e.to };
        }
        if (e.detail === 'immolate' && e.to) this.entities.push({ type: 'fire', pos: e.to });
        if (e.detail === 'entangle' && e.to) this.entities.push({ type: 'entangle', pos: e.to });
        if (e.detail === 'build wall' && e.to && vc) {
          this.walls.push({
            pos: { ...vc.pos },
            side: { x: e.to.x - vc.pos.x, y: e.to.y - vc.pos.y },
          });
        }
        return;
      }
      case 'killed': {
        const vc = e.characterId ? this.chars.get(e.characterId) : undefined;
        if (vc) vc.alive = false;
        return;
      }
      case 'entity-expired': {
        if (e.to) {
          this.entities = this.entities.filter(
            (x) => !(x.pos.x === e.to!.x && x.pos.y === e.to!.y && x.type === e.detail),
          );
        }
        return;
      }
      default:
        return; // blocked / passed / stun-pause / fizzled / round-end / game-end: no model change
    }
  }

  /** Divergence-aware pacing: reruns fast-forward, history-changes land hard. */
  private paceOf(e: TraceEvent): Pace {
    if (e.kind === 'round-start' || e.kind === 'round-end') return 'instant';
    if (e.kind === 'passed') return 'fast';
    if (e.kind === 'killed' || e.kind === 'returned-to-start' || e.kind === 'game-end') return 'slow';
    if (e.round === 1) return 'slow'; // nothing to reveal-diff against; first showing
    const prev = this.state.trace.some(
      (p) =>
        p.round === e.round - 1 &&
        p.step === e.step &&
        p.characterId === e.characterId &&
        p.kind === e.kind &&
        p.detail === e.detail &&
        JSON.stringify(p.to ?? null) === JSON.stringify(e.to ?? null),
    );
    return prev ? 'fast' : 'slow';
  }
}

export function charName(charId: string): string {
  return CHARACTERS.find((c) => c.id === charId)?.name ?? charId;
}

export function charAbility(charId: string): string {
  const def = CHARACTERS.find((c) => c.id === charId);
  return def ? `${def.abilityName}: ${def.effect}` : '';
}

/** Short glyph for board tokens. */
export function charGlyph(charId: string): string {
  const glyphs: Record<string, string> = {
    general: '⚑', knight: '♞', sorcerer: '✦', sharpshooter: '🎯',
    troll: '⛰', goblin: '🔥', peasant: '⚒', elf: '➹',
    ogre: '⊙', cleric: '✚', paladin: '🛡', monk: '☯',
    mage: '◈', golem: '▣', druid: '❦', nymph: '♒',
  };
  return glyphs[charId] ?? '?';
}
