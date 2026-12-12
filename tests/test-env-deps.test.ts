import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * A test file that opts into a non-node environment with
 * `// @vitest-environment jsdom` imports `jsdom` by name, through vitest.
 * Until the weekly npm group moved knip 6.14.1 → 6.55.0 (2026-12-12, PR #6)
 * nothing in this repo listed `jsdom`: it resolved only as an optional peer
 * of vitest and as a dependency of `@diagrammo/dgmo`, and knip let it
 * through. 6.55.0 reports "Unlisted dependencies (5): jsdom" and `ci` goes
 * red on every file that carries the comment (#3032).
 *
 * The fix is to declare it, not to ignore it, and this test is the rule:
 * every environment a test file names must be a declared devDependency.
 */
describe('test environments are declared devDependencies', () => {
  const pkg = JSON.parse(
    readFileSync(resolve(__dirname, '../package.json'), 'utf8')
  ) as { devDependencies?: Record<string, string> };

  const named = new Set<string>();
  for (const file of readdirSync(__dirname)) {
    if (!file.endsWith('.test.ts')) continue;
    const text = readFileSync(resolve(__dirname, file), 'utf8');
    for (const m of text.matchAll(/^\s*\/\/\s*@vitest-environment\s+(\S+)/gm)) {
      named.add(m[1]);
    }
  }
  // `node` is vitest's own default; `happy-dom`, `jsdom` and `edge-runtime`
  // are separate packages.
  named.delete('node');

  it('finds the environments the suite uses', () => {
    expect(named.has('jsdom')).toBe(true);
  });

  for (const env of [...named]) {
    it(`declares ${env} in devDependencies`, () => {
      expect(pkg.devDependencies).toHaveProperty(env);
    });
  }
});
