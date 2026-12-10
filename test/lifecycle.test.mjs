import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as nodeTest } from 'node:test';
import { alive, customSandbox } from './helpers.mjs';

const test = process.platform === 'darwin' ? nodeTest : nodeTest.skip;

const pgid = (pid) => Number(spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).stdout);

test('start reuses the server and caffeinate it already started', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);

  const first = box.run(['server', 'start', '-d']);
  assert.equal(first.code, 0, first.out);
  const server = box.pid('t3-serve');
  const caffeinate = box.pid('caffeinate');
  assert.ok(alive(server));
  assert.ok(alive(caffeinate));

  const second = box.run(['server', 'start', '-d']);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /T3 server already running \(PID \d+\)/);
  assert.match(second.out, /caffeinate already running \(PID \d+\)/);
  assert.equal(box.pid('t3-serve'), server);
  assert.equal(box.pid('caffeinate'), caffeinate);
  assert.equal(box.calls().filter((call) => call.startsWith('serve')).length, 1);
});

test('stop kills the whole server tree and keeps caffeinate until --all', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['server', 'start', '-d']);
  const server = box.pid('t3-serve');
  const caffeinate = box.pid('caffeinate');
  const grandchild = Number(readFileSync(join(box.home, 'grandchild.pid'), 'utf8'));
  assert.ok(alive(grandchild));

  const stop = box.run(['server', 'stop']);
  assert.equal(stop.code, 0, stop.out);
  assert.match(stop.out, /T3 server stopped/);
  assert.match(stop.out, /Run codelaunch server stop --all to stop it too/);
  assert.ok(!alive(server));
  assert.ok(!alive(grandchild));
  assert.ok(alive(caffeinate));
  assert.equal(box.pid('t3-serve'), null);

  const stopAll = box.run(['server', 'stop', '--all']);
  assert.equal(stopAll.code, 0, stopAll.out);
  assert.match(stopAll.out, /no T3 server started by CodeLaunch is running/);
  assert.match(stopAll.out, /caffeinate stopped/);
  assert.ok(!alive(caffeinate));
});

test('the server, tunnel and caffeinate get their own process groups', async (t) => {
  const box = await customSandbox({
    T3_CUSTOM_ACCESS: 'full',
    T3_HOSTNAME: 'code.example.com',
    TUNNEL_NAME: 't3-code',
  });
  t.after(box.stop);
  const start = box.run(['server', 'start', '-d']);
  assert.equal(start.code, 0, start.out);

  // codelaunch shares this process group, so Ctrl-C or a hangup there would reach them
  const ours = pgid(process.pid);
  for (const name of ['t3-serve', 'cloudflared', 'caffeinate']) {
    assert.notEqual(pgid(box.pid(name)), ours, name);
  }
});

test('stop leaves an unrelated process from a stale PID file alone', async (t) => {
  const box = await customSandbox();
  const unrelated = spawn('sleep', ['60'], { stdio: 'ignore' });
  t.after(() => unrelated.kill());
  writeFileSync(join(box.runDir, 't3-serve.pid'), `${unrelated.pid}\n`);

  const stop = box.run(['server', 'stop']);
  assert.equal(stop.code, 0, stop.out);
  assert.match(stop.out, /no T3 server started by CodeLaunch is running/);
  assert.ok(alive(unrelated.pid));
  assert.equal(box.pid('t3-serve'), null);
});

test('a server that exits before it is ready fails the start', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);

  const start = box.run(['server', 'start', '-d'], { FAKE_SERVE: 'fail' });
  assert.equal(start.code, 1, start.out);
  assert.match(start.out, /T3 server did not start\. Last log lines:\nfake serve failed/);
  assert.equal(box.pid('t3-serve'), null);
});

test('restart replaces the server and keeps caffeinate', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['server', 'start', '-d']);
  const server = box.pid('t3-serve');
  const caffeinate = box.pid('caffeinate');

  const restart = box.run(['server', 'restart', '-d']);
  assert.equal(restart.code, 0, restart.out);
  assert.match(restart.out, /T3 server stopped/);
  assert.doesNotMatch(restart.out, /Mint a pairing token|CODE:/);
  assert.ok(!box.calls().some((call) => call.startsWith('auth pairing create')));
  assert.ok(!alive(server));
  assert.notEqual(box.pid('t3-serve'), server);
  assert.ok(alive(box.pid('t3-serve')));
  assert.equal(box.pid('caffeinate'), caffeinate);
  assert.ok(alive(caffeinate));
});

test('restart brings caffeinate back when it stopped', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['server', 'start', '-d']);
  const caffeinate = box.pid('caffeinate');
  process.kill(caffeinate);

  const restart = box.run(['server', 'restart', '-d']);
  assert.equal(restart.code, 0, restart.out);
  assert.match(restart.out, /started caffeinate -dims/);
  assert.ok(alive(box.pid('caffeinate')));
});

test('restart stops nothing when the config is broken', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['server', 'start', '-d']);
  const server = box.pid('t3-serve');
  box.setConfig({ T3_MODE: 'custom', T3_CUSTOM_ACCESS: 'tunnel' });

  const restart = box.run(['server', 'restart', '-d']);
  assert.equal(restart.code, 1, restart.out);
  assert.match(restart.out, /Set T3_MODE to connect or custom/);
  assert.ok(alive(server));
});

test('restart stops nothing when the package can not be fetched', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['server', 'start', '-d']);
  const server = box.pid('t3-serve');

  const restart = box.run(['server', 'restart', '-d'], { FAKE_VERSION: 'fail' });
  assert.equal(restart.code, 1, restart.out);
  assert.match(restart.out, /no matching version/);
  assert.ok(alive(server));
});

test('custom/full starts the tunnel and stop stops it', async (t) => {
  const box = await customSandbox({
    T3_CUSTOM_ACCESS: 'full',
    T3_HOSTNAME: 'code.example.com',
    TUNNEL_NAME: 't3-code',
  });
  t.after(box.stop);

  const start = box.run(['server', 'start', '-yd']);
  assert.equal(start.code, 0, start.out);
  assert.match(start.out, /tunnel connected/);
  assert.match(start.out, /1\. Tunnel +https:\/\/code\.example\.com\/pair#token=PAIRCODE1/);
  const tunnel = box.pid('cloudflared');
  assert.ok(alive(tunnel));

  const stop = box.run(['server', 'stop']);
  assert.match(stop.out, /tunnel stopped/);
  assert.ok(!alive(tunnel));
});
