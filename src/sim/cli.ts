/**
 * The balance lab CLI.
 *
 *   npm run sim -- --games 10000
 *   npm run sim -- --games 5000 --damage return-to-start --portals 3
 *   npm run sim -- --games 5000 --cap unlimited
 *   npm run sim -- --games 5000 --order initiative
 *
 * Reports crashes/softlocks (must be zero), draw rate, wins by seat (the
 * seat-order confound, measured), and per-character win rates (random-tier:
 * gross outliers only — see design doc).
 */

import { CHARACTERS, DEFAULT_CONFIG, ENGINE_VERSION } from '../engine';
import type { GameConfig } from '../engine';
import { runGame } from './run';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const games = Number(arg('games', '1000'));
const baseSeed = Number(arg('seed', '1'));
const config: GameConfig = {
  ...DEFAULT_CONFIG,
  damageModel: arg('damage', DEFAULT_CONFIG.damageModel) as GameConfig['damageModel'],
  abilityCap: arg('cap', DEFAULT_CONFIG.abilityCap) as GameConfig['abilityCap'],
  portalLayout:
    arg('portals', DEFAULT_CONFIG.portalLayout === 'single-center' ? '1' : '3') === '3'
      ? 'three-semi-random'
      : 'single-center',
  resolutionOrder:
    arg('order', 'seat') === 'initiative' ? 'initiative-ladder' : 'seat-round-robin',
};

console.log(`menhir sim — engine v${ENGINE_VERSION}`);
console.log(
  `config: damage=${config.damageModel} cap=${config.abilityCap} portals=${config.portalLayout} order=${config.resolutionOrder}`,
);
console.log(`running ${games} games from seed ${baseSeed}...`);

const start = Date.now();
const failures: { seed: number; error: string }[] = [];
let draws = 0;
let decided = 0;
const winsBySeat = [0, 0, 0, 0];
const charGames = new Map<string, number>(); // games where character was dealt & seat finished
const charWins = new Map<string, number>();
for (const c of CHARACTERS) {
  charGames.set(c.id, 0);
  charWins.set(c.id, 0);
}

for (let i = 0; i < games; i++) {
  const result = runGame(config, baseSeed + i);
  if (!result.ok) {
    failures.push({ seed: result.seed, error: result.error! });
    continue;
  }
  if (result.draw || result.winner === null) {
    draws += 1;
    continue;
  }
  decided += 1;
  winsBySeat[result.winner] = (winsBySeat[result.winner] ?? 0) + 1;
  for (const id of result.winningCharacters) {
    charWins.set(id, (charWins.get(id) ?? 0) + 1);
  }
}
// Character exposure: every character is dealt every game (16 = 4x4).
for (const c of CHARACTERS) charGames.set(c.id, games - failures.length);

const secs = ((Date.now() - start) / 1000).toFixed(1);
const finished = games - failures.length;

console.log(`\n=== ${finished}/${games} games finished in ${secs}s ===`);
console.log(`crashes/softlocks: ${failures.length} ${failures.length === 0 ? '✓' : '✗✗✗'}`);
if (failures.length > 0) {
  for (const f of failures.slice(0, 10)) console.log(`  seed ${f.seed}: ${f.error}`);
  if (failures.length > 10) console.log(`  ...and ${failures.length - 10} more`);
}
console.log(`draws: ${draws} (${((draws / finished) * 100).toFixed(1)}%)  decided: ${decided}`);
console.log(`wins by seat (seat-order confound check): ${winsBySeat.join(' / ')}`);

console.log('\ncharacter win rates (deployed by the winning seat; random-tier = outliers only):');
const rows = CHARACTERS.map((c) => ({
  name: c.name,
  wins: charWins.get(c.id) ?? 0,
})).sort((a, b) => b.wins - a.wins);
for (const r of rows) {
  const pct = decided === 0 ? '0.0' : ((r.wins / decided) * 100).toFixed(1);
  console.log(`  ${r.name.padEnd(14)} ${String(r.wins).padStart(6)} wins in winning hands (${pct}% of decided games)`);
}
