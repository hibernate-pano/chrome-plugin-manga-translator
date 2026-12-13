/**
 * The offscreen check in the runtime evidence script used to read
 * `topLevel !== false`. When the live probe never ran, `offscreenLive` was
 * `null`, `topLevel` was `null`, and `null !== false` is true — so a run that
 * proved nothing about the transport printed a green check. These tests pin
 * the three-valued verdict: only an explicit `true` passes.
 *
 * The provenance helpers are covered here too, so the evidence JSON's head
 * and lockfile digest cannot silently degrade to a value read from somewhere
 * other than git and `pnpm-lock.yaml`.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  LOCKFILE_NAME,
  isOffscreenProven,
  lockfileSha256,
  offscreenTopLevel,
  parsePorcelain,
  readGitProvenance,
  sha256,
} from '../lib/evidence-provenance.mjs';

const projectRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

describe('offscreen verdict', () => {
  const target = { targetId: 't1', type: 'page', url: 'offscreen.html' };

  it('passes only when a target exists and the live probe says top-level', () => {
    expect(isOffscreenProven([target], { isTopLevel: true })).toBe(true);
  });

  it('fails when the live probe is missing', () => {
    expect(isOffscreenProven([target], null)).toBe(false);
    expect(isOffscreenProven([target], undefined)).toBe(false);
  });

  it('fails when the live probe exists but has no boolean isTopLevel', () => {
    expect(isOffscreenProven([target], {})).toBe(false);
    expect(isOffscreenProven([target], { isTopLevel: null })).toBe(false);
    expect(isOffscreenProven([target], { isTopLevel: 'true' })).toBe(false);
  });

  it('fails when the target is an embedded frame', () => {
    expect(isOffscreenProven([target], { isTopLevel: false })).toBe(false);
  });

  it('fails when no target has the offscreen URL, even with a good probe', () => {
    expect(isOffscreenProven([], { isTopLevel: true })).toBe(false);
  });

  it('keeps the probe three-valued so null can be reported as inconclusive', () => {
    expect(offscreenTopLevel({ isTopLevel: true })).toBe(true);
    expect(offscreenTopLevel({ isTopLevel: false })).toBe(false);
    expect(offscreenTopLevel(null)).toBeNull();
    expect(offscreenTopLevel({})).toBeNull();
  });
});

describe('git provenance', () => {
  it('parses porcelain records, including renames', () => {
    expect(
      parsePorcelain(' M src/a.ts\n?? new.txt\nR  old.ts -> new.ts\n')
    ).toEqual([
      { status: ' M', path: 'src/a.ts' },
      { status: '??', path: 'new.txt' },
      { status: 'R ', path: 'old.ts -> new.ts' },
    ]);
  });

  it('reports the real HEAD and lockfile digest', () => {
    const provenance = readGitProvenance(projectRoot);
    const head = execFileSync('git', ['-C', projectRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const lockBytes = readFileSync(join(projectRoot, LOCKFILE_NAME));
    const expectedLockSha256 = createHash('sha256')
      .update(lockBytes)
      .digest('hex');

    expect(provenance.head).toBe(head);
    expect(provenance.headShort).toBe(head.slice(0, 12));
    expect(provenance.lockfile).toBe(LOCKFILE_NAME);
    expect(provenance.lockfileSha256).toBe(expectedLockSha256);
    expect(provenance.lockfileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Array.isArray(provenance.dirtyFiles)).toBe(true);
    expect(provenance.worktreeClean).toBe(provenance.dirtyFiles.length === 0);
  });

  it('hashes bytes deterministically', () => {
    expect(sha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(lockfileSha256(projectRoot)).toHaveLength(64);
  });
});
