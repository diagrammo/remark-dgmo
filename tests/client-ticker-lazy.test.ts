// @vitest-environment jsdom
// The countdown and clock tickers load only on a page that has one
// (diagrammo/diagrammo#3585). The mocks count evaluations of dgmo's two ticker
// entries and calls of their start functions. Counts only; no clock.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const seen = vi.hoisted(() => ({
  countdownLoads: 0,
  clockLoads: 0,
  countdownStarts: 0,
  clockStarts: 0,
}));
vi.mock('@diagrammo/dgmo/countdown', () => {
  seen.countdownLoads++;
  return { startCountdowns: () => void seen.countdownStarts++ };
});
vi.mock('@diagrammo/dgmo/clock', () => {
  seen.clockLoads++;
  return { startClocks: () => void seen.clockStarts++ };
});

const PIE = `
  <figure class="dgmo dgmo--diagram">
    <div class="dgmo-svg"><svg viewBox="0 0 10 10"><g data-line-number="2"><text>Pie</text></g></svg></div>
  </figure>`;
const COUNTDOWN = `<figure class="dgmo"><div class="dgmo-svg"><svg viewBox="0 0 10 10"><text data-dgmo-countdown="2030-01-01T00:00:00Z">1</text></svg></div></figure>`;
const CLOCK = `<figure class="dgmo"><div class="dgmo-svg"><svg viewBox="0 0 10 10"><g data-dgmo-clock="UTC"></g></svg></div></figure>`;

// Lets a started dynamic import settle. The tests that expect a load go through
// the same wait, so it is long enough whenever they pass.
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

// A fresh client module per test, so each test binds from scratch. Importing it
// binds the page already, as a host's script does on a loaded document.
async function loadClientOn(html: string): Promise<() => void> {
  document.body.innerHTML = html;
  const { bindDgmo } = await import('../src/client.js');
  await settle();
  return bindDgmo;
}

describe('ticker entries are loaded on demand', () => {
  beforeEach(() => {
    vi.resetModules();
    // Starts count per test. Loads count per FILE: vitest keeps a mocked
    // module's factory result across `resetModules`, so the tests below run in
    // order and each says how many loads the file has seen so far.
    seen.countdownStarts = 0;
    seen.clockStarts = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
  });

  it('a page with a pie and no ticker loads neither ticker', async () => {
    const bindDgmo = await loadClientOn(PIE);
    bindDgmo();
    await settle();
    expect([seen.countdownLoads, seen.clockLoads]).toEqual([0, 0]);
    expect([seen.countdownStarts, seen.clockStarts]).toEqual([0, 0]);
  });

  it('a page with a countdown loads countdown once and clock not at all', async () => {
    await loadClientOn(PIE + COUNTDOWN);
    expect([seen.countdownLoads, seen.clockLoads]).toEqual([1, 0]);
    expect([seen.countdownStarts, seen.clockStarts]).toEqual([1, 0]);
  });

  it('a page with a clock loads clock once and countdown not at all', async () => {
    await loadClientOn(PIE + CLOCK);
    // Countdown's one load is the test above's; this page started no countdown.
    expect([seen.countdownLoads, seen.clockLoads]).toEqual([1, 1]);
    expect([seen.countdownStarts, seen.clockStarts]).toEqual([0, 1]);
  });

  it('bindDgmo() twice loads each ticker at most once', async () => {
    const bindDgmo = await loadClientOn(COUNTDOWN + CLOCK);
    bindDgmo();
    await settle();
    // One each, from the two tests above; this test loaded nothing new.
    expect([seen.countdownLoads, seen.clockLoads]).toEqual([1, 1]);
    // dgmo's own `intervalStarted` guard makes the second start a no-op.
    expect([seen.countdownStarts, seen.clockStarts]).toEqual([2, 2]);
  });

  it('a ticker swapped in by a route change is loaded on the next bind', async () => {
    const bindDgmo = await loadClientOn(PIE);
    expect(seen.countdownStarts).toBe(0);
    document.body.innerHTML = COUNTDOWN;
    bindDgmo();
    await settle();
    expect([seen.countdownStarts, seen.clockStarts]).toEqual([1, 0]);
  });
});

// The built entry is what every host ships: no static import of either ticker.
describe('dist/client.js imports neither ticker statically', () => {
  const dist = resolve(__dirname, '../dist/client.js');
  it.skipIf(!existsSync(dist))('has no static ticker import', () => {
    const code = readFileSync(dist, 'utf8');
    // Positive control: the build does name both, by dynamic import.
    expect(code).toMatch(/import\(\s*["']@diagrammo\/dgmo\/countdown["']\s*\)/);
    expect(code).toMatch(/import\(\s*["']@diagrammo\/dgmo\/clock["']\s*\)/);
    expect(code).not.toMatch(/from\s*["']@diagrammo\/dgmo\/countdown["']/);
    expect(code).not.toMatch(/from\s*["']@diagrammo\/dgmo\/clock["']/);
  });
});
