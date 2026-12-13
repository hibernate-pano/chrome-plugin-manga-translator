#!/usr/bin/env node
/**
 * Render `THIRD-PARTY-NOTICES` from the template and `pnpm-lock.yaml`.
 *
 * Why the lockfile and not `node_modules`: the notices file ships inside the
 * store package, and its versions must describe the dependency graph the
 * package was built from. `node_modules` can disagree with the lockfile — an
 * install from an older lockfile, a stale hoisted copy, a checkout where
 * `pnpm install` was never run. That is not hypothetical: the vite row once
 * said 6.4.3 while the lockfile resolved 7.3.8, and the wrong number reached
 * the package.
 *
 * The template owns the prose, the package list and the license mapping; the
 * generator owns every version number and refuses to render when a table row
 * carries a literal version, when a package is missing from the lockfile, or
 * when a declared license has no full text in the template. The full text
 * matters because the package carries no separate LICENSE files: the notices
 * file is the only copy the user receives.
 *
 * Usage:
 *   node scripts/generate-third-party-notices.mjs            # write the file
 *   node scripts/generate-third-party-notices.mjs --check    # fail if stale
 *   node scripts/generate-third-party-notices.mjs --root dir # fixture tree
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const NOTICE_TEMPLATE_NAME = 'THIRD-PARTY-NOTICES.tmpl';
export const NOTICE_OUTPUT_NAME = 'THIRD-PARTY-NOTICES';
export const LOCKFILE_NAME = 'pnpm-lock.yaml';

const OUTPUT_HEADER = `THIRD-PARTY NOTICES

Generated from ${NOTICE_TEMPLATE_NAME} by
scripts/generate-third-party-notices.mjs. Edit the template, not this file.
`;

/**
 * The licenses the template must carry in full.
 *
 * A package added with a new license fails the render until its full text is
 * added here and in the template — that is the point. The markers are the
 * phrases that only occur in the license body, not in the table's short
 * `MIT` / `Apache-2.0` / `ISC` label.
 */
const LICENSE_TEXTS = {
  MIT: {
    heading: '## MIT License',
    markers: [
      'MIT License',
      'Permission is hereby granted, free of charge, to any person obtaining a copy',
    ],
  },
  'Apache-2.0': {
    heading: '## Apache License 2.0',
    markers: [
      'Apache License',
      'Version 2.0, January 2004',
      'TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION',
    ],
  },
  ISC: {
    heading: '## ISC License',
    markers: [
      'ISC License',
      'Permission to use, copy, modify, and/or distribute this software',
    ],
  },
};

/**
 * Map package name -> set of versions found in the lockfile.
 *
 * Only the `packages:` and `snapshots:` sections carry resolved package keys.
 * A package may appear in both; peer suffixes (`vite@7.3.8(@types/node@…)`)
 * are stripped, and the two sections contribute the same version.
 */
export function parseLockfileVersions(lockfileText) {
  const versions = new Map();
  let section = null;
  for (const line of lockfileText.split('\n')) {
    if (/^\S/.test(line)) {
      const topLevel = /^([A-Za-z][A-Za-z0-9_-]*):\s*$/.exec(line);
      section = topLevel ? topLevel[1] : null;
      continue;
    }
    if (section !== 'packages' && section !== 'snapshots') continue;
    const match =
      /^ {2}'?((?:@[^/'\s]+\/)?[^@'\s]+)@([^:'\s()]+)(?:\([^)]*\))?'?:\s*$/.exec(
        line
      );
    if (!match) continue;
    const [, name, version] = match;
    if (!versions.has(name)) versions.set(name, new Set());
    versions.get(name).add(version);
  }
  return versions;
}

/** The single resolved version of `name`, or a descriptive failure. */
export function resolveVersion(versions, name) {
  const found = versions.get(name);
  if (!found || found.size === 0) {
    throw new Error(
      `[notices] ${name} is listed in ${NOTICE_TEMPLATE_NAME} but not in ${LOCKFILE_NAME}`
    );
  }
  if (found.size > 1) {
    throw new Error(
      `[notices] ${name} resolves to multiple versions in ${LOCKFILE_NAME} (${[...found].sort().join(', ')}); the notices file needs one unambiguous version`
    );
  }
  return [...found][0];
}

/**
 * Read the package table out of the template.
 *
 * Every row's Version cell must be a `{{version:<name>}}` placeholder. A
 * literal version is exactly how the vite row drifted; refusing it here means
 * a hand-edited number cannot survive a render.
 */
export function parseNoticeTable(template) {
  const lines = template.split('\n');
  const headerIndex = lines.findIndex(
    line => line.trim() === '| Package | Version | License |'
  );
  if (headerIndex === -1) {
    throw new Error(
      `[notices] ${NOTICE_TEMPLATE_NAME} has no "| Package | Version | License |" table`
    );
  }
  const rows = [];
  for (let index = headerIndex + 2; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.startsWith('|')) break;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map(cell => cell.trim());
    if (cells.length !== 3) {
      throw new Error(
        `[notices] malformed table row in ${NOTICE_TEMPLATE_NAME}: ${line}`
      );
    }
    const nameMatch = /^`([^`]+)`/.exec(cells[0]);
    if (!nameMatch) {
      throw new Error(
        `[notices] table row has no backticked package name: ${line}`
      );
    }
    const name = nameMatch[1];
    const placeholder = `{{version:${name}}}`;
    if (cells[1] !== placeholder) {
      throw new Error(
        `[notices] the Version cell for ${name} must be ${placeholder} (read from ${LOCKFILE_NAME}), found "${cells[1]}"`
      );
    }
    rows.push({ name, license: cells[2] });
  }
  if (rows.length === 0) {
    throw new Error(
      `[notices] the package table in ${NOTICE_TEMPLATE_NAME} is empty`
    );
  }
  return rows;
}

/**
 * Fail unless every license named in the table has its full text in the
 * rendered file. The store package carries no separate LICENSE files, so a
 * missing section means the license text does not ship at all.
 */
function assertLicenseTexts(rendered, rows) {
  const licenses = [...new Set(rows.map(row => row.license))].sort();
  for (const license of licenses) {
    const spec = LICENSE_TEXTS[license];
    if (!spec) {
      throw new Error(
        `[notices] no full license text is configured for ${license}; add it to ${NOTICE_TEMPLATE_NAME} and LICENSE_TEXTS`
      );
    }
    if (!rendered.includes(spec.heading)) {
      throw new Error(
        `[notices] ${license} is used by a package but ${NOTICE_TEMPLATE_NAME} has no "${spec.heading}" section`
      );
    }
    for (const marker of spec.markers) {
      if (!rendered.includes(marker)) {
        throw new Error(
          `[notices] the ${license} section is missing the marker "${marker}"; the full text must ship with the package`
        );
      }
    }
  }
}

/** Render the notices file from template text and lockfile text. */
export function renderNotices({ template, lockfileText }) {
  const versions = parseLockfileVersions(lockfileText);
  const rows = parseNoticeTable(template);

  const body = template.replace(/\{\{version:([^}]+)\}\}/g, (_token, name) =>
    resolveVersion(versions, name)
  );
  if (body.includes('{{version:')) {
    throw new Error(
      `[notices] unresolved version placeholder remains after rendering: ${body.match(/\{\{version:[^}]+\}\}/)?.[0]}`
    );
  }
  assertLicenseTexts(body, rows);

  return `${OUTPUT_HEADER}\n${body}`;
}

/** Render the notices file for a checkout rooted at `root`. */
export function generateNotices(root = projectRoot) {
  const template = readFileSync(join(root, NOTICE_TEMPLATE_NAME), 'utf8');
  const lockfileText = readFileSync(join(root, LOCKFILE_NAME), 'utf8');
  return renderNotices({ template, lockfileText });
}

/** Compare the rendered file with the committed one. */
export function noticesAreCurrent(root = projectRoot) {
  const outputPath = join(root, NOTICE_OUTPUT_NAME);
  if (!existsSync(outputPath)) return false;
  return readFileSync(outputPath, 'utf8') === generateNotices(root);
}

function parseArgs(argv) {
  const options = { root: projectRoot, check: false };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--check') options.check = true;
    else if (argv[index] === '--root') options.root = resolve(argv[++index]);
    else throw new Error(`[notices] unknown argument: ${argv[index]}`);
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.check) {
    if (!noticesAreCurrent(options.root)) {
      console.error(
        `[notices] ${NOTICE_OUTPUT_NAME} is out of date; run \`pnpm notices\` and commit the result`
      );
      return 1;
    }
    console.log(
      `[notices] ${NOTICE_OUTPUT_NAME} matches ${NOTICE_TEMPLATE_NAME} + ${LOCKFILE_NAME}`
    );
    return 0;
  }
  const rendered = generateNotices(options.root);
  writeFileSync(join(options.root, NOTICE_OUTPUT_NAME), rendered);
  console.log(
    `[notices] wrote ${NOTICE_OUTPUT_NAME} from ${NOTICE_TEMPLATE_NAME} + ${LOCKFILE_NAME}`
  );
  return 0;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  process.exit(main(process.argv.slice(2)));
}
