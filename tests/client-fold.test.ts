// @vitest-environment jsdom
// Fold in the page (diagrammo/diagrammo#1741): a reader's click or Enter on a
// fold toggle re-renders that block, in place, with the fold flipped. Driven
// end to end — the block is the remark adapter's real build output with
// `fold: true` and the re-render is dgmo's real renderer, reached by the
// opt-in entry's lazy import.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
  // The fold entry checks for a browser when it is evaluated.
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  };
});

import { bindDgmo } from '../src/client.js';
import '../src/client-fold.js';
import { renderDgmoBlock as buildBlock } from '../src/render-block.js';

const renderDgmoBlock = (
  source: string,
  meta: string | null,
  options: Parameters<typeof buildBlock>[2]
) => buildBlock(source, meta, { fold: true, ...options });

// Line 4 (`Ship`) starts folded; its toggle reads aria-expanded="false".
const MINDMAP = `mindmap Plan

Goals
  Ship collapsed
    Docs
    Tests
  Learn`;

const SHIP = '[data-node-toggle][data-line-number="4"]';

function block(): HTMLElement {
  return document.querySelector('[data-dgmo-fold-opts]') as HTMLElement;
}

function shipIn(wrapper: string): SVGElement {
  return block().querySelector(`.${wrapper} ${SHIP}`) as SVGElement;
}

function folded(): Promise<void> {
  return new Promise((resolve) =>
    block().addEventListener('dgmo:folded', () => resolve(), { once: true })
  );
}

async function mount(meta: string | null = null): Promise<void> {
  const { html } = await renderDgmoBlock(MINDMAP, meta, {});
  document.body.innerHTML = html;
  bindDgmo();
  // The fold entry marks toggles from a MutationObserver.
  await new Promise((r) => setTimeout(r, 0));
}

describe('fold in the page', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('the build marks a foldable block with its options and source', async () => {
    await mount();
    const el = block();
    expect(el).not.toBeNull();
    expect(JSON.parse(el.dataset['dgmoFoldOpts']!)).toHaveProperty(
      'colorMode',
      'auto'
    );
    expect(el.dataset['dgmoFoldSource']).toBe(MINDMAP);
    expect(shipIn('dgmo-light').getAttribute('aria-expanded')).toBe('false');
    expect(shipIn('dgmo-light').getAttribute('tabindex')).toBe('0');
  });

  it('click unfolds, a second click folds again, and folds compound', async () => {
    await mount();
    let done = folded();
    shipIn('dgmo-light').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    await done;
    expect(shipIn('dgmo-light').getAttribute('aria-expanded')).toBe('true');
    expect(shipIn('dgmo-dark').getAttribute('aria-expanded')).toBe('true');
    expect(block().dataset['dgmoFoldSource']).not.toContain('collapsed');
    // Docs is drawn now that Ship is open.
    expect(block().querySelector('.dgmo-light svg')!.textContent).toContain(
      'Docs'
    );

    done = folded();
    shipIn('dgmo-light').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    await done;
    expect(shipIn('dgmo-light').getAttribute('aria-expanded')).toBe('false');

    // Fold Goals too: the edit applies to the source already folded above.
    done = folded();
    const goals = block().querySelector(
      '.dgmo-light [data-node-toggle][data-line-number="3"]'
    ) as SVGElement;
    goals.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await done;
    const src = block().dataset['dgmoFoldSource']!;
    expect(src.match(/collapsed/g)).toHaveLength(2);
  });

  it('Enter on a focused toggle folds it and focus stays on that toggle', async () => {
    await mount();
    const ship = shipIn('dgmo-light');
    ship.focus();
    const done = folded();
    const key = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    ship.dispatchEvent(key);
    await done;
    expect(key.defaultPrevented).toBe(true);
    const now = shipIn('dgmo-light');
    expect(now).not.toBe(ship); // drawn again, not patched
    expect(now.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(now);
  });

  it('re-renders with the options the block was baked with', async () => {
    const { html } = await renderDgmoBlock(MINDMAP, 'colorMode=light', {
      palette: 'nord',
    });
    document.body.innerHTML = html;
    bindDgmo();
    await new Promise((r) => setTimeout(r, 0));
    const before = block().querySelector('svg')!.outerHTML;
    const done = folded();
    (block().querySelector(`.dgmo-svg ${SHIP}`) as SVGElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await done;
    expect(block().querySelector('.dgmo-light')).toBeNull();
    const fills = (s: string) => new Set(s.match(/#[0-9a-f]{6}/gi));
    const after = block().querySelector('svg')!.outerHTML;
    // Same palette: every colour drawn after the unfold was available before.
    for (const c of fills(after)) expect(fills(before).has(c)).toBe(true);
  });

  it('a showcase block folds from the copy button and carries no second source', async () => {
    await mount('showcase');
    expect(block().dataset['dgmoFoldSource']).toBeUndefined();
    const done = folded();
    shipIn('dgmo-light').dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await done;
    expect(shipIn('dgmo-light').getAttribute('aria-expanded')).toBe('true');
  });

  it('a sequence block folds from its top label and unfolds again (#3053)', async () => {
    // Line 6 is the `if` block, line 9 the `loop` inside its `else`.
    const SEQUENCE = `sequence Checkout

User -order-> API
API -reserve-> DB

if stock ok
  DB -reserved-> API
else
  loop retry
    API -reserve-> DB
  API -sorry-> User`;
    const at = (wrapper: string, line: number): SVGElement =>
      block().querySelector(
        `.${wrapper} [data-block-toggle][data-line-number="${String(line)}"]`
      ) as SVGElement;
    const { html } = await renderDgmoBlock(SEQUENCE, null, {});
    document.body.innerHTML = html;
    bindDgmo();
    await new Promise((r) => setTimeout(r, 0));
    expect(at('dgmo-light', 6).getAttribute('aria-expanded')).toBe('true');
    expect(at('dgmo-light', 6).getAttribute('tabindex')).toBe('0');

    let done = folded();
    at('dgmo-light', 6).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    await done;
    expect(block().dataset['dgmoFoldSource']!.split('\n')[5]).toBe(
      'if stock ok collapsed'
    );
    expect(at('dgmo-light', 6).getAttribute('aria-expanded')).toBe('false');
    expect(at('dgmo-dark', 6).getAttribute('aria-expanded')).toBe('false');

    done = folded();
    at('dgmo-light', 6).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    await done;
    expect(block().dataset['dgmoFoldSource']).toBe(SEQUENCE);
    expect(at('dgmo-light', 6).getAttribute('aria-expanded')).toBe('true');

    // A nested block folds by keyboard, and focus stays on its label.
    const loop = at('dgmo-light', 9);
    loop.focus();
    done = folded();
    loop.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      })
    );
    await done;
    expect(block().dataset['dgmoFoldSource']!.split('\n')[8]).toBe(
      '  loop retry collapsed'
    );
    expect(document.activeElement).toBe(at('dgmo-light', 9));
  });

  it('a block redrawn by a reference refresh folds from its copy button, not the stale source', async () => {
    await mount('showcase');
    const el = block();
    el.dataset['dgmoFoldSource'] = 'mindmap Stale\n\nOld\n  Gone';
    el.dataset['dgmoRefRefreshed'] = 'true';
    const done = folded();
    shipIn('dgmo-light').dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await done;
    expect(block().dataset['dgmoFoldSource']).toContain('Goals');
  });
});
