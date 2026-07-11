import { CHARACTERS, ENGINE_VERSION } from '../engine';

const app = document.querySelector<HTMLDivElement>('#app')!;

app.innerHTML = `
  <main style="font-family: system-ui, sans-serif; max-width: 640px; margin: 2rem auto; padding: 0 1rem;">
    <h1>Menhir</h1>
    <p>Engine v${ENGINE_VERSION} — under construction. Roster loaded: ${CHARACTERS.length} characters.</p>
    <ul>
      ${CHARACTERS.map((c) => `<li><strong>${c.name}</strong> — ${c.abilityName}: ${c.effect}</li>`).join('')}
    </ul>
  </main>
`;
