/**
 * Live links at build time (story 10.4).
 *
 * The failure table is the deliverable, so it gets a test per row. The rows that
 * matter most are the two asymmetric ones: a build must not fail when a cache
 * can answer, and it must fail when nothing can.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  cachePath,
  ReferenceBuildError,
  resolveReference,
  resolveReferenceOptions,
  resolveReferences,
  serializeCache,
  type ReferenceCacheFs,
} from '../src/reference-resolve.js';

const ID = 'dgm_01HQ3';
const REF = { id: ID };

/** An in-memory cache directory. */
function memFs(seed: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(seed));
  const fs: ReferenceCacheFs = {
    read: (path) => Promise.resolve(files.get(path) ?? null),
    write: (path, contents) => {
      files.set(path, contents);
      return Promise.resolve();
    },
  };
  return { fs, files };
}

const cached = (over: Partial<Record<string, unknown>> = {}) =>
  serializeCache({
    id: ID,
    source: 'flowchart\n  Cached -> Copy',
    dgmoVersion: '0.56.0',
    updatedAt: 111,
    ...over,
  } as never);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function opts(
  fetchImpl: typeof fetch,
  fs: ReferenceCacheFs,
  over: Record<string, unknown> = {}
) {
  return resolveReferenceOptions({
    enabled: true,
    fetchImpl,
    fs,
    ...over,
  });
}

const PATH = cachePath('.dgmo/references', ID);

describe('200 — the ordinary case', () => {
  it('serves the fetched source and writes the cache', async () => {
    const { fs, files } = memFs();
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        json({
          id: ID,
          source: 'flowchart\n  A -> B',
          dgmoVersion: '0.56.0',
          updatedAt: 999,
        })
      )
    ) as unknown as typeof fetch;

    const out = await resolveReference(REF, opts(fetchImpl, fs));

    expect(out).toEqual({
      kind: 'source',
      source: 'flowchart\n  A -> B',
      dgmoVersion: '0.56.0',
      updatedAt: 999,
      fromCache: false,
    });
    // Pretty-printed with a trailing newline: this file gets reviewed in a diff.
    expect(files.get(PATH)).toContain('"source": "flowchart\\n  A -> B"');
    expect(files.get(PATH)?.endsWith('}\n')).toBe(true);
  });
});

describe('the build never fails when the cache can answer', () => {
  it('network error + cache → cached source and a warning', async () => {
    const { fs } = memFs({ [PATH]: cached() });
    const fetchImpl = vi.fn(() =>
      Promise.reject(new Error('getaddrinfo ENOTFOUND'))
    ) as unknown as typeof fetch;

    const out = await resolveReference(REF, opts(fetchImpl, fs));

    expect(out).toMatchObject({
      kind: 'source',
      source: 'flowchart\n  Cached -> Copy',
      fromCache: true,
    });
    expect(out.kind === 'source' && out.warning).toContain('cached copy');
  });

  it('404 after it once worked → cached source, warned as possibly deleted', async () => {
    const { fs } = memFs({ [PATH]: cached() });
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({}, 404))
    ) as unknown as typeof fetch;

    const out = await resolveReference(REF, opts(fetchImpl, fs));

    expect(out).toMatchObject({ kind: 'source', fromCache: true });
    expect(out.kind === 'source' && out.warning).toContain(
      'may have been deleted'
    );
  });

  it('a corrupt cache file reads as absent rather than exploding', async () => {
    const { fs } = memFs({ [PATH]: '{ this is not json' });
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        json({
          id: ID,
          source: 'flowchart\n  A',
          dgmoVersion: '1',
          updatedAt: 1,
        })
      )
    ) as unknown as typeof fetch;
    // A bad merge conflict in a JSON file must not break a docs build.
    await expect(
      resolveReference(REF, opts(fetchImpl, fs))
    ).resolves.toMatchObject({ kind: 'source', fromCache: false });
  });
});

describe('the build fails when nothing can answer', () => {
  it('network error, no cache', async () => {
    const { fs } = memFs();
    const fetchImpl = vi.fn(() =>
      Promise.reject(new Error('offline'))
    ) as unknown as typeof fetch;

    await expect(
      resolveReference(REF, opts(fetchImpl, fs))
    ).rejects.toBeInstanceOf(ReferenceBuildError);
  });

  it('404 that was never cached — this can only be a typo', async () => {
    const { fs } = memFs();
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({}, 404))
    ) as unknown as typeof fetch;

    await expect(
      resolveReference(REF, opts(fetchImpl, fs), {
        path: 'docs/a.md',
        line: 12,
      })
    ).rejects.toThrow(/does not exist/);
  });

  it('offline with no cache says how to fix it', async () => {
    const { fs } = memFs();
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(
      resolveReference(REF, opts(fetchImpl, fs, { offline: true }))
    ).rejects.toThrow(/offline/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('AC20: offline WITH a populated cache succeeds and never touches the network', async () => {
    // The escape hatch has to work on the first try, because on-by-default is
    // what sends people looking for it.
    const { fs } = memFs({ [PATH]: cached() });
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const out = await resolveReference(
      REF,
      opts(fetchImpl, fs, { offline: true })
    );

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out.kind).toBe('source');
    if (out.kind === 'source') expect(out.source).toContain('Cached');
  });
});

describe('defaults', () => {
  it('AC17: live links resolve unless a site turns them off', async () => {
    expect(resolveReferenceOptions().enabled).toBe(true);
  });

  it('AC19: refresh stays `notify` — turning the feature FULLY on is 80x', () => {
    // `render` makes the host load the client renderer, which took the astro
    // fixture from 1 chunk / 7,990 gzipped bytes to 90 chunks / 634,199. The
    // default flip is about resolving at BUILD time; it must not drag the
    // render graph into every adopter's bundle as a side effect.
    expect(resolveReferenceOptions().refresh).toBe('notify');
    expect(resolveReferenceOptions({ enabled: true }).refresh).toBe('notify');
  });
});

describe('410 — withdrawn by its author', () => {
  it('shows the tombstone and NEVER the cached copy', async () => {
    // The author unshared it deliberately. Our cache must not outlive their
    // revocation — rendering the cached diagram would publish something taken
    // back, which is worse than the friendlier-looking behaviour.
    const { fs } = memFs({ [PATH]: cached() });
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({}, 410))
    ) as unknown as typeof fetch;

    const out = await resolveReference(REF, opts(fetchImpl, fs));

    expect(out.kind).toBe('tombstone');
    expect(out.kind === 'tombstone' && out.warning).toContain(
      'no longer shown on the web'
    );
  });

  it('does not fail the build — it is not the document author’s mistake', async () => {
    const { fs } = memFs();
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({}, 410))
    ) as unknown as typeof fetch;
    await expect(
      resolveReference(REF, opts(fetchImpl, fs))
    ).resolves.toMatchObject({ kind: 'tombstone' });
  });
});

describe('429 and 5xx — one retry, then treated as unavailable', () => {
  it('retries once and takes the second answer', async () => {
    const { fs } = memFs();
    let call = 0;
    const fetchImpl = vi.fn(() => {
      call += 1;
      return Promise.resolve(
        call === 1
          ? json({}, 429)
          : json({
              id: ID,
              source: 'flowchart\n  A',
              dgmoVersion: '1',
              updatedAt: 2,
            })
      );
    }) as unknown as typeof fetch;

    await expect(
      resolveReference(REF, opts(fetchImpl, fs))
    ).resolves.toMatchObject({
      kind: 'source',
      fromCache: false,
    });
    expect(call).toBe(2);
  });

  it('does not retry a 404 — the answer will not change', async () => {
    const { fs } = memFs({ [PATH]: cached() });
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({}, 404))
    ) as unknown as typeof fetch;
    await resolveReference(REF, opts(fetchImpl, fs));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('the batch', () => {
  it('fetches a repeated id exactly once', async () => {
    const { fs } = memFs();
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        json({
          id: ID,
          source: 'flowchart\n  A',
          dgmoVersion: '1',
          updatedAt: 1,
        })
      )
    ) as unknown as typeof fetch;

    const out = await resolveReferences(
      [{ ref: REF }, { ref: REF }, { ref: REF }],
      opts(fetchImpl, fs)
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(out.size).toBe(1);
  });

  it('never exceeds the concurrency cap', async () => {
    const { fs } = memFs();
    let inFlight = 0;
    let peak = 0;
    const fetchImpl = vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      return json({
        id: ID,
        source: 'flowchart\n A',
        dgmoVersion: '1',
        updatedAt: 1,
      });
    }) as unknown as typeof fetch;

    await resolveReferences(
      Array.from({ length: 20 }, (_, i) => ({
        ref: { id: `dgm_${String(i)}` },
      })),
      opts(fetchImpl, fs, { concurrency: 3 })
    );

    expect(peak).toBeLessThanOrEqual(3);
  });

  it('collects a failure instead of cancelling the batch', async () => {
    const { fs } = memFs();
    const fetchImpl = vi.fn((url: string) =>
      Promise.resolve(
        String(url).includes('bad')
          ? json({}, 404)
          : json({
              id: 'ok',
              source: 'flowchart\n A',
              dgmoVersion: '1',
              updatedAt: 1,
            })
      )
    ) as unknown as typeof fetch;

    const out = await resolveReferences(
      [{ ref: { id: 'dgm_bad' } }, { ref: { id: 'dgm_good' } }],
      opts(fetchImpl, fs)
    );

    expect(out.get('dgm_bad')).toBeInstanceOf(ReferenceBuildError);
    expect(out.get('dgm_good')).toMatchObject({ kind: 'source' });
  });
});

/**
 * #841 — the committed cache must not churn.
 *
 * `.dgmo/references/*.json` is committed and reviewed in a diff, so the only
 * thing that may move it is the served revision moving. A `fetchedAt` stamped
 * at write time made every build rewrite the file with a number nothing reads,
 * which left consumer repos dirty with nobody having edited anything.
 *
 * 🔴 `Date.now` is stubbed to ADVANCE rather than to freeze, and that is the
 * whole test: a frozen clock passes on the broken code too. Nothing injects a
 * clock any more — the seam this used to need was removed with the field.
 */
describe('#841 — a re-fetch of an unchanged revision writes identical bytes', () => {
  const REVISION = {
    id: ID,
    source: 'flowchart\n  Unchanged -> Revision',
    dgmoVersion: '0.85.0',
    updatedAt: 4242,
  };

  /** Every write, in order, rather than only the last one. */
  function recordingFs() {
    const writes: string[] = [];
    const files = new Map<string, string>();
    const fs: ReferenceCacheFs = {
      read: (path) => Promise.resolve(files.get(path) ?? null),
      write: (path, contents) => {
        files.set(path, contents);
        writes.push(contents);
        return Promise.resolve();
      },
    };
    return { fs, writes };
  }

  it('two builds a week apart serialize byte-identical payloads', async () => {
    // A clock that moves between the two builds — a week, in the units the old
    // stamp used. If anything write-time-dependent comes back, this separates
    // the two payloads and the assertion below fails.
    let clock = 1_789_065_795_531;
    const dateNow = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => (clock += 604_800_000));

    try {
      const fetchImpl = vi.fn(() =>
        Promise.resolve(json(REVISION))
      ) as unknown as typeof fetch;

      const { fs, writes } = recordingFs();
      await resolveReference(REF, opts(fetchImpl, fs));
      await resolveReference(REF, opts(fetchImpl, fs));

      expect(writes).toHaveLength(2);
      expect(writes[1]).toBe(writes[0]);
    } finally {
      dateNow.mockRestore();
    }
  });

  it('serializeCache writes no fetchedAt key at all', () => {
    const payload = serializeCache(REVISION);

    expect(payload).not.toContain('fetchedAt');
    expect(Object.keys(JSON.parse(payload) as object)).toEqual([
      'id',
      'source',
      'dgmoVersion',
      'updatedAt',
    ]);
  });
});
