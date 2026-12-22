// @vitest-environment jsdom
// Prose deep links in the page (diagrammo/diagrammo#3220, slice 3 of #2968):
// the opt-in client script that badges a `#<id>-<n>` link, lights its message
// on hover and focus, scrolls and pins it on click with a Back to text chip,
// points at a diagram scrolled out of view, and lights the folded band that
// hides a message. Driven on the remark adapter's real build output; the fold
// case also loads the real fold client, which redraws with dgmo's renderer.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
  // Both entries check for a browser when they are evaluated.
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  };
});

import '../src/client-fold.js';
import '../src/client-deep-links.js';
// The page's toolbar: its picture copy reads the drawing in the document's
// capture phase, before any listener on the way back up.
import '../src/client.js';
import { renderDgmoBlock } from '../src/render-block.js';

// Steps 3–4 sit in a folded section, step 5 in a folded block; 1, 2 and 6
// are drawn.
const CHECKOUT = `sequence Checkout
autonumber on
User -browse-> Shop
Shop -price-> Pricing
== Payment == collapsed
Shop -charge-> Bank
Bank -ok-> Shop
== Finish ==
if fails collapsed
  Shop -retry-> Bank
Shop -receipt-> User`;

// The same diagram ending in a folded section: steps 3–4 and 5–6 sit in
// folded bands, so no band holds a step past the end (#3350).
const ENDS_FOLDED = CHECKOUT.replace('== Finish ==', '== Finish == collapsed');

// Every numbered message folded: dgmo draws no anchor layer at all (#3350).
const ALL_FOLDED = ENDS_FOLDED.replace(
  'autonumber on\n',
  'autonumber on\n== Browse == collapsed\n'
);

const PROSE = `
<p>Browse in <a id="l2" href="#checkout-2">step 2</a>,
both in <a id="lr" href="#checkout-1-2">steps 1 to 2</a>,
pay in <a id="l3" href="#checkout-3">step 3</a>,
retry in <a id="l5" href="#checkout-5">step 5</a>,
elsewhere <a id="lx" href="#other-1">a heading</a>,
past the end <a id="l99" href="#checkout-99">step 99</a>,
a range past the end <a id="lr99" href="#checkout-2-99">steps 2 to 99</a>,
and <a id="out" href="#top">top</a>.</p>`;

const scrolled: Element[] = [];

async function mount(fold = false, source = CHECKOUT): Promise<HTMLElement> {
  const { html } = await renderDgmoBlock(source, 'id=checkout', { fold });
  document.body.innerHTML = `${html}${PROSE}`;
  await settle();
  return block();
}

/** The MutationObserver's scan, and any click's async work. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function block(): HTMLElement {
  // The stem the build stamps (#3350), else the parent of dgmo's anchor layer.
  return (document.querySelector<HTMLElement>('[data-dgmo-anchor-stem]') ??
    document.querySelector('.dgmo-anchors')?.parentElement)!;
}
const link = (id: string): HTMLElement => document.getElementById(id)!;

function litIndexes(): string[] {
  return [
    ...new Set(
      [...block().querySelectorAll('[data-dgmo-lit]')].map((el) =>
        el.getAttribute('data-msg-index')!
      )
    ),
  ].sort();
}

const fire = (el: Element, type: string, init: MouseEventInit = {}) =>
  el.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  );

function placeBlock(rect: Partial<DOMRect>): void {
  block().getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      width: 600,
      height: 300,
      ...rect,
    }) as DOMRect;
}

describe('prose deep links client', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    scrolled.length = 0;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    Object.defineProperty(window, 'innerHeight', {
      value: 800,
      configurable: true,
    });
  });

  it('badges a link with its step number, and leaves other links alone', async () => {
    await mount();
    expect(link('l2').querySelector('.dgmo-step-badge')?.textContent).toBe('2');
    expect(link('lr').querySelector('.dgmo-step-badge')?.textContent).toBe(
      '1–2'
    );
    expect(link('l2').textContent).toBe('2step 2');
    expect(link('lx').hasAttribute('data-dgmo-step-link')).toBe(false);
    expect(link('out').querySelector('.dgmo-step-badge')).toBeNull();
    // The badge takes the diagram's own message colour.
    expect(link('l2').style.getPropertyValue('--dgmo-step-colour')).not.toBe(
      ''
    );
  });

  it('a link to a step the diagram does not have is left alone', async () => {
    const b = await mount();
    for (const id of ['l99', 'lr99']) {
      expect(link(id).hasAttribute('data-dgmo-step-link')).toBe(false);
      expect(link(id).querySelector('.dgmo-step-badge')).toBeNull();
      fire(link(id), 'mouseover');
      expect(b.hasAttribute('data-dgmo-step-lit')).toBe(false);
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
      });
      link(id).dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      await settle();
      expect(b.querySelector('.dgmo-step-chip')).toBeNull();
    }
  });

  it('a step past the end of a diagram that ends folded is left alone', async () => {
    const b = await mount(false, ENDS_FOLDED);
    // Step 6 is in the trailing folded section, so that section is a band.
    expect(link('l2').querySelector('.dgmo-step-badge')?.textContent).toBe('2');
    fire(link('l5'), 'mouseover');
    expect(b.querySelector('[data-dgmo-band-lit]')).not.toBeNull();
    fire(link('l5'), 'mouseout', { relatedTarget: document.body });
    for (const id of ['l99', 'lr99']) {
      expect(link(id).hasAttribute('data-dgmo-step-link')).toBe(false);
      expect(link(id).querySelector('.dgmo-step-badge')).toBeNull();
      fire(link(id), 'mouseover');
      expect(b.hasAttribute('data-dgmo-step-lit')).toBe(false);
      expect(b.querySelector('[data-dgmo-band-lit]')).toBeNull();
      expect(b.textContent).not.toContain('has step');
    }
  });

  it('every step folded: the links still badge, and hover lights the band that holds each', async () => {
    const b = await mount(false, ALL_FOLDED);
    expect(document.querySelector('.dgmo-anchors')).toBeNull();
    expect(link('l2').querySelector('.dgmo-step-badge')?.textContent).toBe('2');
    expect(link('l3').querySelector('.dgmo-step-badge')?.textContent).toBe('3');
    fire(link('l2'), 'mouseover');
    expect(b.querySelector('[data-dgmo-band-lit]')?.textContent).toContain(
      'Browse (2 messages) · has step 2'
    );
    fire(link('l2'), 'mouseout', { relatedTarget: document.body });
    fire(link('l3'), 'mouseover');
    expect(b.querySelector('[data-dgmo-band-lit]')?.textContent).toContain(
      'Payment (2 messages) · has step 3'
    );
    fire(link('l3'), 'mouseout', { relatedTarget: document.body });
    expect(link('l99').querySelector('.dgmo-step-badge')).toBeNull();
  });

  it('every step folded, fold on: a click unfolds the band and lights the step', async () => {
    const b = await mount(true, ALL_FOLDED);
    expect(document.querySelector('.dgmo-anchors')).toBeNull();
    expect(link('l3').querySelector('.dgmo-step-badge')?.textContent).toBe('3');
    fire(link('l3'), 'click');
    await vi.waitFor(() => {
      expect(b.querySelector('.dgmo-step-chip')).not.toBeNull();
    });
    expect(document.getElementById('checkout-3')).not.toBeNull();
    expect(litIndexes()).toEqual(['2']);
  });

  it('fold on but no fold client: a click on a folded step lights its band at once', async () => {
    const b = await mount(true);
    // Nothing answers the toggle click: stop it before client-fold.js hears it.
    b.addEventListener('click', (e) => {
      if ((e.target as Element).closest('[data-section-toggle]')) {
        e.stopPropagation();
      }
    });
    fire(link('l3'), 'click');
    await vi.waitFor(
      () => {
        expect(b.querySelector('.dgmo-step-chip')).not.toBeNull();
      },
      { timeout: 1000 }
    );
    expect(document.getElementById('checkout-3')).toBeNull();
    expect(b.querySelector('[data-dgmo-band-lit]')).not.toBeNull();
  });

  it('hover lights the message and dims the rest; leaving undoes it', async () => {
    const b = await mount();
    fire(link('l2'), 'mouseover');
    expect(b.hasAttribute('data-dgmo-step-lit')).toBe(true);
    expect(litIndexes()).toEqual(['1']);
    expect(link('l2').hasAttribute('data-dgmo-step-hot')).toBe(true);
    fire(link('l2'), 'mouseout', { relatedTarget: document.body });
    expect(b.hasAttribute('data-dgmo-step-lit')).toBe(false);
    expect(litIndexes()).toEqual([]);
    expect(link('l2').hasAttribute('data-dgmo-step-hot')).toBe(false);
  });

  it('focus lights the message like hover, and blur undoes it', async () => {
    await mount();
    link('l2').focus();
    expect(litIndexes()).toEqual(['1']);
    link('l2').blur();
    expect(litIndexes()).toEqual([]);
  });

  it('a range lights every message in it', async () => {
    await mount();
    fire(link('lr'), 'mouseover');
    expect(litIndexes()).toEqual(['0', '1']);
  });

  it('click scrolls to the message, keeps it lit and shows the chip', async () => {
    const b = await mount();
    const followed = fire(link('l2'), 'click');
    await settle();
    expect(followed).toBe(false); // the script scrolls, not the browser
    expect(scrolled.at(-1)?.id).toBe('checkout-2');
    expect(location.hash).toBe('#checkout-2');
    const chip = b.querySelector('.dgmo-step-chip');
    expect(chip?.textContent).toBe('Step 2·Back to text');
    // Leaving the link keeps the light; it was pinned by the click.
    fire(link('l2'), 'mouseout', { relatedTarget: document.body });
    expect(litIndexes()).toEqual(['1']);
  });

  it('Escape removes the light and the chip', async () => {
    const b = await mount();
    fire(link('l2'), 'click');
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(litIndexes()).toEqual([]);
    expect(b.querySelector('.dgmo-step-chip')).toBeNull();
  });

  it('a click elsewhere removes the light', async () => {
    await mount();
    fire(link('l2'), 'click');
    await settle();
    fire(document.body, 'click');
    expect(litIndexes()).toEqual([]);
    expect(document.querySelector('.dgmo-step-chip')).toBeNull();
  });

  it('Back to text scrolls to the clicked link and removes the light', async () => {
    const b = await mount();
    fire(link('l2'), 'click');
    await settle();
    fire(b.querySelector('.dgmo-step-chip button')!, 'click');
    expect(scrolled.at(-1)).toBe(link('l2'));
    expect(document.activeElement).toBe(link('l2'));
    expect(litIndexes()).toEqual([]);
    expect(b.querySelector('.dgmo-step-chip')).toBeNull();
  });

  it("the browser's Back button does the same", async () => {
    await mount();
    fire(link('lr'), 'click');
    await settle();
    expect(document.querySelector('.dgmo-step-chip')?.textContent).toContain(
      'Steps 1–2'
    );
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(scrolled.at(-1)).toBe(link('lr'));
    expect(litIndexes()).toEqual([]);
  });

  it('a diagram above the screen gives the link an up arrow and a tooltip, and no light', async () => {
    await mount();
    placeBlock({ top: -900, bottom: -600 });
    fire(link('l2'), 'mouseover');
    expect(link('l2').querySelector('.dgmo-step-arrow')?.textContent).toBe('↑');
    expect(link('l2').title).toBe(
      'The diagram is above. Click to go to step 2.'
    );
    expect(litIndexes()).toEqual([]);
    fire(link('l2'), 'mouseout', { relatedTarget: document.body });
    expect(link('l2').querySelector('.dgmo-step-arrow')).toBeNull();
    expect(link('l2').hasAttribute('title')).toBe(false);
  });

  it('a diagram below the screen gives a down arrow', async () => {
    await mount();
    placeBlock({ top: 1200, bottom: 1500 });
    fire(link('l2'), 'mouseover');
    expect(link('l2').querySelector('.dgmo-step-arrow')?.textContent).toBe('↓');
    expect(link('l2').title).toBe(
      'The diagram is below. Click to go to step 2.'
    );
  });

  it('a folded message: hover lights the band that holds it and says "has step N"', async () => {
    const b = await mount();
    fire(link('l3'), 'mouseover');
    const lit = [...b.querySelectorAll('[data-dgmo-band-lit]')];
    expect(lit.length).toBeGreaterThan(0);
    expect(lit.every((el) => el.hasAttribute('data-section-toggle'))).toBe(
      true
    );
    expect(lit[0]!.textContent).toContain('Payment (2 messages) · has step 3');
    fire(link('l3'), 'mouseout', { relatedTarget: document.body });
    expect(b.querySelector('[data-dgmo-band-lit]')).toBeNull();
    expect(b.textContent).not.toContain('has step');
  });

  it('the band is the one that holds the step, counting what each band hides', async () => {
    const b = await mount();
    fire(link('l5'), 'mouseover');
    const lit = [...b.querySelectorAll('[data-dgmo-band-lit]')];
    expect(lit.length).toBeGreaterThan(0);
    expect(lit.every((el) => el.hasAttribute('data-block-toggle'))).toBe(true);
    expect(lit[0]!.textContent).toContain('has step 5');
  });

  it('a click on a folded message unfolds what hides it, then lights it', async () => {
    const b = await mount(true);
    expect(document.getElementById('checkout-3')).toBeNull();
    fire(link('l3'), 'click');
    await vi.waitFor(() => {
      expect(b.querySelector('.dgmo-step-chip')).not.toBeNull();
    });
    expect(document.getElementById('checkout-3')).not.toBeNull();
    expect(litIndexes()).toEqual(['2']);
    expect(scrolled.at(-1)?.id).toBe('checkout-3');
  });

  it('the filled badge keeps a readable number on a dark theme, and follows a switch', async () => {
    const b = await mount();
    // Light: the message colour is dark, so the number on it is white.
    fire(link('l2'), 'mouseover');
    const light = link('l2').style.getPropertyValue('--dgmo-step-colour');
    expect(link('l2').style.getPropertyValue('--dgmo-step-on')).toBe('#fff');
    fire(link('l2'), 'mouseout', { relatedTarget: document.body });
    // The page switches to a dark palette: the message text is near white.
    b.querySelectorAll('.message-label[fill]').forEach((el) =>
      el.setAttribute('fill', '#e6eaef')
    );
    fire(link('l2'), 'mouseover');
    expect(link('l2').style.getPropertyValue('--dgmo-step-colour')).toBe(
      '#e6eaef'
    );
    expect(light).not.toBe('#e6eaef');
    expect(link('l2').style.getPropertyValue('--dgmo-step-on')).toBe('#000');
    // A theme attribute on <html> repaints a badge nobody hovered.
    expect(link('lr').style.getPropertyValue('--dgmo-step-colour')).toBe(light);
    document.documentElement.setAttribute('data-theme', 'dark');
    await settle();
    await settle();
    expect(link('lr').style.getPropertyValue('--dgmo-step-colour')).toBe(
      '#e6eaef'
    );
    document.documentElement.removeAttribute('data-theme');
  });

  it('a later click wins over a click still waiting for its unfold', async () => {
    const b = await mount(true);
    fire(link('l3'), 'click'); // folded: waits for the redraw
    fire(link('l2'), 'click'); // drawn: pins at once
    await vi.waitFor(() => {
      expect(document.getElementById('checkout-3')).not.toBeNull();
    });
    await settle();
    expect(link('l3').hasAttribute('data-dgmo-step-hot')).toBe(false);
    expect(scrolled.at(-1)?.id).not.toBe('checkout-3');
    expect(b.textContent).not.toContain('Step 3');
  });

  it('Escape during an unfold cancels the light it would have made', async () => {
    const b = await mount(true);
    fire(link('l3'), 'click');
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    await vi.waitFor(() => {
      expect(document.getElementById('checkout-3')).not.toBeNull();
    });
    await settle();
    expect(b.querySelector('.dgmo-step-chip')).toBeNull();
    expect(litIndexes()).toEqual([]);
    expect(link('l3').hasAttribute('data-dgmo-step-hot')).toBe(false);
    expect(scrolled.at(-1)?.id).not.toBe('checkout-3');
  });

  it('a numbered message in the diagram names its link on hover', async () => {
    const b = await mount();
    const titles = [
      ...b.querySelectorAll('.dgmo-light .message-hit-area > title'),
    ].map((t) => t.textContent);
    expect(titles).toEqual([
      'Link: #checkout-1',
      'Link: #checkout-2',
      'Link: #checkout-6',
    ]);
  });

  it('the number drawn on a message names its link too, since it takes the pointer', async () => {
    const b = await mount();
    const titles = [
      ...b.querySelectorAll('.dgmo-light .message-label > title'),
    ].map((t) => t.textContent);
    expect(titles).toEqual([
      'Link: #checkout-1',
      'Link: #checkout-2',
      'Link: #checkout-6',
    ]);
  });

  it('a click on a folded step scrolls to the band the reader sees, not the hidden copy', async () => {
    const b = await mount();
    // A dark theme: the light copy is hidden and the dark one shown.
    b.querySelector<HTMLElement>('.dgmo-light')!.style.display = 'none';
    b.querySelector<HTMLElement>('.dgmo-dark')!.style.display = 'block';
    fire(link('l3'), 'click');
    await vi.waitFor(() => {
      expect(b.querySelector('.dgmo-step-chip')).not.toBeNull();
    });
    const target = scrolled.at(-1)!;
    expect(target.hasAttribute('data-dgmo-band-lit')).toBe(true);
    expect(target.closest('.dgmo-dark')).not.toBeNull();
  });

  it('a picture copied while a step is pinned has no light and no "has step" note', async () => {
    const { html } = await renderDgmoBlock(CHECKOUT, 'id=checkout', {
      showCopy: true,
    });
    document.body.innerHTML = `${html}${PROSE}`;
    await settle();
    const b = block();
    const button = b.querySelector('.dgmo-copy-image')!;
    expect(button).not.toBeNull();
    // A browser that can put a PNG on the clipboard.
    const pictures: string[] = [];
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly items: Record<string, unknown>) {}
      }
    );
    Object.defineProperty(navigator, 'clipboard', {
      value: { write: () => Promise.resolve() },
      configurable: true,
    });
    const serialize = vi
      .spyOn(XMLSerializer.prototype, 'serializeToString')
      .mockImplementation(function (node: Node) {
        pictures.push((node as Element).outerHTML);
        return '<svg/>';
      });
    b.querySelectorAll('svg').forEach((svg) => {
      svg.getBoundingClientRect = () =>
        ({ width: 600, height: 300 }) as DOMRect;
    });
    try {
      // Step 3 is folded in the Payment section; step 2 is drawn.
      fire(link('l3'), 'click');
      await vi.waitFor(() => {
        expect(b.querySelector('.dgmo-step-chip')).not.toBeNull();
      });
      expect(b.textContent).toContain('has step 3');
      fire(button, 'click');
      await settle();
      expect(pictures).toHaveLength(1);
      expect(pictures[0]).toContain('Payment (2 messages)');
      expect(pictures[0]).not.toContain('has step');
      expect(pictures[0]).not.toContain('data-dgmo-band-lit');
      fire(link('l2'), 'click');
      await settle();
      expect(litIndexes()).toEqual(['1']);
      fire(button, 'click');
      await settle();
      expect(pictures).toHaveLength(2);
      expect(pictures[1]).not.toContain('data-dgmo-lit');
    } finally {
      serialize.mockRestore();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});
