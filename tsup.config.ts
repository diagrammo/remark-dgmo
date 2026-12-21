import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'remark-plugin': 'src/remark-plugin.ts',
    client: 'src/client.ts',
    // Opt-in renderer for cloud references. Its own entry precisely so the
    // render graph is absent from `client.js` — see src/client-render.ts.
    'client-render': 'src/client-render.ts',
    // Opt-in fold in the page (#1741), its own entry for the same reason: a
    // site without folding must not ship the renderer's lazy chunks.
    'client-fold': 'src/client-fold.ts',
    // Opt-in prose deep links (#3220): the hover light, badge and Back to
    // text chip for `#<id>-<n>` links. Import-free, its own entry so a site
    // that does not link into diagrams ships none of it.
    'client-deep-links': 'src/client-deep-links.ts',
    'client-css': 'src/client-css.ts',
  },
  format: ['esm'],
  // No shared chunks: hosts INLINE `client.js` and `client-render.js` as script
  // text (Astro's injectScript), and an inlined module cannot resolve a
  // relative `./chunk-*.js` sibling — the fixture build fails outright. The
  // cost is that both client entries carry their own copy of the refresh
  // module, which is why the renderer registry lives on `globalThis`.
  splitting: false,
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'node20',
  external: ['@diagrammo/dgmo'],
});
