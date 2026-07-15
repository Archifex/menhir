/**
 * The canonical 16-character roster (designer, 2026-07-10).
 *
 * Characters are DATA over a small set of effect primitives — the engine
 * implements the primitives once; adding a character is adding a row here.
 * Shapeshifter (Transform: use a friendly character's ability) is deferred
 * post-playtesting and intentionally absent.
 *
 * `direction: 'programmed'` means the special is locked as special-forward /
 * special-left / special-right at programming time. `lateBound` names the
 * residual parameter chosen live during resolution (and re-chosen on every
 * rewind-and-replay — the player keeps steering their past selves).
 */

export type EffectPrimitive =
  | 'line-attack' // damage along a line
  | 'forced-move' // displace another character
  | 'spawn-entity' // create wall / fire / entangle on the board
  | 'protect-redirect' // reactive: Cleric / Paladin / Monk
  | 'self-move' // mover specials: Mage, Golem
  | 'stun'; // Ogre

export type LateBoundParam =
  | 'none' // fully deterministic once direction is known
  | 'destination' // Mage: any adjacent square
  | 'target-in-line' // Sharpshooter: which character in the line
  | 'target-adjacent' // Troll: which orthogonally-adjacent character to slam
  | 'target-friendly' // General: which friendly character to rally
  | 'space-in-row' // Druid: which square in the row
  | 'target-in-row'; // Nymph: which character in the row

export interface CharacterDef {
  id: string;
  name: string;
  abilityName: string;
  /** Canonical effect text — the single source of truth for rules questions. */
  effect: string;
  primitive: EffectPrimitive;
  /** 'programmed' = special-forward/left/right slots; 'none' = plain special. */
  direction: 'programmed' | 'none';
  lateBound: LateBoundParam;
  /**
   * Initiative speed for the initiative-ladder resolution-order toggle
   * (1 = fastest, 16 = slowest, unique). Designer-assigned 2026-07-11.
   * Ignored under the default seat-round-robin order.
   */
  initiative: number;
}

export const CHARACTERS: readonly CharacterDef[] = [
  {
    id: 'general',
    name: 'General',
    abilityName: 'Rally',
    effect: 'Move a chosen friendly character in the chosen direction.',
    primitive: 'forced-move',
    direction: 'programmed',
    lateBound: 'target-friendly',
    initiative: 1,
  },
  {
    id: 'knight',
    name: 'Knight',
    abilityName: 'Slash',
    effect:
      'Melee attack: damage whatever occupies the adjacent square in the selected direction.',
    primitive: 'line-attack',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 7,
  },
  {
    id: 'sorcerer',
    name: 'Sorcerer',
    abilityName: 'Blast',
    effect: 'Shoot all characters in a 3-space line in the selected direction.',
    primitive: 'line-attack',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 5,
  },
  {
    id: 'sharpshooter',
    name: 'Sharpshooter',
    abilityName: 'Snipe',
    effect: 'Shoot one chosen character in the line selected.',
    primitive: 'line-attack',
    direction: 'programmed',
    lateBound: 'target-in-line',
    initiative: 3,
  },
  {
    id: 'troll',
    name: 'Troll',
    abilityName: 'Slam',
    effect:
      'Move an orthogonally-adjacent character three spaces in the selected direction (diagonal targets are not selectable). No damage; stops at the board edge.',
    primitive: 'forced-move',
    direction: 'programmed',
    lateBound: 'target-adjacent',
    initiative: 14,
  },
  {
    id: 'goblin',
    name: 'Goblin',
    abilityName: 'Immolate',
    effect:
      'Create a fire object with a two-action duration in the chosen adjacent space; characters encountering the fire are damaged.',
    primitive: 'spawn-entity',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 10,
  },
  {
    id: 'peasant',
    name: 'Peasant',
    abilityName: 'Build',
    effect:
      'Construct a wall on a side of the chosen space in the selected direction.',
    primitive: 'spawn-entity',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 11,
  },
  {
    id: 'elf',
    name: 'Elf',
    abilityName: 'Flurry of Arrows',
    effect: 'Shoot the first character in the selected direction.',
    primitive: 'line-attack',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 8,
  },
  {
    id: 'ogre',
    name: 'Ogre',
    abilityName: 'Bash',
    effect:
      'Stun all adjacent characters, in front and side to side (forward + left + right; not behind).',
    primitive: 'stun',
    direction: 'none',
    lateBound: 'none',
    initiative: 15,
  },
  {
    id: 'cleric',
    name: 'Cleric',
    abilityName: 'Protection',
    effect:
      'All friendly characters in adjacent squares are protected from enemy abilities this action step.',
    primitive: 'protect-redirect',
    direction: 'none',
    lateBound: 'none',
    initiative: 12,
  },
  {
    id: 'paladin',
    name: 'Paladin',
    abilityName: 'Martyr',
    effect:
      'This action step, when a friendly character would suffer an attack, this character suffers it instead.',
    primitive: 'protect-redirect',
    direction: 'none',
    lateBound: 'none',
    initiative: 9,
  },
  {
    id: 'monk',
    name: 'Monk',
    abilityName: 'Deflect',
    effect:
      'If the Monk is hit by an attack this action step, redirect the attack in the selected direction; it misses the Monk and hits the first character encountered.',
    primitive: 'protect-redirect',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 2,
  },
  {
    id: 'mage',
    name: 'Mage',
    abilityName: 'Teleport',
    effect: 'Move to any adjacent space.',
    primitive: 'self-move',
    direction: 'none',
    lateBound: 'destination',
    initiative: 4,
  },
  {
    id: 'golem',
    name: 'Golem',
    abilityName: 'Tireless',
    effect:
      'A move that ignores obstacles, including terrain, walls, and fire — ' +
      'and pushes any character in the way one space further along the same ' +
      'line. Fizzles if that would push them into a second character.',
    primitive: 'self-move',
    direction: 'programmed',
    lateBound: 'none',
    initiative: 16,
  },
  {
    id: 'druid',
    name: 'Druid',
    abilityName: 'Entangle',
    effect: 'Create a 2-turn obstacle on a space in the chosen row.',
    primitive: 'spawn-entity',
    direction: 'programmed',
    lateBound: 'space-in-row',
    initiative: 13,
  },
  {
    id: 'nymph',
    name: 'Nymph',
    abilityName: 'Attraction',
    effect: 'Pull one character in the chosen row one space towards you.',
    primitive: 'forced-move',
    direction: 'programmed',
    lateBound: 'target-in-row',
    initiative: 6,
  },
];
