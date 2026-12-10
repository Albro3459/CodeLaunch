import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.mjs';

const install = ['mcp', 'skill', 'install'];
const skills = join(import.meta.dirname, '..', 'skills');
const automatic = realpathSync(join(skills, 'codelaunch-mcp'));
const manual = realpathSync(join(skills, 'manual', 'codelaunch-mcp'));

test('skill help lists the selectors and unknown flags fail', () => {
  const box = sandbox();
  for (const args of [['mcp', 'skill', '--help'], [...install, '--help']]) {
    const result = box.run(args);
    assert.equal(result.code, 0, result.out);
    assert.match(result.stdout, /^Usage: codelaunch mcp skill install \[--codex\] \[--claude\] \[--manual-only\]/);
  }
  for (const args of [['--force'], ['--path', box.home]]) {
    const result = box.run([...install, ...args]);
    assert.equal(result.code, 2, result.out);
    assert.equal(result.stdout, '');
  }
});

test('skill install defaults to existing agent homes and creates their skills folders', () => {
  const box = sandbox();
  const claude = join(box.home, '.claude');
  const codex = join(box.home, '.codex');

  const neither = box.run(install);
  assert.equal(neither.code, 0, neither.out);
  assert.equal(existsSync(claude), false);
  assert.equal(existsSync(codex), false);

  mkdirSync(claude);
  const one = box.run(install);
  assert.equal(one.code, 0, one.out);
  assert.equal(realpathSync(join(claude, 'skills', 'codelaunch-mcp')), automatic);
  assert.equal(existsSync(codex), false);

  mkdirSync(codex);
  const both = box.run(install);
  assert.equal(both.code, 0, both.out);
  for (const home of [claude, codex]) {
    const link = join(home, 'skills', 'codelaunch-mcp');
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.equal(realpathSync(link), automatic);
  }
});

test('skill selectors require their homes and can be combined with manual-only', () => {
  const box = sandbox();
  const claude = join(box.home, '.claude');
  const codex = join(box.home, '.codex');
  const otherCodexHome = join(box.home, 'other-codex');
  mkdirSync(otherCodexHome);
  for (const agent of ['codex', 'claude']) {
    const result = box.run([...install, `--${agent}`], { CODEX_HOME: otherCodexHome });
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, new RegExp(`no ${agent} home`));
  }
  assert.equal(existsSync(claude), false);
  assert.equal(existsSync(codex), false);
  assert.equal(existsSync(join(otherCodexHome, 'skills')), false);

  mkdirSync(codex);
  mkdirSync(claude);
  const codexOnly = box.run([...install, '--codex', '--manual-only']);
  assert.equal(codexOnly.code, 0, codexOnly.out);
  assert.equal(realpathSync(join(codex, 'skills', 'codelaunch-mcp')), manual);
  assert.equal(existsSync(join(claude, 'skills')), false);

  const claudeOnly = box.run([...install, '--claude']);
  assert.equal(claudeOnly.code, 0, claudeOnly.out);
  assert.equal(realpathSync(join(claude, 'skills', 'codelaunch-mcp')), automatic);
  assert.equal(realpathSync(join(codex, 'skills', 'codelaunch-mcp')), manual);

  const both = box.run([...install, '--claude', '--codex', '--manual-only']);
  assert.equal(both.code, 0, both.out);
  assert.equal(realpathSync(join(claude, 'skills', 'codelaunch-mcp')), manual);
  assert.equal(realpathSync(join(codex, 'skills', 'codelaunch-mcp')), manual);
});

test('skill install replaces dangling links and links to another skill or mode', () => {
  const box = sandbox();
  const claude = join(box.home, '.claude', 'skills');
  const codex = join(box.home, '.codex', 'skills');
  const claudeLink = join(claude, 'codelaunch-mcp');
  const codexLink = join(codex, 'codelaunch-mcp');
  const oldSkill = join(box.home, 'old-skill');
  mkdirSync(claude, { recursive: true });
  mkdirSync(codex, { recursive: true });
  mkdirSync(oldSkill);
  writeFileSync(join(oldSkill, 'SKILL.md'), 'Old skill\n');
  symlinkSync(join(box.home, 'missing-skill'), claudeLink);
  symlinkSync(oldSkill, codexLink);

  const first = box.run([...install, '--manual-only']);
  assert.equal(first.code, 0, first.out);
  assert.equal(realpathSync(claudeLink), manual);
  assert.equal(realpathSync(codexLink), manual);
  assert.deepEqual(readdirSync(oldSkill), ['SKILL.md']);
  assert.equal(readFileSync(join(oldSkill, 'SKILL.md'), 'utf8'), 'Old skill\n');

  const second = box.run(install);
  assert.equal(second.code, 0, second.out);
  assert.equal(realpathSync(claudeLink), automatic);
  assert.equal(realpathSync(codexLink), automatic);
});

test('skill install only links once when agent skills folders resolve to the same path', () => {
  const box = sandbox();
  const claude = join(box.home, '.claude');
  const codex = join(box.home, '.codex');
  const shared = join(box.home, 'shared skills');
  mkdirSync(claude);
  mkdirSync(codex);
  mkdirSync(shared);
  symlinkSync('../shared skills', join(claude, 'skills'));
  symlinkSync(join(claude, 'skills'), join(codex, 'skills'));

  const result = box.run(install);
  assert.equal(result.code, 0, result.out);
  const link = join(realpathSync(shared), 'codelaunch-mcp');
  assert.equal(result.stdout, `linked ${link}\n`);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(realpathSync(link), automatic);
});

test('skill install refuses real files and folders at the link destinations', () => {
  const box = sandbox();
  const claude = join(box.home, '.claude', 'skills');
  const folder = join(claude, 'codelaunch-mcp');
  const codex = join(box.home, '.codex', 'skills');
  const file = join(codex, 'codelaunch-mcp');
  mkdirSync(folder, { recursive: true });
  mkdirSync(codex, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), 'My skill\n');
  writeFileSync(file, 'My file\n');

  const result = box.run(install);
  assert.equal(result.code, 1, result.out);
  assert.equal(result.stdout, '');
  for (const path of [folder, file]) {
    assert.ok(result.out.includes(`refusing to replace ${realpathSync(path)}`));
  }
  assert.ok(lstatSync(folder).isDirectory());
  assert.deepEqual(readdirSync(folder), ['SKILL.md']);
  assert.equal(readFileSync(join(folder, 'SKILL.md'), 'utf8'), 'My skill\n');
  assert.ok(lstatSync(file).isFile());
  assert.equal(readFileSync(file, 'utf8'), 'My file\n');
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
