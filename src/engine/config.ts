/**
 * Rule toggles — the knobs of the playtest laboratory.
 *
 * Every rule the designer still considers an open question lives here as
 * config, never as hardcoded behavior. Defaults follow the design doc
 * (~/.gstack/projects/Claude/travi-unknown-design-20260710-173755.md),
 * updated after the 2026-07-12 playtest round (see design doc § "V1.1").
 */

// Bumped for the 2026-07-12 rules revision (Knight Slash, General target
// choice, Troll orthogonal-only, home-row protection, new defaults) — logs
// from 0.1.0 would replay with different game behavior under this engine,
// so the version guard (see export.ts) correctly refuses to mix them.
export const ENGINE_VERSION = '0.2.0';

export type DamageModel = 'one-hit-kill' | 'return-to-start';
export type AbilityCap = 'limited' | 'unlimited';
export type PortalLayout = 'single-center' | 'three-semi-random';
export type TimerMode = 'off' | 'human-triggered' | 'always';
export type ResolutionOrder = 'seat-round-robin' | 'initiative-ladder';

export interface GameConfig {
  damageModel: DamageModel;
  abilityCap: AbilityCap;
  /** Max special actions per 8-action program when abilityCap is 'limited'. */
  abilityCapMax: number;
  portalLayout: PortalLayout;
  timerMode: TimerMode;
  /** Seconds on the programming timer once armed. */
  timerSeconds: number;
  resolutionOrder: ResolutionOrder;
  /** 7 (classic) or 9 (protected-home-row layout, default as of 2026-07-12). */
  boardSize: number;
  rounds: number;
  actionsPerRound: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  // Designer decision, 2026-07-12: return-to-start is now the ONLY
  // UI-selectable behavior (dropdown removed from the setup screen). The
  // field and one-hit-kill code path are kept so the sim CLI can still A/B
  // them — see TODOS.md "Consider fully removing damageModel/resolutionOrder".
  damageModel: 'return-to-start',
  // Designer decision (OQ4): limited is the default — max 4 specials of 8.
  abilityCap: 'limited',
  abilityCapMax: 4,
  // Designer decision, 2026-07-12: 3-portal becomes the default; stays a
  // live UI toggle (unlike damageModel/resolutionOrder below).
  portalLayout: 'three-semi-random',
  // Timer arms only when a HUMAN locks in; AI lock-ins never start it.
  timerMode: 'human-triggered',
  timerSeconds: 60,
  // Designer decision, 2026-07-12: initiative ladder is now the ONLY
  // UI-selectable behavior (dropdown removed) — same rationale as damageModel.
  resolutionOrder: 'initiative-ladder',
  // Designer decision, 2026-07-12: 9x9 with home-row protection is the new
  // default; 7x7 (classic) stays available as a UI toggle.
  boardSize: 9,
  rounds: 4,
  actionsPerRound: 8,
};
