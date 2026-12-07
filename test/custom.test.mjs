import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customSandbox, listen } from './helpers.mjs';

test('start prints the pairing code and URLs without a menu when there is no terminal', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  const start = box.run(['start']);
  assert.equal(start.code, 0, start.out);
  assert.doesNotMatch(start.out, /QR code for URL number/);
  const { port } = box;

  const pair = box.run(['pair', '5m']);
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

test('pair rejects unknown options', async () => {
  const box = await customSandbox();
  const pair = box.run(['pair', '--qr']);
  assert.equal(pair.code, 2, pair.out);
  assert.match(pair.out, /unknown option: --qr/);
});

test('pair refuses when T3_BIND=loopback but the server listens on every address', async (t) => {
  const box = await customSandbox({ T3_BIND: 'all' });
  t.after(box.stop);
  const start = box.run(['start', '-d']);
  assert.equal(start.code, 0, start.out);
  assert.match(start.out, /WARNING: T3_BIND=all opens/);

  box.setConfig({ T3_MODE: 'custom', T3_PORT: box.port, T3_BIND: 'loopback' });
  const pair = box.run(['pair', '-d']);
  assert.equal(pair.code, 1, pair.out);
  assert.match(pair.out, /REFUSING: T3_BIND=loopback, but other devices can reach/);
});

test('start warns when T3_PUBLISH_ACTIVITY=1 but this machine is not set up to publish', async (t) => {
  const box = await customSandbox({ T3_PUBLISH_ACTIVITY: 1 });
  t.after(box.stop);
  const start = box.run(['start', '-d']);
  assert.equal(start.code, 0, start.out);
  assert.match(start.out, /WARNING: T3_PUBLISH_ACTIVITY=1, but this machine isn't set up to publish/);
});

test('status shows the server, caffeinate and access CodeLaunch started', async (t) => {
  const box = await customSandbox();
  t.after(box.stop);
  box.run(['start', '-d']);
  const { port } = box;

  const status = box.run(['status']);
  assert.equal(status.code, 0, status.out);
  assert.match(status.out, /^CodeLaunch +\d+\.\d+\.\d+/);
  assert.match(status.out, new RegExp(`T3 +running, pid ${box.pid('t3-serve')}, started by codelaunch`));
  assert.match(status.out, /Package +t3@latest, running unknown/);
  assert.match(status.out, new RegExp(`Listening +127\\.0\\.0\\.1:${port}`));
  assert.match(status.out, new RegExp(`Caffeinate +running, pid ${box.pid('caffeinate')}, started by codelaunch`));
  assert.match(status.out, /Mode +custom\/direct, bind loopback/);
  assert.match(status.out, new RegExp(`Access +http://127\\.0\\.0\\.1:${port}`));
  assert.match(status.out, /Connect +signed in, full link, accepted at last start/);
  assert.match(status.out, /Notifications +off/);
});

test('status says when T3 is stopped or someone else started it', async (t) => {
  const box = await customSandbox();
  const stopped = box.run(['status']);
  assert.equal(stopped.code, 0, stopped.out);
  assert.match(stopped.out, /T3 +not running/);

  const other = await listen(box.port);
  t.after(() => other.kill());
  const running = box.run(['status']);
  assert.match(running.out, new RegExp(`T3 +running, pid ${other.pid}, not started by codelaunch`));
});
