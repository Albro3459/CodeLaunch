import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.mjs';

test('version, -v and --version print the version and commit', () => {
  const box = sandbox();
  const outputs = ['version', '-v', '--version'].map((arg) => box.run([arg]));
  for (const { code, stdout } of outputs) {
    assert.equal(code, 0);
    assert.match(stdout, /^codelaunch \d+\.\d+\.\d+ \([0-9a-f]+\)\n$/);
  }
  assert.equal(new Set(outputs.map(({ stdout }) => stdout)).size, 1);
});

test('help, -h, --help and no command print the usage', () => {
  const box = sandbox();
  for (const args of [['help'], ['-h'], ['--help'], [], ['stop', '--help'], ['setup', '--help']]) {
    const { code, stdout } = box.run(args);
    assert.equal(code, 0);
    assert.match(stdout, /^Usage: codelaunch <command>/);
    assert.match(stdout, /mcp pair\b/);
    assert.match(stdout, /mcp token --url URL \[--direct\]/);
    assert.match(stdout, /mcp call --url URL METHOD \[JSON\]/);
    assert.match(stdout, /skill install/);
    assert.match(stdout, /Authorized clients.*codelaunch -- auth session revoke/);
    assert.match(stdout, /Run stop and restart outside T3/);
  }
});

test('an unknown command prints the usage and fails', () => {
  const { code, stdout, out } = sandbox().run(['launch']);
  assert.equal(code, 2);
  assert.equal(stdout, '');
  assert.match(out, /^Usage: codelaunch <command>/);
});

test('-- passes everything after it to the T3 CLI', () => {
  const box = sandbox();
  const result = box.run(['--', 'auth', 'session', 'list', '--json']);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(box.calls(), ['auth session list --json']);
});

test('setup creates the config once and never overwrites it', () => {
  const box = sandbox(null);
  const env = join(box.home, '.codelaunch', '.env');

  const first = box.run(['setup']);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /created .*\.codelaunch\/\.env from \.env\.example/);
  assert.equal(readFileSync(env, 'utf8'), readFileSync(join(import.meta.dirname, '..', '.env.example'), 'utf8'));
  assert.equal(statSync(join(box.home, '.codelaunch')).mode & 0o777, 0o700);

  writeFileSync(env, 'T3_MODE=custom\n');
  const second = box.run(['setup']);
  assert.match(second.out, /config already exists/);
  assert.equal(readFileSync(env, 'utf8'), 'T3_MODE=custom\n');
});

test('skill install links into the skills folders that exist and replaces a stale link', () => {
  const box = sandbox();
  const claude = join(box.home, '.claude', 'skills');
  const codex = join(box.home, '.codex', 'skills');
  const claudeLink = join(claude, 'codelaunch-mcp');
  const codexLink = join(codex, 'codelaunch-mcp');
  const target = realpathSync(join(import.meta.dirname, '..', 'skills', 'codelaunch-mcp'));
  mkdirSync(claude, { recursive: true });

  const first = box.run(['skill', 'install']);
  assert.equal(first.code, 0, first.out);
  assert.ok(lstatSync(claudeLink).isSymbolicLink());
  assert.equal(realpathSync(claudeLink), target);
  assert.equal(existsSync(codex), false);

  mkdirSync(codex, { recursive: true });
  symlinkSync(join(box.home, 'old-skill'), codexLink);
  const second = box.run(['skill', 'install']);
  assert.equal(second.code, 0, second.out);
  assert.ok(lstatSync(codexLink).isSymbolicLink());
  assert.equal(realpathSync(codexLink), target);
  assert.equal(realpathSync(claudeLink), target);
});

test('skill install preserves a real skill folder', () => {
  const box = sandbox();
  const skill = join(box.home, '.codex', 'skills', 'codelaunch-mcp');
  const file = join(skill, 'SKILL.md');
  mkdirSync(skill, { recursive: true });
  writeFileSync(file, 'My skill\n');

  const result = box.run(['skill', 'install']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /refus/i);
  assert.ok(lstatSync(skill).isDirectory());
  assert.equal(readFileSync(file, 'utf8'), 'My skill\n');
});

test('logs hide pairing tokens and keep the tunnel log separate', () => {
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

  const logs = box.run(['logs']);
  assert.equal(logs.code, 0, logs.out);
  assert.doesNotMatch(logs.out, /SECRET123/);
  assert.match(logs.out, /Token: <hidden>/);
  assert.match(logs.out, /#token=<hidden>/);
  assert.match(logs.out, /token%3D<hidden>/);
  assert.doesNotMatch(logs.out, /█|▀|▄/);
  assert.match(logs.out, /Connection string/);
  assert.doesNotMatch(logs.out, /Registered tunnel connection/);

  const tunnel = box.run(['logs', 'tunnel']);
  assert.equal(tunnel.stdout, 'Registered tunnel connection\n');
});

test('start refuses without a config', () => {
  const box = sandbox(null);
  const start = box.run(['start']);
  assert.equal(start.code, 1, start.out);
  assert.match(start.out, /no config at .*\.codelaunch\/\.env\. Run codelaunch setup/);
  assert.deepEqual(box.calls(), []);
});

test('logs fail when there is no log yet', () => {
  const logs = sandbox().run(['logs']);
  assert.equal(logs.code, 1);
  assert.match(logs.out, /no log at .*t3-serve\.log yet/);
});
