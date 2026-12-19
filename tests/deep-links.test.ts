// Prose deep links (#2968, slice 2): a fence `id=checkout` gives each numbered
// sequence message the anchor `checkout-<n>` on the built page, and the build
// warns for a repeated id, a link to a number the diagram does not have, and a
// link into a diagram with no `autonumber`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Root, RootContent } from 'mdast';
import remarkDgmo from '../src/remark-plugin.js';
import { parseFenceMeta, stripFenceId } from '../src/fence-meta.js';
import { renderDgmoBlock } from '../src/render-block.js';

const CHECKOUT = `sequence Checkout
autonumber
Orders -charge-> Payments
Payments -score-> Fraud
if score below 0.8
  Fraud -flag-> Orders
Payments -receipt-> Orders`;

const UNNUMBERED = `sequence Refund
Orders -refund-> Payments
Payments -ok-> Orders`;

function fence(meta: string, value: string, line: number): RootContent {
  return {
    type: 'code',
    lang: 'dgmo',
    meta,
    value,
    position: {
      start: { line, column: 1 },
      end: { line: line + 1, column: 1 },
    },
  };
}

function para(url: string, line: number): RootContent {
  return {
    type: 'paragraph',
    children: [
      {
        type: 'link',
        url,
        children: [{ type: 'text', value: 'step' }],
        position: {
          start: { line, column: 1 },
          end: { line, column: 10 },
        },
      },
    ],
  };
}

function ids(html: string): string[] {
  return [...html.matchAll(/<span id="([^"]+)"/g)].map((m) => m[1]);
}

function htmlAt(tree: Root, index: number): string {
  return (tree.children[index] as { value: string }).value;
}

let warnings: string[];
beforeEach(() => {
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((message: unknown) => {
    warnings.push(String(message));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('#2968 fence id= token', () => {
  it('parses id= and strips only it', () => {
    expect(parseFenceMeta('showcase id=checkout').id).toBe('checkout');
    expect(parseFenceMeta('showcase').id).toBeUndefined();
    expect(stripFenceId('showcase id=checkout title="A b"')).toBe(
      'showcase title="A b"'
    );
  });

  it('gives every numbered message an anchor <id>-<n> on the built block', async () => {
    const { html } = await renderDgmoBlock(CHECKOUT, 'id=checkout', {
      colorMode: 'light',
    });
    expect(ids(html)).toEqual([
      'checkout-1',
      'checkout-2',
      'checkout-3',
      'checkout-4',
    ]);
  });

  it('keeps the anchors when the block is baked for a fold re-render', async () => {
    const { html } = await renderDgmoBlock(
      CHECKOUT,
      'id=checkout',
      { colorMode: 'light', fold: true },
      {}
    );
    expect(ids(html)).toContain('checkout-1');
  });

  it('draws no anchors without id=', async () => {
    const { html } = await renderDgmoBlock(CHECKOUT, null, {
      colorMode: 'light',
    });
    expect(html).not.toContain('dgmo-anchors');
  });
});

describe('#2968 page warnings', () => {
  it('a repeated id warns and the second fence gets no anchors', async () => {
    const tree: Root = {
      type: 'root',
      children: [
        fence('id=checkout', CHECKOUT, 3),
        fence('id=checkout', CHECKOUT, 20),
      ],
    };
    await remarkDgmo({ colorMode: 'light' })(tree, { path: 'page.md' });
    expect(ids(htmlAt(tree, 0))).toHaveLength(4);
    expect(htmlAt(tree, 1)).not.toContain('dgmo-anchors');
    expect(warnings).toEqual([
      '[remark-dgmo] fence id "checkout" is already used at line 3; this fence gets no message anchors (page.md:20)',
    ]);
  });

  it('two views of one diagram under two ids keep the same numbers', async () => {
    const tree: Root = {
      type: 'root',
      children: [
        fence('id=checkout', CHECKOUT, 3),
        fence('id=checkout-exec', CHECKOUT, 20),
        para('#checkout-exec-4', 30),
      ],
    };
    await remarkDgmo({ colorMode: 'light' })(tree, { path: 'page.md' });
    expect(ids(htmlAt(tree, 1))).toEqual([
      'checkout-exec-1',
      'checkout-exec-2',
      'checkout-exec-3',
      'checkout-exec-4',
    ]);
    expect(warnings).toEqual([]);
  });

  it('a link to a number the diagram does not have warns', async () => {
    const tree: Root = {
      type: 'root',
      children: [
        fence('id=checkout', CHECKOUT, 1),
        para('#checkout-4', 10),
        para('#checkout-31', 11),
        para('#checkout-2-9', 12),
        para('#checkout-3-2', 13),
      ],
    };
    await remarkDgmo({ colorMode: 'light' })(tree, { path: 'page.md' });
    expect(warnings).toEqual([
      '[remark-dgmo] #checkout-31: Checkout has 4 messages (page.md:11)',
      '[remark-dgmo] #checkout-2-9: Checkout has 4 messages (page.md:12)',
      '[remark-dgmo] #checkout-3-2: the range runs backwards (page.md:13)',
    ]);
  });

  it('a link into a diagram with no autonumber warns', async () => {
    const tree: Root = {
      type: 'root',
      children: [fence('id=refund', UNNUMBERED, 1), para('#refund-1', 8)],
    };
    await remarkDgmo({ colorMode: 'light' })(tree, { path: 'page.md' });
    expect(htmlAt(tree, 0)).not.toContain('dgmo-anchors');
    expect(warnings).toEqual([
      '[remark-dgmo] #refund-1: Refund has no autonumber, so its messages have no anchors (page.md:8)',
    ]);
  });

  it('a reference-style link is checked through its definition', async () => {
    const tree: Root = {
      type: 'root',
      children: [
        fence('id=checkout', CHECKOUT, 1),
        {
          type: 'definition',
          identifier: 'late',
          label: 'late',
          url: '#checkout-7',
          title: null,
          position: {
            start: { line: 9, column: 1 },
            end: { line: 9, column: 20 },
          },
        },
      ],
    };
    await remarkDgmo({ colorMode: 'light' })(tree, { path: 'page.md' });
    expect(warnings).toEqual([
      '[remark-dgmo] #checkout-7: Checkout has 4 messages (page.md:9)',
    ]);
  });

  it('leaves links that name no fence id alone', async () => {
    const tree: Root = {
      type: 'root',
      children: [
        fence('id=checkout', CHECKOUT, 1),
        para('#install-2', 5),
        para('#checkout', 6),
        para('https://example.com/#checkout-99', 7),
      ],
    };
    await remarkDgmo({ colorMode: 'light' })(tree, { path: 'page.md' });
    expect(warnings).toEqual([]);
  });
});
