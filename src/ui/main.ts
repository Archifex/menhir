import './styles.css';
import {
  CHARACTERS,
  DEFAULT_CONFIG,
  menhirSpots,
} from '../engine';
import type {
  GameConfig,
  PlayerKind,
  Pos,
  ProgramAction,
  RelativeDirection,
  Seat,
  TraceEvent,
} from '../engine';
import { GameController } from './controller';
import type { AiTier, UiTask } from './controller';
import { VisualBoard, charAbility, charGlyph, charName } from './visualBoard';

const app = document.querySelector<HTMLDivElement>('#app')!;

const SEAT_NAMES = ['Red (bottom)', 'Blue (left)', 'Green (top)', 'Gold (right)'];
const DIR_GLYPH: Record<string, string> = { forward: '↑', left: '←', right: '→' };

let ctl: GameController | null = null;
let vb: VisualBoard | null = null;
let speed = 1; // 1 = normal, 3 = fast-forward multiplier
let paused = false;
let timerDeadline: number | null = null;
/** The seat last shown behind a privacy gate. Reset whenever a shared screen
 *  (playback, decision, scoring) plays — so re-entering the SAME seat's turn
 *  right after (e.g. deploy -> program back to back) doesn't ask them to
 *  "pass to themselves" twice, while a genuine handoff to someone else, or a
 *  return to this seat after a shared screen, always re-gates. */
let lastGatedSeat: Seat | null = null;

// ----------------------------------------------------------- utilities ----

function el(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

function toast(msg: string, ms = 2600): void {
  document.querySelector('.toast')?.remove();
  const t = el(`<div class="toast">${msg}</div>`);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// ---------------------------------------------------------- round badge ----
//
// Persistent step counter (designer, 2026-07-14: "It needs to be a step
// counter not a round counter... I need to know that it is step 6 or 7").
// Shared across playbackScreen AND decisionScreen (which previously had no
// badge at all — late-bound choices like Mage/General gave no sense of
// which step you were resolving) so it survives the hand-off between them.
// Every other screen already shows its own round heading and hides this.

let roundBadgeEl: HTMLElement | null = null;

function showRoundBadge(round: number, step: number, actionsPerRound: number): void {
  if (!roundBadgeEl) {
    roundBadgeEl = el('<div class="round-badge"></div>');
    document.body.appendChild(roundBadgeEl);
  }
  roundBadgeEl.textContent = `Round ${round} · Step ${step} of ${actionsPerRound}`;
}

function hideRoundBadge(): void {
  roundBadgeEl?.remove();
  roundBadgeEl = null;
}

function actionGlyph(a: ProgramAction): string {
  if (a.kind === 'pass') return '⏳';
  if (a.kind === 'move') return DIR_GLYPH[a.dir]!;
  return a.dir ? `✦${DIR_GLYPH[a.dir]}` : '✦';
}

// --------------------------------------------------------------- board ----

interface BoardOpts {
  options?: Pos[];
  onOption?: (p: Pos) => void;
  /** The tile currently tapped but not yet confirmed — a distinct highlight
   *  from the general "legal option" one, so you can see what you're about
   *  to commit to before you do (tap-to-preview, works on phone). */
  selected?: Pos;
  actingCharId?: string;
  hitCharId?: string;
  spotSeat?: Seat; // show this seat's free spawn spots
  /** Draw tokens at TRUE spawn/rewind positions for every character deployed
   *  by this round (instead of vb's animated last-known positions) — used
   *  by deploy/programming screens so you can see where everyone will
   *  actually start this round's replay, not where they ended up last time. */
  spawnPreviewRound?: number;
}

function renderBoard(opts: BoardOpts = {}): HTMLElement {
  const state = ctl!.state;
  const size = state.config.boardSize;
  const board = el('<div class="board"></div>');
  board.style.setProperty('--board-size', String(size));
  const wallsAt = (x: number, y: number): string => {
    let cls = '';
    for (const w of vb!.walls) {
      const sides: [Pos, Pos, string][] = [
        [w.pos, w.side, sideClass(w.side)],
        [{ x: w.pos.x + w.side.x, y: w.pos.y + w.side.y }, { x: -w.side.x, y: -w.side.y }, sideClass({ x: -w.side.x, y: -w.side.y })],
      ];
      for (const [cell, , c] of sides) {
        if (cell.x === x && cell.y === y) cls += ` ${c}`;
      }
    }
    return cls;
  };
  const sideClass = (v: Pos): string =>
    v.y === -1 ? 'wall-n' : v.y === 1 ? 'wall-s' : v.x === 1 ? 'wall-e' : 'wall-w';

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = { x, y };
      let cls = 'tile';
      if (state.portals.some((q) => q.x === x && q.y === y)) cls += ' portal';
      if (opts.spotSeat !== undefined) {
        const spots = menhirSpots(opts.spotSeat, size);
        const usedIdx = state.characters
          .filter((c) => c.seat === opts.spotSeat)
          .map((c) => c.spawnSpotIndex);
        if (spots.some((s, i) => s.x === x && s.y === y && !usedIdx.includes(i))) cls += ' spot';
      }
      for (const e of vb!.entities) {
        if (e.pos.x === x && e.pos.y === y) cls += ` ${e.type}`;
      }
      cls += wallsAt(x, y);
      const isOption = opts.options?.some((o) => o.x === x && o.y === y);
      if (isOption) cls += ' option';
      if (opts.selected && opts.selected.x === x && opts.selected.y === y) cls += ' selected';
      const tile = el(`<div class="${cls}" data-x="${x}" data-y="${y}"></div>`);
      if (isOption && opts.onOption) {
        tile.addEventListener('click', () => opts.onOption!(p));
      }
      board.appendChild(tile);
    }
  }
  if (opts.spawnPreviewRound !== undefined) {
    // Deploy/programming screens: show TRUE spawn/rewind positions for
    // everyone already deployed this round — not last round's animated
    // end-of-round positions, which is all `vb` knows before resolution runs.
    for (const inst of state.characters) {
      if (inst.deployedRound > opts.spawnPreviewRound) continue;
      const spot = menhirSpots(inst.seat, size)[inst.spawnSpotIndex];
      if (!spot) continue;
      const tile = board.querySelector(`[data-x="${spot.x}"][data-y="${spot.y}"]`);
      if (!tile) continue;
      const cls = `token seat${inst.seat}`;
      const tok = el(`<div class="${cls}" title="${charName(inst.charId)} — ${charAbility(inst.charId)}">${charGlyph(inst.charId)}</div>`);
      tok.addEventListener('click', () =>
        toast(`<strong>${charName(inst.charId)}</strong> (${SEAT_NAMES[inst.seat]}) — ${charAbility(inst.charId)}`, 4000),
      );
      tile.appendChild(tok);
    }
    return board;
  }
  for (const c of vb!.chars.values()) {
    if (!c.alive || !c.revealed) continue;
    const tile = board.querySelector(`[data-x="${c.pos.x}"][data-y="${c.pos.y}"]`);
    if (!tile) continue;
    let cls = `token seat${c.seat}`;
    if (opts.actingCharId === c.id) cls += ' acting';
    if (opts.hitCharId === c.id) cls += ' hit';
    const tok = el(`<div class="${cls}" title="${charName(c.charId)} — ${charAbility(c.charId)}">${charGlyph(c.charId)}</div>`);
    tok.addEventListener('click', () =>
      toast(`<strong>${charName(c.charId)}</strong> (${SEAT_NAMES[c.seat]}) — ${charAbility(c.charId)}`, 4000),
    );
    tile.appendChild(tok);
  }
  return board;
}

// ------------------------------------------------------------ timeline ----

function renderTimeline(seat: Seat, currentRound: number): HTMLElement {
  const wrap = el('<div class="timeline"><h2>Your timeline</h2></div>');
  const state = ctl!.state;
  for (let r = 1; r <= state.config.rounds; r++) {
    const c = state.characters.find((x) => x.seat === seat && x.deployedRound === r);
    const cls = r === currentRound ? 'tl-round current' : 'tl-round';
    if (!c || c.program.length === 0) {
      wrap.appendChild(el(`<div class="${cls}"><h4>R${r} — ${c ? charName(c.charId) : '?'}</h4></div>`));
      continue;
    }
    const acts = c.program
      .map((a, i) => `<div class="tl-a" data-ci="${c.id}:${i}">${actionGlyph(a)}</div>`)
      .join('');
    wrap.appendChild(
      el(`<div class="${cls}"><h4>R${r} — ${charName(c.charId)} 🔒</h4><div class="tl-actions">${acts}</div></div>`),
    );
  }
  wrap.appendChild(el('<div class="note">Only YOUR history. Opponents’ programs stay hidden.</div>'));
  return wrap;
}

// --------------------------------------------------------------- setup ----

function setupScreen(): void {
  hideRoundBadge();
  app.innerHTML = '';
  app.appendChild(el('<h1>MENHIR</h1>'));
  const panel = el('<div class="panel" style="max-width:520px"></div>');
  panel.appendChild(el('<h2>New game</h2>'));
  const grid = el('<div class="setup-grid"></div>');

  const seatSelects: HTMLSelectElement[] = [];
  for (let s = 0; s < 4; s++) {
    grid.appendChild(el(`<label>${SEAT_NAMES[s]}</label>`));
    const sel = el(
      `<select>${s === 0 ? '<option value="human" selected>Human</option><option value="ai">AI (random)</option>' : '<option value="ai" selected>AI (random)</option><option value="human">Human</option>'}</select>`,
    ) as HTMLSelectElement;
    seatSelects.push(sel);
    grid.appendChild(sel);
  }

  const mk = (label: string, options: [string, string][]): HTMLSelectElement => {
    grid.appendChild(el(`<label>${label}</label>`));
    const sel = el(
      `<select>${options.map(([v, t], i) => `<option value="${v}"${i === 0 ? ' selected' : ''}>${t}</option>`).join('')}</select>`,
    ) as HTMLSelectElement;
    grid.appendChild(sel);
    return sel;
  };
  const cap = mk('Ability cap', [['limited', 'Limited (max 4 of 8)'], ['unlimited', 'Unlimited']]);
  const portals = mk('Portals', [['three-semi-random', '3 (semi-random)'], ['single-center', '1 (center)']]);
  const timer = mk('Timer', [['human-triggered', 'Arms on human lock-in'], ['off', 'Off'], ['always', 'Always']]);
  const board = mk('Board', [
    ['9', '9x9 — protected home rows'],
    ['7', '7x7 — classic'],
  ]);
  const draft = mk('Character draft', [
    ['random-deal', 'Random deal'],
    ['snake-draft', 'Snake draft (1,2,3,4,4,3,2,1 ×2)'],
  ]);
  const aiTier = mk('AI difficulty', [
    ['beginner', 'Beginner — random legal moves'],
    ['seeker', 'Seeker — heads for the nearest portal'],
  ]);
  // Damage model and resolution order are no longer player-facing choices
  // (designer decision, 2026-07-12): return-to-start and the initiative
  // ladder are now the only behavior. DEFAULT_CONFIG still carries both
  // fields — see TODOS.md "Consider fully removing damageModel/
  // resolutionOrder" — so the sim CLI can still A/B them later.

  panel.appendChild(grid);
  const start = el('<button class="primary">Start game ▸</button>');
  start.addEventListener('click', () => {
    const config: GameConfig = {
      ...DEFAULT_CONFIG,
      abilityCap: cap.value as GameConfig['abilityCap'],
      portalLayout: portals.value as GameConfig['portalLayout'],
      timerMode: timer.value as GameConfig['timerMode'],
      boardSize: Number(board.value),
      draftMode: draft.value as GameConfig['draftMode'],
    };
    const kinds = seatSelects.map((s) => s.value as PlayerKind) as [PlayerKind, PlayerKind, PlayerKind, PlayerKind];
    if (!kinds.includes('human')) {
      toast('At least one seat must be human — this is your playtest, after all.');
      return;
    }
    ctl = new GameController(config, Math.floor(Math.random() * 2 ** 31), kinds, aiTier.value as AiTier);
    vb = new VisualBoard(ctl.state);
    lastGatedSeat = null;
    if (import.meta.env.DEV) (window as unknown as { __menhir: unknown }).__menhir = { ctl, vb };
    tick();
  });
  panel.appendChild(start);
  panel.appendChild(
    el('<p class="note">Menhir: program 8 actions per round; every round ALL your characters rewind and replay their locked programs — the new character changes history. Most portals held at the end of round 4 wins.</p>'),
  );
  app.appendChild(panel);
}

// ----------------------------------------------------------- main flow ----

function humanCount(): number {
  return ctl!.kinds.filter((k) => k === 'human').length;
}

async function tick(): Promise<void> {
  // Animate any un-shown resolution first, then route the next human task.
  if (vb!.hasPendingEvents()) {
    await playbackScreen();
  }
  const task: UiTask = ctl!.nextTask();
  if (vb!.hasPendingEvents()) {
    // AI decisions may have extended the trace while we asked.
    return tick();
  }
  switch (task.type) {
    case 'draft':
      draftScreen(task.seat);
      return;
    case 'deploy':
      await privacyGate(task.seat);
      deployScreen(task.seat, task.round);
      return;
    case 'program':
      await privacyGate(task.seat);
      programScreen(task.seat, task.round);
      return;
    case 'decision':
      decisionScreen();
      return;
    case 'finished':
      scoringScreen();
      return;
  }
}

function privacyGate(seat: Seat): Promise<void> {
  if (humanCount() < 2) return Promise.resolve();
  if (lastGatedSeat === seat) return Promise.resolve(); // same person, back to back — no redundant hand-off
  lastGatedSeat = seat;
  return new Promise((resolve) => {
    const overlay = el(
      `<div class="privacy"><h1>Pass to ${SEAT_NAMES[seat]}</h1><p class="note">Programs are secret — no peeking.</p><button class="primary">I'm ${SEAT_NAMES[seat]} — show my screen</button></div>`,
    );
    overlay.querySelector('button')!.addEventListener('click', () => {
      overlay.remove();
      resolve();
    });
    document.body.appendChild(overlay);
  });
}

// --------------------------------------------------------------- draft ----
//
// Snake draft (designer, 2026-07-14): an alternate deal mode. Picks are
// public — everyone sees every pick as it happens — so no privacy gate,
// unlike deploy/programming which stay secret between seats.

function draftScreen(seat: Seat): void {
  hideRoundBadge();
  const state = ctl!.state;
  const phase = state.phase;
  if (phase.name !== 'draft') return;
  const pickIndex = phase.pickIndex;

  app.innerHTML = '';
  app.appendChild(el(`<h1>MENHIR — draft (pick ${pickIndex + 1} of 16)</h1>`));
  const panel = el('<div class="panel" style="max-width:720px"></div>');
  panel.appendChild(el(`<h2>${SEAT_NAMES[seat]}'s pick</h2>`));

  const rosterWrap = el('<div class="roster-strip"></div>');
  for (const s of [0, 1, 2, 3] as Seat[]) {
    const names = state.players[s]!.hand.map((id) => charName(id)).join(', ') || '—';
    rosterWrap.appendChild(el(`<span class="roster-chip">${SEAT_NAMES[s]}: ${names}</span>`));
  }
  panel.appendChild(rosterWrap);

  const cards = el('<div class="hand-cards"></div>');
  for (const id of state.draftPool) {
    const card = el(
      `<div class="card"><div class="glyph">${charGlyph(id)}</div><div class="nm">${charName(id)}</div><div class="ab">${charAbility(id)}</div></div>`,
    );
    card.addEventListener('click', () => {
      ctl!.draft(seat, id);
      tick();
    });
    cards.appendChild(card);
  }
  panel.appendChild(cards);
  app.appendChild(panel);
}

// -------------------------------------------------------------- deploy ----

function deployScreen(seat: Seat, round: number): void {
  hideRoundBadge();
  const state = ctl!.state;
  const player = state.players[seat]!;
  let selChar: string | null = null;
  let selSpot: number | null = null;

  const render = (): void => {
    app.innerHTML = '';
    app.appendChild(el(`<h1>MENHIR — Round ${round} of ${state.config.rounds}</h1>`));
    const layout = el('<div class="layout"></div>');
    const left = el('<div></div>');

    const spots = menhirSpots(seat, state.config.boardSize);
    const usedIdx = state.characters.filter((c) => c.seat === seat).map((c) => c.spawnSpotIndex);
    const freeSpots = spots.map((p, i) => ({ p, i })).filter(({ i }) => !usedIdx.includes(i));

    left.appendChild(
      renderBoard({
        spotSeat: seat,
        options: selChar ? freeSpots.map(({ p }) => p) : [],
        selected: selSpot !== null ? spots[selSpot] : undefined,
        // Round - 1: show who's ALREADY deployed (this round's own deploy
        // hasn't happened yet on this screen), so opponents from earlier
        // rounds are visible while you pick your spot.
        spawnPreviewRound: round - 1,
        onOption: (p) => {
          selSpot = freeSpots.find(({ p: q }) => q.x === p.x && q.y === p.y)!.i;
          render();
        },
      }),
    );
    if (selSpot !== null) {
      const sp = spots[selSpot]!;
      left.appendChild(el(`<p class="note">Deploying on (${sp.x}, ${sp.y}) — dashed squares are your free menhir spots.</p>`));
    }
    layout.appendChild(left);

    const panel = el(`<div class="panel" style="flex:1;min-width:300px"><h2>${SEAT_NAMES[seat]}: choose your round-${round} character</h2></div>`);
    const cards = el('<div class="hand-cards"></div>');
    for (const id of player.hand) {
      const used = player.used.includes(id);
      const cls = `card${used ? ' used' : ''}${selChar === id ? ' selected' : ''}`;
      const card = el(
        `<div class="${cls}"><div class="glyph">${charGlyph(id)}</div><div class="nm">${charName(id)}</div><div class="ab">${charAbility(id)}</div></div>`,
      );
      if (!used) {
        card.addEventListener('click', () => {
          selChar = id;
          render();
        });
      }
      cards.appendChild(card);
    }
    panel.appendChild(cards);
    panel.appendChild(el('<p class="note">Then tap one of your dashed spawn spots on the board. Spots are exclusive — one per character, forever.</p>'));
    const btn = el('<button class="primary">Deploy ▸</button>') as HTMLButtonElement;
    btn.disabled = selChar === null || selSpot === null;
    btn.addEventListener('click', () => {
      ctl!.deploy(seat, round, selChar!, selSpot!);
      tick();
    });
    panel.appendChild(btn);
    layout.appendChild(panel);
    app.appendChild(layout);
  };
  render();
}

// ------------------------------------------------------------- program ----

function programScreen(seat: Seat, round: number): void {
  hideRoundBadge();
  const state = ctl!.state;
  const config = state.config;
  const instance = state.characters.find((c) => c.seat === seat && c.deployedRound === round)!;
  const def = CHARACTERS.find((c) => c.id === instance.charId)!;
  const actions: ProgramAction[] = [];
  let timerHandle: number | undefined;

  // Timer arming: 'always' arms now; 'human-triggered' arms once any OTHER
  // human has locked (AI lock-ins never arm it).
  const armIfNeeded = (): void => {
    if (config.timerMode === 'off' || timerDeadline !== null) return;
    const anyHumanLocked = state.players.some(
      (p) => ctl!.isHuman(p.seat) && p.lockedRound >= round && p.seat !== seat,
    );
    if (config.timerMode === 'always' || anyHumanLocked) {
      timerDeadline = Date.now() + config.timerSeconds * 1000;
    }
  };
  armIfNeeded();

  const lockNow = (): void => {
    if (timerHandle) window.clearInterval(timerHandle);
    while (actions.length < config.actionsPerRound) actions.push({ kind: 'pass' });
    timerDeadline = null;
    ctl!.lock(seat, round, actions);
    tick();
  };

  const render = (): void => {
    app.innerHTML = '';
    app.appendChild(el(`<h1>MENHIR — Round ${round}: program your ${charName(instance.charId)}</h1>`));
    const layout = el('<div class="layout"></div>');
    layout.appendChild(el('<div></div>')).appendChild(
      renderBoard({ spawnPreviewRound: round }), // your char + earlier-round opponents' spawns
    );

    const panel = el('<div class="panel" style="flex:1;min-width:340px"></div>');
    panel.appendChild(
      el(`<div class="ability-caption">ⓘ <strong>${def.abilityName}</strong> — ${def.effect}</div>`),
    );

    // Roster strip: your other characters' abilities, one glance away.
    const strip = el('<div class="roster-strip"></div>');
    for (const id of state.players[seat]!.hand) {
      if (id === instance.charId) continue;
      const used = state.players[seat]!.used.includes(id) && id !== instance.charId;
      strip.appendChild(
        el(`<span class="roster-chip${used ? ' used' : ''}" title="${charAbility(id)}">${charName(id)}: ${CHARACTERS.find((c) => c.id === id)!.abilityName}</span>`),
      );
    }
    panel.appendChild(strip);

    // Slots
    const slots = el('<div class="slots"></div>');
    for (let i = 0; i < config.actionsPerRound; i++) {
      const a = actions[i];
      const s = el(`<div class="slot${a ? ' filled' : ''}">${a ? actionGlyph(a) : i + 1}</div>`);
      s.addEventListener('click', () => {
        if (i < actions.length) {
          actions.splice(i, 1);
          render();
        }
      });
      slots.appendChild(s);
    }
    panel.appendChild(slots);
    panel.appendChild(el('<p class="note">Tap the palette to fill the next slot; tap a filled slot to remove it.</p>'));

    // Palette
    const specials = actions.filter((a) => a.kind === 'special').length;
    const capReached = config.abilityCap === 'limited' && specials >= config.abilityCapMax;
    const capLabel = config.abilityCap === 'limited' ? `${config.abilityCapMax - specials} left` : '∞';
    const palette = el('<div class="palette"></div>');
    const addBtn = (label: string, sub: string, action: ProgramAction, disabled = false): void => {
      const b = el(`<button class="pal"${disabled ? ' disabled' : ''}>${label}<small>${sub}</small></button>`) as HTMLButtonElement;
      b.disabled = disabled || actions.length >= config.actionsPerRound;
      b.addEventListener('click', () => {
        actions.push(action);
        render();
      });
      palette.appendChild(b);
    };
    (['forward', 'left', 'right'] as RelativeDirection[]).forEach((d) =>
      addBtn(DIR_GLYPH[d]!, `move ${d}`, { kind: 'move', dir: d }),
    );
    if (def.direction === 'programmed') {
      (['forward', 'left', 'right'] as RelativeDirection[]).forEach((d) =>
        addBtn(`✦${DIR_GLYPH[d]}`, `${def.abilityName} ${d} (${capLabel})`, { kind: 'special', dir: d }, capReached),
      );
    } else {
      addBtn('✦', `${def.abilityName} (${capLabel})`, { kind: 'special', dir: null }, capReached);
    }
    addBtn('⏳', 'pass', { kind: 'pass' });
    panel.appendChild(palette);

    // Lock status row
    const lockRow = el('<div class="lock-row"></div>');
    ctl!.lockStatus(round).forEach((locked, i) => {
      lockRow.appendChild(
        el(`<span class="lock-chip${locked ? ' locked' : ''}">${SEAT_NAMES[i]}${ctl!.isHuman(i as Seat) ? '' : ' 🤖'}: ${locked ? '🔒 locked' : 'programming…'}</span>`),
      );
    });
    panel.appendChild(lockRow);

    // Timer
    if (timerDeadline !== null) {
      const remaining = Math.max(0, timerDeadline - Date.now());
      const pct = (remaining / (config.timerSeconds * 1000)) * 100;
      panel.appendChild(el(`<div class="timerbar"><div style="width:${pct}%"></div></div>`));
      panel.appendChild(el(`<p class="note">⏱ ${(remaining / 1000).toFixed(0)}s — at zero, empty slots become passes and your program locks.</p>`));
    }

    const lockBtn = el(`<button class="primary">LOCK IN ${actions.length < config.actionsPerRound ? `(${config.actionsPerRound - actions.length} empty slots become passes)` : '▸'}</button>`);
    lockBtn.addEventListener('click', lockNow);
    panel.appendChild(lockBtn);

    layout.appendChild(panel);
    layout.appendChild(renderTimeline(seat, round));
    app.appendChild(layout);
  };

  if (config.timerMode !== 'off') {
    timerHandle = window.setInterval(() => {
      armIfNeeded();
      if (timerDeadline !== null && Date.now() >= timerDeadline) {
        toast('⏱ Time! Remaining slots pass.');
        lockNow();
      } else if (timerDeadline !== null) {
        render();
      }
    }, 1000);
  }
  render();
}

// ------------------------------------------------------------ playback ----

function bannerText(e: TraceEvent, diverged: boolean): string {
  const state = ctl!.state;
  const c = e.characterId ? state.characters.find((x) => x.id === e.characterId) : undefined;
  const who = c ? `${charName(c.charId)} (${SEAT_NAMES[c.seat]})` : '';
  const at = `R${e.round}·step ${e.step}`;
  const mark = diverged && e.round > 1 ? ' — ⚡ history changed!' : '';
  switch (e.kind) {
    case 'round-start': return `⟲ Round ${e.round}: everyone rewinds — history replays with a new traveler…`;
    case 'moved': return `${at} — ${who} ${e.detail === 'forced' ? 'is moved' : 'moves'}${mark}`;
    case 'blocked': return `${at} — ${who} is blocked${mark}`;
    case 'passed': return `${at} — ${who} waits`;
    case 'stun-pause': return `${at} — ${who} is stunned and loses a beat${mark}`;
    case 'special': return `${at} — ${who}: ${e.detail}${mark}`;
    case 'fizzled': return `${at} — ${who}: ${e.detail} (fizzles)${mark}`;
    case 'killed': return `${at} — 💀 ${who} falls (${e.detail})${mark}`;
    case 'returned-to-start': return `${at} — ${who} is knocked back to their menhir (${e.detail})${mark}`;
    case 'damaged': return `${at} — ${who} shrugs it off (${e.detail})`;
    case 'entity-expired': return `${at} — the ${e.detail} fades`;
    case 'round-end': return `Round ${e.round} complete.`;
    case 'game-end': return `🏁 ${e.detail}`;
  }
}

function playbackScreen(): Promise<void> {
  return new Promise((resolve) => {
    lastGatedSeat = null; // shared screen — anyone's next private turn re-gates
    paused = false;
    const container = el('<div></div>');
    const banner = el('<div class="pb-banner">▶ Resolution…</div>');
    const boardWrap = el('<div></div>');
    const controls = el('<div class="pb-controls"></div>');
    const pauseBtn = el('<button>⏸ pause</button>');
    const speedBtn = el('<button>▸▸ speed</button>');
    pauseBtn.addEventListener('click', () => {
      paused = !paused;
      pauseBtn.textContent = paused ? '▶ resume' : '⏸ pause';
    });
    speedBtn.addEventListener('click', () => {
      speed = speed === 1 ? 3 : 1;
      speedBtn.textContent = speed === 1 ? '▸▸ speed' : '▸ normal';
    });
    controls.append(pauseBtn, speedBtn);

    app.innerHTML = '';
    app.appendChild(el('<h1>MENHIR — resolution</h1>'));
    container.append(banner, controls, boardWrap);
    app.appendChild(container);

    const drawBoard = (opts = {}): void => {
      boardWrap.innerHTML = '';
      boardWrap.appendChild(renderBoard(opts));
    };
    drawBoard();

    const stepOnce = (): void => {
      if (paused) {
        window.setTimeout(stepOnce, 150);
        return;
      }
      const next = vb!.step();
      if (!next) {
        // Leave the badge showing the last round/step — a decision screen
        // may follow immediately and should inherit it, not go blank.
        resolve();
        return;
      }
      const { event, pace } = next;
      showRoundBadge(event.round, event.step, ctl!.state.config.actionsPerRound);
      const diverged = pace === 'slow' && event.round > 1;
      banner.textContent = bannerText(event, diverged);
      banner.className = `pb-banner${diverged ? ' divergence' : ''}`;
      drawBoard({
        actingCharId: event.characterId,
        hitCharId: event.kind === 'killed' || event.kind === 'returned-to-start' ? event.characterId : undefined,
      });
      // Slowed a notch (designer, 2026-07-14: "I think it ticks too fast...
      // I just watch the board and try to interpret why a character got
      // killed and when").
      const ms = pace === 'instant' ? 500 : pace === 'fast' ? 150 : 900;
      window.setTimeout(stepOnce, ms / speed);
    };
    stepOnce();
  });
}

function decisionScreen(): void {
  lastGatedSeat = null; // shared screen (decisions resolve live, in the open)
  const state = ctl!.state;
  const pending = state.pending!;
  const c = state.characters.find((x) => x.id === pending.characterId)!;
  // Late-bound choices (Mage/General/etc.) pause mid-resolution — show which
  // step this is, same as playbackScreen (designer, 2026-07-14).
  if (state.phase.name === 'resolution') {
    showRoundBadge(state.phase.round, state.phase.step, state.config.actionsPerRound);
  }
  let selected: Pos | null = null;

  const render = (): void => {
    app.innerHTML = '';
    app.appendChild(el('<h1>MENHIR — your move echoes through time</h1>'));
    app.appendChild(
      el(`<div class="pb-banner divergence">⚡ ${charName(c.charId)} (${SEAT_NAMES[pending.seat]}): ${pending.prompt} — tap a highlighted square, then confirm</div>`),
    );
    const wrap = el('<div></div>');
    wrap.appendChild(
      renderBoard({
        actingCharId: pending.characterId,
        options: pending.options,
        selected: selected ?? undefined,
        onOption: (p) => {
          selected = p;
          render();
        },
      }),
    );
    app.appendChild(wrap);
    const btn = el('<button class="primary">Confirm ▸</button>') as HTMLButtonElement;
    btn.disabled = selected === null;
    btn.addEventListener('click', () => {
      ctl!.decide(selected!);
      tick();
    });
    app.appendChild(btn);
  };
  render();
}

// ------------------------------------------------------------- scoring ----

/** Names the actual tied seats instead of a blanket "nobody holds the
 *  portals" — that line was only ever true when every seat had zero. */
function drawMessage(portalsBySeat: number[]): string {
  const max = Math.max(...portalsBySeat);
  if (max === 0) return 'Draw — nobody holds the portals. Play again!';
  const tied = portalsBySeat
    .map((n, i) => ({ n, i }))
    .filter((x) => x.n === max)
    .map((x) => SEAT_NAMES[x.i]);
  const names =
    tied.length === 2
      ? `${tied[0]} and ${tied[1]}`
      : `${tied.slice(0, -1).join(', ')}, and ${tied[tied.length - 1]}`;
  const noun = max === 1 ? 'portal' : 'portals';
  return `Draw — ${names} tie${tied.length === 1 ? 's' : ''} with ${max} ${noun} each. Play again!`;
}

function scoringScreen(): void {
  lastGatedSeat = null; // shared screen; also resets for the next "Play again"
  hideRoundBadge();
  const state = ctl!.state;
  const scores = state.scores!;
  app.innerHTML = '';
  app.appendChild(el('<h1>MENHIR — game over</h1>'));
  const panel = el('<div class="panel" style="max-width:560px"></div>');
  panel.appendChild(
    el(scores.draw
      ? `<h2>${drawMessage(scores.portalsBySeat)}</h2>`
      : `<h2>🏆 ${SEAT_NAMES[scores.winners[0]!]} wins!</h2>`),
  );
  panel.appendChild(
    el(`<p>Portals held: ${scores.portalsBySeat.map((n, i) => `${SEAT_NAMES[i]}: ${n}`).join(' · ')}</p>`),
  );
  const wrap = el('<div></div>');
  wrap.appendChild(renderBoard());
  panel.appendChild(wrap);

  const row = el('<div class="pb-controls"></div>');
  const dl = el('<button>⬇ Download game log</button>');
  dl.addEventListener('click', () => {
    const log = ctl!.exportLog();
    const blob = new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `menhir-${log.seed}.json`;
    a.click();
  });
  const cp = el('<button>📋 Copy log to clipboard</button>');
  cp.addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify(ctl!.exportLog()));
    toast('Game log copied — paste it to Travis!');
  });
  const again = el('<button class="primary">Play again ▸</button>');
  again.addEventListener('click', () => setupScreen());
  row.append(dl, cp, again);
  panel.appendChild(row);
  app.appendChild(panel);
}

// ---------------------------------------------------------------- boot ----

setupScreen();
