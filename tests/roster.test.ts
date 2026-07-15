import { describe, expect, it } from 'vitest';
import { CHARACTERS, DEFAULT_CONFIG } from '../src/engine';

describe('canonical roster', () => {
  it('contains exactly 16 characters (Shapeshifter deferred)', () => {
    expect(CHARACTERS).toHaveLength(16);
    expect(CHARACTERS.find((c) => c.id === 'shapeshifter')).toBeUndefined();
  });

  it('has unique ids and names', () => {
    const ids = CHARACTERS.map((c) => c.id);
    const names = CHARACTERS.map((c) => c.name);
    expect(new Set(ids).size).toBe(16);
    expect(new Set(names).size).toBe(16);
  });

  it('deals the whole roster in a 4-player game (4 x 4 = 16)', () => {
    expect(4 * 4).toBe(CHARACTERS.length);
  });

  it('only the documented residual parameters are late-bound', () => {
    const lateBound = CHARACTERS.filter((c) => c.lateBound !== 'none').map(
      (c) => c.id,
    );
    // general and troll added 2026-07-12: General's target is now player-
    // chosen (was auto-nearest), and Troll's Slam target was always
    // late-bound at runtime — its metadata just used to lie about it.
    expect(lateBound.sort()).toEqual([
      'druid', 'general', 'mage', 'nymph', 'sharpshooter', 'troll',
    ]);
  });

  it('has a complete, unique initiative ladder 1-16 (designer-assigned 2026-07-11)', () => {
    const initiatives = CHARACTERS.map((c) => c.initiative).sort((a, b) => a - b);
    expect(initiatives).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  it('matches the designer\'s fastest-to-slowest initiative order', () => {
    const byInitiative = [...CHARACTERS]
      .sort((a, b) => a.initiative - b.initiative)
      .map((c) => c.name);
    expect(byInitiative).toEqual([
      'General', 'Monk', 'Sharpshooter', 'Mage', 'Sorcerer', 'Nymph',
      'Knight', 'Elf', 'Paladin', 'Goblin', 'Peasant', 'Cleric',
      'Druid', 'Troll', 'Ogre', 'Golem',
    ]);
  });
});

describe('default config', () => {
  it('matches the design doc defaults (revised 2026-07-14 after the V1.2 playtest round)', () => {
    expect(DEFAULT_CONFIG.abilityCap).toBe('limited');
    expect(DEFAULT_CONFIG.abilityCapMax).toBe(4);
    expect(DEFAULT_CONFIG.damageModel).toBe('return-to-start');
    expect(DEFAULT_CONFIG.resolutionOrder).toBe('initiative-ladder');
    expect(DEFAULT_CONFIG.portalLayout).toBe('three-semi-random');
    expect(DEFAULT_CONFIG.portalPool).toBe('tight');
    expect(DEFAULT_CONFIG.draftMode).toBe('random-deal');
    expect(DEFAULT_CONFIG.rounds).toBe(4);
    expect(DEFAULT_CONFIG.actionsPerRound).toBe(8);
    expect(DEFAULT_CONFIG.boardSize).toBe(9);
  });
});
