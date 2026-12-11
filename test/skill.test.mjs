import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, symlinkSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.mjs';

const install = ['mcp', 'skill', 'install'];
const root = join(import.meta.dirname, '..');
const automatic = realpathSync(join(root, 'skills', 'codelaunch-mcp'));
const manual = realpathSync(join(root, 'skills', 'manual', 'codelaunch-mcp'));

// Skills folders with the Claude Code and Codex homes at their defaults
function folders(home) {
  const agents = join(home, '.agents', 'skills');
  const claude = join(home, '.claude', 'skills');
  const codex = join(home, '.codex', 'skills');
  return {
    agents,
    claude,
    codex,
    agentsSkill: join(agents, 'codelaunch-mcp'),
    claudeSkill: join(claude, 'codelaunch-mcp'),
    codexSkill: join(codex, 'codelaunch-mcp'),
  };
}

function writeSkill(dir, text) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), text);
}

function lines(...output) {
  return output.map((line) => `${line}\n`).join('');
}

test('skill help explains the targets and usage errors print it', () => {
  const box = sandbox();
  for (const args of [['mcp', 'skill', '--help'], [...install, '--help']]) {
    const result = box.run(args);
    assert.equal(result.code, 0, result.out);
    assert.match(result.stdout, /^Usage: codelaunch mcp skill install --agents\|--claude\|--codex \[--manual-only\]/);
    assert.match(result.stdout, /--agents +Claude Code and Codex\./);
  }
  for (const args of [
    [], ['--manual-only'], ['--agents', '--claude'], ['--codex', '--codex'], ['--force'],
    ['--claude', '--path', box.home],
  ]) {
    const result = box.run([...install, ...args]);
    assert.equal(result.code, 2, result.out);
    assert.equal(result.stdout, '');
    assert.match(result.out, /^Usage: codelaunch mcp skill install --agents\|--claude\|--codex/);
  }
  assert.deepEqual(readdirSync(box.home), ['.codelaunch']);
});

test('--agents installs in ~/.agents, links Claude Code to it and removes the legacy Codex copy', () => {
  const box = sandbox();
  const { agents, claude, codex, agentsSkill, claudeSkill, codexSkill } = folders(box.home);
  mkdirSync(join(box.home, '.claude'));
  writeSkill(codexSkill, 'Old copy\n');

  const result = box.run([...install, '--agents']);
  assert.equal(result.code, 0, result.out);
  assert.equal(result.stdout, lines(
    `installed ${agentsSkill} -> ${automatic}`,
    `linked ${claudeSkill} -> ${agentsSkill}`,
    `removed ${codexSkill}`,
  ));
  assert.equal(readlinkSync(agentsSkill), automatic);
  assert.equal(readlinkSync(claudeSkill), agentsSkill);
  assert.deepEqual(readdirSync(agents), ['codelaunch-mcp']);
  assert.deepEqual(readdirSync(claude), ['codelaunch-mcp']);
  assert.deepEqual(readdirSync(codex), []);
});

test('--claude installs in Claude Code skills and removes the ~/.agents and legacy Codex copies', () => {
  const box = sandbox();
  const { agents, claude, codex, agentsSkill, claudeSkill, codexSkill } = folders(box.home);
  writeSkill(claudeSkill, 'Old copy\n');
  mkdirSync(agents, { recursive: true });
  symlinkSync(automatic, agentsSkill);
  mkdirSync(codex, { recursive: true });
  symlinkSync(join(box.home, 'missing-skill'), codexSkill);

  const result = box.run([...install, '--claude', '--manual-only']);
  assert.equal(result.code, 0, result.out);
  assert.equal(result.stdout, lines(
    `installed ${claudeSkill} -> ${manual}`,
    `removed ${agentsSkill}`,
    `removed ${codexSkill}`,
  ));
  assert.equal(readlinkSync(claudeSkill), manual);
  assert.deepEqual(readdirSync(claude), ['codelaunch-mcp']);
  assert.deepEqual(readdirSync(agents), []);
  assert.deepEqual(readdirSync(codex), []);
});

test('--codex installs in ~/.agents without a Claude Code link and removes the other copies', () => {
  const box = sandbox();
  const { agents, claude, codex, agentsSkill, claudeSkill, codexSkill } = folders(box.home);
  mkdirSync(claude, { recursive: true });
  symlinkSync(agentsSkill, claudeSkill);
  writeSkill(codexSkill, 'Old copy\n');

  const result = box.run([...install, '--codex']);
  assert.equal(result.code, 0, result.out);
  assert.equal(result.stdout, lines(
    `installed ${agentsSkill} -> ${automatic}`,
    `removed ${claudeSkill}`,
    `removed ${codexSkill}`,
  ));
  assert.equal(readlinkSync(agentsSkill), automatic);
  assert.deepEqual(readdirSync(agents), ['codelaunch-mcp']);
  assert.deepEqual(readdirSync(claude), []);
  assert.deepEqual(readdirSync(codex), []);
});

test('install replaces an existing folder or link in place and leaves the old link target alone', () => {
  const box = sandbox();
  const { agentsSkill, claudeSkill } = folders(box.home);
  const oldSkill = join(box.home, 'old-skill');
  writeSkill(agentsSkill, 'My copy\n');
  writeSkill(oldSkill, 'Old skill\n');
  mkdirSync(join(box.home, '.claude', 'skills'), { recursive: true });
  symlinkSync(oldSkill, claudeSkill);

  const first = box.run([...install, '--agents']);
  assert.equal(first.code, 0, first.out);
  assert.equal(readlinkSync(agentsSkill), automatic);
  assert.equal(readlinkSync(claudeSkill), agentsSkill);
  assert.deepEqual(readdirSync(oldSkill), ['SKILL.md']);
  assert.equal(readFileSync(join(oldSkill, 'SKILL.md'), 'utf8'), 'Old skill\n');

  const second = box.run([...install, '--agents', '--manual-only']);
  assert.equal(second.code, 0, second.out);
  assert.equal(readlinkSync(agentsSkill), manual);
  assert.equal(readlinkSync(claudeSkill), agentsSkill);
  assert.equal(realpathSync(claudeSkill), manual);
});

test('a missing Claude Code home fails --claude, skips the --agents link and is never created', () => {
  const box = sandbox();
  const { agents, codexSkill } = folders(box.home);
  const claudeHome = join(box.home, '.claude');
  const configDir = join(box.home, 'claude-config');
  writeSkill(codexSkill, 'Old copy\n');

  for (const [env, home] of [[{}, claudeHome], [{ CLAUDE_CONFIG_DIR: configDir }, configDir]]) {
    const result = box.run([...install, '--claude'], env);
    assert.equal(result.code, 1, result.out);
    assert.equal(result.stdout, '');
    assert.equal(result.out, `no Claude Code home at ${home}\n`);
  }
  assert.equal(existsSync(join(box.home, '.agents')), false);
  assert.equal(readFileSync(join(codexSkill, 'SKILL.md'), 'utf8'), 'Old copy\n');

  const result = box.run([...install, '--agents']);
  assert.equal(result.code, 0, result.out);
  assert.equal(result.stdout, lines(
    `installed ${join(agents, 'codelaunch-mcp')} -> ${automatic}`,
    `skipped Claude Code link: no Claude Code home at ${claudeHome}`,
    `removed ${codexSkill}`,
  ));
  assert.equal(existsSync(claudeHome), false);
  assert.equal(existsSync(configDir), false);
});

test('--agents and --codex never create the Claude Code or Codex home', () => {
  const box = sandbox();
  for (const target of ['--agents', '--codex']) {
    const result = box.run([...install, target]);
    assert.equal(result.code, 0, result.out);
  }
  assert.deepEqual(readdirSync(box.home).sort(), ['.agents', '.codelaunch']);
});

test('install follows CLAUDE_CONFIG_DIR and a CODEX_HOME whose skills folder is a link', () => {
  const box = sandbox();
  const defaults = folders(box.home);
  const claudeHome = join(box.home, 'claude-config');
  const claudeSkill = join(claudeHome, 'skills', 'codelaunch-mcp');
  // T3 Code runs Codex with a shadow home whose skills folder links to ~/.codex/skills
  const codexHome = join(box.home, 't3', 'codex');
  writeSkill(defaults.claudeSkill, 'Default Claude copy\n');
  writeSkill(defaults.codexSkill, 'Legacy copy\n');
  writeSkill(join(defaults.codex, '.system', 'skill-creator'), 'System skill\n');
  mkdirSync(claudeHome);
  mkdirSync(codexHome, { recursive: true });
  symlinkSync(defaults.codex, join(codexHome, 'skills'));

  const result = box.run([...install, '--agents'], { CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome });
  assert.equal(result.code, 0, result.out);
  assert.equal(result.stdout, lines(
    `installed ${defaults.agentsSkill} -> ${automatic}`,
    `linked ${claudeSkill} -> ${defaults.agentsSkill}`,
    `removed ${join(codexHome, 'skills', 'codelaunch-mcp')}`,
  ));
  assert.equal(readlinkSync(claudeSkill), defaults.agentsSkill);
  assert.ok(lstatSync(join(codexHome, 'skills')).isSymbolicLink());
  assert.deepEqual(readdirSync(defaults.codex), ['.system']);
  assert.equal(readFileSync(join(defaults.codex, '.system', 'skill-creator', 'SKILL.md'), 'utf8'), 'System skill\n');
  assert.equal(readFileSync(join(defaults.claudeSkill, 'SKILL.md'), 'utf8'), 'Default Claude copy\n');
});

test('every target leaves unrelated skills folder entries alone', () => {
  const box = sandbox();
  const { agents, claude, codex } = folders(box.home);
  const unrelated = [
    join(agents, 'other-skill'),
    join(agents, 'codelaunch-mcp-old'),
    join(claude, 'synced', 'style'),
    join(claude, '.trash', 'codelaunch-mcp'),
    join(claude, 'other-skill'),
    join(codex, '.system', 'skill-creator'),
    join(codex, 'other-skill'),
  ];
  for (const dir of unrelated) writeSkill(dir, `${dir}\n`);

  for (const target of ['--agents', '--claude', '--codex', '--agents']) {
    const result = box.run([...install, target]);
    assert.equal(result.code, 0, result.out);
    for (const dir of unrelated) {
      assert.equal(readFileSync(join(dir, 'SKILL.md'), 'utf8'), `${dir}\n`);
    }
  }
  assert.deepEqual(readdirSync(agents).sort(), ['codelaunch-mcp', 'codelaunch-mcp-old', 'other-skill']);
  assert.deepEqual(readdirSync(claude).sort(), ['.trash', 'codelaunch-mcp', 'other-skill', 'synced']);
  assert.deepEqual(readdirSync(codex).sort(), ['.system', 'other-skill']);
});

test('install keeps one working copy when skills folders lead to each other', () => {
  const box = sandbox();
  const { agents, claude, codex, agentsSkill, claudeSkill } = folders(box.home);
  mkdirSync(agents, { recursive: true });
  mkdirSync(join(box.home, '.claude'));
  mkdirSync(join(box.home, '.codex'));
  symlinkSync('../.agents/skills', claude);
  symlinkSync(claude, codex);

  const expected = {
    '--agents': lines(
      `installed ${agentsSkill} -> ${automatic}`,
      `skipped Claude Code link: ${claude} leads to ${agents}`,
    ),
    '--claude': lines(`installed ${claudeSkill} -> ${automatic}`),
    '--codex': lines(`installed ${agentsSkill} -> ${automatic}`),
  };
  for (const [target, stdout] of Object.entries(expected)) {
    const result = box.run([...install, target]);
    assert.equal(result.code, 0, result.out);
    assert.equal(result.stdout, stdout);
    assert.equal(readlinkSync(agentsSkill), automatic);
    assert.deepEqual(readdirSync(agents), ['codelaunch-mcp']);
  }
});

test('install keeps the Claude Code copy when Codex\'s legacy skills folder links to it', () => {
  const box = sandbox();
  const { agents, claude, codex, agentsSkill, claudeSkill } = folders(box.home);
  mkdirSync(claude, { recursive: true });
  mkdirSync(join(box.home, '.codex'));
  symlinkSync(claude, codex);

  const agentsResult = box.run([...install, '--agents']);
  assert.equal(agentsResult.code, 0, agentsResult.out);
  assert.equal(agentsResult.stdout, lines(
    `installed ${agentsSkill} -> ${automatic}`,
    `linked ${claudeSkill} -> ${agentsSkill}`,
  ));
  assert.equal(readlinkSync(claudeSkill), agentsSkill);

  const claudeResult = box.run([...install, '--claude']);
  assert.equal(claudeResult.code, 0, claudeResult.out);
  assert.equal(claudeResult.stdout, lines(
    `installed ${claudeSkill} -> ${automatic}`,
    `removed ${agentsSkill}`,
  ));
  assert.equal(readlinkSync(claudeSkill), automatic);
  assert.deepEqual(readdirSync(agents), []);
});

test('install links through fnm\'s default alias when it holds the package', () => {
  const box = sandbox();
  const fnm = join(box.home, '.local', 'share', 'fnm');
  const packagePath = join('lib', 'node_modules', '@albro3459', 'codelaunch');
  const installation = join(fnm, 'node-versions', 'v22.0.0', 'installation');
  const copy = join(installation, packagePath);
  for (const file of ['bin', 'lib', 'skills', 'package.json']) {
    cpSync(join(root, file), join(copy, file), { recursive: true });
  }
  mkdirSync(join(fnm, 'aliases'));
  symlinkSync(installation, join(fnm, 'aliases', 'default'));
  const { agentsSkill } = folders(box.home);
  const run = (env = {}) => spawnSync(join(copy, 'bin', 'codelaunch'), [...install, '--codex'], {
    encoding: 'utf8',
    env: { HOME: box.home, PATH: process.env.PATH, ...env },
  });

  const realSkill = realpathSync(join(copy, 'skills', 'codelaunch-mcp'));

  const aliased = run();
  assert.equal(aliased.status, 0, aliased.stderr);
  assert.equal(readlinkSync(agentsSkill), join(fnm, 'aliases', 'default', packagePath, 'skills', 'codelaunch-mcp'));

  const otherFnm = run({ FNM_DIR: join(box.home, 'other-fnm') });
  assert.equal(otherFnm.status, 0, otherFnm.stderr);
  assert.equal(readlinkSync(agentsSkill), realSkill);

  const otherInstallation = join(fnm, 'node-versions', 'v24.0.0', 'installation');
  mkdirSync(otherInstallation, { recursive: true });
  unlinkSync(join(fnm, 'aliases', 'default'));
  symlinkSync(otherInstallation, join(fnm, 'aliases', 'default'));
  const otherDefault = run();
  assert.equal(otherDefault.status, 0, otherDefault.stderr);
  assert.equal(readlinkSync(agentsSkill), realSkill);
});

test('bundled skill variants differ only in their invocation settings', () => {
  const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
  const policy = join('agents', 'openai.yaml');
  const automaticFiles = files(automatic);
  assert.deepEqual(files(manual), [...automaticFiles, policy].sort());
  assert.equal(readFileSync(join(manual, policy), 'utf8'), 'policy:\n  allow_implicit_invocation: false\n');

  for (const file of automaticFiles) {
    if (file === 'SKILL.md') {
      const contents = readFileSync(join(automatic, file), 'utf8');
      const expected = contents.replace('\n---\n', '\ndisable-model-invocation: true\n---\n');
      assert.equal(readFileSync(join(manual, file), 'utf8'), expected);
    } else {
      assert.deepEqual(readFileSync(join(manual, file)), readFileSync(join(automatic, file)), file);
    }
  }
});
