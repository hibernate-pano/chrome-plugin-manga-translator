/**
 * The repository's shape, pinned.
 *
 * The root instruction file used to carry a directory tree and a list of
 * things that do not exist ("there is no src/api/ or src/hooks/"). Both were
 * prose that a reader had to trust and a contributor had to remember to
 * update; both had already drifted (the tree omitted `src/lib/` and
 * `src/offscreen/`). The tree is now this test's expectation, so a new
 * top-level source directory fails here and the fix is one line in one file.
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

  it('does not reintroduce the directories the instructions say are absent', () => {
    for (const absent of ['api', 'hooks']) {
      expect(() => statSync(join(repoRoot, 'src', absent))).toThrow();
    }
  });
});
