import {
  renderDgmoBlock as renderStandardBlock,
  type DgmoBlockOptions,
} from '@diagrammo/dgmo/block';
import {
  resolveOptions,
  type DgmoOptions,
  type ResolvedOptions,
} from './options.js';
import { parseFenceMeta } from './fence-meta.js';

export interface RenderBlockResult {
  html: string;
  diagnostics: Array<{ message: string; line?: number; severity?: string }>;
}

/**
 * Optional source-location hint, passed through from the remark transformer so
 * palette-fallback warnings can point at the offending block.
 */
export interface BlockLocation {
  path?: string;
  line?: number;
}

/**
 * Render a single ```dgmo block to inline HTML. Thin adapter since BL-114:
 * fence-meta parsing and option resolution live here; the canonical markup +
 * render pipeline is `@diagrammo/dgmo/block`'s standard embed block (shared
 * with /auto, `<dgmo-diagram>`, dgmo-mcp reports, the site, and Obsidian).
 *
 * The remark plugin calls this for every matched code node.
 */
export async function renderDgmoBlock(
  source: string,
  meta: string | null | undefined,
  integrationOptions: DgmoOptions = {},
  location?: BlockLocation,
  /**
   * Markup extras the caller controls. Today this carries the cloud-reference
   * markers (story 10.4) — passed through as block options rather than patched
   * onto the emitted HTML, because a wrapper editing rendered markup by regex is
   * how a rendering pipeline starts having two of them.
   */
  extra: { dataAttributes?: Record<string, string> } = {}
): Promise<RenderBlockResult> {
  const block = parseFenceMeta(meta);
  const base = resolveOptions(integrationOptions);
  const effectiveMode = block.mode ?? base.mode;
  const showcase = effectiveMode === 'showcase';
  const opts: ResolvedOptions = {
    ...base,
    mode: effectiveMode,
    theme: block.theme ?? base.theme,
    colorMode: block.colorMode ?? base.colorMode,
    background: block.background ?? base.background,
    showSource: block.showSource ?? (block.mode ? showcase : base.showSource),
    showCopy: block.showCopy ?? (block.mode ? showcase : base.showCopy),
    showExpand: block.showExpand ?? (block.mode ? showcase : base.showExpand),
    showOpenInEditor:
      block.showOpenInEditor ?? (block.mode ? showcase : base.showOpenInEditor),
  };

  // The plugin's `palette` is the surface default, which a diagram's own
  // `palette` line beats; a fence `palette=` is a deliberate per-embed choice,
  // so it goes as `paletteOverride` and beats the file. Order: fence › file ›
  // plugin option › Slate (#1038). The fence value rides in `palette` too: a
  // dgmo below 0.91.0, which the peer range still admits, ignores
  // `paletteOverride`, and there the fence must keep beating the option.
  const paletteOverride = block.palette;
  const palette = paletteOverride ?? opts.palette;
  // The options this block is baked with. A client re-render (a
  // cloud-reference refresh, or a reader folding a node) replays them from the
  // block's data attributes, so it draws the diagram that is on the page, not
  // defaults. Built HERE because this is where per-block fence meta has already
  // been folded into the integration's options — the effective values exist
  // nowhere else.
  const baked = {
    mode: opts.mode,
    palette,
    ...(paletteOverride !== undefined && { paletteOverride }),
    // A fence `highlight=` replaces the diagram's own line (#2042).
    ...(block.highlight !== undefined && { highlight: block.highlight }),
    // A fence `id=` anchors each numbered sequence message as `<id>-<n>`
    // (#2968). Baked, so a fold's re-render in the page keeps the anchors.
    ...(block.id !== undefined && { anchorId: block.id }),
    colorMode: opts.colorMode,
    background: opts.background,
    showSource: opts.showSource,
    ...(block.sourceOpen ? { sourceOpen: true } : {}),
    showCopy: opts.showCopy,
    showExpand: opts.showExpand,
    showOpenInEditor: opts.showOpenInEditor,
    editorBaseUrl: opts.editorBaseUrl,
    wrapper: opts.wrapper,
    className: opts.className,
    legacyClassNames: opts.legacyClassNames,
    // Fold off: the toggles are drawn as plain marks, not buttons, because no
    // client code will answer a click on them (#1741). A refresh replays it.
    ...(!opts.fold && { interactiveFolds: false }),
  } satisfies DgmoBlockOptions;
  const blockOptions: DgmoBlockOptions = {
    ...baked,
    onWarn: (message) => {
      console.warn(`[remark-dgmo] ${message}${locationSuffix(location)}`);
    },
    // A map fence gets its basemap assets from here, because there is nowhere
    // else they could come from: dgmo reads nothing off disk on its own, so
    // without this a ` ```dgmo ` map renders the "no basemap data" error card
    // on every one of the five wrappers. This module only ever runs inside a
    // build, so reaching for the Node loader is not an environment guess.
    //
    // A thunk, not the loader itself, for two reasons. The `import()` runs only
    // when the fence turns out to be a map, so a docs site with no maps never
    // pays for `/advanced`; and naming `loadMapData` through a dynamic import
    // means an older `@diagrammo/dgmo` — one whose `/block` predates the
    // `mapData` option — still resolves, ignores the option, and behaves
    // exactly as it does today rather than failing to load. That is what keeps
    // this off the peer floor. NOT the bundling argument that governs
    // `client-render.ts`: nothing ships this file to a browser.
    mapData: async () => {
      const { loadMapData } = await import('@diagrammo/dgmo/advanced');
      return loadMapData();
    },
  };
  if (block.title !== undefined) blockOptions.title = block.title;

  const bakeOptions = JSON.stringify(baked);
  const isReference = !!extra.dataAttributes?.['dgmo-ref'];
  // The deep-links client finds an anchored block through dgmo's anchor
  // layer, and dgmo draws no layer when every numbered message is folded:
  // there is nothing to place (#3350). So the block carries its stem itself,
  // wherever dgmo anchors it — the client reads this attribute first.
  const anchorStem =
    block.id !== undefined && (await anchorsMessages(source, block.id))
      ? block.id
      : undefined;
  if (extra.dataAttributes || anchorStem !== undefined) {
    blockOptions.dataAttributes = {
      ...extra.dataAttributes,
      ...(isReference ? { 'dgmo-ref-opts': bakeOptions } : {}),
      ...(anchorStem !== undefined && { 'dgmo-anchor-stem': anchorStem }),
    };
  }

  const result = await renderStandardBlock(source, blockOptions);
  if (!opts.fold || !FOLD_TOGGLE.test(result.html)) return result;

  // A diagram a reader can fold (#1741, opt-in via `fold`). The client
  // (`client-fold.js`) re-renders it in the page
  // on a toggle, so the block has to carry what that re-render needs: the
  // options (already there on a reference) and the source. The copy button
  // already holds the source when there is one; a second copy would double the
  // largest attribute on the page for nothing. Rendered twice rather than
  // patched, because a wrapper editing rendered markup by regex is how a
  // rendering pipeline starts having two of them — and only a block that turns
  // out to have a toggle pays.
  return renderStandardBlock(source, {
    ...blockOptions,
    // The first render already said whatever there was to say.
    onWarn: () => {},
    dataAttributes: {
      ...blockOptions.dataAttributes,
      ...(isReference ? {} : { 'dgmo-fold-opts': bakeOptions }),
      ...(opts.showCopy ? {} : { 'dgmo-fold-source': source.trim() }),
    },
  });
}

/** dgmo's rule for an anchor id, as in `deep-links.ts`. */
const ANCHOR_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * Whether dgmo anchors this fence's messages (#2968): a usable id on a
 * sequence diagram that parses, with `autonumber` and at least one message —
 * dgmo's own rule in `embed/message-anchors.ts`. Only a fence with an `id=`
 * pays for the parser, imported as `mapData` imports its loader.
 */
async function anchorsMessages(source: string, id: string): Promise<boolean> {
  if (!ANCHOR_ID.test(id)) return false;
  const { parseSequenceDgmo } = await import('@diagrammo/dgmo/advanced');
  const parsed = parseSequenceDgmo(source);
  return (
    !parsed.error &&
    parsed.options['autonumber']?.toLowerCase() === 'on' &&
    parsed.messages.length > 0
  );
}

/**
 * Any of the five fold toggles dgmo emits (#1741): `block` is a sequence
 * `if` / `loop` / `parallel` block or one `else` branch's label (#3053).
 */
const FOLD_TOGGLE = /\sdata-(?:node|group|section|note|block)-toggle[\s=>]/;

function locationSuffix(location: BlockLocation | undefined): string {
  if (!location) return '';
  if (location.path && location.line)
    return ` at ${location.path}:${location.line}`;
  if (location.line) return ` at line ${location.line}`;
  return '';
}
