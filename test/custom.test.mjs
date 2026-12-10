import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';
import { customSandbox, listen } from './helpers.mjs';

const test = process.platform === 'darwin' ? nodeTest : nodeTest.skip;

test('start skips pairing when there is no terminal and pair still mints explicitly', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  const start = box.run(['server', 'start']);
  assert.equal(start.code, 0, start.out);
  assert.doesNotMatch(start.out, /Mint a pairing token|CODE:/);
  assert.ok(!box.calls().some((call) => call.startsWith('auth pairing create')));
  const { port } = box;

  const pair = box.run(['server', 'pair', '5m']);
  assert.equal(pair.code, 0, pair.out);
  assert.match(pair.out, /CODE: +PAIRCODE1/);
  assert.match(pair.out, new RegExp(`1\\. Local +http://127\\.0\\.0\\.1:${port}/pair#token=PAIRCODE1`));
  assert.doesNotMatch(pair.out, /QR code for URL number/);
  assert.ok(
    box.calls().includes(
      `auth pairing create --ttl 5m --label direct-browser --base-url http://127.0.0.1:${port} --json`,
    ),
  );
});

test('start accepts yes and detached flags in either order and as short clusters', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  const variants = [
    ['-y'], ['--yes'], ['-y', '-d'], ['-d', '-y'], ['-y', '--detached'],
    ['--detached', '-y'], ['--yes', '-d'], ['-d', '--yes'],
    ['--yes', '--detached'], ['--detached', '--yes'], ['-yd'], ['-dy'],
  ];
  for (const flags of variants) {
    const start = box.run(['server', 'start', ...flags, '5m']);
    assert.equal(start.code, 0, start.out);
    assert.match(start.out, /CODE: +PAIRCODE1/);
    assert.doesNotMatch(start.out, /Mint a pairing token|QR code for URL number/);
  }
  const pairings = box.calls().filter((call) => call.startsWith('auth pairing create'));
  assert.equal(pairings.length, variants.length);
  assert.ok(pairings.every((call) => call.includes('--ttl 5m')));
});

test('pair rejects unknown options', async () => {
  const box = await customSandbox();
  const pair = box.run(['server', 'pair', '--qr']);
  assert.equal(pair.code, 2, pair.out);
  assert.match(pair.out, /unknown option: --qr/);
  assert.equal(box.run(['server', 'pair', '--yes']).code, 2);
});

test('start and pair refuse when T3_BIND=loopback but the server listens on every address', async (t) => {
  const box = await customSandbox({ T3_BIND: 'all' });
  t.after(box.stop);
  const start = box.run(['server', 'start', '-d']);
  assert.equal(start.code, 0, start.out);
  assert.match(start.out, /WARNING: T3_BIND=all opens/);

  box.setConfig({ T3_MODE: 'custom', T3_PORT: box.port, T3_BIND: 'loopback' });
  for (const command of ['start', 'pair']) {
    const result = box.run(['server', command, '-d']);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /REFUSING: T3_BIND=loopback, but other devices can reach/);
  }
  assert.ok(!box.calls().some((call) => call.startsWith('auth pairing create')));
});

test('start warns when T3_PUBLISH_ACTIVITY=1 but this machine is not set up to publish', async (t) => {
  const box = await customSandbox({ T3_PUBLISH_ACTIVITY: 1 });
  t.after(box.stop);
  const start = box.run(['server', 'start', '-d']);
  assert.equal(start.code, 0, start.out);
  assert.match(start.out, /WARNING: T3_PUBLISH_ACTIVITY=1, but this machine isn't set up to publish/);
});

test('status shows the server, caffeinate and access CodeLaunch started', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['server', 'start', '-d']);
  const { port } = box;

  const status = box.run(['server', 'status']);
  assert.equal(status.code, 0, status.out);
  assert.match(status.out, /^CodeLaunch +\d+\.\d+\.\d+/);
  assert.match(status.out, new RegExp(`T3 +running, pid ${box.pid('t3-serve')}, started by codelaunch`));
  assert.match(status.out, /Package +t3@latest, running unknown/);
  assert.match(status.out, new RegExp(`Caffeinate +running, pid ${box.pid('caffeinate')}, started by codelaunch`));
  assert.match(status.out, /Mode +custom\/direct, bind loopback/);
  assert.match(status.out, new RegExp(`Access +http://127\\.0\\.0\\.1:${port}`));
  assert.match(status.out, /Connect +signed in, full link, accepted at last start/);
  assert.match(status.out, /Notifications +off/);
});

test('status says when T3 is stopped or someone else started it', async (t) => {
  const box = await customSandbox();
  const stopped = box.run(['server', 'status']);
  assert.equal(stopped.code, 0, stopped.out);
  assert.match(stopped.out, /T3 +not running/);

  const other = await listen(box.port);
  t.after(() => other.kill());
  const running = box.run(['server', 'status']);
  assert.match(running.out, new RegExp(`T3 +running, pid ${other.pid}, not started by codelaunch`));
});
