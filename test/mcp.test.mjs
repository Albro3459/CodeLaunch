import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.mjs';

const protocol = '2025-06-18';
const tools = { tools: [{ name: 't3_thread_read' }] };
const discovery = '/.well-known/oauth-authorization-server';
const resourceMetadata = '/.well-known/oauth-protected-resource/mcp';
const register = '/oauth/mcp/register';
const decision = '/oauth/mcp/decision';
const exchange = '/oauth/mcp/token';
const cloudflare = { clientId: 'FAKE-CF-ID', clientSecret: 'FAKE-CF-SECRET' };
const secrets = /MCPTOKEN1|PAIRCODE1|AUTH\+CODE\/1=|AUTH%2BCODE%2F1%3D|FAKE-CF-ID|FAKE-CF-SECRET/;
const accessFailure = /Cloudflare\b.*\bservice token/i;
const bearerFailure = /MCP token\b.*\bexpired or (?:was )?revoked/i;
const tokenDir = (box) => join(box.home, '.ssh', 'codelaunch-mcp');
const tokenFile = (box, origin) => join(tokenDir(box), createHash('sha256').update(origin).digest('hex') + '.json');

function testCertificate(box) {
  const key = join(box.home, 'tls-key.pem');
  const cert = join(box.home, 'tls-cert.pem');
  const result = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-keyout', key, '-out', cert,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return [key, cert];
}

async function startMcp(t, scenario = 'json', {
  box = sandbox(), name = 'fake', tls = [], host = '127.0.0.1', token = 'MCPTOKEN1', access,
} = {}) {
  const log = join(box.home, `${name}.http.log`);
  const scenarioFile = join(box.home, `${name}.scenario`);
  const setScenario = (value) => writeFileSync(scenarioFile, value);
  setScenario(scenario);
  const server = spawn(process.execPath, [join(import.meta.dirname, 'fakes', 't3-http.mjs'), log, scenarioFile, host, ...tls], {
    env: {
      FAKE_TOKEN: token,
      ...(access && { FAKE_CF_ID: access.clientId, FAKE_CF_SECRET: access.clientSecret }),
    },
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
  const url = `${tls.length ? 'https' : 'http'}://${host === '::1' ? '[::1]' : host}:${port}`;
  const env = { all_proxy: 'http://127.0.0.1:1', ...(tls.length && { CURL_CA_BUNDLE: tls[1] }) };
  return {
    box, url, port, setScenario,
    token: (args = [], overrides = {}) => box.run(['mcp', 'token', '--url', url, ...args], { ...env, ...overrides }, 'PAIRCODE1\n'),
    call: (args = ['tools/list'], overrides = {}) => box.run(['mcp', 'call', '--url', url, ...args], { ...env, ...overrides }),
    requests: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [],
  };
}

function writeToken(box, url, values = {}) {
  mkdirSync(tokenDir(box), { recursive: true, mode: 0o700 });
  writeFileSync(tokenFile(box, url), JSON.stringify({
    url,
    token: 'MCPTOKEN1',
    access: 'read-only',
    expiresAt: '2099-01-01T00:00:00Z',
    ...values,
  }), { mode: 0o600 });
}

function writeServiceToken(box, credentials = cloudflare, name = 'access.json') {
  const file = join(box.home, name);
  writeFileSync(file, JSON.stringify(credentials), { mode: 0o600 });
  return { CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE: file };
}

function assertAccessHeaders(requests, credentials) {
  for (const { headers } of requests) {
    assert.equal(headers['cf-access-client-id'], credentials?.clientId);
    assert.equal(headers['cf-access-client-secret'], credentials?.clientSecret);
  }
}

test('server mcp pair prints only a read-only pairing code', { skip: process.platform !== 'darwin' }, () => {
  const box = sandbox();
  const result = box.run(['server', 'mcp', 'pair'], { SHELLOPTS: 'xtrace' });
  assert.equal(result.code, 0, result.out);
  assert.equal(result.stdout, 'PAIRCODE1\n');
  const stderr = result.out.slice(result.stdout.length);
  assert.match(stderr, /\+ set \+x/);
  assert.doesNotMatch(stderr, /PAIRCODE1/);
  assert.equal(box.calls().length, 1);
  const [call] = box.calls();
  assert.match(call, /^auth pairing create\b/);
  assert.match(call, /(?:^| )--ttl 2m(?: |$)/);
  assert.match(call, /(?:^| )--json(?: |$)/);
  assert.deepEqual([...call.matchAll(/--scope (\S+)/g)].map(([, scope]) => scope), ['orchestration:read']);
});

test('mcp token exchanges a piped code for a private read-only token', async (t) => {
  const server = await startMcp(t);
  const { box, url } = server;
  const before = Date.now();
  const result = server.token();
  const after = Date.now();
  assert.equal(result.code, 0, result.out);
  assert.ok(result.stdout.includes(url));
  assert.doesNotMatch(result.out, secrets);
  assert.deepEqual(box.calls(), []);

  const file = tokenFile(box, url);
  assert.equal(statSync(tokenDir(box)).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const { expiresAt, ...record } = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(record, { url, token: 'MCPTOKEN1', access: 'read-only' });
  const expiry = Date.parse(expiresAt);
  assert.ok(expiry >= before + 2_592_000_000 - 1000 && expiry <= after + 2_592_000_000);

  const log = server.requests();
  assert.deepEqual(log.slice(0, 2).map(({ method, path }) => `${method} ${path}`).sort(), [
    `GET ${discovery}`,
    `GET ${resourceMetadata}`,
  ]);
  assert.deepEqual(log.slice(2).map(({ method, path }) => `${method} ${path}`), [
    `POST ${register}`,
    `POST ${decision}`,
    `POST ${exchange}`,
  ]);
  const [, , registration, approvalRequest, tokenRequest] = log;
  const redirectUri = 'http://127.0.0.1/codelaunch-mcp';
  assert.deepEqual(JSON.parse(registration.body), { client_name: 'codelaunch', redirect_uris: [redirectUri] });
  const { authorization, decision: approval } = JSON.parse(approvalRequest.body);
  assert.deepEqual(approval, { _tag: 'pairing-code', access: 'read-only', code: 'PAIRCODE1' });
  const { state, code_challenge: challenge, ...params } = authorization;
  assert.match(state, /^[\w-]{22}$/);
  assert.deepEqual(params, {
    response_type: 'code',
    client_id: 'CLIENT1',
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    resource: `${url}/mcp`,
  });
  assert.match(tokenRequest.headers['content-type'], /^application\/x-www-form-urlencoded\b/);
  const { code_verifier: verifier, ...form } = Object.fromEntries(new URLSearchParams(tokenRequest.body));
  assert.match(verifier, /^[\w-]{43}$/);
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  assert.deepEqual(form, {
    grant_type: 'authorization_code',
    code: 'AUTH+CODE/1=',
    redirect_uri: redirectUri,
    client_id: 'CLIENT1',
    resource: `${url}/mcp`,
  });
  assertAccessHeaders(log);
});

test('mcp requires a URL and accepts --direct only when getting a token', async (t) => {
  const { box, url, requests } = await startMcp(t);
  for (const args of [
    ['token'],
    ['token', '--url'],
    ['token', '--url', url, '--access', 'auto'],
    ['call', 'tools/list'],
    ['call', '--url', url, '--direct', 'tools/list'],
  ]) {
    const result = box.run(['mcp', ...args], {}, 'PAIRCODE1\n');
    assert.equal(result.code, 2, result.out);
    assert.match(result.out, /usage:.*--url/i);
  }
  assert.deepEqual(requests(), []);
  assert.deepEqual(box.calls(), []);
});

test('mcp rejects URLs that do not identify a usable HTTP origin', async (t) => {
  const { box, url, requests } = await startMcp(t);
  for (const invalid of [
    `${url}/mcp`,
    `${url}?query`,
    `${url}#fragment`,
    url.replace('://', '://user@'),
    url.replace('http:', 'ftp:'),
    url.replace('127.0.0.1', '0.0.0.0'),
    url.replace(/:\d+$/, ':0'),
  ]) {
    for (const args of [['token', '--direct'], ['call', 'tools/list']]) {
      const [command, ...options] = args;
      const result = box.run(['mcp', command, '--url', invalid, ...options], {}, 'PAIRCODE1\n');
      assert.equal(result.code, 2, `${invalid}: ${result.out}`);
    }
  }
  assert.deepEqual(requests(), []);
  assert.equal(existsSync(tokenDir(box)), false);
});

for (const scenario of [
  'no-discovery', 'wrong-issuer', 'wrong-registration', 'wrong-endpoint', 'wrong-resource', 'wrong-resource-issuer',
]) {
  test(`mcp token rejects invalid discovery metadata (${scenario})`, async (t) => {
    const server = await startMcp(t, scenario);
    const result = server.token();
    assert.equal(result.code, 1, result.out);
    assert.equal(existsSync(tokenFile(server.box, server.url)), false);
    assert.ok(server.requests().some(({ path }) => path === discovery));
    assert.ok(server.requests().every(({ method }) => method === 'GET'));
  });
}

for (const [scenario, message] of [
  ['decision-refused', /Pairing code refused/],
  ['decision-400', /Pairing code refused/],
  ['wrong-state', /state/i],
  ['wrong-decision-issuer', /issuer/i],
  ['missing-decision-issuer', /issuer/i],
]) {
  test(`mcp token stops when the authorization decision is invalid (${scenario})`, async (t) => {
    const server = await startMcp(t, scenario);
    const result = server.token();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, message);
    assert.doesNotMatch(result.out, secrets);
    assert.equal(existsSync(tokenFile(server.box, server.url)), false);
    assert.equal(server.requests().at(-1).path, decision);
  });
}

test('mcp token rejects an HTTP redirect from a credentialed OAuth request', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'oauth-redirect', { box, tls: testCertificate(box), access: cloudflare });
  writeFileSync(join(box.home, '.curlrc'), 'location\n');
  const result = server.token([], writeServiceToken(box));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, accessFailure);
  assert.doesNotMatch(result.out, secrets);
  assert.equal(existsSync(tokenFile(box, server.url)), false);
  const log = server.requests();
  assert.equal(log.at(-1).path, register);
  assertAccessHeaders(log, cloudflare);
});

for (const scenario of ['exchange-failed', 'wrong-token-type', 'wrong-token-scope']) {
  test(`a failed MCP token exchange preserves the previous token file (${scenario})`, async (t) => {
    const server = await startMcp(t, scenario);
    const { box, url } = server;
    writeToken(box, url);
    const file = tokenFile(box, url);
    const previous = readFileSync(file, 'utf8');
    const previousInode = statSync(file).ino;
    const result = server.token();
    assert.equal(result.code, 1, result.out);
    assert.equal(server.requests().at(-1).path, exchange);
    assert.equal(readFileSync(file, 'utf8'), previous);
    assert.equal(statSync(file).ino, previousInode);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });
}

test('HTTPS pairing verifies TLS and renewal reuses the saved Cloudflare credentials', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'json', { box, tls: testCertificate(box), access: cloudflare });
  const credentials = writeServiceToken(box);
  const file = tokenFile(box, server.url);
  writeFileSync(join(box.home, '.curlrc'), 'insecure\n');
  const untrusted = server.token([], { ...credentials, CURL_CA_BUNDLE: undefined });
  assert.equal(untrusted.code, 1, untrusted.out);
  assert.deepEqual(server.requests(), []);
  assert.equal(existsSync(file), false);

  const redeemed = server.token([], credentials);
  assert.equal(redeemed.code, 0, redeemed.out);
  assert.ok(redeemed.stdout.includes(server.url));
  assert.doesNotMatch(redeemed.out, secrets);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).cloudflare, cloudflare);
  const previous = statSync(file);

  const renewed = server.token();
  assert.equal(renewed.code, 0, renewed.out);
  assert.doesNotMatch(renewed.out, secrets);
  assert.notEqual(statSync(file).ino, previous.ino);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).cloudflare, cloudflare);
  assert.deepEqual(readdirSync(tokenDir(box)), [createHash('sha256').update(server.url).digest('hex') + '.json']);

  const called = server.call();
  assert.equal(called.code, 0, called.out);
  assert.deepEqual(JSON.parse(called.stdout), tools);
  assert.doesNotMatch(called.out, secrets);
  const log = server.requests();
  assert.equal(log.length, 14);
  assertAccessHeaders(log, cloudflare);
  for (const { headers } of log.slice(-4)) assert.equal(headers.authorization, 'Bearer MCPTOKEN1');
});

test('MCP renewal replaces rejected Cloudflare credentials after a successful exchange', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'json', { box, tls: testCertificate(box), access: cloudflare });
  const stale = { clientId: 'STALE-ID', clientSecret: 'STALE-SECRET' };
  writeToken(box, server.url, { cloudflare: stale });
  const result = server.token([], writeServiceToken(box));
  assert.equal(result.code, 0, result.out);
  assert.doesNotMatch(result.out, /STALE-ID|STALE-SECRET/);
  assert.doesNotMatch(result.out, secrets);
  assert.deepEqual(JSON.parse(readFileSync(tokenFile(box, server.url), 'utf8')).cloudflare, cloudflare);
  const [rejected, ...retried] = server.requests();
  assert.equal(rejected.path, discovery);
  assert.equal(retried[0].path, discovery);
  assertAccessHeaders([rejected], stale);
  assertAccessHeaders(retried, cloudflare);
});

test('mcp token accepts Cloudflare credentials only from a private regular file', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'json', { box, tls: testCertificate(box), access: cloudflare });
  const credentials = writeServiceToken(box);
  const file = credentials.CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE;
  chmodSync(file, 0o644);
  const readable = server.token([], credentials);
  assert.equal(readable.code, 1, readable.out);
  assert.match(readable.out, /private, owner-only JSON file/i);

  chmodSync(file, 0o600);
  const link = join(box.home, 'access-link.json');
  symlinkSync(file, link);
  const symlinked = server.token([], { CODELAUNCH_MCP_CLOUDFLARE_CREDENTIALS_FILE: link });
  assert.equal(symlinked.code, 1, symlinked.out);
  assert.match(symlinked.out, /private, owner-only JSON file/i);
  assert.deepEqual(server.requests(), []);
  assert.equal(existsSync(tokenFile(box, server.url)), false);
});

test('mcp token refuses directories with inherited credential access', async (t) => {
  if (process.platform === 'linux' && spawnSync('setfacl', ['--version']).error?.code === 'ENOENT') {
    t.skip('setfacl is unavailable');
    return;
  }
  const server = await startMcp(t);
  const { box, url } = server;
  const temp = join(box.home, 'temp');
  mkdirSync(temp, { mode: 0o700 });
  writeToken(box, url);
  const previous = readFileSync(tokenFile(box, url), 'utf8');
  const [command, ...args] = process.platform === 'darwin'
    ? ['chmod', '+a', 'everyone allow read,execute,file_inherit,directory_inherit']
    : ['setfacl', '-d', '-m', 'u:65534:rx'];
  for (const dir of [temp, tokenDir(box)]) {
    const acl = spawnSync(command, [...args, dir], { encoding: 'utf8' });
    assert.equal(acl.status, 0, acl.stderr);
  }
  if (process.platform === 'darwin') {
    const xattr = spawnSync('xattr', ['-w', 'com.codelaunch.test', '1', tokenDir(box)], { encoding: 'utf8' });
    assert.equal(xattr.status, 0, xattr.stderr);
  }
  const rejectedTemp = server.token([], { TMPDIR: temp });
  assert.equal(rejectedTemp.code, 1, rejectedTemp.out);
  assert.match(rejectedTemp.out, /private MCP temporary directory/i);
  assert.deepEqual(server.requests(), []);
  assert.deepEqual(readdirSync(temp), []);

  const rejectedCall = server.call();
  assert.equal(rejectedCall.code, 1, rejectedCall.out);
  assert.match(rejectedCall.out, /invalid.*MCP token file/i);
  assert.deepEqual(server.requests(), []);

  const rejectedStorage = server.token();
  assert.equal(rejectedStorage.code, 1, rejectedStorage.out);
  assert.match(rejectedStorage.out, /could not write the MCP token/i);
  assert.equal(readFileSync(tokenFile(box, url), 'utf8'), previous);
  assert.deepEqual(readdirSync(tokenDir(box)), [createHash('sha256').update(url).digest('hex') + '.json']);
});

test('mcp token refuses to write in a credential directory accessible to the group', async (t) => {
  const server = await startMcp(t);
  const { box, url } = server;
  const dir = tokenDir(box);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o750);
  const renew = server.token();
  assert.equal(renew.code, 1, renew.out);
  assert.match(renew.out, /could not write the MCP token/i);
  assert.equal(existsSync(tokenFile(box, url)), false);
  assert.deepEqual(readdirSync(dir), []);
});

for (const entry of ['file', 'directory']) {
  test(`MCP calls and renewals refuse a symlinked credential ${entry}`, async (t) => {
    const server = await startMcp(t);
    const { box, url } = server;
    const file = tokenFile(box, url);
    writeToken(box, url);
    const previous = readFileSync(file, 'utf8');
    const inode = statSync(file).ino;
    const path = entry === 'file' ? file : tokenDir(box);
    const target = `${path}.original`;
    renameSync(path, target);
    symlinkSync(target, path);

    const call = server.call();
    assert.equal(call.code, 1, call.out);
    assert.match(call.out, /invalid.*MCP token file/i);
    assert.deepEqual(server.requests(), []);

    const renew = server.token();
    assert.equal(renew.code, 1, renew.out);
    assert.match(renew.out, /could not write the MCP token/i);
    assert.equal(readFileSync(file, 'utf8'), previous);
    assert.equal(statSync(file).ino, inode);
  });
}

test('HTTPS --direct stores and uses a connection without Cloudflare headers', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'json', { box, tls: testCertificate(box) });
  const credentials = writeServiceToken(box);
  writeToken(box, server.url, { cloudflare });
  const redeemed = server.token(['--direct'], credentials);
  assert.equal(redeemed.code, 0, redeemed.out);
  assert.equal(JSON.parse(readFileSync(tokenFile(box, server.url), 'utf8')).cloudflare, undefined);
  const called = server.call(['tools/list'], credentials);
  assert.equal(called.code, 0, called.out);
  server.setScenario('unauthorized');
  const revoked = server.call(['tools/list'], credentials);
  assert.equal(revoked.code, 1, revoked.out);
  assert.ok(revoked.out.includes(`codelaunch mcp token --url ${server.url} --direct`));
  assertAccessHeaders(server.requests());

  const calls = server.requests().length;
  writeToken(box, server.url, { token: undefined });
  const missingBearer = server.call(['tools/list'], credentials);
  assert.equal(missingBearer.code, 1, missingBearer.out);
  assert.ok(missingBearer.out.includes(`codelaunch mcp token --url ${server.url} --direct`));
  assert.equal(server.requests().length, calls);
});

test('HTTPS --direct reports a Cloudflare rejection when Access protects the origin', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'json', { box, tls: testCertificate(box), access: cloudflare });
  const result = server.token(['--direct'], writeServiceToken(box));
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, accessFailure);
  assert.equal(existsSync(tokenFile(box, server.url)), false);
  const log = server.requests();
  assert.equal(log.length, 1);
  assertAccessHeaders(log);
});

test('plain HTTP outside the supported loopback names requires --direct and warns once', async (t) => {
  const server = await startMcp(t, 'json', { host: '::1' });
  const rejected = server.token();
  assert.equal(rejected.code, 2, rejected.out);
  assert.match(rejected.out, /is plain http\.\s+Use https, or pass --direct if you trust this network\./);
  assert.deepEqual(server.requests(), []);
  const accepted = server.token(['--direct']);
  assert.equal(accepted.code, 0, accepted.out);
  assert.equal([...accepted.out.matchAll(/plain http sends the token unencrypted/gi)].length, 1, accepted.out);
  const called = server.call();
  assert.equal(called.code, 0, called.out);
  assert.doesNotMatch(called.out, /plain http sends the token unencrypted/i);
  server.setScenario('unauthorized');
  const revoked = server.call();
  assert.equal(revoked.code, 1, revoked.out);
  assert.ok(revoked.out.includes(`codelaunch mcp token --url ${server.url} --direct`));
  assertAccessHeaders(server.requests());
});

test('credentials are isolated by origin and shared across equivalent URL spellings', async (t) => {
  const box = sandbox();
  const tls = testCertificate(box);
  const first = await startMcp(t, 'json', { box, name: 'first', tls, access: cloudflare });
  const otherAccess = { clientId: 'OTHER-CF-ID', clientSecret: 'OTHER-CF-SECRET' };
  const second = await startMcp(t, 'json', { box, name: 'second', tls, access: otherAccess, token: 'MCPTOKEN2' });

  const pairedFirst = first.token([], writeServiceToken(box));
  assert.equal(pairedFirst.code, 0, pairedFirst.out);
  const missing = second.call();
  assert.equal(missing.code, 1, missing.out);
  assert.match(missing.out, /no MCP token/i);
  assert.deepEqual(second.requests(), []);
  const alias = first.url.replace('127.0.0.1', 'localhost');
  const aliasCall = box.run(['mcp', 'call', '--url', alias, 'tools/list'], { CURL_CA_BUNDLE: tls[1] });
  assert.equal(aliasCall.code, 1, aliasCall.out);
  assert.match(aliasCall.out, /no MCP token/i);
  assert.equal(first.requests().length, 5);

  const pairedSecond = second.token([], writeServiceToken(box, otherAccess, 'other-access.json'));
  assert.equal(pairedSecond.code, 0, pairedSecond.out);
  const sameOrigin = box.run(['mcp', 'call', '--url', `${first.url.replace('https:', 'HTTPS:')}/`, 'tools/list'], {
    CURL_CA_BUNDLE: tls[1],
  });
  assert.equal(sameOrigin.code, 0, sameOrigin.out);
  const secondCall = second.call();
  assert.equal(secondCall.code, 0, secondCall.out);
  assert.equal(readdirSync(tokenDir(box)).length, 2);
  assertAccessHeaders(first.requests(), cloudflare);
  assertAccessHeaders(second.requests(), otherAccess);
  for (const { headers } of first.requests().slice(-4)) assert.equal(headers.authorization, 'Bearer MCPTOKEN1');
  for (const { headers } of second.requests().slice(-4)) assert.equal(headers.authorization, 'Bearer MCPTOKEN2');
});

test('mcp call validates the origin inside the stored connection before sending credentials', async (t) => {
  const server = await startMcp(t);
  writeToken(server.box, server.url, { url: server.url.replace('127.0.0.1', 'localhost') });
  const result = server.call();
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /invalid.*MCP token file/i);
  assert.doesNotMatch(result.out, secrets);
  assert.deepEqual(server.requests(), []);
});

test('mcp call initializes, requests, and closes its own session', async (t) => {
  const server = await startMcp(t);
  writeToken(server.box, server.url);
  const result = server.call();
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(JSON.parse(result.stdout), tools);

  const log = server.requests();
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

test('mcp call reads the SSE reply after notifications and closes the session', async (t) => {
  const server = await startMcp(t, 'sse');
  writeToken(server.box, server.url);
  const params = { name: 't3_project_list', arguments: {} };
  const result = server.call(['tools/call', JSON.stringify(params)]);
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(JSON.parse(result.stdout), { content: [{ type: 'text', text: 'No projects' }] });
  const log = server.requests();
  assert.deepEqual(JSON.parse(log[2].body), { jsonrpc: '2.0', id: 1, method: 'tools/call', params });
  assert.equal(log.at(-1).method, 'DELETE');
});

for (const scenario of ['incompatible-protocol', 'malformed-initialize']) {
  test(`mcp call closes a session after an invalid handshake (${scenario})`, async (t) => {
    const server = await startMcp(t, scenario);
    writeToken(server.box, server.url);
    const result = server.call();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /did not initialize with protocol 2025-06-18/);
    assert.deepEqual(server.requests().map(({ method }) => method), ['POST', 'DELETE']);
  });
}

test('mcp call prints JSON-RPC errors and closes the session', async (t) => {
  const server = await startMcp(t, 'rpc-error');
  writeToken(server.box, server.url);
  const result = server.call();
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /Method not found/);
  assert.equal(server.requests().at(-1).method, 'DELETE');
});

test('mcp call prints tool errors as JSON and fails', async (t) => {
  const server = await startMcp(t, 'tool-error');
  writeToken(server.box, server.url);
  const result = server.call();
  assert.equal(result.code, 1, result.out);
  assert.deepEqual(JSON.parse(result.stdout), { isError: true, content: [{ type: 'text', text: 'Tool failed' }] });
  assert.equal(server.requests().at(-1).method, 'DELETE');
});

test('mcp call distinguishes a rejected bearer from Cloudflare Access failures and rejects redirects', async (t) => {
  const box = sandbox();
  const server = await startMcp(t, 'unauthorized', { box, tls: testCertificate(box), access: cloudflare });
  writeToken(box, server.url, { cloudflare });

  const unauthorized = server.call();
  assert.equal(unauthorized.code, 1, unauthorized.out);
  assert.match(unauthorized.out, bearerFailure);
  assert.match(unauthorized.out, /codelaunch mcp token/);
  assert.doesNotMatch(unauthorized.out, accessFailure);
  assert.doesNotMatch(unauthorized.out, secrets);

  for (const scenario of ['access-unauthorized', 'access-forbidden', 'mcp-redirect']) {
    server.setScenario(scenario);
    const result = server.call();
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, accessFailure);
    assert.doesNotMatch(result.out, bearerFailure);
    assert.doesNotMatch(result.out, secrets);
  }
  assert.deepEqual(server.requests().map(({ method, path }) => `${method} ${path}`), Array(4).fill('POST /mcp'));
});

test('mcp call explains how to set up a missing token and ignores the former local record', async (t) => {
  const { box, url, call, requests } = await startMcp(t);
  mkdirSync(tokenDir(box), { recursive: true, mode: 0o700 });
  writeFileSync(join(tokenDir(box), 'local.json'), JSON.stringify({
    url, token: 'MCPTOKEN1', access: 'auto', expiresAt: '2099-01-01T00:00:00Z',
  }), { mode: 0o600 });
  const result = call();
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, /no MCP token/i);
  assert.match(result.out, /codelaunch mcp token/);
  assert.deepEqual(requests(), []);
});
