/**
 * Provenance and verdict helpers for `evidence/cws-blue-argon/runtime-offline-ocr.mjs`.
 *
 * The evidence file is only worth something if a reader can tell which source
 * tree produced it. A commit SHA alone is not enough: the dependency versions
 * come from `pnpm-lock.yaml`, so a run against a different lockfile is a
 * different build even when the SHA is unchanged (a dirty worktree, or a
 * `pnpm install` after editing the lockfile).
 *
 * These helpers are separate from the evidence script so the offscreen
 * verdict can be tested without launching Chrome. In particular, "the live
 * state could not be read" must never count as proof: `null` is not `true`.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCKFILE_NAME = 'pnpm-lock.yaml';

/** Hex SHA-256 of a Buffer or string. */
export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

/** Hex SHA-256 of the repository's `pnpm-lock.yaml`. */
export function lockfileSha256(repoRoot) {
  return sha256(readFileSync(join(repoRoot, LOCKFILE_NAME)));
}

/**
 * Parse `git status --porcelain` into `{ status, path }` records.
 *
 * Rename/copy entries are reported as `old -> new`; the path is kept whole so
 * callers that filter known output files can compare either side.
 */
export function parsePorcelain(output) {
  return String(output)
    .split('\n')
    .map(line => line.trimEnd())
    .filter(Boolean)
    .map(line => ({ status: line.slice(0, 2), path: line.slice(3) }));
}

/**
 * What produced this run: the commit, the lockfile digest, and whether the
 * tree was clean. `dirtyFiles` is empty on a clean tree.
 */
export function readGitProvenance(repoRoot) {
  const git = args =>
    execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' }).trim();
  const head = git(['rev-parse', 'HEAD']);
  const dirtyFiles = parsePorcelain(
    git(['status', '--porcelain', '--untracked-files=normal'])
  );
  return {
    head,
    headShort: head.slice(0, 12),
    worktreeClean: dirtyFiles.length === 0,
    dirtyFiles,
    lockfile: LOCKFILE_NAME,
    lockfileSha256: lockfileSha256(repoRoot),
  };
}

/**
 * `true`/`false` from a live offscreen probe, or `null` when the probe never
 * ran (no session) or returned something unusable.
 *
 * This is deliberately three-valued. The caller may print `null` as
 * "inconclusive", but only an explicit `true` may pass the check.
 */
export function offscreenTopLevel(live) {
  if (!live || typeof live !== 'object') return null;
  if (live.isTopLevel === true) return true;
  if (live.isTopLevel === false) return false;
  return null;
}

/**
 * Whether the run proves OCR happened in a top-level offscreen document.
 *
 * Requires both a target with the offscreen URL and a live probe that says
 * the document is top-level. A missing live probe (`null`) is inconclusive,
 * not a pass — the regression this pins was `!== false`, which let a null
 * probe satisfy the assertion.
 */
export function isOffscreenProven(targets, live) {
  return targets.length > 0 && offscreenTopLevel(live) === true;
}
