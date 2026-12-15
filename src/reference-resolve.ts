/**
 * Live links — build-time resolution (Diagrammo Cloud story 10.4).
 *
 * A ```dgmo fence whose body is `live-link abc123` names a diagram living in
 * Diagrammo Cloud instead of carrying its own source. This module turns that
 * name into source at build time, writes what it got into a cache the site
 * COMMITS, and decides — for every way the fetch can go wrong — whether the
 * build carries on or stops.
 *
 * ## The cache is committed, and it holds source
 *
 * `.dgmo/references/<id>.json` lives in the repository, not in
 * `node_modules/.cache`. A node_modules cache makes a clean CI checkout hit the
 * network for every reference on every build, which turns OUR availability into
 * THEIR build success — the exact thing this integration must never do. A
 * committed cache means our worst case is a build that is quietly a little
 * stale, and its reviewable case is a source diff in a pull request.
 *
 * It holds SOURCE rather than the rendered SVG on purpose. SVG would be hundreds
 * of kilobytes of generated markup churning in every diff, and it buys nothing:
 * the site pins its `@diagrammo/dgmo` version and rendering is deterministic, so
 * source plus a pinned renderer reproduces the same bytes.
 *
 * ## The failure table IS the feature
 *
 * | Situation                        | Build             | Page                    |
 * |----------------------------------|-------------------|-------------------------|
 * | 200                              | writes cache      | current diagram         |
 * | network error, cache present     | succeeds + warns  | last known good         |
 * | network error, no cache          | FAILS             | —                       |
 * | 404, never cached                | FAILS             | —                       |
 * | 404, previously cached           | succeeds + warns  | last known good         |
 * | 410 tombstone                    | succeeds + warns  | the tombstone card      |
 * | 429                              | one retry, then treated as a network error |
 *
 * Two rows deserve their reasons written down:
 *
 * **A never-cached 404 fails the build.** It can only be a typo, it is the
 * author's own, and it is discovered one line away from where it was made.
 * Rendering a placeholder there would ship a broken reference to production and
 * call it a warning.
 *
 * **A 410 shows the tombstone, never the cached render.** The author revoked
 * that diagram deliberately; our local copy must not outlive their revocation.
 * Stale-but-still-shared is fine. Stale-after-revoked is publishing something
 * somebody took back.
 *
 * ## What is NOT here any more
 *
 * The fetch itself — the request, the timeout, the retry, and the reading of
 * 200/404/410/5xx into four outcomes — **moved into `@diagrammo/dgmo` on
 * 2026-08-04**. It is the same six responses on every surface, and keeping the
 * reading here meant the Obsidian plugin and the custom element could not have
 * it: `vitepress-dgmo` shipped a release announcing live links it could not
 * render for the same reason.
 *
 * What stayed is everything that is genuinely a BUILD's opinion — the committed
 * cache, the table above, and what stops a build. A note being opened has no
 * build to stop, which is exactly why the two had to come apart.
 */

import type { CloudReference } from '@diagrammo/dgmo/cloud-reference';
import {
  fetchLiveLink,
  DEFAULT_LIVE_LINK_TIMEOUT_MS,
} from '@diagrammo/dgmo/live-link-resolve';

import type { BlockLocation } from './render-block.js';

/**
 * What a resolved reference is, on disk and in hand.
 *
 * 🔴 **Every field here is a property of the served revision, and nothing
 * records when we fetched it.** A `fetchedAt` stamp lived here until #841: it
 * was written on every 200, read back by `parseCache` and then consulted by
 * nothing, so a build re-fetching an unchanged diagram rewrote the committed
 * file with a new number and left the repo dirty with no edit behind it. The
 * cache is committed and reviewed in a diff, so a field that is guaranteed to
 * differ on every build and cannot change a decision is worse than absent.
 * Structurally identical to dgmo's `CloudReferenceSource` on purpose.
 */
export interface CachedReference {
  id: string;
  source: string;
  dgmoVersion: string;
  /** When the served revision was committed, per the Cloud. */
  updatedAt: number;
}

/**
 * The filesystem seam. Injected so every row of the table above is testable
 * without a temp directory, and so a host with a virtual filesystem can supply
 * its own.
 */
export interface ReferenceCacheFs {
  // Declared as properties, not methods: the seam gets destructured and passed
  // around, and a method signature makes `this` part of the contract when it
  // never should be.
  read: (path: string) => Promise<string | null>;
  write: (path: string, contents: string) => Promise<void>;
}

export interface ReferenceOptions {
  /**
   * Resolve `live-link <id>` fences. **Default `true`.**
   *
   * It defaulted to `false` while the feature was piloting on one wrapper, so
   * the others changed behaviour by zero bytes. That promise is retired: a
   * pointer that does not resolve is not a feature someone opted into, it is a
   * broken page. Off is now a deliberate choice, and on that path the fence
   * renders a reference card with a click-through and the build warns.
   */
  enabled?: boolean;
  /**
   * What a reader's browser does when a referenced diagram has moved since the
   * build. **Default `notify`.**
   *
   * - `notify` — a small link to the live diagram. Costs nothing: the base
   *   client has no renderer in it, so nothing extra is bundled.
   * - `render` — re-render the new revision in place. The host must also load
   *   `remark-dgmo/client-render.js`, which is what pulls the render graph into
   *   the site's build. Measured on the astro fixture: **1 chunk / 7,990 gzipped
   *   bytes → 90 chunks / 634,199.** Lazy for the reader, not free for the site.
   *
   * Consumed by the WRAPPER (to decide which scripts to inject), not by the
   * transformer — the build output is identical either way.
   */
  refresh?: 'notify' | 'render';
  /** Cloud API origin. Default: the public one. */
  base?: string;
  /** Committed cache directory, relative to the project root. */
  cacheDir?: string;
  /** Never touch the network; cache only. For a CI runner with no egress. */
  offline?: boolean;
  /** Max concurrent fetches per build. The endpoint is rate-limited. */
  concurrency?: number;
  /** Per-request timeout. */
  timeoutMs?: number;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  /** Injected for tests; defaults to `node:fs/promises`. */
  fs?: ReferenceCacheFs;
}

export interface ResolvedReferenceOptions {
  enabled: boolean;
  refresh: 'notify' | 'render';
  base: string | undefined;
  cacheDir: string;
  offline: boolean;
  concurrency: number;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  fs: ReferenceCacheFs;
}

export const DEFAULT_CACHE_DIR = '.dgmo/references';
export const DEFAULT_CONCURRENCY = 6;
/** Re-exported rather than restated, so the two cannot drift apart. */
export const DEFAULT_TIMEOUT_MS = DEFAULT_LIVE_LINK_TIMEOUT_MS;

/**
 * The build stopped because of a reference. Carries the location so the message
 * can name a file and a line — an error that says only `dgm_01H…` sends someone
 * grepping through a docs site.
 */
export class ReferenceBuildError extends Error {
  readonly id: string;
  readonly location: BlockLocation | undefined;

  constructor(message: string, id: string, location?: BlockLocation) {
    super(message);
    this.name = 'ReferenceBuildError';
    this.id = id;
    if (location) this.location = location;
  }
}

export type ReferenceOutcome =
  | {
      kind: 'source';
      source: string;
      dgmoVersion: string;
      updatedAt: number;
      /** True when the network was unavailable and the cache answered. */
      fromCache: boolean;
      warning?: string;
    }
  | { kind: 'tombstone'; warning: string };

export function resolveReferenceOptions(
  opts: ReferenceOptions = {}
): ResolvedReferenceOptions {
  return {
    enabled: opts.enabled ?? true,
    refresh: opts.refresh ?? 'notify',
    base: opts.base,
    cacheDir: opts.cacheDir ?? DEFAULT_CACHE_DIR,
    offline: opts.offline ?? false,
    concurrency: opts.concurrency ?? DEFAULT_CONCURRENCY,
    timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    // Bound to the global: `fetch` is a WebIDL operation whose `this` must be
    // the global, and storing it on an options bag makes every call a method
    // call. `@diagrammo/dgmo/live-link-resolve` owns that rule now and binds its
    // own default — this stays because `ResolvedReferenceOptions` is public and
    // hands a callable out, so it must not hand out a broken one.
    fetchImpl:
      opts.fetchImpl ??
      (typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : globalThis.fetch),
    fs: opts.fs ?? nodeCacheFs(),
  };
}

/**
 * Lazily-imported `node:fs/promises`, so the client bundle never sees it.
 * Arrow properties rather than method shorthand: this object is destructured
 * and passed around, and a method that loses its `this` is a worse bug than the
 * two extra characters are a cost.
 */
function nodeCacheFs(): ReferenceCacheFs {
  return {
    read: async (path: string) => {
      // Namespace rather than destructured imports: pulling a function off a
      // module object detaches it from its `this`, which the lint rule objects
      // to and which is a real hazard for anything that turns out to be a
      // method.
      const fs = await import('node:fs/promises');
      try {
        return await fs.readFile(path, 'utf8');
      } catch {
        return null; // absent or unreadable — both mean "no cache"
      }
    },
    write: async (path: string, contents: string) => {
      const fs = await import('node:fs/promises');
      const nodePath = await import('node:path');
      await fs.mkdir(nodePath.dirname(path), { recursive: true });
      await fs.writeFile(path, contents, 'utf8');
    },
  };
}

let noticed = false;

/**
 * Say the prerequisite out loud, once per build, the first time a reference is
 * actually resolved.
 *
 * A site whose Content-Security-Policy omits our origin bakes perfectly and
 * refreshes never — the diagram looks right, nothing errors, and **the client
 * cannot report being blocked because the report is blocked too**. That failure
 * is invisible to measurement by construction, so the only real mitigation is
 * telling somebody at the moment they are demonstrably paying attention: the
 * build where they first used the feature.
 */
export function noticeCspPrerequisite(base: string | undefined): void {
  if (noticed) return;
  noticed = true;
  const origin = base ?? 'https://api.diagrammo.app';
  console.info(
    `[remark-dgmo] Live links resolved. For diagrams to refresh in the browser, your Content-Security-Policy must allow \`connect-src ${origin}\` — without it the baked diagram still renders, but it will never update, and nothing can report that.`
  );
}

/** Test seam: reset the once-per-process notice. */
export function resetCspNotice(): void {
  noticed = false;
}

export function cachePath(dir: string, id: string): string {
  return `${dir.replace(/\/+$/, '')}/${id}.json`;
}

/**
 * Serialize a cache entry: pretty-printed, trailing newline, stable key order.
 * The point of this file is that a human reviews it in a diff, so it is
 * formatted for that rather than for bytes.
 */
export function serializeCache(entry: CachedReference): string {
  return `${JSON.stringify(
    {
      id: entry.id,
      source: entry.source,
      dgmoVersion: entry.dgmoVersion,
      updatedAt: entry.updatedAt,
    },
    null,
    2
  )}\n`;
}

function parseCache(raw: string | null): CachedReference | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedReference>;
    if (typeof parsed.source !== 'string' || typeof parsed.id !== 'string') {
      return null;
    }
    return {
      id: parsed.id,
      source: parsed.source,
      dgmoVersion:
        typeof parsed.dgmoVersion === 'string' ? parsed.dgmoVersion : '',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    // A corrupt cache file is not a build failure: it is treated as absent, so
    // the next successful fetch overwrites it. Failing here would make a bad
    // merge conflict in a JSON file break a docs build.
    return null;
  }
}

/**
 * Resolve one reference to something renderable, or throw.
 *
 * Network first, cache as the floor: every build tries the endpoint, and only a
 * 2xx updates the cache. A build that cannot reach us is a build that renders
 * what it rendered last time.
 */
export async function resolveReference(
  ref: CloudReference,
  opts: ResolvedReferenceOptions,
  location?: BlockLocation
): Promise<ReferenceOutcome> {
  noticeCspPrerequisite(opts.base);
  const path = cachePath(opts.cacheDir, ref.id);
  const cached = parseCache(await opts.fs.read(path));

  if (opts.offline) {
    if (cached) return fromCache(cached);
    throw new ReferenceBuildError(
      `Live link ${ref.id} has no cached copy and live links are set to offline (\`liveLink: { offline: true }\`). Run a build with network access once so \`${path}\` exists, and commit it.`,
      ref.id,
      location
    );
  }

  const result = await fetchLiveLink(ref, {
    ...(opts.base === undefined ? {} : { base: opts.base }),
    timeoutMs: opts.timeoutMs,
    fetchImpl: opts.fetchImpl,
  });

  if (result.kind === 'ok') {
    // 🔴 Written straight through, with nothing of OURS added to it. The entry
    // is the served revision and every byte of it comes from the response, so
    // re-fetching an unchanged revision serializes byte-identically and the
    // committed file stays clean. A write-time stamp here is what made every
    // build dirty the repo (#841); if a future field is ever tempting, ask
    // first whether a reader of the diff would learn anything from it changing.
    await opts.fs.write(path, serializeCache(result.entry));
    return {
      kind: 'source',
      source: result.entry.source,
      dgmoVersion: result.entry.dgmoVersion,
      updatedAt: result.entry.updatedAt,
      fromCache: false,
    };
  }

  if (result.kind === 'gone') {
    // Deliberately NOT falling back to the cache. See the module comment.
    return {
      kind: 'tombstone',
      warning: `Live link ${ref.id} is no longer shown on the web — its author stopped showing it. Ask them to show it on the web again, or remove the live-link fence.`,
    };
  }

  if (result.kind === 'missing') {
    if (cached) {
      return {
        ...fromCache(cached),
        warning: `Live link ${ref.id} no longer resolves (404) — rendering the last copy from ${path}. It may have been deleted.`,
      };
    }
    throw new ReferenceBuildError(
      `Live link ${ref.id} does not exist, or is not shown on the web. Check the id.`,
      ref.id,
      location
    );
  }

  if (cached) {
    return {
      ...fromCache(cached),
      warning: `Live link ${ref.id} could not be fetched (${result.reason}) — rendering the cached copy from ${path}.`,
    };
  }
  throw new ReferenceBuildError(
    `Live link ${ref.id} could not be fetched (${result.reason}) and has no cached copy at ${path}.`,
    ref.id,
    location
  );
}

function fromCache(entry: CachedReference): ReferenceOutcome {
  return {
    kind: 'source',
    source: entry.source,
    dgmoVersion: entry.dgmoVersion,
    updatedAt: entry.updatedAt,
    fromCache: true,
  };
}

/**
 * Resolve many references with at most `concurrency` in flight, one fetch per
 * distinct id however many blocks name it.
 *
 * The dedupe is not an optimisation: a docs site referencing one diagram from
 * forty pages would otherwise arrive at a rate-limited endpoint as forty
 * simultaneous requests, which is indistinguishable from abuse.
 */
export async function resolveReferences(
  refs: Array<{ ref: CloudReference; location?: BlockLocation }>,
  opts: ResolvedReferenceOptions
): Promise<Map<string, ReferenceOutcome | ReferenceBuildError>> {
  const unique = new Map<
    string,
    { ref: CloudReference; location?: BlockLocation }
  >();
  for (const item of refs)
    if (!unique.has(item.ref.id)) unique.set(item.ref.id, item);

  const queue = [...unique.values()];
  const out = new Map<string, ReferenceOutcome | ReferenceBuildError>();

  async function worker(): Promise<void> {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      try {
        out.set(
          item.ref.id,
          await resolveReference(item.ref, opts, item.location)
        );
      } catch (err) {
        // Collected rather than thrown: the transformer decides what a failure
        // means for the document as a whole, and one bad reference should not
        // cancel the fetches already in flight for the good ones.
        out.set(
          item.ref.id,
          err instanceof ReferenceBuildError
            ? err
            : new ReferenceBuildError(
                err instanceof Error ? err.message : String(err),
                item.ref.id,
                item.location
              )
        );
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.max(1, Math.min(opts.concurrency, queue.length)) },
      () => worker()
    )
  );
  return out;
}
