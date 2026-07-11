# Menhir

A king-of-the-hill, time-travel board game — built engine-first as a playtest laboratory for a designer's own unfinished rules. Four players (human + AI) draft from a 16-character roster, secretly program 8-action sequences, and resolve them on a 7x7 board. Every round, all deployed characters **rewind to their spawn spots and replay their full programs** — the newly deployed character can change how history plays out.

Full design and rules rationale: [docs/design-doc.md](docs/design-doc.md).

## Run it

```
npm install
npm run dev       # play in the browser
npm test          # engine + UI test suite
npm run sim -- --games 10000   # headless balance simulator
```

## Architecture

- `src/engine/` — pure, deterministic, event-sourced rules engine. No UI or sim imports (enforced by lint).
- `src/sim/` — headless AI-vs-AI simulator and CLI for balance data.
- `src/ui/` — the browser game.

See [CLAUDE.md](CLAUDE.md) for the fuller architecture rundown.

## Deploying

Push to `main` on GitHub with Pages enabled (Settings → Pages → Source: GitHub Actions) and `.github/workflows/deploy.yml` builds and publishes automatically.
