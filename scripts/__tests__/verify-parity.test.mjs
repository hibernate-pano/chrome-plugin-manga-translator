/**
 * `pnpm verify` and CI must not drift apart.
 *
 * The root instruction file used to spell the pre-PR list out by hand, and it
 * had drifted: it named six commands while CI ran eight, so a contributor
 * could "pass everything" and still be rejected. The list now lives in
 * `package.json` and the workflow, and this test keeps them consistent.
 *
 * They are not identical on purpose. `check-public-build` refuses to package a
 * tree whose build embedded credentials, which is exactly what a local `build`
 * does when `.env` is populated — so it can only run in CI, on a clean
 * checkout. `pnpm verify` is therefore the CI list minus the steps that need
 * that clean environment, in CI's order.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Steps that cannot run locally because they need a credential-free build. */
const CI_ONLY = ['node scripts/check-public-build.mjs'];

/** `pnpm foo && node bar.mjs` → ['pnpm foo', 'node bar.mjs'] */
function splitCommands(script) {
  return script
    .split('&&')
    .map(part => part.trim())
    .filter(Boolean);
}

/** The `run:` lines of one job, in the order the workflow runs them. */
function workflowSteps(jobName) {
  const yml = readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  const lines = yml.split('\n');
  const start = lines.findIndex(line => line === `  ${jobName}:`);
  if (start === -1) throw new Error(`job ${jobName} not found in ci.yml`);

  const steps = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    // A new top-level job starts at two-space indentation.
    if (/^ {2}\S/.test(line)) break;
    const match = /^\s+run: (.+)$/.exec(line);
    if (match) steps.push(match[1].replace(/\s+/g, ' ').trim());
  }
  return steps;
}

describe('verify parity', () => {
  it('pnpm verify is CI’s list, minus the steps that need a clean checkout', () => {
    const scripts = JSON.parse(
      readFileSync(join(repoRoot, 'package.json'), 'utf8')
    ).scripts;
    const local = splitCommands(scripts.verify).map(command =>
      command.replace(/\s+/g, ' ').trim()
    );
    const ci = workflowSteps('verify')
      .filter(command => !command.startsWith('pnpm install'))
      .filter(command => !CI_ONLY.includes(command));

    expect(local).toEqual(ci);
  });

  it('CI still runs the steps pnpm verify cannot', () => {
    // If one of these is dropped from the workflow, this fails rather than
    // quietly shrinking what "verified" means.
    const ci = workflowSteps('verify');
    for (const command of CI_ONLY) {
      expect(ci, command).toContain(command);
    }
  });

  it('every verify step is a script or an existing file', () => {
    const scripts = JSON.parse(
      readFileSync(join(repoRoot, 'package.json'), 'utf8')
    ).scripts;
    for (const command of splitCommands(scripts.verify)) {
      if (command.startsWith('pnpm ')) {
        const name = command.slice('pnpm '.length).split(' ')[0];
        expect(scripts, `pnpm verify calls ${name}`).toHaveProperty(name);
        continue;
      }
      const [, file] = command.split(' ');
      expect(() => readFileSync(join(repoRoot, file), 'utf8')).not.toThrow();
    }
  });
});
