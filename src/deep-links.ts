import { visit } from 'unist-util-visit';
import type { Root } from 'mdast';
import type { BlockLocation } from './render-block.js';
import { warn } from './render-fence.js';

/**
 * Prose deep links (#2968): a fence `id=checkout` anchors message 9 as
 * `#checkout-9`, and a page links to it with `[step 9](#checkout-9)` or a range
 * `#checkout-9-12`. These are the build's checks on those links — the anchors
 * themselves are drawn by dgmo's embed block (`anchorId`).
 */

/** dgmo's own rule for an anchor id; an id that fails it draws no anchors. */
const ANCHOR_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** What follows `<id>-` in a deep link: one message number, or a range. */
const LINK_TARGET = /^(\d+)(?:-(\d+))?$/;

interface DeepLink {
  url: string;
  id: string;
  from: number;
  to: number;
  location: BlockLocation;
}

interface FenceFacts {
  name: string;
  numbered: boolean;
  count: number;
}

/**
 * Warn for every page link into an anchored fence that will not land: a number
 * the diagram does not have (`#checkout-31: Checkout has 18 messages`), or a
 * diagram with no `autonumber`, which has no anchors at all.
 *
 * `fences` maps each fence id on the page to the source its block was drawn
 * from — `undefined` when the block drew no diagram source (a live link that
 * was not fetched, or a deleted one), whose links are not checked. The
 * sequence parser is imported only when the page has such a link, as
 * `render-block.ts` does for the map loader, so a page without one never loads
 * `/advanced`.
 */
export async function checkDeepLinks(
  tree: Root,
  fences: ReadonlyMap<string, string | undefined>,
  path?: string
): Promise<void> {
  const ids = [...fences.keys()].filter((id) => ANCHOR_ID.test(id));
  if (ids.length === 0) return;

  const links: DeepLink[] = [];
  visit(tree, (node) => {
    if (node.type !== 'link' && node.type !== 'definition') return;
    const url = node.url;
    if (!url.startsWith('#')) return;
    const hit = matchDeepLink(url.slice(1), ids);
    if (!hit) return;
    const location: BlockLocation = {};
    if (path) location.path = path;
    const line = node.position?.start.line;
    if (typeof line === 'number') location.line = line;
    links.push({ url, ...hit, location });
  });
  if (links.length === 0) return;

  const { parseSequenceDgmo } = await import('@diagrammo/dgmo/advanced');
  const facts = new Map<string, FenceFacts>();
  for (const link of links) {
    const source = fences.get(link.id);
    if (source === undefined) continue;
    let fence = facts.get(link.id);
    if (!fence) {
      const parsed = parseSequenceDgmo(source);
      fence = {
        name: parsed.title ?? link.id,
        numbered: parsed.options['autonumber']?.toLowerCase() === 'on',
        count: parsed.messages.length,
      };
      facts.set(link.id, fence);
    }
    if (!fence.numbered) {
      warn(
        `${link.url}: ${fence.name} has no autonumber, so its messages have no anchors`,
        link.location
      );
    } else if (link.from > link.to) {
      warn(`${link.url}: the range runs backwards`, link.location);
    } else if (link.from < 1 || link.to > fence.count) {
      const messages = fence.count === 1 ? 'message' : 'messages';
      warn(
        `${link.url}: ${fence.name} has ${String(fence.count)} ${messages}`,
        link.location
      );
    }
  }
}

/**
 * The fence a link target names. Ids may themselves contain `-` and digits
 * (`checkout-exec`), so the longest id whose remainder is a number or a range
 * wins.
 */
function matchDeepLink(
  target: string,
  ids: readonly string[]
): { id: string; from: number; to: number } | undefined {
  let best: { id: string; from: number; to: number } | undefined;
  for (const id of ids) {
    if (!target.startsWith(`${id}-`)) continue;
    if (best && best.id.length >= id.length) continue;
    const m = LINK_TARGET.exec(target.slice(id.length + 1));
    if (!m) continue;
    const from = Number(m[1]);
    best = { id, from, to: m[2] === undefined ? from : Number(m[2]) };
  }
  return best;
}
