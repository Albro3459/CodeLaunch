// Runs a real T3 server in a sandbox with its own HOME and T3 home, on a free
// loopback port in custom/direct mode, with no tunnel and no T3 Connect. It
// pins the package and version the live server runs. Run with npm run test:smoke
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { alive, freePort } from './helpers.mjs';

const root = join(import.meta.dirname, '..');
const cli = join(root, 'bin', 'codelaunch');
const realT3Home = join(homedir(), '.t3');

function tree(pid) {
  const children = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean)
    .map(Number);
  return [pid, ...children.flatMap(tree)];
}

function openPaths(pids) {
  return spawnSync('lsof', ['-Fn', '-p', pids.join(',')], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter((line) => line.startsWith('n/'))
    .map((line) => line.slice(1));
}

test('a real T3 server starts, pairs, serves MCP, restarts and stops in a sandbox', { timeout: 600_000, skip: process.platform !== 'darwin' }, async () => {
  const live = process.env.SMOKE_PACKAGE && process.env.SMOKE_VERSION
    ? ''
    : spawnSync(cli, ['server', 'status'], { encoding: 'utf8' }).stdout;
  const detected = live.match(/Package +(\S+)@[^@,\s]+, running (\S+)/);
  const pkg = process.env.SMOKE_PACKAGE ?? detected?.[1];
  const version = process.env.SMOKE_VERSION ?? detected?.[2];
  assert.ok(pkg && version && version !== 'unknown', 'Start the live server, or set SMOKE_PACKAGE and SMOKE_VERSION');
  const livePid = Number(live.match(/T3 +running, pid (\d+)/)?.[1]) || null;

  const home = mkdtempSync(join(tmpdir(), 'codelaunch-smoke-'));
  const t3Home = join(home, '.t3');
  const runtime = join(realT3Home, 'runtime', 'versions', version);
  if (existsSync(runtime)) {
    mkdirSync(join(t3Home, 'runtime', 'versions'), { recursive: true });
    // An APFS clone takes no extra space and shares nothing with the real T3 home
    execFileSync('cp', ['-cR', runtime, join(t3Home, 'runtime', 'versions', version)]);
  }
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(join(root, 'test', 'fakes', 'caffeinate'), join(bin, 'caffeinate'));

  const port = await freePort();
  mkdirSync(join(home, '.codelaunch'));
  writeFileSync(
    join(home, '.codelaunch', '.env'),
    [
      'T3_MODE=custom',
      'T3_CUSTOM_ACCESS=direct',
      'T3_BIND=loopback',
      `T3_PORT=${port}`,
      `T3_PACKAGE=${pkg}`,
      `T3_VERSION=${version}`,
      'T3_PUBLISH_ACTIVITY=0',
      'T3_CHANNEL_SKIP_CHECK=1',
      '',
    ].join('\n'),
  );

  // Agent shells inherit the live server's settings, so drop them all
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(T3_|T3CODE_|WARP_)/.test(key)),
  );
  Object.assign(env, {
    HOME: home,
    T3CODE_HOME: t3Home,
    // Reuse the downloaded package
    npm_config_cache: join(homedir(), '.npm'),
    PATH: `${bin}:${process.env.PATH}`,
  });
  const run = (args, input) => {
    const result = spawnSync(cli, args, { env, input, encoding: 'utf8', timeout: 180_000 });
    return { code: result.status, out: result.stdout + result.stderr, stdout: result.stdout };
  };
  const serverPid = () => Number(readFileSync(join(home, '.codelaunch', 'run', 't3-serve.pid'), 'utf8'));

  // T3 can print a relay version warning before the JSON
  const connectStatus = run(['server', '--', '--log-level', 'error', 'connect', 'status', '--json']);
  assert.equal(connectStatus.code, 0, 'Could not check T3 Connect status in the sandbox');
  const connect = JSON.parse(connectStatus.stdout);
  assert.equal(connect.authenticated, false, 'The sandbox sees a T3 Connect sign-in, so it is not isolated');
  if (livePid) assert.ok(alive(livePid));

  try {
    const start = run(['server', 'start', '-d']);
    assert.equal(start.code, 0, 'Could not start the sandbox server');
    assert.ok(!/Mint a pairing token|CODE:/.test(start.out), 'Detached start offered pairing');

    const firstTree = tree(serverPid());
    const leaks = openPaths(firstTree).filter((path) => path.startsWith(`${realT3Home}/`));
    assert.deepEqual(leaks, [], 'The sandbox server has files open in the real T3 home');

    // Keep command output out of assertion failures in case it leaks a credential
    const origin = `http://127.0.0.1:${port}`;
    const pairing = run(['server', 'mcp', 'pair']);
    assert.equal(pairing.code, 0, 'Could not create a read-only MCP pairing code in the sandbox');
    assert.ok(/^\S+\n?$/.test(pairing.stdout), 'MCP pair stdout must contain only the code');
    const token = run(['mcp', 'token', '--url', origin], pairing.stdout);
    assert.equal(token.code, 0, 'Could not exchange a pairing code for an MCP token in the sandbox');
    const replay = run(['mcp', 'token', '--url', origin], pairing.stdout);
    assert.equal(replay.code, 1, 'The server accepted the same pairing code twice');

    const mcp = (method, ...args) => run(['mcp', 'call', '--url', origin, method, ...args]);
    const list = mcp('tools/list');
    assert.equal(list.code, 0, 'Could not list MCP tools in the sandbox');
    let result;
    try {
      result = JSON.parse(list.stdout);
    } catch {
      assert.fail('MCP tools/list did not return JSON');
    }
    assert.ok(Array.isArray(result?.tools) && result.tools.some((tool) => tool.name === 't3_thread_list'),
      'MCP tools/list did not include t3_thread_list');

    const listThreads = mcp('tools/call', JSON.stringify({
      name: 't3_thread_list',
      arguments: { allProjects: true, limit: 1 },
    }));
    assert.equal(listThreads.code, 0, 'The read-only client could not list threads');

    const launch = mcp('tools/call', JSON.stringify({
      name: 't3_thread_launch',
      arguments: { scratch: true, title: 'MCP smoke test' },
    }));
    assert.equal(launch.code, 1, 'The read-only client could launch a thread');
    assert.ok(/capability_denied/.test(launch.stdout), 'CodeWarp did not refuse launch at the capability check');

    const sessions = run(['server', '--', 'auth', 'session', 'list', '--json']);
    assert.equal(sessions.code, 0, 'Could not list auth sessions in the sandbox');
    const client = JSON.parse(sessions.stdout).find(({ subject, client }) =>
      subject === 'mcp-client' && client?.label === 'codelaunch');
    assert.ok(client?.sessionId, 'Auth session list did not include the CodeLaunch MCP client');
    assert.deepEqual(client.scopes, ['orchestration:read'], 'CodeWarp granted extra scopes to the MCP client');
    const revoked = run(['server', '--', 'auth', 'session', 'revoke', client.sessionId]);
    assert.equal(revoked.code, 0, 'Could not revoke the CodeLaunch MCP token');
    const afterRevoke = mcp('tools/list');
    assert.equal(afterRevoke.code, 1, 'The MCP server still accepted the revoked token');
    assert.ok(/MCP token/i.test(afterRevoke.out), 'Missing the MCP token renewal hint');

    const pair = run(['server', 'pair', '-d', '5m']);
    assert.equal(pair.code, 0, 'Could not mint a browser pairing code in the sandbox');
    assert.ok(/CODE: +\S+/.test(pair.out), 'Explicit pairing did not print a browser pairing code');
    const localUrl = new RegExp(`1\\. Local +http://127\\.0\\.0\\.1:${port}/pair#token=\\S+`);
    assert.ok(localUrl.test(pair.out), 'Explicit pairing did not print a local URL');

    const status = run(['server', 'status']);
    assert.equal(status.code, 0, status.out);
    assert.match(status.out, new RegExp(`T3 +running, pid ${serverPid()}, started by codelaunch`));
    assert.match(status.out, new RegExp(`Package +${pkg}@${version}, running ${version}`));
    assert.match(status.out, new RegExp(`Listening +127\\.0\\.0\\.1:${port}`));

    const restart = run(['server', 'restart', '-yd', '5m']);
    assert.equal(restart.code, 0, 'Could not restart the sandbox server with pairing');
    assert.ok(/CODE: +\S+/.test(restart.out), 'Detached restart with yes did not print a browser pairing code');
    assert.deepEqual(firstTree.filter(alive), []);
    const secondTree = tree(serverPid());
    assert.notEqual(secondTree[0], firstTree[0]);

    const stop = run(['server', 'stop', '--all']);
    assert.equal(stop.code, 0, stop.out);
    assert.deepEqual(secondTree.filter(alive), []);
  } finally {
    run(['server', 'stop', '--all']);
  }

  if (livePid) assert.ok(alive(livePid), 'The live server stopped');
  // A failed run keeps its sandbox for debugging
  rmSync(home, { recursive: true, force: true });
});
