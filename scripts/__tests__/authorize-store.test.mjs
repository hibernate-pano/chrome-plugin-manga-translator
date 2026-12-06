/**
 * `--check` used to print "the current token works" on every path, including
 * the one where it had skipped the API call for want of an item id. The
 * sentence was true of nothing on that path, and a script that runs
 * `authorize-store --check && publish` could not tell the two apart.
 *
 * These tests pin the three outcomes and, more importantly, the wording:
 *
 *   verified            exit 0, "token works" allowed
 *   refresh-token-only  exit 2, "token works" must be absent
 *   failed              exit 1, "token works" must be absent
 *
 * The network is never reached. `__hooks.request` is the seam, and the last
 * test puts a fake `curl` first on PATH so a future refactor that bypasses
 * the seam leaves a marker file behind instead of passing quietly.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  __hooks,
  __mainRuns,
  readCreds,
  runCheck,
} from '../authorize-store.mjs';

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'authorize-store.mjs'
);

const dirs = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'authorize-store-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop(), { recursive: true, force: true });
  }
});

/** Collects what the run printed, the way the terminal would see it. */
function capture() {
  const lines = [];
  return {
    lines,
    log: line => lines.push(line),
    text: () => lines.join('\n'),
  };
}

function stubRequest(answers) {
  const calls = [];
  const queue = [...answers];
  const request = request => {
    calls.push(request);
    if (queue.length === 0) {
      throw new Error(`unexpected request to ${request.url}`);
    }
    return queue.shift();
  };
  return { request, calls };
}

const TOKEN_OK = {
  status: 200,
  raw: '{"access_token":"ya29.stub"}',
  json: { access_token: 'ya29.stub' },
};

const STATUS_OK = {
  status: 200,
  raw: '{"publishedItemRevisionStatus":{"state":"PUBLISHED"}}',
  json: { publishedItemRevisionStatus: { state: 'PUBLISHED' } },
};

const BASE = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  refreshToken: 'refresh-token',
  proxy: '',
};

describe('readCreds', () => {
  it('reads the MCP shape, and leaves itemId empty when the file has none', () => {
    const dir = tempDir();
    const file = join(dir, 'mcp.json');
    writeFileSync(
      file,
      JSON.stringify({
        mcpServers: {
          'cws-mcp': {
            env: {
              CWS_CLIENT_ID: 'cid',
              CWS_CLIENT_SECRET: 'csecret',
              CWS_REFRESH_TOKEN: 'rtoken',
              CWS_PUBLISHER_ID: 'publisher',
            },
          },
        },
      })
    );

    const { env, slot } = readCreds(file, {});
    expect(env.clientId).toBe('cid');
    expect(env.clientSecret).toBe('csecret');
    expect(env.refreshToken).toBe('rtoken');
    expect(env.publisherId).toBe('publisher');
    expect(env.itemId).toBe('');
    expect(slot.path).toEqual(['mcpServers', 'cws-mcp', 'env']);
  });

  it('reads the flat shape, and takes itemId from the environment', () => {
    const dir = tempDir();
    const file = join(dir, 'creds.json');
    writeFileSync(
      file,
      JSON.stringify({
        CWS_CLIENT_ID: 'cid',
        CWS_CLIENT_SECRET: 'csecret',
        CWS_REFRESH_TOKEN: 'rtoken',
        CWS_PUBLISHER_ID: 'publisher',
      })
    );

    const { env } = readCreds(file, { CWS_ITEM_ID: 'item-from-env' });
    expect(env.clientId).toBe('cid');
    expect(env.publisherId).toBe('publisher');
    // Without the env fallback in readCreds, this value only reaches `--check`
    // through `options.itemId`; a refactor of either path would lose it.
    expect(env.itemId).toBe('item-from-env');
  });
});

describe('runCheck', () => {
  it('reports refresh-token-only, not success, when the item id is missing', async () => {
    const { request } = stubRequest([TOKEN_OK]);
    const previous = __hooks.request;
    __hooks.request = request;
    try {
      const out = capture();
      const result = await runCheck({
        ...BASE,
        publisherId: 'publisher',
        itemId: '',
        log: out.log,
      });
      expect(result).toEqual({ state: 'refresh-token-only', exitCode: 2 });
      expect(out.text()).toContain('refresh token is valid');
      expect(out.text()).toContain('skipped');
      // The missing field has to be named; "no publisher id / item id"
      // collapses two different fixes into one sentence.
      expect(out.text()).toContain('no item id');
      expect(out.text()).not.toContain('publisher id');
      expect(out.text()).not.toContain('token works');
    } finally {
      __hooks.request = previous;
    }
  });

  it('reports failed and exits 1 when the refresh token is refused', async () => {
    const { request } = stubRequest([
      {
        status: 400,
        raw: '{"error":"invalid_grant"}',
        json: { error: 'invalid_grant' },
      },
    ]);
    const previous = __hooks.request;
    __hooks.request = request;
    try {
      const out = capture();
      const result = await runCheck({
        ...BASE,
        publisherId: 'publisher',
        itemId: 'item',
        log: out.log,
      });
      expect(result).toEqual({ state: 'failed', exitCode: 1 });
      expect(out.text()).toContain('invalid_grant');
      expect(out.text()).not.toContain('token works');
    } finally {
      __hooks.request = previous;
    }
  });

  it('reports verified only after a real API read, and prints its status', async () => {
    const { request, calls } = stubRequest([TOKEN_OK, STATUS_OK]);
    const previous = __hooks.request;
    __hooks.request = request;
    try {
      const out = capture();
      const result = await runCheck({
        ...BASE,
        publisherId: 'publisher',
        itemId: 'item',
        log: out.log,
      });
      expect(result).toEqual({ state: 'verified', exitCode: 0 });
      expect(out.text()).toContain('verified');
      expect(out.text()).toContain('HTTP 200');
      expect(out.text()).toContain('published=PUBLISHED');
      // Two calls: the exchange, then the read. One call is not enough to
      // say anything about the token's store permissions.
      expect(calls).toHaveLength(2);
      expect(calls[0].url).toContain('oauth2.googleapis.com/token');
      expect(calls[1].url).toContain('/items/item:fetchStatus');
      expect(calls[1].method).toBe('GET');
    } finally {
      __hooks.request = previous;
    }
  });
});

describe('entry point', () => {
  it('does not run main() on import, and does not reach curl when the hook is substituted', async () => {
    // The guard's whole job: importing this module must not start a flow.
    expect(__mainRuns.count).toBe(0);

    const dir = tempDir();
    const marker = join(dir, 'curl-was-called');
    const fakeBin = join(dir, 'bin');
    execFileSync('mkdir', ['-p', fakeBin]);
    const fakeCurl = join(fakeBin, 'curl');
    writeFileSync(fakeCurl, `#!/bin/sh\ntouch "${marker}"\nexit 1\n`);
    chmodSync(fakeCurl, 0o755);

    const { request } = stubRequest([TOKEN_OK, STATUS_OK]);
    const previous = __hooks.request;
    __hooks.request = request;
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${previousPath}`;
    try {
      const out = capture();
      const result = await runCheck({
        ...BASE,
        publisherId: 'publisher',
        itemId: 'item',
        log: out.log,
      });
      expect(result.state).toBe('verified');
      // If a refactor left `__hooks` exported but stopped calling it, the
      // fake curl would run and leave this file behind.
      expect(existsSync(marker)).toBe(false);
    } finally {
      process.env.PATH = previousPath;
      __hooks.request = previous;
    }
  });

  it('does not leak OAuth values when curl exits with no stderr', () => {
    const dir = tempDir();
    const marker = join(dir, 'curl-was-called');
    const fakeBin = join(dir, 'bin');
    execFileSync('mkdir', ['-p', fakeBin]);
    const fakeCurl = join(fakeBin, 'curl');
    writeFileSync(fakeCurl, `#!/bin/sh\ntouch "${marker}"\nexit 7\n`);
    chmodSync(fakeCurl, 0o755);

    const credsFile = join(dir, 'creds.json');
    writeFileSync(
      credsFile,
      JSON.stringify({
        CWS_CLIENT_ID: 'DEMO_CLIENT_ID_MARKER',
        CWS_CLIENT_SECRET: 'DEMO_SECRET_MARKER',
        CWS_REFRESH_TOKEN: 'DEMO_REFRESH_MARKER',
        CWS_PUBLISHER_ID: 'publisher',
        CWS_ITEM_ID: 'item',
      })
    );

    let output = '';
    let code = 0;
    try {
      output = execFileSync(
        process.execPath,
        [scriptPath, '--check', '--creds', credsFile],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${fakeBin}:${process.env.PATH}`,
          },
        }
      );
    } catch (error) {
      output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      code = error.status;
    }

    expect(existsSync(marker)).toBe(true);
    expect(code).toBe(1);
    expect(output).toContain('curl failed (exit code 7)');
    expect(output).not.toContain('DEMO_CLIENT_ID_MARKER');
    expect(output).not.toContain('DEMO_SECRET_MARKER');
    expect(output).not.toContain('DEMO_REFRESH_MARKER');
    expect(output).not.toContain(
      'client_secret=DEMO_SECRET_MARKER&refresh_token=DEMO_REFRESH_MARKER'
    );
  });

  it("does not inherit curl's stderr into the terminal", () => {
    const dir = tempDir();
    const marker = join(dir, 'curl-was-called');
    const fakeBin = join(dir, 'bin');
    execFileSync('mkdir', ['-p', fakeBin]);
    const fakeCurl = join(fakeBin, 'curl');
    // `-sS` reports curl's own failures on stderr. The script's invariant is
    // that no byte from the child reaches the terminal, so this marker has to
    // be captured and dropped, not inherited. The test above proves our throw
    // text is clean; this one proves the child's bytes are.
    writeFileSync(
      fakeCurl,
      [
        '#!/bin/sh',
        `touch "${marker}"`,
        "printf 'STDERR_MARKER: curl: (7) failed\\n' >&2",
        'exit 7',
      ].join('\n')
    );
    chmodSync(fakeCurl, 0o755);

    const credsFile = join(dir, 'creds.json');
    writeFileSync(
      credsFile,
      JSON.stringify({
        CWS_CLIENT_ID: 'DEMO_CLIENT_ID_MARKER',
        CWS_CLIENT_SECRET: 'DEMO_SECRET_MARKER',
        CWS_REFRESH_TOKEN: 'DEMO_REFRESH_MARKER',
        CWS_PUBLISHER_ID: 'publisher',
        CWS_ITEM_ID: 'item',
      })
    );

    let output = '';
    let code = 0;
    try {
      output = execFileSync(
        process.execPath,
        [scriptPath, '--check', '--creds', credsFile],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${fakeBin}:${process.env.PATH}`,
          },
        }
      );
    } catch (error) {
      output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      code = error.status;
    }

    expect(existsSync(marker)).toBe(true);
    // With `stdio` left at its default, curl's stderr is inherited by the
    // script and arrives here through the pipe — this assertion fails.
    expect(output).not.toContain('STDERR_MARKER');
    expect(code).toBe(1);
    expect(output).toContain('curl failed (exit code 7)');
  });

  it('drives the whole script through the real curl path, so the marker can fire', () => {
    const dir = tempDir();
    const marker = join(dir, 'curl-was-called');
    const fakeBin = join(dir, 'bin');
    execFileSync('mkdir', ['-p', fakeBin]);
    const fakeCurl = join(fakeBin, 'curl');
    writeFileSync(
      fakeCurl,
      [
        '#!/bin/sh',
        `touch "${marker}"`,
        'printf \'{"access_token":"ya29.fake"}\\n200\'',
      ].join('\n')
    );
    chmodSync(fakeCurl, 0o755);

    const credsFile = join(dir, 'creds.json');
    writeFileSync(
      credsFile,
      JSON.stringify({
        CWS_CLIENT_ID: 'cid',
        CWS_CLIENT_SECRET: 'csecret',
        CWS_REFRESH_TOKEN: 'rtoken',
        CWS_PUBLISHER_ID: 'publisher',
      })
    );

    let stdout = '';
    let code = 0;
    try {
      stdout = execFileSync(
        process.execPath,
        [scriptPath, '--check', '--creds', credsFile],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${fakeBin}:${process.env.PATH}`,
            CWS_ITEM_ID: '',
          },
        }
      );
    } catch (error) {
      stdout = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      code = error.status;
    }

    // The fake curl ran: the mechanism that guards the hook test has teeth.
    expect(existsSync(marker)).toBe(true);
    // No item id in the file and none in the environment, so this is the
    // unverified state, and it must not exit 0.
    expect(code).toBe(2);
    expect(stdout).toContain('refresh token is valid');
    expect(stdout).toContain('no item id');
    expect(stdout).not.toContain('token works');
  });
});
