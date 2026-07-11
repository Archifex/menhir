# Menhir

A king-of-the-hill time-travel board game as a web app — and first, a **playtest
laboratory** for its own unfinished rules. Four players (human + AI) draft from a
16-character roster, secretly program 8-action sequences, and resolve them on a
7x7 board. Core loop: **full re-simulation rewind-and-replay** — every round the
board wipes, all characters return to their spawn spots and re-execute their locked
programs, and the newly deployed character interferes with history.

**The design doc is the single source of truth:** [docs/design-doc.md](docs/design-doc.md).
Read it before changing rules behavior. Canonical ability text lives in
`src/engine/characters.ts` and must match the doc.

## Architecture (locked at eng review — see doc § Engineering decisions)

- `src/engine/` — pure, deterministic, event-sourced reducer. **Never imports from
  ui/ or sim/** (ESLint-enforced). Decisions-as-events: the engine returns
  `PendingDecision` states and advances only when the decision arrives as the next
  event. Mutate-and-log: one live state, no per-event deep clones; replay =
  re-apply the log. Seeded RNG only — no `Math.random()` in the engine.
- `src/sim/` — headless CLI (`npm run sim`): thousands of AI-vs-AI games, seat
  shuffle per game, draw-rate/seat-effect/per-config reports.
- `src/ui/` — the browser game (Vite, no framework yet). All rule knowledge comes
  from the engine.
- Rule variants are config toggles in `src/engine/config.ts`, never hardcoded.
- Every game log embeds config + engine version + seed + seats (stamped logs).

## Commands

- `npm test` — Vitest (all engine behavior must be tested; determinism property
  test is the architecture guard)
- `npm run dev` — Vite dev server
- `npm run sim` — headless simulator
- `npm run lint` — ESLint incl. the engine-boundary rule

## Working agreements

- The user is a board game designer and first-time coder: explain tooling terms on
  first use; rules questions are HIS calls — surface them, don't decide them.
- Task list T1-T10 lives in the design doc § Implementation Tasks; TODOS.md holds
  deferred work. Keep both current.
