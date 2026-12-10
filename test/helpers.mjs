import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';

const root = join(import.meta.dirname, '..');
const cli = join(root, 'bin', 'codelaunch');
const fakes = join(root, 'test', 'fakes');

// Each test stops its own processes first
const homes = [];
after(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true });
});

// A temp HOME with its own config and run dir, and fake npx, caffeinate and
// cloudflared first on PATH. Pass null to leave the config out
export function sandbox(config = {}, { fresh = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'codelaunch-test-'));
  homes.push(home);
  const runDir = join(home, '.codelaunch', 'run');
  if (!fresh) mkdirSync(runDir, { recursive: true });

  const box = {
    home,
    runDir,
    setConfig(values) {
      mkdirSync(join(home, '.codelaunch'), { recursive: true });
      const lines = Object.entries(values).map(([key, value]) => `${key}=${value}\n`);
      writeFileSync(join(home, '.codelaunch', '.env'), lines.join(''));
    },
    run(args, env = {}, input) {
      const result = spawnSync(cli, args, {
        encoding: 'utf8',
        input,
        // Piped commands must not prompt on the terminal running the tests
        detached: input !== undefined,
        timeout: 120_000,
        env: {
          HOME: home,
          PATH: `${fakes}:${process.env.PATH}`,
          TMPDIR: process.env.TMPDIR,
          FAKE_DIR: home,
          T3_CHANNEL_SKIP_CHECK: '1',
          ...env,
        },
      });
      return { code: result.status, out: result.stdout + result.stderr, stdout: result.stdout };
    },
    // The t3 args each fake npx call got
    calls() {
      const log = join(home, 'npx.log');
      return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
    },
    pid(name) {
      const file = join(runDir, `${name}.pid`);
      return existsSync(file) ? Number(readFileSync(file, 'utf8')) : null;
    },
    stop() {
      box.run(['server', 'stop', '--all']);
    },
  };
  if (config) box.setConfig(config);
  return box;
}

// Custom/direct on a free port, never the live server's
export async function customSandbox(config = {}) {
  const port = await freePort();
  const box = sandbox({ T3_MODE: 'custom', T3_CUSTOM_ACCESS: 'direct', T3_PORT: port, ...config });
  box.port = port;
  return box;
}

export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function freePort() {
  return new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// A listener on port that CodeLaunch didn't start. Resolves with the process
export function listen(port, host = '127.0.0.1') {
  const child = spawn(
    process.execPath,
    ['-e', `require('net').createServer().listen(${port}, '${host}', () => console.log('up'))`],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  return new Promise((resolve) => child.stdout.once('data', () => resolve(child)));
}
