import { describe, it, expect } from 'vitest';
import { renderDgmoBlock } from '../src/render-block.js';

const SAMPLE = `chart: sequence
A -> B
B -> C`;

describe('renderDgmoBlock (single-render path, colorMode: light)', () => {
  it('renders simple diagram mode by default', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, null, {
      colorMode: 'light',
    });
    expect(html).toContain('dgmo--diagram');
    expect(html).toContain('<svg');
    expect(html).not.toContain('dgmo-pre');
    expect(html).not.toContain('dgmo-copy');
    expect(html).not.toContain('dgmo-open');
    expect(html).not.toContain('dgmo-light');
    expect(html).not.toContain('dgmo-dark');
  });

  it('renders showcase mode with source + copy + editor link', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'showcase', {
      colorMode: 'light',
    });
    expect(html).toContain('dgmo--showcase');
    expect(html).toContain('dgmo-pre');
    expect(html).toContain('dgmo-copy');
    expect(html).toContain('dgmo-open');
    expect(html).toContain('online.diagrammo.app');
  });

  it('showcase chrome is the standard block: icon toolbar in a <summary>, no text labels', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'showcase', {
      colorMode: 'light',
    });
    expect(html).toContain('<details class="dgmo-source-wrap">');
    expect(html).toContain(
      '<summary class="dgmo-toolbar" aria-label="View DGMO source">'
    );
    expect(html).toContain('<span class="dgmo-toggle"');
    expect(html).not.toContain('dgmo-chevron');
    expect(html).not.toContain('>source<');
    expect(html).not.toContain('dgmo-card');
    // token highlighting is class-based (styled by client.css), not inline
    expect(html).toContain('class="dgmo-tok-');
  });

  it('respects integration default mode = showcase', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, null, {
      mode: 'showcase',
      colorMode: 'light',
    });
    expect(html).toContain('dgmo--showcase');
  });

  it('per-block diagram override beats integration showcase default', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'diagram', {
      mode: 'showcase',
      colorMode: 'light',
    });
    expect(html).toContain('dgmo--diagram');
    expect(html).not.toContain('dgmo--showcase');
  });

  it('per-block title becomes the wrapper aria-label (no visible caption)', async () => {
    const { html } = await renderDgmoBlock(
      SAMPLE,
      'showcase title="Login flow"',
      { colorMode: 'light' }
    );
    expect(html).toContain('aria-label="Login flow"');
    expect(html).not.toContain('<figcaption');
    expect(html).not.toContain('dgmo-caption');
  });

  it('per-block palette override changes resulting svg', async () => {
    const a = await renderDgmoBlock(SAMPLE, 'palette=nord', {
      colorMode: 'light',
    });
    const b = await renderDgmoBlock(SAMPLE, 'palette=catppuccin', {
      colorMode: 'light',
    });
    expect(a.html).not.toEqual(b.html);
  });

  it('escapes title HTML', async () => {
    const { html } = await renderDgmoBlock(
      SAMPLE,
      'showcase title="<script>x</script>"',
      { colorMode: 'light' }
    );
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('honors noOpenInEditor', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'showcase noOpenInEditor', {
      colorMode: 'light',
    });
    expect(html).not.toContain('dgmo-open');
  });

  it('honors noSource (showcase without source listing)', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'showcase noSource', {
      colorMode: 'light',
    });
    expect(html).toContain('dgmo--showcase');
    // noSource drops the source listing, but the copy/expand/open buttons
    // remain as an overlay toolbar (independent toolbar buttons, dgmo 0.51.0).
    expect(html).not.toContain('dgmo-pre');
    expect(html).toContain('dgmo-toolbar');
  });

  it('sourceOpen renders the source panel already open', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'sourceOpen', {
      colorMode: 'light',
    });
    expect(html).toContain('<details class="dgmo-source-wrap" open>');
    expect(html).toContain('dgmo-pre');
  });

  it('uses custom editorBaseUrl', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'showcase', {
      colorMode: 'light',
      editorBaseUrl: 'https://example.test/editor',
    });
    expect(html).toContain('https://example.test/editor');
  });

  it('returns parser diagnostics for unparsable input', async () => {
    const { html } = await renderDgmoBlock('totally not a diagram', null, {
      colorMode: 'light',
    });
    expect(html).toContain('dgmo--diagram');
  });
});

// AC-RD6: legacy class-name appending
describe('renderDgmoBlock — legacyClassNames (AC-RD6)', () => {
  it('appends legacy names to outer wrapper in plain mode', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, null, {
      colorMode: 'light',
      legacyClassNames: ['astro-dgmo'],
    });
    expect(html).toContain('class="dgmo dgmo--diagram astro-dgmo"');
  });

  it('appends legacy names to outer wrapper and inner svg wrapper in showcase mode', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, 'showcase', {
      colorMode: 'light',
      legacyClassNames: ['astro-dgmo', 'astro-dgmo-card'],
    });
    // outer wrapper has both legacy entries appended after dgmo--showcase
    expect(html).toContain('dgmo--showcase astro-dgmo astro-dgmo-card');
    // inner svg wrapper has the same legacy entries appended
    expect(html).toContain('dgmo-svg astro-dgmo astro-dgmo-card');
  });

  it('default behavior (no legacyClassNames) emits only new dgmo-* class names', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, null, {
      colorMode: 'light',
    });
    expect(html).not.toContain('astro-dgmo');
    expect(html).toContain('dgmo--diagram');
  });
});

describe('a map fence gets its basemap data without the host asking', () => {
  // A POI resolved by name, so it needs the real gazetteer and cannot pass
  // against an empty basemap.
  const MAP = `map Port Calls

poi Denver`;

  it('renders the map rather than the "no basemap data" card', async () => {
    // dgmo reads nothing off disk on its own, so before this plugin passed a
    // loader EVERY map fence on all five wrappers baked an error card. Nothing
    // in the fence or the integration options says "map" — the loader is
    // handed over unconditionally and invoked only if the source turns out to
    // be one.
    const { html, diagnostics } = await renderDgmoBlock(MAP, null, {
      colorMode: 'light',
    });
    expect(html).not.toContain('no basemap data');
    expect(html).not.toContain("Couldn't render this diagram");
    expect(diagnostics.some((d) => d.severity === 'error')).toBe(false);
    expect(html).toContain('Denver');
  });
});

describe('fold markers (#1741)', () => {
  const MINDMAP = 'mindmap M\n\nA\n  B collapsed\n    C';

  it('a block with no fold toggle carries no fold attributes', async () => {
    const { html } = await renderDgmoBlock(SAMPLE, null, {
      colorMode: 'light',
      fold: true,
    });
    expect(html).not.toContain('data-dgmo-fold-');
  });

  it('fold off (the default): a foldable diagram keeps its bar and has no button', async () => {
    const { html } = await renderDgmoBlock(MINDMAP, null, {
      colorMode: 'light',
    });
    expect(html).not.toContain('data-dgmo-fold-');
    expect(html).toContain('dgmo-collapse-bar"');
    expect(html).toContain('data-node-toggle=');
    expect(html).not.toContain('role="button"');
    expect(html).not.toContain('aria-expanded');
    expect(html).not.toContain('dgmo-collapse-bar-preview');
    expect(html).not.toContain('{cursor:pointer}');
  });

  it('fold off: a reference replays interactiveFolds: false on refresh', async () => {
    const { html } = await renderDgmoBlock(
      MINDMAP,
      null,
      { colorMode: 'light' },
      undefined,
      { dataAttributes: { 'dgmo-ref': 'abc' } }
    );
    const raw = /data-dgmo-ref-opts="([^"]*)"/.exec(html)![1]!;
    const opts = JSON.parse(raw.replace(/&quot;/g, '"')) as {
      interactiveFolds?: boolean;
    };
    expect(opts.interactiveFolds).toBe(false);
  });

  it('fold on: the toggles are buttons and the block carries its fold data', async () => {
    const { html } = await renderDgmoBlock(MINDMAP, null, {
      colorMode: 'light',
      fold: true,
    });
    expect(html).toContain('data-dgmo-fold-opts=');
    expect(html).toContain('data-dgmo-fold-source=');
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-expanded="false"');
  });

  it('fold on: a foldable reference block reuses its ref options', async () => {
    const { html } = await renderDgmoBlock(
      MINDMAP,
      null,
      { colorMode: 'light', fold: true },
      undefined,
      { dataAttributes: { 'dgmo-ref': 'abc' } }
    );
    expect(html).toContain('data-dgmo-ref-opts=');
    expect(html).not.toContain('data-dgmo-fold-opts=');
    expect(html).toContain('data-dgmo-fold-source=');
    expect(html).not.toContain('interactiveFolds');
  });
});

describe('the anchor stem on the block (#3350)', () => {
  const NUMBERED = `sequence Checkout
autonumber on
== Browse == collapsed
User -browse-> Shop`;

  it('a fence id on a numbered sequence diagram rides on the block, even with every step folded', async () => {
    const { html } = await renderDgmoBlock(NUMBERED, 'id=checkout');
    expect(html).not.toContain('dgmo-anchors');
    expect(html).toContain('data-dgmo-anchor-stem="checkout"');
  });

  it('no stem where dgmo anchors nothing: no autonumber, no id, or an unusable id', async () => {
    const plain = NUMBERED.replace('autonumber on\n', '');
    for (const [source, meta] of [
      [plain, 'id=checkout'],
      [NUMBERED, ''],
      [NUMBERED, 'id=1checkout'],
    ] as const) {
      const { html } = await renderDgmoBlock(source, meta);
      expect(html).not.toContain('data-dgmo-anchor-stem');
    }
  });
});
