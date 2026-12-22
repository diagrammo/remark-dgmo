/**
 * Prose deep links in the page — the OPT-IN entry (diagrammo/diagrammo#2968,
 * slice 3, #3220).
 *
 * A fence `id=checkout` anchors each numbered sequence message as
 * `#checkout-<n>` (dgmo's anchor layer), and a page links to it with
 * `[step 9](#checkout-9)` or a range `#checkout-9-12`. That link already
 * scrolls with no script. This file adds what needs one:
 *
 * - a small badge on the link with the step number;
 * - hover or focus on the link lights that message and dims the others, and
 *   the badge fills; leaving undoes it;
 * - a click scrolls the message to mid-screen and keeps it lit, with a chip on
 *   the diagram, "Step 9 · Back to text". Back to text, or the browser's Back
 *   button, returns to the link; a click elsewhere or Escape removes the light;
 * - a diagram scrolled out of view gives the link an arrow toward it and a
 *   tooltip saying where it is;
 * - a folded message: hover lights the folded band that holds it and adds
 *   "has step N" to the band; a click unfolds it (through `client-fold.js`,
 *   when the page loads it) and then lights it;
 * - a numbered message in the diagram shows "Link: #checkout-9" on hover, so
 *   an author can copy it.
 *
 * ```js
 * import 'remark-dgmo/client.js';
 * import 'remark-dgmo/client-deep-links.js'; // opt in
 * ```
 *
 * Nothing here touches what a picture of the diagram exports: the light is a
 * class on the page's copy, and the hover text is an SVG `<title>`, which
 * draws nothing.
 *
 * ## Why it imports nothing
 *
 * Hosts INLINE the client entries into one script scope (Astro's
 * `injectScript`), so the whole file is wrapped and declares nothing at the top
 * level, as `client-fold.ts` is. It needs no renderer: the anchors and the
 * `data-msg-index` dgmo writes on each message are all it reads, and unfolding
 * is a click on the fold toggle, which `client-fold.js` answers.
 */

(() => {
  if (
    typeof document === 'undefined' ||
    typeof MutationObserver === 'undefined' ||
    typeof requestAnimationFrame === 'undefined'
  ) {
    return; // a partial SSR DOM (Docusaurus's static export), not a browser
  }
  const doc = document;
  const nextFrame = requestAnimationFrame.bind(globalThis);

  const ANCHOR_SUFFIX = /-(\d+)$/;
  const LINK_TARGET = /^(\d+)(?:-(\d+))?$/;
  const WRAPPERS = ['dgmo-light', 'dgmo-dark', 'dgmo-svg'] as const;
  /**
   * The sequence folds that hide numbered messages. A folded participant
   * group still draws its messages, and a note holds none.
   */
  const TOGGLE_ATTRS = ['data-section-toggle', 'data-block-toggle'] as const;
  const TOGGLES = TOGGLE_ATTRS.map((a) => `[${a}]`).join(', ');
  /**
   * Folded, read from what dgmo draws. With the plugin's `fold` on, a toggle
   * says `aria-expanded="false"`. With it off there is no aria-expanded: a
   * folded section is the one with an aria-label (its message count), and a
   * folded block's label carries `block-fold-label`.
   */
  const isFolded = (toggle: Element): boolean => {
    const expanded = toggle.getAttribute('aria-expanded');
    if (expanded !== null) return expanded === 'false';
    if (toggle.hasAttribute('data-section-toggle')) {
      return toggle.hasAttribute('aria-label');
    }
    return toggle.querySelector('.block-fold-label') !== null;
  };
  const FOLDABLE = '[data-dgmo-fold-opts], [data-dgmo-ref-opts]';
  const STYLE_ID = 'dgmo-deep-links-css';

  // Everything here is scoped to attributes this file writes, so the rules
  // cannot reach a page's own markup.
  const CSS = `
[data-dgmo-step-link]{white-space:nowrap}
.dgmo-step-badge{display:inline-block;min-width:1.35em;height:1.35em;padding:0 .3em;margin-right:.3em;box-sizing:border-box;border-radius:.7em;border:1.5px solid var(--dgmo-step-colour,currentColor);color:var(--dgmo-step-colour,currentColor);font-size:.72em;font-weight:600;line-height:1.1em;text-align:center;vertical-align:.12em;text-decoration:none;transition:background-color .12s,color .12s}
[data-dgmo-step-hot] .dgmo-step-badge{background:var(--dgmo-step-colour,currentColor);color:var(--dgmo-step-on,#fff)}
.dgmo-step-arrow{margin-left:.2em;text-decoration:none}
[data-dgmo-step-lit] [data-msg-index]{transition:opacity .12s}
[data-dgmo-step-lit] [data-msg-index]:not([data-dgmo-lit]){opacity:.18}
[data-dgmo-band-lit] .section-divider{stroke:var(--dgmo-step-colour,currentColor);stroke-width:1.5}
[data-dgmo-band-lit] text{font-weight:bold;text-decoration:underline}
.dgmo-step-chip{position:sticky;top:.5rem;z-index:2;display:inline-flex;gap:.4em;align-items:center;margin:0 0 .4rem;padding:.15em .75em;border-radius:1em;border:1px solid var(--dgmo-step-colour,currentColor);background:var(--dgmo-step-chip-bg,Canvas);color:CanvasText;font-size:.8rem}
.dgmo-step-chip button{all:unset;cursor:pointer;color:var(--dgmo-step-colour,LinkText);text-decoration:underline}
.dgmo-step-chip button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
`;

  interface Target {
    block: HTMLElement;
    stem: string;
    from: number;
    to: number;
  }

  /** The anchor stem a block was built with, kept across a fold's redraw. */
  const stemOf = (block: HTMLElement): string | undefined => {
    const kept = block.dataset['dgmoAnchorStem'];
    if (kept) return kept;
    const first = block.querySelector('.dgmo-anchors > span[id]');
    const stem = first?.id.replace(ANCHOR_SUFFIX, '');
    if (stem && stem !== first?.id) block.dataset['dgmoAnchorStem'] = stem;
    return stem && stem !== first?.id ? stem : undefined;
  };

  const anchoredBlocks = (): Map<string, HTMLElement> => {
    const blocks = new Map<string, HTMLElement>();
    doc
      .querySelectorAll<HTMLElement>('[data-dgmo-anchor-stem], .dgmo-anchors')
      .forEach((el) => {
        const block = el.classList.contains('dgmo-anchors')
          ? el.parentElement
          : el;
        if (!block) return;
        const stem = stemOf(block);
        // A repeated id: the build warned and gave the second no anchors.
        if (stem && !blocks.has(stem)) blocks.set(stem, block);
      });
    return blocks;
  };

  /** The block and steps a `#<stem>-<n>[-<m>]` fragment names (longest stem wins). */
  const resolve = (
    href: string | null,
    blocks: Map<string, HTMLElement>
  ): Target | undefined => {
    if (!href?.startsWith('#')) return undefined;
    let target: string;
    try {
      target = decodeURIComponent(href.slice(1));
    } catch {
      return undefined;
    }
    let best: Target | undefined;
    for (const [stem, block] of blocks) {
      if (!target.startsWith(`${stem}-`)) continue;
      if (best && best.stem.length >= stem.length) continue;
      const m = LINK_TARGET.exec(target.slice(stem.length + 1));
      if (!m) continue;
      const from = Number(m[1]);
      const to = m[2] === undefined ? from : Number(m[2]);
      if (from < 1 || to < from) continue;
      // A step the diagram does not have (past its last message) is a dead
      // link: no badge, no light, and a click left to the browser.
      if (!hasStep(block, stem, from) || !hasStep(block, stem, to)) continue;
      best = { block, stem, from, to };
    }
    return best;
  };

  const stepsLabel = (t: Target): string =>
    t.from === t.to ? String(t.from) : `${String(t.from)}–${String(t.to)}`;

  /** The wrapper the reader sees: a dual-colour block hides one copy. */
  const visibleWrapper = (block: HTMLElement): Element => {
    for (const cls of WRAPPERS) {
      const w = block.querySelector<HTMLElement>(`.${cls}`);
      if (w && getComputedStyle(w).display !== 'none') return w;
    }
    return block;
  };

  /** The diagram's own message colour, for the badge and the chip. */
  const colourOf = (block: HTMLElement): string | undefined => {
    const label = visibleWrapper(block).querySelector('.message-label[fill]');
    return label?.getAttribute('fill') ?? undefined;
  };

  /** 0–1 relative luminance of a `#rgb`/`#rrggbb`/`rgb()` colour, or NaN. */
  const luminance = (colour: string): number => {
    const c = colour.trim();
    let rgb: number[] | undefined;
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
    if (hex) {
      const h = hex[1]!;
      const full = h.length === 3 ? [...h].map((d) => d + d).join('') : h;
      rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
    } else {
      const fn = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c);
      if (fn) rgb = [fn[1], fn[2], fn[3]].map(Number);
    }
    if (!rgb) return Number.NaN;
    const [r, g, b] = rgb.map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  /**
   * The block's message colour on a link or chip, and a readable number on
   * it when the badge fills: the colour is the diagram's text colour, near
   * white in a dark theme. Read again on every use, so a light/dark switch
   * after the page loaded is followed.
   */
  const paint = (el: HTMLElement, block: HTMLElement): void => {
    const colour = colourOf(block);
    if (!colour) return;
    el.style.setProperty('--dgmo-step-colour', colour);
    const l = luminance(colour);
    if (Number.isNaN(l)) el.style.removeProperty('--dgmo-step-on');
    else el.style.setProperty('--dgmo-step-on', l > 0.4 ? '#000' : '#fff');
  };

  const yOf = (el: Element): number => {
    const own = Number(el.getAttribute('y'));
    if (el.hasAttribute('y') && Number.isFinite(own)) return own;
    const child = el.querySelector('[y]');
    const y = Number(child?.getAttribute('y'));
    return Number.isFinite(y) ? y : Number.NaN;
  };

  /**
   * The folded band that hides step `n`, or null when the step is drawn (or
   * no fold accounts for it). The anchors only name drawn messages, so the
   * band is found from the drawing: the hidden steps between the drawn
   * message before and the one after are handed out, in order, to the folded
   * toggles between them, each taking the count its label states. A count
   * that cannot be read gives the step to the first band in the gap.
   */
  const bandFor = (block: HTMLElement, n: number): Element | null => {
    const wrapper = visibleWrapper(block);
    const drawn = new Map<number, number>();
    wrapper
      .querySelectorAll('.message-hit-area[data-msg-index]')
      .forEach((rect) => {
        const index = Number(rect.getAttribute('data-msg-index'));
        if (!drawn.has(index)) drawn.set(index, yOf(rect));
      });
    if (drawn.has(n - 1)) return null;
    let before = -1;
    let after = Number.POSITIVE_INFINITY;
    for (const index of drawn.keys()) {
      if (index < n - 1 && index > before) before = index;
      if (index > n - 1 && index < after) after = index;
    }
    const top = before < 0 ? Number.NEGATIVE_INFINITY : drawn.get(before)!;
    const bottom =
      after === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : drawn.get(after)!;
    const bands = [...wrapper.querySelectorAll(TOGGLES)]
      .filter(isFolded)
      .map((band) => ({ band, y: yOf(band) }))
      .filter(({ y }) => !Number.isNaN(y) && y > top && y < bottom)
      .sort((a, b) => a.y - b.y);
    if (bands.length === 0) return null;
    let next = before + 2; // the first hidden step's number
    for (const { band } of bands) {
      const count = /(\d+) messages?\b/.exec(
        band.getAttribute('aria-label') ?? band.textContent ?? ''
      );
      if (!count) return bands[0]!.band;
      const last = next + Number(count[1]) - 1;
      if (n >= next && n <= last) return band;
      next = last + 1;
    }
    // Every band's count is read and none holds step `n`: it is past the end.
    return null;
  };

  /** The block draws step `n`, or one of its folded bands hides it. */
  const hasStep = (block: HTMLElement, stem: string, n: number): boolean => {
    const anchor = doc.getElementById(`${stem}-${String(n)}`);
    if (anchor && block.contains(anchor)) return true;
    return bandFor(block, n) !== null;
  };

  /** The same toggle in every theme wrapper of the block. */
  const twins = (block: HTMLElement, band: Element): Element[] => {
    const kind = TOGGLE_ATTRS.find((a) => band.hasAttribute(a));
    const line = band.getAttribute('data-line-number');
    if (!kind || line === null) return [band];
    return [...block.querySelectorAll(`[${kind}][data-line-number="${line}"]`)];
  };

  // ── the light ─────────────────────────────────────────────────────────

  let hovered: { link: HTMLElement; target: Target } | null = null;
  let pinned: { link: HTMLElement; target: Target } | null = null;
  let returning: HTMLElement | null = null;
  /**
   * Bumped by every reader action that starts or ends a pin (a link click,
   * Escape, a click elsewhere, Back). A `go()` waiting on an unfold checks it
   * when it resumes, so a slow redraw never overrides a later action.
   */
  let epoch = 0;
  /** True while `unfold` clicks a fold toggle, so that click is not the reader's. */
  let ourClick = false;

  const clearBlock = (block: HTMLElement): void => {
    delete block.dataset['dgmoStepLit'];
    block
      .querySelectorAll('[data-dgmo-lit]')
      .forEach((el) => el.removeAttribute('data-dgmo-lit'));
    block.querySelectorAll('[data-dgmo-band-lit]').forEach((el) => {
      el.removeAttribute('data-dgmo-band-lit');
    });
    block.querySelectorAll('.dgmo-has-step').forEach((el) => el.remove());
  };

  /** Light the target's drawn messages, and the bands of its folded ones. */
  const light = (t: Target): void => {
    clearBlock(t.block);
    let any = false;
    for (let n = t.from; n <= t.to; n++) {
      const drawn = t.block.querySelectorAll(
        `[data-msg-index="${String(n - 1)}"]`
      );
      if (drawn.length > 0) {
        drawn.forEach((el) => el.setAttribute('data-dgmo-lit', ''));
        any = true;
        continue;
      }
      const band = bandFor(t.block, n);
      if (!band || band.hasAttribute('data-dgmo-band-lit')) continue;
      for (const twin of twins(t.block, band)) {
        twin.setAttribute('data-dgmo-band-lit', '');
        const label =
          twin.querySelector('.section-label, .block-label, text') ?? null;
        if (label) {
          const note = doc.createElementNS(
            'http://www.w3.org/2000/svg',
            'tspan'
          );
          note.setAttribute('class', 'dgmo-has-step');
          note.textContent = ` · has step ${String(n)}`;
          label.appendChild(note);
        }
      }
    }
    if (any) t.block.dataset['dgmoStepLit'] = '';
  };

  const removeChip = (): void => {
    doc.querySelectorAll('.dgmo-step-chip').forEach((el) => el.remove());
  };

  const unhover = (): void => {
    if (!hovered) return;
    const { link, target } = hovered;
    hovered = null;
    if (pinned?.link !== link) delete link.dataset['dgmoStepHot'];
    link.querySelector('.dgmo-step-arrow')?.remove();
    const tip = link.dataset['dgmoStepTitle'];
    if (tip === undefined) link.removeAttribute('title');
    else link.setAttribute('title', tip);
    delete link.dataset['dgmoStepTitle'];
    clearBlock(target.block);
    // A pinned step (a click) stays lit when the pointer leaves another link.
    if (pinned) light(pinned.target);
  };

  const unpin = (): void => {
    if (!pinned) return;
    const { link, target } = pinned;
    pinned = null;
    delete link.dataset['dgmoStepHot'];
    clearBlock(target.block);
    removeChip();
  };

  /** Where the diagram is, when none of it is on screen. */
  const offScreen = (block: HTMLElement): 'above' | 'below' | null => {
    const r = block.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null; // not laid out
    const h = globalThis.innerHeight || doc.documentElement.clientHeight;
    if (r.bottom <= 0) return 'above';
    if (r.top >= h) return 'below';
    return null;
  };

  const hover = (link: HTMLElement): void => {
    const target = targetOf(link);
    if (!target) return;
    if (hovered?.link === link) return;
    unhover();
    hovered = { link, target };
    paint(link, target.block);
    link.dataset['dgmoStepHot'] = '';
    const where = offScreen(target.block);
    if (where) {
      // Hover cannot light what the reader cannot see: it explains, and the
      // click acts.
      const arrow = doc.createElement('span');
      arrow.className = 'dgmo-step-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = where === 'above' ? '↑' : '↓';
      link.appendChild(arrow);
      const old = link.getAttribute('title');
      if (old !== null) link.dataset['dgmoStepTitle'] = old;
      link.setAttribute(
        'title',
        `The diagram is ${where}. Click to go to step ${stepsLabel(target)}.`
      );
      return;
    }
    light(target);
  };

  const scrollTo = (el: Element | null): void => {
    if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({
        block: 'center',
        behavior: 'smooth',
      });
    }
  };

  const backToText = (): void => {
    epoch++;
    const link = pinned?.link;
    unpin();
    if (!link) return;
    scrollTo(link);
    // Focus goes back to the link for the keyboard, without lighting the
    // message again: the reader asked to leave it.
    returning = link;
    try {
      link.focus({ preventScroll: true });
    } finally {
      returning = null;
    }
  };

  const showChip = (t: Target): void => {
    removeChip();
    const chip = doc.createElement('div');
    chip.className = 'dgmo-step-chip';
    chip.setAttribute('role', 'status');
    paint(chip, t.block);
    const what = doc.createElement('span');
    what.textContent = `${t.from === t.to ? 'Step' : 'Steps'} ${stepsLabel(t)}`;
    const dot = doc.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.textContent = '·';
    const back = doc.createElement('button');
    back.type = 'button';
    back.textContent = 'Back to text';
    back.addEventListener('click', (e) => {
      e.stopPropagation();
      backToText();
    });
    chip.append(what, dot, back);
    t.block.insertBefore(chip, t.block.firstChild);
  };

  /** Click a fold toggle and wait for `client-fold.js` to redraw the block. */
  const unfold = (block: HTMLElement, band: Element): Promise<boolean> => {
    if (!block.matches(FOLDABLE) || band.getAttribute('role') !== 'button') {
      return Promise.resolve(false);
    }
    return new Promise((done) => {
      const stop = (opened: boolean): void => {
        clearTimeout(timer);
        block.removeEventListener('dgmo:folded', onFolded);
        done(opened);
      };
      const timer = setTimeout(() => stop(false), 4000);
      const onFolded = (): void => stop(true);
      block.addEventListener('dgmo:folded', onFolded, { once: true });
      ourClick = true;
      try {
        band.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true })
        );
      } finally {
        ourClick = false;
      }
      // `client-fold.js` marks the block `data-dgmo-folding` inside the click
      // it takes. Unmarked, nothing answered — the page does not load the fold
      // client, or it declined this toggle — so no redraw is coming.
      if (block.dataset['dgmoFolding'] !== 'true') stop(false);
    });
  };

  const go = async (link: HTMLElement, target: Target): Promise<void> => {
    const mine = ++epoch;
    unhover();
    unpin();
    // A folded step: open what hides it, a nested fold one level a time.
    for (let i = 0; i < 4; i++) {
      const band = bandFor(target.block, target.from);
      if (!band) break;
      const opened = await unfold(target.block, band);
      if (mine !== epoch) return; // the reader did something else meanwhile
      if (!opened) break;
    }
    pinned = { link, target };
    paint(link, target.block);
    link.dataset['dgmoStepHot'] = '';
    markDiagram(target.block);
    light(target);
    showChip(target);
    const anchor = doc.getElementById(`${target.stem}-${String(target.from)}`);
    scrollTo(
      anchor ??
        // Both copies carry the light; the hidden one cannot scroll.
        visibleWrapper(target.block).querySelector('[data-dgmo-band-lit]') ??
        target.block
    );
  };

  // ── links and diagrams ────────────────────────────────────────────────

  const targets = new WeakMap<HTMLElement, Target>();
  const targetOf = (link: HTMLElement): Target | undefined => {
    const t = targets.get(link);
    if (t?.block.isConnected) return t;
    const fresh = resolve(link.getAttribute('href'), anchoredBlocks());
    if (fresh) targets.set(link, fresh);
    return fresh;
  };

  const markLink = (link: HTMLElement, t: Target): void => {
    targets.set(link, t);
    paint(link, t.block);
    if (link.hasAttribute('data-dgmo-step-link')) return;
    link.setAttribute('data-dgmo-step-link', '');
    const badge = doc.createElement('span');
    badge.className = 'dgmo-step-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = stepsLabel(t);
    link.insertBefore(badge, link.firstChild);
  };

  /**
   * "Link: #checkout-9" on every numbered message, for an author to copy.
   * The label text (with its number) is drawn over the hit strip and takes
   * the pointer there, so it carries the title too.
   */
  const markDiagram = (block: HTMLElement): void => {
    const stem = stemOf(block);
    if (!stem) return;
    block
      .querySelectorAll(
        '.message-hit-area[data-msg-index], .message-label[data-msg-index]'
      )
      .forEach((rect) => {
        if (rect.querySelector(':scope > title')) return;
        const n = Number(rect.getAttribute('data-msg-index')) + 1;
        const title = doc.createElementNS(
          'http://www.w3.org/2000/svg',
          'title'
        );
        title.textContent = `Link: #${stem}-${String(n)}`;
        rect.appendChild(title);
      });
  };

  const scan = (): void => {
    const blocks = anchoredBlocks();
    if (blocks.size === 0) return;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      doc.head.appendChild(style);
    }
    blocks.forEach(markDiagram);
    doc.querySelectorAll<HTMLElement>('a[href^="#"]').forEach((link) => {
      const t = resolve(link.getAttribute('href'), blocks);
      if (t) markLink(link, t);
    });
  };

  const linkFrom = (e: Event): HTMLElement | null => {
    const el = e.target as Element | null;
    if (!el || typeof el.closest !== 'function') return null;
    return el.closest<HTMLElement>('[data-dgmo-step-link]');
  };

  doc.addEventListener('mouseover', (e) => {
    const link = linkFrom(e);
    if (link) hover(link);
  });
  doc.addEventListener('mouseout', (e) => {
    const link = linkFrom(e);
    if (!link || hovered?.link !== link) return;
    const to = (e as MouseEvent).relatedTarget as Node | null;
    if (to && link.contains(to)) return;
    unhover();
  });
  doc.addEventListener('focusin', (e) => {
    const link = linkFrom(e);
    if (link && link !== returning) hover(link);
  });
  doc.addEventListener('focusout', (e) => {
    const link = linkFrom(e);
    if (link && hovered?.link === link) unhover();
  });
  // A click anywhere else ends the pin, in the window's capture phase so it
  // goes first: the toolbar's picture copy and full-screen view read the
  // drawing in the document's capture phase, and must not get the light or
  // the " · has step N" note (#3350).
  globalThis.addEventListener(
    'click',
    (e) => {
      if (ourClick || linkFrom(e)) return;
      const el = e.target as Element | null;
      if (el?.closest?.('.dgmo-step-chip')) return;
      epoch++;
      unpin();
    },
    true
  );
  doc.addEventListener('click', (e) => {
    if (ourClick) return;
    const link = linkFrom(e);
    if (!link) return;
    const target = targetOf(link);
    if (!target) return;
    const m = e as MouseEvent;
    // A new tab or window is the reader's choice; leave it to the browser.
    if (m.button > 0 || m.metaKey || m.ctrlKey || m.shiftKey || m.altKey)
      return;
    e.preventDefault();
    // The history entry the browser would have made, so Back returns here.
    const href = link.getAttribute('href') ?? '';
    try {
      history.pushState({ dgmoStepLink: true }, '', href);
    } catch {
      // a sandboxed document: the light still works, only Back does not
    }
    void go(link, target);
  });
  doc.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key !== 'Escape') return;
    epoch++;
    if (pinned) unpin();
  });
  globalThis.addEventListener('popstate', () => {
    epoch++;
    if (pinned) backToText();
  });

  // Scan now, and again whenever a page swaps content in (a client-routed
  // docs site, or a fold redrawing a block).
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    nextFrame(() => {
      queued = false;
      scan();
    });
  }).observe(doc.documentElement, { childList: true, subtree: true });
  // A light/dark switch: a site toggles a class or data-theme on <html> or
  // <body>, or the OS scheme changes under `colorMode: 'auto'`. Repaint the
  // badges with the colour the reader now sees.
  const repaint = (): void => {
    nextFrame(scan);
  };
  const themeAttrs = {
    attributes: true,
    attributeFilter: ['class', 'data-theme', 'style'],
  };
  new MutationObserver(repaint).observe(doc.documentElement, themeAttrs);
  if (doc.body) new MutationObserver(repaint).observe(doc.body, themeAttrs);
  globalThis
    .matchMedia?.('(prefers-color-scheme: dark)')
    .addEventListener?.('change', repaint);
  scan();
})();
