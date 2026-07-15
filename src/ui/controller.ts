/**
 * Game controller: sits between the pure engine and the screens.
 *
 * It owns which seats are human vs AI, auto-plays every AI obligation
 * (deploys, locks, pending decisions), and tells the UI what the humans need
 * to do next. The UI never talks to the engine directly except through here.
 */

import {
  SNAKE_DRAFT_ORDER,
  apply,
  createGame,
  createRng,
  exportGameLog,
} from '../engine';
import type {
  GameConfig,
  GameState,
  PendingDecision,
  PlayerKind,
  Pos,
  ProgramAction,
  Rng,
  Seat,
} from '../engine';
import type { GameLog } from '../engine/export';
import { randomDecision, randomDeploy, randomDraftPick, randomProgram } from '../sim/randomAi';
import { seekerDeploy, seekerProgram } from '../sim/seekerAi';

export type AiTier = 'beginner' | 'seeker';

export type UiTask =
  | { type: 'draft'; seat: Seat; pickIndex: number }
  | { type: 'deploy'; seat: Seat; round: number }
  | { type: 'program'; seat: Seat; round: number }
  | { type: 'decision'; pending: PendingDecision }
  | { type: 'finished' };

export class GameController {
  readonly state: GameState;
  readonly kinds: [PlayerKind, PlayerKind, PlayerKind, PlayerKind];
  private aiRng: Rng;
  private aiTier: AiTier;

  constructor(
    config: GameConfig,
    seed: number,
    kinds: [PlayerKind, PlayerKind, PlayerKind, PlayerKind],
    aiTier: AiTier = 'beginner',
  ) {
    this.kinds = kinds;
    this.aiTier = aiTier;
    this.aiRng = createRng(seed ^ 0x5eed);
    this.state = createGame(config, seed, kinds);
    this.runAi();
  }

  isHuman(seat: Seat): boolean {
    return this.kinds[seat] === 'human';
  }

  /** The next thing a HUMAN must do (AI obligations are auto-played first). */
  nextTask(): UiTask {
    this.runAi();
    const s = this.state;
    if (s.pending) {
      // runAi answered all AI pendings; a remaining one is human.
      return { type: 'decision', pending: s.pending };
    }
    if (s.phase.name === 'draft') {
      const seat = SNAKE_DRAFT_ORDER[s.phase.pickIndex]!;
      if (this.isHuman(seat)) return { type: 'draft', seat, pickIndex: s.phase.pickIndex };
    }
    if (s.phase.name === 'deploy') {
      const round = s.phase.round;
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        if (!this.isHuman(seat)) continue;
        const done = s.characters.some((c) => c.seat === seat && c.deployedRound === round);
        if (!done) return { type: 'deploy', seat, round };
      }
    }
    if (s.phase.name === 'programming') {
      const round = s.phase.round;
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        if (!this.isHuman(seat)) continue;
        if (s.players[seat]!.lockedRound < round) return { type: 'program', seat, round };
      }
    }
    return { type: 'finished' };
  }

  draft(seat: Seat, charId: string): void {
    apply(this.state, { type: 'draft', seat, charId });
    this.runAi();
  }

  deploy(seat: Seat, round: number, charId: string, spawnSpotIndex: number): void {
    apply(this.state, { type: 'deploy', seat, round, charId, spawnSpotIndex });
    this.runAi();
  }

  lock(seat: Seat, round: number, actions: ProgramAction[]): void {
    apply(this.state, { type: 'lock', seat, round, actions });
    this.runAi();
  }

  decide(choice: Pos): void {
    const pending = this.state.pending;
    if (!pending) return;
    apply(this.state, {
      type: 'decision',
      seat: pending.seat,
      characterId: pending.characterId,
      choice,
    });
    this.runAi();
  }

  exportLog(): GameLog {
    return exportGameLog(this.state, this.kinds);
  }

  /** How many players have locked this round (for the lock-in status row). */
  lockStatus(round: number): boolean[] {
    return this.state.players.map((p) => p.lockedRound >= round);
  }

  /** Auto-play every AI obligation until it's a human's turn (or game end). */
  private runAi(): void {
    const s = this.state;
    let safety = 1000;
    while (safety-- > 0) {
      if (s.pending) {
        if (this.isHuman(s.pending.seat)) return;
        apply(s, randomDecision(s, this.aiRng));
        continue;
      }
      if (s.phase.name === 'draft') {
        const seat = SNAKE_DRAFT_ORDER[s.phase.pickIndex]!;
        if (this.isHuman(seat)) return;
        // Draft picks stay random-from-remaining regardless of AI tier
        // (designer, 2026-07-14) — smarter drafting is a later tier.
        apply(s, { type: 'draft', seat, charId: randomDraftPick(s, this.aiRng) });
        continue;
      }
      if (s.phase.name === 'deploy') {
        const round = s.phase.round;
        const seat = ([0, 1, 2, 3] as Seat[]).find(
          (x) =>
            !this.isHuman(x) &&
            !s.characters.some((c) => c.seat === x && c.deployedRound === round),
        );
        if (seat === undefined) return;
        const d = this.aiTier === 'seeker'
          ? seekerDeploy(s, seat, round, this.aiRng)
          : randomDeploy(s, seat, round, this.aiRng);
        apply(s, { type: 'deploy', seat, round, ...d });
        continue;
      }
      if (s.phase.name === 'programming') {
        const round = s.phase.round;
        const seat = ([0, 1, 2, 3] as Seat[]).find(
          (x) => !this.isHuman(x) && s.players[x]!.lockedRound < round,
        );
        if (seat === undefined) return;
        const instance = s.characters.find(
          (c) => c.seat === seat && c.deployedRound === round,
        )!;
        const actions = this.aiTier === 'seeker'
          ? seekerProgram(s, instance.charId, seat, instance.spawnSpotIndex, this.aiRng)
          : randomProgram(s, instance.charId, this.aiRng);
        apply(s, { type: 'lock', seat, round, actions });
        continue;
      }
      return; // resolution (pending handled above) or finished
    }
  }
}
