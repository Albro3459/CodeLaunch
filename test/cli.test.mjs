import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.mjs';

const serverTest = process.platform === 'darwin' ? test : test.skip;

test('version, -v and --version include the commit in a Git checkout', () => {
  const box = sandbox();
  const root = join(import.meta.dirname, '..');
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const commit = existsSync(join(root, '.git'))
    ? execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
    : '';
  const expected = `codelaunch ${version}${commit ? ` (${commit})` : ''}\n`;
  for (const arg of ['version', '-v', '--version']) {
    const { code, stdout } = box.run([arg]);
    assert.equal(code, 0);
    assert.equal(stdout, expected);
  }
});

test('root help lists the client commands on every platform', () => {
  const box = sandbox();
  for (const args of [['help'], ['-h'], ['--help'], []]) {
    const { code, stdout } = box.run(args);
    assert.equal(code, 0);
    assert.match(stdout, /^Usage: codelaunch <command>/);
    assert.match(stdout, /token --url URL \[--direct\]/);
    assert.match(stdout, /call --url URL METHOD \[JSON\]/);
    assert.match(stdout, /skill install --agents\|--claude\|--codex \[--manual-only\]/);
    if (process.platform === 'darwin') {
      assert.match(stdout, /server +Manage the local/);
    } else {
      assert.match(stdout, /Server commands require macOS/);
    }
  }
  const mcp = box.run(['mcp', '--help']);
  assert.equal(mcp.code, 0, mcp.out);
  assert.match(mcp.stdout, /^Usage: codelaunch mcp <command>/);
  assert.doesNotMatch(mcp.stdout, /\bmcp pair\b|\brestart\b/);
});

serverTest('server help lists host commands and pairing options', () => {
  const box = sandbox(null, { fresh: true });
  for (const args of [['--help'], ['stop', '--help'], ['setup', '--help']]) {
    const { code, stdout } = box.run(['server', ...args]);
    assert.equal(code, 0);
    assert.match(stdout, /^Usage: codelaunch server <command>/);
    assert.match(stdout, /mcp pair +Mint a two-minute read-only/);
    assert.match(stdout, /Authorized clients.*codelaunch server -- auth session revoke/);
    assert.match(stdout, /Run stop and restart outside T3/);
    assert.doesNotMatch(stdout, /token --url|skill install/);
  }
});

test('root and MCP client commands leave a fresh home free of server state', () => {
  const box = sandbox(null, { fresh: true });
  assert.equal(box.run(['help']).code, 0);
  assert.equal(box.run(['version']).code, 0);
  assert.equal(box.run(['mcp', '--help']).code, 0);
  const call = box.run(['mcp', 'call', '--url', 'http://127.0.0.1:3773', 'tools/list']);
  assert.equal(call.code, 1, call.out);
  assert.match(call.out, /no MCP token/);
  assert.equal(existsSync(join(box.home, '.codelaunch')), false);
});

test('Linux rejects every server entry point before loading host config', () => {
  const box = sandbox(null, { fresh: true });
  const fixture = join(box.home, 'platform');
  mkdirSync(fixture);
  writeFileSync(join(fixture, 'uname'), '#!/bin/sh\nprintf "Linux\\n"\n', { mode: 0o755 });
  const env = { PATH: `${fixture}:${join(import.meta.dirname, 'fakes')}:${process.env.PATH}` };
  const help = box.run(['help'], env);
  assert.equal(help.code, 0, help.out);
  assert.match(help.stdout, /Server commands require macOS/);
  assert.doesNotMatch(help.stdout, /server +Manage the local/);

  const first = box.run(['server', 'status'], env);
  assert.equal(first.code, 1, first.out);
  assert.equal(existsSync(join(box.home, '.codelaunch')), false);

  box.setConfig({ T3_MODE: 'custom' });
  writeFileSync(join(box.home, '.codelaunch', '.env'), 'echo "host config was loaded" >&2\nexit 99\n');
  for (const args of [['help'], ['version'], ['mcp', '--help']]) {
    assert.equal(box.run(args, env).code, 0);
  }
  for (const args of [['--help'], ['start'], ['status'], ['mcp', 'pair'], ['--', 'auth', 'session', 'list']]) {
    const rejected = box.run(['server', ...args], env);
    assert.equal(rejected.code, 1, rejected.out);
    assert.equal(rejected.stdout, '');
    assert.match(rejected.out, /server commands require macOS/);
    assert.doesNotMatch(rejected.out, /host config was loaded/);
  }
  assert.equal(existsSync(box.runDir), false);
  assert.deepEqual(box.calls(), []);
});

test('old command paths fail with usage without loading the server', () => {
  const box = sandbox(null, { fresh: true });
  for (const args of [
    ['start'], ['stop'], ['restart'], ['setup'], ['status'], ['pair'], ['logs'],
    ['publish'], ['--'], ['mcp', 'pair'], ['skill', 'install'],
  ]) {
    const { code, stdout, out } = box.run(args);
    assert.equal(code, 2, out);
    assert.equal(stdout, '');
    assert.match(out, /Usage: codelaunch/);
  }
  assert.equal(existsSync(join(box.home, '.codelaunch')), false);
});

test('an unknown command prints the usage and fails', () => {
  const { code, stdout, out } = sandbox().run(['launch']);
  assert.equal(code, 2);
  assert.equal(stdout, '');
  assert.match(out, /^Usage: codelaunch <command>/);
});

serverTest('-- passes everything after it to the T3 CLI', () => {
  const box = sandbox();
  const result = box.run(['server', '--', 'auth', 'session', 'list', '--json']);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(box.calls(), ['auth session list --json']);
});

serverTest('setup creates the config once and never overwrites it', () => {
  const box = sandbox(null);
  const env = join(box.home, '.codelaunch', '.env');

  const first = box.run(['server', 'setup']);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /created .*\.codelaunch\/\.env from \.env\.example/);
  assert.equal(readFileSync(env, 'utf8'), readFileSync(join(import.meta.dirname, '..', '.env.example'), 'utf8'));
  assert.equal(statSync(join(box.home, '.codelaunch')).mode & 0o777, 0o700);

  writeFileSync(env, 'T3_MODE=custom\n');
  const second = box.run(['server', 'setup']);
  assert.match(second.out, /config already exists/);
  assert.equal(readFileSync(env, 'utf8'), 'T3_MODE=custom\n');
});

serverTest('logs hide pairing tokens and keep the tunnel log separate', () => {
  const box = sandbox();
  writeFileSync(
    join(box.runDir, 't3-serve.log'),
    [
      'T3 Code server is ready.',
      'Token: SECRET123',
      'Pairing URL: http://127.0.0.1:3773/pair#token=SECRET123',
      'App link: t3code://pair?pairingUrl=http%3A%2F%2F127.0.0.1%3A3773%2Fpair%23token%3DSECRET123',
      '  ██  ██████  ██',
      '  ▀▀▀▀▀▀▀   ▀  ▀',
      '  ▄▄  ▄▄',
      'Connection string: http://127.0.0.1:3773',
      '',
    ].join('\n'),
  );
  writeFileSync(join(box.runDir, 'cloudflared.log'), 'Registered tunnel connection\n');

  const logs = box.run(['server', 'logs']);
  assert.equal(logs.code, 0, logs.out);
  assert.doesNotMatch(logs.out, /SECRET123/);
  assert.match(logs.out, /Token: <hidden>/);
  assert.match(logs.out, /#token=<hidden>/);
  assert.match(logs.out, /token%3D<hidden>/);
  assert.doesNotMatch(logs.out, /█|▀|▄/);
  assert.match(logs.out, /Connection string/);
  assert.doesNotMatch(logs.out, /Registered tunnel connection/);

  const tunnel = box.run(['server', 'logs', 'tunnel']);
  assert.equal(tunnel.stdout, 'Registered tunnel connection\n');
});

serverTest('start refuses without a config', () => {
  const box = sandbox(null);
  const start = box.run(['server', 'start']);
  assert.equal(start.code, 1, start.out);
  assert.match(start.out, /no config at .*\.codelaunch\/\.env\. Run codelaunch server setup/);
  assert.deepEqual(box.calls(), []);
});

serverTest('logs fail when there is no log yet', () => {
  const logs = sandbox().run(['server', 'logs']);
  assert.equal(logs.code, 1);
  assert.match(logs.out, /no log at .*t3-serve\.log yet/);
});
