import type { Mode, Theme } from './options.js';

/**
 * Per-block options that can be set via the fence info string, e.g.
 *
 *     ```dgmo showcase palette=catppuccin theme=light title="Login flow"
 *
 * Tokens are space-separated. Boolean tokens are bare words (`showcase`,
 * `diagram`, `noSource`, `sourceOpen`). Key=value pairs use `=`; values may be quoted with
 * double quotes to include spaces.
 */
export interface BlockOptions {
  mode?: Mode;
  palette?: string;
  theme?: Theme;
  colorMode?: 'auto' | 'light' | 'dark';
  background?: 'auto' | 'transparent' | 'opaque';
  showSource?: boolean;
  /** Start with the source panel open (implies showSource). */
  sourceOpen?: boolean;
  showCopy?: boolean;
  showExpand?: boolean;
  showOpenInEditor?: boolean;
  title?: string;
  /** `highlight="EMEA"` — story view for this block only (#2042). */
  highlight?: string;
  /**
   * `id=checkout` — prose deep links (#2968): every numbered message of a
   * sequence diagram with `autonumber` gets the HTML anchor `checkout-<n>`, so a
   * page link `#checkout-9` scrolls to message 9.
   */
  id?: string;
}

const BARE_FLAGS: Record<string, Partial<BlockOptions>> = {
  diagram: { mode: 'diagram' },
  showcase: { mode: 'showcase' },
  transparent: { background: 'transparent' },
  opaque: { background: 'opaque' },
  noSource: { showSource: false },
  source: { showSource: true },
  sourceOpen: { showSource: true, sourceOpen: true },
  noCopy: { showCopy: false },
  copy: { showCopy: true },
  noExpand: { showExpand: false },
  expand: { showExpand: true },
  noOpenInEditor: { showOpenInEditor: false },
  openInEditor: { showOpenInEditor: true },
};

const VALID_BACKGROUNDS = new Set<'auto' | 'transparent' | 'opaque'>([
  'auto',
  'transparent',
  'opaque',
]);

const VALID_THEMES = new Set<Theme>(['light', 'dark', 'transparent']);
const VALID_COLOR_MODES = new Set<'auto' | 'light' | 'dark'>([
  'auto',
  'light',
  'dark',
]);

/**
 * Parse the meta string that follows ```dgmo on the fence line.
 * Robust to: empty, missing, malformed input.
 */
export function parseFenceMeta(meta: string | null | undefined): BlockOptions {
  if (!meta) return {};
  const out: BlockOptions = {};
  const tokens = tokenize(meta);
  for (const tok of tokens) {
    if (BARE_FLAGS[tok]) {
      Object.assign(out, BARE_FLAGS[tok]);
      continue;
    }
    const eq = tok.indexOf('=');
    if (eq < 0) continue;
    const key = tok.slice(0, eq).trim();
    const rawVal = tok.slice(eq + 1).trim();
    const val = unquote(rawVal);
    switch (key) {
      case 'palette':
        if (val) out.palette = val;
        break;
      case 'highlight':
        if (val) out.highlight = val;
        break;
      case 'id':
        if (val) out.id = val;
        break;
      case 'theme':
        if (VALID_THEMES.has(val as Theme)) out.theme = val as Theme;
        break;
      case 'colorMode':
        if (VALID_COLOR_MODES.has(val as 'auto' | 'light' | 'dark')) {
          out.colorMode = val as 'auto' | 'light' | 'dark';
        }
        break;
      case 'mode':
        if (val === 'diagram' || val === 'showcase') out.mode = val;
        break;
      case 'background':
        if (VALID_BACKGROUNDS.has(val as 'auto' | 'transparent' | 'opaque')) {
          out.background = val as 'auto' | 'transparent' | 'opaque';
        }
        break;
      case 'showSource':
        out.showSource = parseBool(val);
        break;
      case 'showCopy':
        out.showCopy = parseBool(val);
        break;
      case 'showExpand':
        out.showExpand = parseBool(val);
        break;
      case 'showOpenInEditor':
        out.showOpenInEditor = parseBool(val);
        break;
      case 'title':
        if (val) out.title = val;
        break;
    }
  }
  return out;
}

/**
 * The meta string with its `id=` token removed — the second fence on a page
 * that repeats an id gets no anchors (#2968), and every other token stays.
 */
export function stripFenceId(meta: string): string {
  return tokenize(meta)
    .filter((tok) => !tok.startsWith('id='))
    .join(' ');
}

function parseBool(s: string): boolean {
  return s === 'true' || s === '1' || s === 'yes';
}

function unquote(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Split on whitespace, respecting double-quoted segments so a value like
 * `title="Login flow"` survives intact.
 */
function tokenize(input: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      buf += ch;
      continue;
    }
    if (!inQuotes && /\s/.test(ch)) {
      if (buf) {
        out.push(buf);
        buf = '';
      }
      continue;
    }
    buf += ch;
  }
  if (buf) out.push(buf);
  return out;
}
