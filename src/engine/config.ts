/**
 * Rule toggles — the knobs of the playtest laboratory.
 *
 * Every rule the designer still considers an open question lives here as
 * config, never as hardcoded behavior. Defaults follow the design doc
 * (~/.gstack/projects/Claude/travi-unknown-design-20260710-173755.md).
 */

export const ENGINE_VERSION = '0.1.0';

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
  boardSize: number;
  rounds: number;
  actionsPerRound: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  // One-hit-kill is the originally tested rule; return-to-start is the
  // designer-favored variant that made multiple portals fun.
  damageModel: 'one-hit-kill',
  // Designer decision (OQ4): limited is the default — max 4 specials of 8.
  abilityCap: 'limited',
  abilityCapMax: 4,
  portalLayout: 'single-center',
  // Timer arms only when a HUMAN locks in; AI lock-ins never start it.
  timerMode: 'human-triggered',
  timerSeconds: 60,
  // Seat round-robin is the physically tested rule; the initiative ladder
  // (unique speed 1-16 per character) is the first lab experiment (T6.b).
  resolutionOrder: 'seat-round-robin',
  boardSize: 7,
  rounds: 4,
  actionsPerRound: 8,
};
