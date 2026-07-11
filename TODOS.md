# TODOS

Deferred work, decided at eng review 2026-07-10. Context for each lives in
[docs/design-doc.md](docs/design-doc.md) § "Deferred work".

- [ ] **Mid-game autosave/resume** — persist the in-progress event log to localStorage per event; resume on load with an engine-version guard. Deferred by designer choice; v1 loses in-progress games on refresh. (CC: ~20 min once wanted.)
- [ ] **Log-collection webhook** — auto-POST finished game logs to a free endpoint so remote playtesters' logs arrive without manual steps. Requires privacy disclosure to playtesters. V1 ships a clipboard-copy button instead.
- [ ] **Browser-level E2E (Playwright)** — post-validation; v1's headless full-game integration test covers the rules surface.
- [ ] **Random starting terrain** — the tested-and-fun table variant, explicitly post-v1.
- [ ] **Shapeshifter reintroduction** — re-add once the primitives layer is stable; it's a runtime ability-selector with nested late-bound parameters (hardest case for the ability system).
- [ ] **Riot pitch fact-check** — verify "no shipped digital board game has locked-program time-stacking" before using it in any pitch.

## Resolved

- [x] **Initiative speed values** (2026-07-11) — designer-assigned ladder, fastest to slowest: General(1), Monk(2), Sharpshooter(3), Mage(4), Sorcerer(5), Nymph(6), Knight(7), Elf(8), Paladin(9), Goblin(10), Peasant(11), Cleric(12), Druid(13), Troll(14), Ogre(15), Golem(16). Wired into `executionOrder()` in `src/engine/game.ts` behind the `resolutionOrder: 'initiative-ladder'` toggle (default remains seat-round-robin).
- [x] **OQ9: Ogre Bash footprint** (2026-07-11) — designer confirmed the provisional default: forward + left + right relative to the Ogre's home edge (3 squares, not behind).
