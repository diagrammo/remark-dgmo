// @vitest-environment jsdom
// `client-render.js` is the only module that may name the render package, so
// it is the one that hands dgmo's sanitizer to the base client beside the
// renderer — a re-render without it is never mounted (diagrammo/diagrammo#3528).
import { sanitizeSvgInPlace } from '@diagrammo/dgmo';
import { describe, expect, it } from 'vitest';

import '../src/client-render.js';
import type { RendererLike } from '../src/reference-refresh.js';

describe('client-render.js', () => {
  it('registers the sanitizer beside the renderer', async () => {
    const load = (
      globalThis as { __dgmoReferenceRenderer?: () => Promise<RendererLike> }
    ).__dgmoReferenceRenderer;
    expect(typeof load).toBe('function');
    const r = await load!();
    expect(r.sanitizeSvgInPlace).toBe(sanitizeSvgInPlace);
    expect(typeof r.renderDgmoBlock).toBe('function');
  });
});
