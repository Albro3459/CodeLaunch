import assert from 'node:assert/strict';
import { test as nodeTest } from 'node:test';
import { sandbox } from './helpers.mjs';

const test = process.platform === 'darwin' ? nodeTest : nodeTest.skip;

const connectStatus = (status) =>
  JSON.stringify({ revoked: false, linked: false, publishAgentActivity: false, ...status });

async function startConnect(t, status, env = {}) {
  const box = sandbox({ T3_MODE: 'connect' });
  t.after(box.stop);
  const start = box.run(['server', 'start'], { FAKE_CONNECT_STATUS: connectStatus(status), ...env });
  assert.equal(start.code, 0, start.out);
  return { box, start };
}

test('connect mode signs in and links when signed out', async (t) => {
  const { box, start } = await startConnect(t, { authenticated: false, desired: false, linkMode: 'managed' });
  assert.deepEqual(box.calls(), [
    'connect status --json',
    'connect login --headless',
    'connect link --headless',
    'serve',
  ]);
  assert.match(start.out, /T3 Connect link works/);
  assert.match(start.out, /Sign in with your T3 account at https:\/\/app\.t3\.codes/);
});

test('connect mode replaces a publish-only link', async (t) => {
  const { box } = await startConnect(t, { authenticated: true, desired: true, linkMode: 'publish_only' });
  assert.deepEqual(box.calls(), [
    'connect status --json',
    'connect unlink',
    'connect link --headless',
    'serve',
  ]);
});

test('connect mode keeps a full link as is', async (t) => {
  const { box } = await startConnect(t, { authenticated: true, desired: true, linkMode: 'managed' });
  assert.deepEqual(box.calls(), ['connect status --json', 'serve']);
});

test('connect mode warns when T3 Connect rejects the credential', async (t) => {
  const { start } = await startConnect(
    t,
    { authenticated: true, desired: true, linkMode: 'managed' },
    { FAKE_LINK: 'fail' },
  );
  assert.match(start.out, /WARNING: T3 Connect rejected this machine's credential this boot/);
});

test('pair has nothing to do in connect mode', () => {
  const box = sandbox({ T3_MODE: 'connect' });
  const pair = box.run(['server', 'pair']);
  assert.equal(pair.code, 1, pair.out);
  assert.match(pair.out, /T3 Connect handles sign-in in connect mode/);
  assert.deepEqual(box.calls(), []);
});
