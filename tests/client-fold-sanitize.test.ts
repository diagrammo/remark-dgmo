// @vitest-environment jsdom
// A fold re-renders a block in the reader's browser and mounts the result, so
// the result goes through dgmo's sanitizer first (diagrammo/diagrammo#3528).
// The renderer here is dgmo's real one with hostile markup spliced into its
// output — what an escaping bug in a renderer would hand back.
import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  // The fold entry checks for a browser when it is evaluated.
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  };
});

vi.mock('@diagrammo/dgmo/block', async (importOriginal) => {
  const real = await importOriginal<typeof import('@diagrammo/dgmo/block')>();
  return {
    ...real,
    renderDgmoBlock: async (
      ...args: Parameters<typeof real.renderDgmoBlock>
    ) => {
      const out = await real.renderDgmoBlock(...args);
      const html = out.html
        .replace(/<svg\b/g, '<svg onload="globalThis.__pwned=1"')
        .replace(
          /<\/svg>/g,
          '<script>globalThis.__pwned=1</script>' +
            '<a href="javascript:globalThis.__pwned=1"><text>x</text></a></svg>' +
            '<img src="x" onerror="globalThis.__pwned=1">'
        );
      return { ...out, html };
    },
  };
});

import { bindDgmo } from '../src/client.js';
import '../src/client-fold.js';
import { renderDgmoBlock } from '../src/render-block.js';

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

describe('fold in the page sanitizes what it mounts', () => {
  it('strips scripts, handlers and javascript: links from the folded block', async () => {
    // The build path is not under test here: the baked block is the real
    // build output, and only the in-page re-render is hostile.
    const { html } = await renderDgmoBlock(MINDMAP, null, { fold: true });
    document.body.innerHTML = html;
    bindDgmo();
    await new Promise((r) => setTimeout(r, 0));

    const folded = new Promise<void>((resolve) =>
      block().addEventListener('dgmo:folded', () => resolve(), { once: true })
    );
    (block().querySelector(`.dgmo-light ${SHIP}`) as SVGElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    await folded;

    const el = block();
    expect(el.querySelector('svg')).not.toBeNull();
    expect(el.querySelectorAll('script')).toHaveLength(0);
    expect(el.querySelectorAll('img[onerror], svg[onload]')).toHaveLength(0);
    for (const a of Array.from(el.querySelectorAll('a'))) {
      expect(a.getAttribute('href') ?? '').not.toMatch(/javascript:/i);
    }
    for (const node of Array.from(el.querySelectorAll('*'))) {
      const handlers = node.getAttributeNames().filter((a) => /^on/i.test(a));
      expect(handlers).toEqual([]);
    }
    expect(el.innerHTML).not.toContain('__pwned');
    expect((globalThis as { __pwned?: unknown }).__pwned).toBeUndefined();
  });
});
