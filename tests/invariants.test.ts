/**
 * Property tests over hundreds of RANDOM games — the strongest guards in the
 * suite. If any of these fail, the architecture (not just a rule) is broken.
 * Checks are plain conditionals (throw on failure) — per-item expect() calls
 * at this volume overwhelm the test worker.
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, ENGINE_VERSION } from '../src/engine';
import type { GameConfig, GameState } from '../src/engine';
import { exportGameLog, replayGameLog, VersionMismatchError } from '../src/engine/export';
import { runGame } from '../src/sim/run';

const CONFIGS: [string, GameConfig][] = [
  ['default', DEFAULT_CONFIG],
  ['return-to-start', { ...DEFAULT_CONFIG, damageModel: 'return-to-start' }],
  ['3 portals', { ...DEFAULT_CONFIG, portalLayout: 'three-semi-random' }],
  ['unlimited cap', { ...DEFAULT_CONFIG, abilityCap: 'unlimited' }],
];

function checkInvariants(state: GameState, seed: number, config: GameConfig): void {
  const seen = new Set<string>();
  for (const c of state.characters) {
    if (!c.alive) continue;
    const key = `${c.pos.x},${c.pos.y}`;
    if (seen.has(key)) throw new Error(`seed ${seed}: two characters on ${key}`);
    seen.add(key);
    if (
      c.pos.x < 0 || c.pos.y < 0 ||
      c.pos.x >= config.boardSize || c.pos.y >= config.boardSize
    ) {
      throw new Error(`seed ${seed}: ${c.id} out of bounds at ${key}`);
    }
  }
}

describe('random-game invariants (150 games per config)', () => {
  for (const [name, config] of CONFIGS) {
    it(`${name}: no crashes, no softlocks, one character per square`, () => {
      let checked = 0;
      for (let seed = 1; seed <= 150; seed++) {
        const result = runGame(config, seed, true);
        if (!result.ok) throw new Error(`seed ${seed}: ${result.error}`);
        checkInvariants(result.state!, seed, config);
        checked += 1;
      }
      expect(checked).toBe(150);
    });
  }
});

describe('export / replay round-trip (the determinism property)', () => {
  it('every exported random game replays to the identical final state', () => {
    let checked = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const result = runGame(DEFAULT_CONFIG, seed, true);
      if (!result.ok) throw new Error(`seed ${seed}: ${result.error}`);
      const log = exportGameLog(result.state!, ['ai', 'ai', 'ai', 'ai']);
      if (log.engineVersion !== ENGINE_VERSION) throw new Error('bad stamp');
      const replayed = replayGameLog(log);
      if (JSON.stringify(replayed.characters) !== JSON.stringify(result.state!.characters)) {
        throw new Error(`seed ${seed}: replayed characters differ`);
      }
      if (JSON.stringify(replayed.scores) !== JSON.stringify(result.state!.scores)) {
        throw new Error(`seed ${seed}: replayed scores differ`);
      }
      if (JSON.stringify(replayed.trace) !== JSON.stringify(result.state!.trace)) {
        throw new Error(`seed ${seed}: replayed trace differs`);
      }
      checked += 1;
    }
    expect(checked).toBe(50);
  });

  it('refuses logs stamped by a different engine version', () => {
    const result = runGame(DEFAULT_CONFIG, 1, true);
    const log = exportGameLog(result.state!, ['ai', 'ai', 'ai', 'ai']);
    log.engineVersion = '0.0.1-ancient';
    expect(() => replayGameLog(log)).toThrow(VersionMismatchError);
  });
});
