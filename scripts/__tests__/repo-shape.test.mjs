/**
 * The repository's shape, pinned.
 *
 * The root instruction file used to carry a directory tree and a list of
 * directories that do not exist. Those were prose a reader had to trust and a
 * contributor had to remember to update; the tree had already drifted (it
 * omitted `src/lib/` and `src/offscreen/`), and the absence list was easy to
 * contradict silently. Both are now expectations here, so a new top-level
 * source directory or a reintroduced catch-all fails this test and the fix is
 * one line in one file.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every top-level directory under `src/`. Adding one is a deliberate edit. */
const SRC_DIRECTORIES = [
  'background',
  'components',
  'content',
  'lib',
  'offscreen',
  'providers',
  'services',
  'shared',
  'stores',
  'test',
  'utils',
];

/** Manifest icon sizes the toolbar and store need; each must be committed. */
const ICON_SIZES = [16, 32, 48, 64, 128, 256];

describe('repository shape', () => {
  it('src has exactly the documented top-level directories', () => {
    const actual = readdirSync(join(repoRoot, 'src'))
      .filter(name => statSync(join(repoRoot, 'src', name)).isDirectory())
      .sort();
    expect(actual).toEqual([...SRC_DIRECTORIES].sort());
  });

  it('public/icons carries every manifest size', () => {
    const icons = readdirSync(join(repoRoot, 'public/icons'));
    for (const size of ICON_SIZES) {
      expect(icons, `icon${size}.png`).toContain(`icon${size}.png`);
    }
  });

  it('keeps the React and ReactDOM vendor chunks separate', () => {
    const config = readFileSync(join(repoRoot, 'vite.config.ts'), 'utf8');
    // Merging them inlines the DOM renderer into the content script, which
    // uses no React at all — that regression has already shipped once.
    expect(config).toMatch(/'react-vendor':\s*\[/);
    expect(config).toMatch(/'react-dom-vendor':\s*\[/);
    expect(config).not.toMatch(/'react-vendor':\s*\[[^\]]*'react-dom'/);
  });

  it('keeps src/api and src/hooks absent', () => {
    // No catch-all directories: transport code lives in background/,
    // services/ and utils/, and hooks sit next to the components using them.
    for (const absent of ['api', 'hooks']) {
      expect(() => statSync(join(repoRoot, 'src', absent))).toThrow();
    }
  });
});
