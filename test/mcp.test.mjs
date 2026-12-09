import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { customSandbox, sandbox } from './helpers.mjs';

const protocol = '2025-06-18';
const tools = { tools: [{ name: 't3_thread_launch' }] };
const tokenDir = (home) => join(home, '.ssh', 'codelaunch-mcp');
const tokenFile = (home) => join(tokenDir(home), 'local.json');

function writeRuntime(home, pid, port, startedAt = new Date().toISOString()) {
  const stateDir = join(home, '.t3', 'userdata');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(stateDir, 'server-runtime.json'), JSON.stringify({ version: 1, pid, port, startedAt }));
}

async function startMcp(t, scenario = 'json') {
  const box = sandbox();
  const server = spawn(process.execPath, [join(import.meta.dirname, 'fakes', 't3-http.mjs'), scenario], {
    env: { FAKE_DIR: box.home },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  t.after(async () => {
    server.kill();
    await exited;
  });
  const port = await Promise.race([
    once(server.stdout, 'data').then(([line]) => Number(line)),
    exited.then(([code]) => assert.fail(`Fake T3 exited before listening (${code})`)),
  ]);
  assert.ok(port > 0);
  box.setConfig({ T3_MODE: 'custom', T3_CUSTOM_ACCESS: 'direct', T3_PORT: port });
  writeRuntime(box.home, server.pid, port);
  const url = `http://127.0.0.1:${port}`;
  return { box, url, port, pid: server.pid };
}

function requests(box) {
  return readFileSync(join(box.home, 'http.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
}

function assertPairingScopes(box, scopes) {
  assert.equal(box.calls().length, 1);
  const [call] = box.calls();
  assert.match(call, /^auth pairing create --ttl 2m --label codelaunch mcp /);
  assert.match(call, /(?:^| )--json(?: |$)/);
  assert.deepEqual([...call.matchAll(/--scope (\S+)/g)].map(([, scope]) => scope).sort(), scopes);
}

function writeToken(box, url) {
  mkdirSync(tokenDir(box.home), { recursive: true, mode: 0o700 });
  writeFileSync(tokenFile(box.home), JSON.stringify({
    url,
    token: 'MCPTOKEN1',
    access: 'auto',
    expiresAt: '2099-01-01T00:00:00Z',
  }), { mode: 0o600 });
}

test('mcp token exchanges a scoped pairing code and saves a private token', async (t) => {
  const { box, url } = await startMcp(t);
  const before = Date.now();
  const result = box.run(['mcp', 'token']);
  const after = Date.now();
  assert.equal(result.code, 0, result.out);
  assert.doesNotMatch(result.out, /MCPTOKEN1|PAIRCODE1|AUTH\+CODE\/1=|AUTH%2BCODE%2F1%3D/);

  const file = tokenFile(box.home);
  assert.equal(statSync(tokenDir(box.home)).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const { expiresAt, ...token } = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(token, { url, token: 'MCPTOKEN1', access: 'auto' });
  assert.match(expiresAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const expiry = Date.parse(expiresAt);
  assert.ok(expiry >= before + 2_592_000_000 - 1000 && expiry <= after + 2_592_000_000);
  assert.ok(result.out.includes(file));
  assert.ok(result.out.includes('auto'));
  assert.ok(result.out.includes(expiresAt));

  assertPairingScopes(box, ['orchestration:operate', 'orchestration:read']);
  const log = requests(box);
  assert.deepEqual(log.map(({ method, path }) => `${method} ${path}`), [
    'GET /.well-known/oauth-authorization-server',
    'POST /oauth/mcp/register',
    'POST /oauth/mcp/decision',
    'POST /oauth/mcp/token',
  ]);
  const [, register, decision, exchange] = log;
  const redirectUri = 'http://127.0.0.1/codelaunch-mcp';
  assert.deepEqual(JSON.parse(register.body), { client_name: 'codelaunch', redirect_uris: [redirectUri] });
  const { authorization, decision: approval } = JSON.parse(decision.body);
  assert.deepEqual(approval, { _tag: 'pairing-code', access: 'auto', code: 'PAIRCODE1' });
  const { state, code_challenge: challenge, ...params } = authorization;
  assert.match(state, /^[\w-]{22}$/);
  assert.deepEqual(params, {
    response_type: 'code',
    client_id: 'CLIENT1',
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    resource: `${url}/mcp`,
  });
  assert.match(exchange.headers['content-type'], /^application\/x-www-form-urlencoded\b/);
  const { code_verifier: verifier, ...form } = Object.fromEntries(new URLSearchParams(exchange.body));
  assert.match(verifier, /^[\w-]{43}$/);
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  assert.deepEqual(form, {
    grant_type: 'authorization_code',
    code: 'AUTH+CODE/1=',
    redirect_uri: redirectUri,
    client_id: 'CLIENT1',
    resource: `${url}/mcp`,
  });
});

for (const [access, scopes] of [
  ['read-only', ['orchestration:read']],
  ['full-access', ['orchestration:operate', 'orchestration:read', 'settings:write', 'source-control:write']],
]) {
  test(`mcp token requests the scopes for ${access}`, async (t) => {
    const { box } = await startMcp(t);
    const result = box.run(['mcp', 'token', '--access', access]);
    assert.equal(result.code, 0, result.out);
    assertPairingScopes(box, scopes);
    assert.equal(JSON.parse(requests(box)[2].body).decision.access, access);
    assert.equal(JSON.parse(readFileSync(tokenFile(box.home), 'utf8')).access, access);
  });
}

test('mcp token rejects an unknown access level before using the port', async () => {
  const box = await customSandbox();
  const result = box.run(['mcp', 'token', '--access', 'admin']);
  assert.equal(result.code, 2, result.out);
  assert.deepEqual(box.calls(), []);
  assert.equal(existsSync(tokenFile(box.home)), false);
});

test('mcp token requires a listener on the recorded port', async () => {
  const box = await customSandbox();
  writeRuntime(box.home, process.pid, box.port);
  const result = box.run(['mcp', 'token']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /recorded T3 process isn't listening/);
  assert.deepEqual(box.calls(), []);
  assert.equal(existsSync(tokenFile(box.home)), false);
});

test('mcp uses the live T3 port in Connect mode', async (t) => {
  const { box, url } = await startMcp(t, 'connect');
  box.setConfig({ T3_MODE: 'connect' });
  const result = box.run(['mcp', 'token']);
  assert.equal(result.code, 0, result.out);
  assert.equal(JSON.parse(readFileSync(tokenFile(box.home), 'utf8')).url, url);
});

for (const scenario of ['no-discovery', 'wrong-endpoint']) {
  test(`mcp token requires discovery of the local MCP token endpoint (${scenario})`, async (t) => {
    const { box } = await startMcp(t, scenario);
    const result = box.run(['mcp', 'token']);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /doesn.t serve MCP tokens/i);
    assert.deepEqual(box.calls(), []);
    assert.equal(existsSync(tokenFile(box.home)), false);
  });
}

for (const scenario of ['decision-refused', 'decision-400']) {
  test(`mcp token prints the refusal description (${scenario})`, async (t) => {
    const { box } = await startMcp(t, scenario);
    const result = box.run(['mcp', 'token']);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /Pairing code refused/);
    assert.equal(existsSync(tokenFile(box.home)), false);
    assert.equal(requests(box).at(-1).path, '/oauth/mcp/decision');
  });
}

test('mcp token rejects a redirect with the wrong state', async (t) => {
  const { box } = await startMcp(t, 'wrong-state');
  const result = box.run(['mcp', 'token']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /state/i);
  assert.equal(existsSync(tokenFile(box.home)), false);
  assert.equal(requests(box).at(-1).path, '/oauth/mcp/decision');
});

test('a failed MCP token exchange preserves the previous token file', async (t) => {
  const { box, url } = await startMcp(t, 'exchange-failed');
  writeToken(box, url);
  const file = tokenFile(box.home);
  const previous = readFileSync(file, 'utf8');
  const previousInode = statSync(file).ino;
  const result = box.run(['mcp', 'token']);
  assert.equal(result.code, 1, result.out);
  assert.equal(requests(box).at(-1).path, '/oauth/mcp/token');
  assert.equal(readFileSync(file, 'utf8'), previous);
  assert.equal(statSync(file).ino, previousInode);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('successful MCP renewal replaces the previous file with a private token', async (t) => {
  const { box, url } = await startMcp(t);
  writeToken(box, url);
  const file = tokenFile(box.home);
  const previous = statSync(file);
  const result = box.run(['mcp', 'token']);
  assert.equal(result.code, 0, result.out);
  const renewed = statSync(file);
  assert.notEqual(renewed.ino, previous.ino);
  assert.equal(renewed.mode & 0o777, 0o600);
  assert.notEqual(JSON.parse(readFileSync(file, 'utf8')).expiresAt, '2099-01-01T00:00:00Z');
});

test('mcp call initializes, requests, and closes a session', async (t) => {
  const { box, url } = await startMcp(t);
  writeToken(box, url);
  const result = box.run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(JSON.parse(result.stdout), tools);

  const log = requests(box);
  assert.deepEqual(log.map(({ method, path }) => `${method} ${path}`), ['POST /mcp', 'POST /mcp', 'POST /mcp', 'DELETE /mcp']);
  const [{ id: initializeId, ...initialize }, initialized, request] = log.slice(0, 3).map(({ body }) => JSON.parse(body));
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'));
  assert.ok(typeof initializeId === 'number' || typeof initializeId === 'string');
  assert.deepEqual(initialize, {
    jsonrpc: '2.0',
    method: 'initialize',
    params: { protocolVersion: protocol, capabilities: {}, clientInfo: { name: 'codelaunch', version } },
  });
  assert.equal(initialized.jsonrpc, '2.0');
  assert.equal(initialized.method, 'notifications/initialized');
  assert.equal(initialized.id, undefined);
  assert.deepEqual(request, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

  for (const { headers } of log) {
    assert.equal(headers.authorization, 'Bearer MCPTOKEN1');
    assert.equal(headers['content-type'], 'application/json');
    assert.equal(headers.accept, 'application/json, text/event-stream');
    assert.equal(headers.origin, undefined);
  }
  assert.equal(log[0].headers['mcp-session-id'], undefined);
  for (const { headers } of log.slice(1)) {
    assert.equal(headers['mcp-session-id'], 'SESSION1');
    assert.equal(headers['mcp-protocol-version'], protocol);
  }
});

test('mcp call reads the SSE response after notifications', async (t) => {
  const { box, url } = await startMcp(t, 'sse');
  writeToken(box, url);
  const params = { name: 't3_project_list', arguments: {} };
  const result = box.run(['mcp', 'call', 'tools/call', JSON.stringify(params)]);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(JSON.parse(result.stdout), { content: [{ type: 'text', text: 'No projects' }] });
  assert.deepEqual(JSON.parse(requests(box)[2].body), { jsonrpc: '2.0', id: 1, method: 'tools/call', params });
});

for (const scenario of ['incompatible-protocol', 'malformed-initialize']) {
  test(`mcp call closes a session after an invalid handshake (${scenario})`, async (t) => {
    const { box, url } = await startMcp(t, scenario);
    writeToken(box, url);
    const result = box.run(['mcp', 'call', 'tools/list']);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /did not initialize with protocol 2025-06-18/);
    assert.deepEqual(requests(box).map(({ method }) => method), ['POST', 'DELETE']);
  });
}

test('mcp call prints JSON-RPC errors and closes the session', async (t) => {
  const { box, url } = await startMcp(t, 'rpc-error');
  writeToken(box, url);
  const result = box.run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /Method not found/);
  assert.equal(requests(box).at(-1).method, 'DELETE');
});

test('mcp call prints tool errors as JSON and fails', async (t) => {
  const { box, url } = await startMcp(t, 'tool-error');
  writeToken(box, url);
  const result = box.run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 1, result.out);
  assert.deepEqual(JSON.parse(result.stdout), { isError: true, content: [{ type: 'text', text: 'Tool failed' }] });
  assert.equal(requests(box).at(-1).method, 'DELETE');
});

test('mcp call gives a renew hint when the server rejects the token', async (t) => {
  const { box, url } = await startMcp(t, 'unauthorized');
  writeToken(box, url);
  const result = box.run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /expired or was revoked/i);
  assert.match(result.out, /codelaunch mcp token/);
  assert.equal(requests(box).length, 1);
});

test('mcp call explains how to set up a missing token', () => {
  const result = sandbox().run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no MCP token/i);
  assert.match(result.out, /codelaunch mcp token/);
});

test('mcp call rejects a token stored for a non-loopback URL', async (t) => {
  const { box } = await startMcp(t);
  writeToken(box, 'http://example.invalid:3773');
  const result = box.run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /stored MCP URL does not match the running local T3 server/);
  assert.doesNotMatch(result.out, /MCPTOKEN1/);
});

test('mcp refuses a listening port owned by another process', async (t) => {
  const { box, url, port } = await startMcp(t);
  writeRuntime(box.home, process.pid, port);
  writeToken(box, url);
  for (const args of [['token'], ['call', 'tools/list']]) {
    const result = box.run(['mcp', ...args]);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /recorded T3 process isn't listening/);
  }
  assert.equal(existsSync(join(box.home, 'http.log')), false);
  assert.deepEqual(box.calls(), []);
});

test('mcp rejects a runtime record older than its current process', async (t) => {
  const { box, url, port, pid } = await startMcp(t);
  writeRuntime(box.home, pid, port, '2000-01-01T00:00:00Z');
  writeToken(box, url);
  const result = box.run(['mcp', 'call', 'tools/list']);
  assert.equal(result.code, 1, result.out);
  assert.equal(existsSync(join(box.home, 'http.log')), false);
});
