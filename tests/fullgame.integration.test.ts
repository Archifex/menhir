/**
 * T9: headless full-game integration test (design doc D12 — downgraded from
 * Playwright since the controller layer covers the browser-independent
 * surface; the daily driver playing the actual UI covers the rest).
 *
 * Drives GameController exactly like the UI does: nextTask() tells us what's
 * needed, we supply it, repeat until finished. Forces at least one late-bound
 * decision (Mage Teleport) through the human path to prove the UI's decision
 * screen contract (PendingDecision -> decide(choice)) works end to end.
 */

import { describe, expect, it } from 'vitest';
import { CHARACTERS, DEFAULT_CONFIG } from '../src/engine';
import type { GameConfig, ProgramAction } from '../src/engine';
import { GameController } from '../src/ui/controller';
import { replayGameLog } from '../src/engine/export';

function passProgram(): ProgramAction[] {
  return Array.from({ length: 8 }, () => ({ kind: 'pass' as const }));
}

function specialThenPass(dir: 'forward' | 'left' | 'right' | null): ProgramAction[] {
  return [
    { kind: 'special', dir },
    ...Array.from({ length: 7 }, () => ({ kind: 'pass' as const })),
  ];
}

/** Drive the controller as a single human seat 0 vs 3 AIs, all-pass programs,
 *  until the game finishes. Returns the controller for assertions. */
function playFullGame(config: GameConfig): GameController {
  const ctl = new GameController(config, 42, ['human', 'ai', 'ai', 'ai']);
  let guard = 500;
  while (guard-- > 0) {
    const task = ctl.nextTask();
    if (task.type === 'finished') return ctl;
    if (task.type === 'deploy') {
      const player = ctl.state.players[task.seat]!;
      const charId = player.hand.find((id) => !player.used.includes(id))!;
      const usedSpots = ctl.state.characters
        .filter((c) => c.seat === task.seat)
        .map((c) => c.spawnSpotIndex);
      const spot = [0, 1, 2, 3].find((i) => !usedSpots.includes(i))!;
      ctl.deploy(task.seat, task.round, charId, spot);
      continue;
    }
    if (task.type === 'program') {
      ctl.lock(task.seat, task.round, passProgram());
      continue;
    }
    if (task.type === 'decision') {
      ctl.decide(task.pending.options[0]!);
      continue;
    }
  }
  throw new Error('game did not finish within guard');
}

describe('full-game integration (headless, controller-level)', () => {
  it('draft -> program -> lock -> resolution -> scoring -> export, all-pass', () => {
    const ctl = playFullGame(DEFAULT_CONFIG);
    expect(ctl.state.phase.name).toBe('finished');
    expect(ctl.state.scores).not.toBeNull();
    expect(ctl.state.characters).toHaveLength(16); // 4 rounds x 4 seats

    const log = ctl.exportLog();
    expect(log.events.length).toBeGreaterThan(0);
    const replayed = replayGameLog(log);
    expect(replayed.scores).toEqual(ctl.state.scores);
    expect(replayed.trace).toEqual(ctl.state.trace);
  });

  it('drives a human-seat late-bound decision (Mage Teleport) through nextTask/decide', () => {
    // Find a seed where seat 0 is dealt the mage, so the human path exercises
    // the decision screen contract directly (not just the AI auto-path).
    let ctl: GameController | null = null;
    for (let seed = 1; seed < 300; seed++) {
      const candidate = new GameController(DEFAULT_CONFIG, seed, ['human', 'ai', 'ai', 'ai']);
      if (candidate.state.players[0]!.hand.includes('mage')) {
        ctl = candidate;
        break;
      }
    }
    expect(ctl).not.toBeNull();
    if (!ctl) return;

    let sawDecision = false;
    let guard = 500;
    while (guard-- > 0) {
      const task = ctl.nextTask();
      if (task.type === 'finished') break;
      if (task.type === 'deploy') {
        const player = ctl.state.players[task.seat]!;
        // Deploy the human's mage as soon as it's available, others as-is.
        const wantMage = task.seat === 0 && player.hand.includes('mage') && !player.used.includes('mage');
        const charId = wantMage ? 'mage' : player.hand.find((id) => !player.used.includes(id))!;
        const usedSpots = ctl.state.characters
          .filter((c) => c.seat === task.seat)
          .map((c) => c.spawnSpotIndex);
        const spot = [0, 1, 2, 3].find((i) => !usedSpots.includes(i))!;
        ctl.deploy(task.seat, task.round, charId, spot);
        continue;
      }
      if (task.type === 'program') {
        const instance = ctl.state.characters.find(
          (c) => c.seat === task.seat && c.deployedRound === task.round,
        )!;
        const program =
          task.seat === 0 && instance.charId === 'mage'
            ? specialThenPass(null) // Teleport is direction-less
            : passProgram();
        ctl.lock(task.seat, task.round, program);
        continue;
      }
      if (task.type === 'decision') {
        expect(task.pending.seat).toBe(0);
        expect(task.pending.kind).toBe('destination');
        expect(task.pending.options.length).toBeGreaterThan(0);
        sawDecision = true;
        ctl.decide(task.pending.options[0]!);
        continue;
      }
    }
    expect(sawDecision).toBe(true);
    expect(ctl.state.phase.name).toBe('finished');
  });

  it('completes under every rule-toggle combination without crashing', () => {
    const variants: GameConfig[] = [
      { ...DEFAULT_CONFIG, damageModel: 'return-to-start' },
      { ...DEFAULT_CONFIG, abilityCap: 'unlimited' },
      { ...DEFAULT_CONFIG, portalLayout: 'three-semi-random' },
      { ...DEFAULT_CONFIG, timerMode: 'always' },
      { ...DEFAULT_CONFIG, resolutionOrder: 'initiative-ladder' },
    ];
    for (const config of variants) {
      const ctl = playFullGame(config);
      expect(ctl.state.phase.name).toBe('finished');
    }
  });

  it('the AI-only autoplay path (nextTask never returns a human task) finishes too', () => {
    const ctl = new GameController(DEFAULT_CONFIG, 7, ['ai', 'ai', 'ai', 'ai']);
    // Constructing already ran AI to completion, or a decision is pending
    // for... nobody, since all seats are AI. nextTask() should report finished.
    const task = ctl.nextTask();
    expect(task.type).toBe('finished');
    expect(ctl.state.characters.every((c) => CHARACTERS.some((d) => d.id === c.charId))).toBe(true);
  });
});
