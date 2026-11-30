import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const codeLaunch = fileURLToPath(new URL('..', import.meta.url));
const directories = [];

afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codelaunch-warp-'));
  directories.push(root);
  const home = path.join(root, 'home');
  const launch = path.join(root, 'CodeLaunch');
  for (const dir of [home, path.join(launch, 'scripts'), path.join(root, 'bin')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const file of ['scripts/env.sh', 't3-publish.sh']) {
    fs.copyFileSync(path.join(codeLaunch, file), path.join(launch, file));
  }
  const calls = path.join(root, 'calls');
  fs.writeFileSync(path.join(root, 'bin/npx'), `#!${process.execPath}
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FIXTURE_CALLS, JSON.stringify(args) + '\\n');
if (args.join(' ') !== '--yes @albro3459/t3-code-warp@0.1.11-warp.1 connect status --json') {
  throw new Error('unexpected CLI command');
}
console.log(process.env.FIXTURE_STATUS);
`, { mode: 0o700 });
  fs.writeFileSync(path.join(launch, '.env'), 'T3_MODE=custom\nT3_PORT=49999\nT3_PUBLISH_ACTIVITY=1\nT3_PACKAGE=@albro3459/t3-code-warp\nT3_VERSION=0.1.11-warp.1\n', { mode: 0o600 });
  return {
    home, launch, calls,
    env: { HOME: home, PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, FIXTURE_CALLS: calls },
  };
}

function shell(f, command, extra = {}) {
  return spawnSync('/bin/bash', ['--noprofile', '--norc', '-c', command], {
    cwd: f.launch, env: { ...f.env, ...extra }, encoding: 'utf8', timeout: 15_000,
  });
}

test('the npm CLI uses the selected channel or exact version', () => {
  const f = fixture();
  const init = 'source scripts/env.sh; codelaunch_t3_cli_init "${T3_PACKAGE:-t3}@${T3_VERSION:-${T3_CHANNEL:-latest}}" || exit $?; printf "%s\\n" "${CODELAUNCH_T3_CLI[@]}"';
  const warp = '@albro3459/t3-code-warp';
  for (const [env, pkg] of [
    [{}, 't3@latest'],
    [{ T3_CHANNEL: 'nightly' }, 't3@nightly'],
    [{ T3_PACKAGE: warp }, `${warp}@latest`],
    [{ T3_PACKAGE: warp, T3_CHANNEL: 'nightly', T3_VERSION: '0.1.11-warp.1', T3_CHANNEL_SKIP_CHECK: '1' }, `${warp}@0.1.11-warp.1`],
  ]) {
    const result = shell(f, init, env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `npx\n--yes\n${pkg}\n`);
  }
  for (const env of [
    { T3_PACKAGE: warp, T3_CHANNEL: 'nightly' },
    { T3_PACKAGE: warp, T3_CHANNEL: 'nightly', T3_VERSION: '0.1.11-warp.1' },
    { T3_PACKAGE: warp, T3_CHANNEL: 'nightly', T3_VERSION: '1.2.3 - 2.0.0', T3_CHANNEL_SKIP_CHECK: '1' },
  ]) {
    const result = shell(f, init, env);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Set T3_CHANNEL=latest/);
  }
});

test('publish checks require desired publish-only mode, authorization and a non-revoked provisioned link', () => {
  const f = fixture();
  const ready = { desired: true, authenticated: true, linked: true, revoked: false, linkMode: 'publish_only', publishAgentActivity: true };
  for (const [patch, message] of [
    [{}, /publish agent activity ok/],
    [{ desired: false }, /no desired environment link/],
    [{ revoked: true }, /environment link revoked/],
    [{ linkMode: 'managed' }, /managed link mode/],
    [{ linked: false }, /environment link pending/],
    [{ authenticated: false }, /not signed in/],
    [{ publishAgentActivity: false }, /publishing flag is off/],
  ]) {
    const result = shell(f, './t3-publish.sh --check-only', { FIXTURE_STATUS: JSON.stringify({ ...ready, ...patch }) });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, message);
    if (Object.keys(patch).length) assert.doesNotMatch(result.stdout, /publish agent activity ok/);
  }
  const managed = shell(f, './t3-publish.sh --verify-only', {
    FIXTURE_STATUS: JSON.stringify({ ...ready, linkMode: 'managed' }),
  });
  assert.equal(managed.status, 0, managed.stderr);
  assert.match(managed.stdout, /managed link mode/);
  assert.equal(fs.existsSync(path.join(f.home, '.codelaunch')), false);
  const incomplete = { ...ready };
  delete incomplete.linkMode;
  const invalid = shell(f, './t3-publish.sh --check-only', { FIXTURE_STATUS: JSON.stringify(incomplete) });
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stdout, /invalid or incomplete JSON/);
  const calls = fs.readFileSync(f.calls, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls, Array(9).fill(['--yes', '@albro3459/t3-code-warp@0.1.11-warp.1', 'connect', 'status', '--json']));
});

test('both server recognizers keep packaged and old source servers and exclude desktop and daemon', () => {
  const f = fixture();
  const result = shell(f, `
source scripts/env.sh
ps() {
  case "$*" in
    *' -o comm=') echo '/node' ;;
    *'101'*) echo '/node /checkout/t3code/scripts/warp-cli.ts serve --host 0.0.0.0' ;;
    *'102'*) echo '/node /checkout/t3code/apps/server/src/bin.ts serve' ;;
    *'103'*) echo '/package/t3 serve' ;;
    *'104'*) echo '/Applications/T3.app/Contents/MacOS/t3 serve' ;;
    *'105'*) echo '/node /checkout/panelwarp/daemon.js' ;;
  esac
}
pgrep() {
  case "$*" in
    '-P 100') printf '101\\n105\\n' ;;
    '-P '*) return 1 ;;
    '-f '*)
      case "$2" in *'/t3code/scripts/warp-cli\\.ts serve'*) printf '101\\n102\\n103\\n104\\n105\\n' ;; *) return 1 ;; esac ;;
  esac
}
codelaunch_t3_is_serve 101 || exit 1
codelaunch_t3_is_serve 102 || exit 1
codelaunch_t3_is_serve 103 || exit 1
if codelaunch_t3_is_serve 104 || codelaunch_t3_is_serve 105; then exit 1; fi
codelaunch_t3_unowned_pids 102
codelaunch_t3_descendant_pids 100

lsof() { printf '%s\\n' "$listening_pid"; }
for listening_pid in 101 102; do
  codelaunch_t3_backend_listening || exit 1
done
listening_pid=105
if codelaunch_t3_backend_listening; then exit 1; fi
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '101\n103\n101\n');
});

test('stop selects attached and orphaned Warp daemons belonging to the current user', () => {
  const f = fixture();
  const result = shell(f, `
source scripts/env.sh
fixture_runtime="$HOME/Warp state/runtime/versions/0.1.11-warp.1"
other_runtime="$HOME/other/runtime/versions/0.1.11-warp.1"
ps() {
  [ "$1 $2 $4 $5" = '-ww -p -o ppid=,uid=,args=' ] || return 1
  case "$3" in
    201) echo "  100 $EUID /node /checkout/panelwarp/daemon.js" ;;
    202) echo "    1 $EUID /node /checkout/panelwarp/daemon.js" ;;
    203) echo "    1 $EUID /node /other/panelwarp/daemon.js" ;;
    204) echo "  300 $EUID /node /checkout/panelwarp/daemon.js" ;;
    205) echo "    1 $EUID less /checkout/panelwarp/daemon.js" ;;
    206) echo "    1 $EUID $fixture_runtime/t3 __warp-daemon $fixture_runtime/panelwarp/daemon.js" ;;
    207) echo "    1 $((EUID + 1)) $fixture_runtime/t3 __warp-daemon $fixture_runtime/panelwarp/daemon.js" ;;
    208) echo "    1 $EUID $other_runtime/t3 __warp-daemon $other_runtime/panelwarp/daemon.js" ;;
    209) echo "  100 $EUID $other_runtime/t3 __warp-daemon $other_runtime/panelwarp/daemon.js" ;;
    210) echo "    1 $EUID $fixture_runtime/t3 __warp-daemon $other_runtime/panelwarp/daemon.js" ;;
  esac
}
pgrep() { [ "$*" = '-f /panelwarp/daemon\\.js' ] && printf '%s\\n' 201 202 203 204 205 206 207 208 209 210; }
T3CODE_HOME='~/Warp state/'
T3_PACKAGE=t3
# PID 203 has the right command and owner but is missing from the T3 home's state
state="$HOME/Warp state/userdata/warp/daemon/pty-host.json"
mkdir -p "$(dirname "$state")"
printf '{"pid":206,"previous":[{"pid":202},{"pid":204},{"pid":205},{"pid":207},{"pid":208},{"pid":210}]}' > "$state"
codelaunch_t3_warp_daemon_pids 100
echo --
codelaunch_t3_warp_daemon_pids ''
echo --
T3CODE_HOME="$HOME/other"
codelaunch_t3_warp_daemon_pids ''
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '201\n209\n--\n202\n206\n--\n');
});

test('the live-server check sees T3 servers however they were started, and not other listeners', () => {
  const f = fixture();
  const result = shell(f, `
source scripts/env.sh
lsof() { printf '%s\\n' $FIXTURE_PIDS; }
ps() {
  local pid=$3 field=$5
  if [ "$1" = -p ]; then pid=$2; field=$4; fi
  case "$field:$pid" in
    args=:301) echo 'node ./scripts/warp-cli.ts serve --port 4000' ;;
    args=:302) echo 'node src/bin.ts serve' ;;
    args=:303) echo 'python3 -m http.server --directory ./t3' ;;
    args=:304) echo '/Users/me/Warp state/runtime/versions/1.2.3/t3 serve' ;;
    comm=:304) echo '/Users/me/Warp state/runtime/versions/1.2.3/t3' ;;
    args=:305) echo '/x/runtime/versions/1/t3 __warp-daemon /x/runtime/versions/1/panelwarp/daemon.js' ;;
    comm=:305) echo '/x/runtime/versions/1/t3' ;;
    comm=:*) echo node ;;
  esac
}
for FIXTURE_PIDS in 301 302 303 304 305; do
  if codelaunch_t3_backend_listening; then echo "$FIXTURE_PIDS yes"; else echo "$FIXTURE_PIDS no"; fi
done
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '301 yes\n302 yes\n303 no\n304 yes\n305 no\n');
});

test('ownership still requires matching PID, command and start identity', () => {
  const f = fixture();
  const result = shell(f, `
source scripts/env.sh
mkdir -p "$HOME/.codelaunch/run"
printf '101\\nstart-identity\\n/node /checkout/t3code/scripts/warp-cli.ts serve\\ncustom-full\\n' > "$HOME/.codelaunch/run/t3-serve.pid"
kill() { [ "$*" = '-0 101' ]; }
codelaunch_t3_command() { printf '%s\\n' "$FIXTURE_COMMAND"; }
codelaunch_t3_start_identity() { printf '%s\\n' "$FIXTURE_IDENTITY"; }
FIXTURE_COMMAND='/node /checkout/t3code/scripts/warp-cli.ts serve'
FIXTURE_IDENTITY=start-identity
codelaunch_t3_owned_pid >/dev/null || exit 1
[ "$CODELAUNCH_T3_PID" = 101 ] && [ "$CODELAUNCH_T3_MODE" = custom-full ] || exit 1
if codelaunch_t3_state_matches 102; then exit 1; fi
FIXTURE_COMMAND='/node /other/t3code/scripts/warp-cli.ts serve'
if codelaunch_t3_state_matches 101; then exit 1; fi
FIXTURE_COMMAND='/node /checkout/t3code/scripts/warp-cli.ts serve'
FIXTURE_IDENTITY=recycled-identity
if codelaunch_t3_state_matches 101; then exit 1; fi
`);
  assert.equal(result.status, 0, result.stderr);
});
