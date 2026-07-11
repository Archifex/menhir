# TODOS

Deferred work, decided at eng review 2026-07-10. Context for each lives in
[docs/design-doc.md](docs/design-doc.md) § "Deferred work".

- [ ] **Mid-game autosave/resume** — persist the in-progress event log to localStorage per event; resume on load with an engine-version guard. Deferred by designer choice; v1 loses in-progress games on refresh. (CC: ~20 min once wanted.)
- [ ] **Log-collection webhook** — auto-POST finished game logs to a free endpoint so remote playtesters' logs arrive without manual steps. Requires privacy disclosure to playtesters. V1 ships a clipboard-copy button instead.
- [ ] **Browser-level E2E (Playwright)** — post-validation; v1's headless full-game integration test covers the rules surface.
- [ ] **Random starting terrain** — the tested-and-fun table variant, explicitly post-v1.
- [ ] **Shapeshifter reintroduction** — re-add once the primitives layer is stable; it's a runtime ability-selector with nested late-bound parameters (hardest case for the ability system).
- [ ] **Initiative speed values** — designer to assign unique speeds 1-16 for the initiative-ladder toggle (currently all 0 = unassigned in `src/engine/characters.ts`).
- [ ] **OQ9: Ogre Bash footprint** — confirm "in front and side to side" = forward + left + right (3 squares, not behind). Provisional default is the 3-square reading.
- [ ] **Riot pitch fact-check** — verify "no shipped digital board game has locked-program time-stacking" before using it in any pitch.
