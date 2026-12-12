/**
 * The notices file ships inside the store package, so its version numbers are
 * part of the artifact. They must come from `pnpm-lock.yaml`, never from
 * `node_modules`: the vite row once said 6.4.3 while the lockfile resolved
 * 7.3.8, because the installed tree disagreed with the lockfile.
 *
 * The fixture test is the regression pin. It puts a deliberately wrong
 * version in `node_modules/react/package.json` and the right one in
 * `pnpm-lock.yaml`; a generator that reads the installed tree renders 0.0.1
 * and fails here.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NOTICE_OUTPUT_NAME,
  NOTICE_TEMPLATE_NAME,
  generateNotices,
  noticesAreCurrent,
  parseLockfileVersions,
  parseNoticeTable,
  renderNotices,
  resolveVersion,
} from '../generate-third-party-notices.mjs';

const projectRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

const workdirs = [];
afterEach(() => {
  while (workdirs.length > 0) {
    rmSync(workdirs.pop(), { recursive: true, force: true });
  }
});

const MINIMAL_TEMPLATE = `Manga Translator fixture.

| Package | Version | License |
| --- | --- | --- |
| \`react\` | {{version:react}} | MIT |

## MIT License

\`\`\`text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
\`\`\`
`;

function lockfileWith(version) {
  return `lockfileVersion: '9.0'

packages:

  react@${version}:
    resolution: {integrity: sha512-fixture}

snapshots:

  react@${version}:
    resolution: {integrity: sha512-fixture}
`;
}

/**
 * A checkout where the lockfile and the installed tree disagree. Only a
 * generator that reads the lockfile renders `lockfileVersion`.
 */
function makeFixture({
  lockfileVersion = '9.9.9',
  installedVersion = '0.0.1',
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mt-notices-'));
  workdirs.push(root);
  writeFileSync(join(root, 'pnpm-lock.yaml'), lockfileWith(lockfileVersion));
  writeFileSync(join(root, NOTICE_TEMPLATE_NAME), MINIMAL_TEMPLATE);
  mkdirSync(join(root, 'node_modules', 'react'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules', 'react', 'package.json'),
    `${JSON.stringify({ name: 'react', version: installedVersion }, null, 2)}\n`
  );
  return root;
}

describe('lockfile versions', () => {
  const versions = parseLockfileVersions(
    readFileSync(join(projectRoot, 'pnpm-lock.yaml'), 'utf8')
  );

  it('reads exact versions from the packages/snapshots sections', () => {
    expect(resolveVersion(versions, 'react')).toBe('18.3.1');
    expect(resolveVersion(versions, 'vite')).toBe('7.3.8');
    expect(resolveVersion(versions, '@radix-ui/react-slider')).toBe('1.3.6');
    expect(resolveVersion(versions, '@tesseract.js-data/eng')).toBe('1.0.0');
  });

  it('does not mistake importer specifiers for resolved versions', () => {
    // The importer section says `vite: ^7.3.8`; only the package key is a
    // resolved version, and a caret is not one.
    expect(resolveVersion(versions, 'vite')).not.toContain('^');
  });

  it('reports a package that is absent instead of inventing a version', () => {
    expect(() => resolveVersion(versions, 'not-a-real-package')).toThrow(
      /not in pnpm-lock\.yaml/
    );
  });
});

describe('notices template', () => {
  it('has a version placeholder in every table row', () => {
    const rows = parseNoticeTable(
      readFileSync(join(projectRoot, NOTICE_TEMPLATE_NAME), 'utf8')
    );
    expect(rows.length).toBeGreaterThan(20);
    expect(rows).toContainEqual({ name: 'vite', license: 'MIT' });
    expect(rows).toContainEqual({
      name: 'tesseract.js',
      license: 'Apache-2.0',
    });
  });

  it('rejects a literal version, which is how the vite row drifted', () => {
    const template = MINIMAL_TEMPLATE.replace('{{version:react}}', '6.4.3');
    expect(() =>
      renderNotices({ template, lockfileText: lockfileWith('9.9.9') })
    ).toThrow(/must be \{\{version:react\}\}/);
  });

  it('rejects a package missing from the lockfile', () => {
    const template = MINIMAL_TEMPLATE.replaceAll('react', 'preact');
    expect(() =>
      renderNotices({ template, lockfileText: lockfileWith('9.9.9') })
    ).toThrow(/preact is listed .* but not in pnpm-lock\.yaml/);
  });

  it('rejects a license with no full text in the template', () => {
    const template = MINIMAL_TEMPLATE.replace('| MIT |', '| BSD-3-Clause |');
    expect(() =>
      renderNotices({ template, lockfileText: lockfileWith('9.9.9') })
    ).toThrow(/no full license text is configured for BSD-3-Clause/);
  });
});

describe('generation source', () => {
  it('uses the lockfile version, not the installed one', () => {
    const root = makeFixture({
      lockfileVersion: '9.9.9',
      installedVersion: '0.0.1',
    });
    const rendered = generateNotices(root);

    expect(rendered).toContain('| `react` | 9.9.9 | MIT |');
    expect(rendered).not.toContain('0.0.1');
  });

  it('matches the committed notices file', () => {
    expect(generateNotices(projectRoot)).toBe(
      readFileSync(join(projectRoot, NOTICE_OUTPUT_NAME), 'utf8')
    );
    expect(noticesAreCurrent(projectRoot)).toBe(true);
  });

  it('ships the full license texts, since the package has no LICENSE files', () => {
    const rendered = generateNotices(projectRoot);
    for (const marker of [
      '## Apache License 2.0',
      'TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION',
      '## MIT License',
      'Permission is hereby granted, free of charge',
      '## ISC License',
      'Permission to use, copy, modify, and/or distribute this software',
    ]) {
      expect(rendered).toContain(marker);
    }
  });

  it('detects a tampered output file in --check mode', () => {
    const root = makeFixture();
    writeFileSync(join(root, NOTICE_OUTPUT_NAME), 'stale\n');
    expect(noticesAreCurrent(root)).toBe(false);
    expect(existsSync(join(root, NOTICE_OUTPUT_NAME))).toBe(true);
  });
});
