# CodeLaunch CLI plan

One `codelaunch` command on PATH replaces the top-level scripts. The code stays
bash, npm only handles install and linking, and functional tests cover the parts
that are hard to check by hand.

## Install and update

- Published to npm as `@albro3459/codelaunch`, so the installed copy is separate
  from the repo and working on the repo never changes it
- `"bin": { "codelaunch": "bin/codelaunch" }`. The bin is the bash script itself,
  no node wrapper
- `files` limits the package to `bin`, `lib`, and `.env.example`. `os` is
  `darwin`, since it needs `caffeinate`, `pmset`, and `networksetup`
- Install with `npm install -g @albro3459/codelaunch`, update with `@latest`. The
  install lives in the default fnm node version's global bin
- `npm link` points the global command at the repo to try changes, and
  `npm install -g` goes back to the release
- Version bumps use `npm version patch|minor|major` in the PR. A repo `.npmrc`
  sets `git-tag-version=false`, so a bump only edits `package.json`
- After the PR merges, the owner runs `npm run deploy` from `main`
  (`npm publish --access=public`). `prepublishOnly` runs the tests first
- `codelaunch version` prints the version, plus the commit when it runs from a git
  checkout

## Config

- Config moves to `~/.codelaunch/.env`, next to the run dir
- `.env.example` stays in the repo as the template
- `codelaunch setup` copies `.env.example` to `~/.codelaunch/.env` when it's
  missing, never overwrites it, and prints the path. `codelaunch help` prints it too
- Logs and PID files stay in `~/.codelaunch/run/`

## Commands

```
codelaunch start   [TTL] [-d|--detached]
codelaunch stop    [-a|--all]
codelaunch restart [TTL] [-d|--detached]
codelaunch pair    [TTL] [-d|--detached]
codelaunch status
codelaunch logs    [tunnel] [-f]
codelaunch publish [--disable]
codelaunch setup
codelaunch -- <t3 args>
codelaunch version | -v | --version
codelaunch help    | -h | --help
```

- `start`: battery warning, starts or reuses `caffeinate -dims`, then T3 in the
  mode `.env` selects, same as `start.sh` + `t3-start.sh` today. Custom mode ends
  with `pair`
- `stop`: stops the T3 server tree and the tunnel. `--all` also stops caffeinate
- `restart`: checks the mode settings and channel and fetches the package first,
  so a broken config or bad `T3_VERSION` leaves the running server alone. Then
  stops T3 (leaves caffeinate) and runs `start`, which also starts caffeinate when
  it isn't running
- `start` and `restart` refuse without `~/.codelaunch/.env`, since falling back to
  connect mode would relink a custom mode machine
- `pair`: custom mode pairing code and URLs, same as `t3-pair.sh`
- `-d`/`--detached` keeps its current meaning: print the pairing code and URLs
  without the QR menu. The menu is also skipped without a terminal
- `publish`: same as `t3-publish.sh`. `--check-only` becomes an internal function
  that `start` and `status` call
- `--`: passes the rest to the T3 CLI `.env` selects (`t3` or
  `@albro3459/codewarp`), like `codelaunch -- auth session list`. Replaces `t3.sh`
- The server starts from `$HOME`, so it never runs inside whatever directory
  `codelaunch start` ran from
- The server, tunnel, and caffeinate each get their own process group, so Ctrl-C
  at the pairing menu or a dropped SSH session doesn't stop them

### status

Read-only. Shows:

- CodeLaunch version and commit, config path (or that it's missing)
- T3 server: running or not, PID, and whether CodeLaunch started it. A listener
  on `T3_PORT` that CodeLaunch didn't start shows as "not started by codelaunch"
- Package spec (`T3_PACKAGE@T3_VERSION or T3_CHANNEL`) and the running version,
  read from the running binary's path (`~/.t3/runtime/versions/<version>/t3`).
  Shows "unknown" if T3 changes that layout
- Where it listens, from `lsof` on the `t3` binary in the server's process tree.
  Agents under it run their own dev servers
- caffeinate: running or not, PID, whether CodeLaunch started it. Only counts
  `caffeinate -dims`, since T3 runs its own `caffeinate -i -w`
- Mode, plus bind in custom mode
- Access: T3 Connect in connect mode. Tunnel hostname and tunnel PID in
  custom/full. Local URL, plus VPN and Wi-Fi URLs with `T3_BIND=all` (same
  address lookup as `pair`)
- T3 Connect state from `connect status`, plus whether the last start's link was
  accepted, from the server log
- Notifications on or off (`publishAgentActivity`), plus the custom mode
  `T3_PUBLISH_ACTIVITY` mismatch warnings

### logs

- `codelaunch logs` shows the T3 server log, `codelaunch logs tunnel` the
  cloudflared log. They stay separate files
- `-f` follows
- Masks pairing tokens (`Token:`, `#token=`, `token%3D`) and drops the QR code,
  since the server prints its startup token in the log

## Running from inside T3

`stop` and `restart` stop the T3 server, which kills a T3 agent or a shell in
T3's own terminal that runs them. No guard and no background handoff.
`codelaunch help` and README.md say to run them outside T3, like in Terminal or
over SSH.

## Layout

- `bin/codelaunch`: resolves its real path (npm's global bin symlinks to it), loads config,
  dispatches commands. Small commands (help, version, setup, logs, `--`) live here
- `lib/*.sh`: shared helpers, start/restart, stop, pair, publish, status
- `start.sh`, `stop.sh`, `t3-*.sh`, `t3.sh`, and `scripts/` go away, no shims

## Tests

`npm test` runs `node --test` (built in, nothing to install).

Functional tests run the real CLI and real process handling (spawn, `kill`,
`pgrep`, `lsof`). Only T3 and a few tools are faked:

- Each test gets its own temp `HOME`, so it never sees the live server's PID files
- Fake `npx`, `caffeinate`, and `cloudflared` go first on `PATH`
- Fake `npx` logs every T3 call, returns canned `connect status` and
  `auth pairing create` JSON, and its `serve` prints the ready line and keeps a
  child listening on a random port, so there's a real process tree and listener
- Custom mode tests use a random free port, never 3773

Cases:

- `start` writes PID files, a second `start` reuses them
- `stop` kills the whole tree, grandchild included, and leaves caffeinate.
  `stop --all` also stops caffeinate
- A stale PID file pointing at an unrelated process is left alone
- A server that exits before it's ready: exit 1, log tail printed, PID file gone
- Connect mode: signed out → login + link, publish-only link → unlink + link,
  full link → no login or link
- Custom/direct: `pair` without a terminal prints the code and URLs with no menu
- `pair` refuses when `T3_BIND=loopback` but the server listens on every address
- `restart` replaces the server and keeps caffeinate
- Custom/full starts and stops the tunnel
- `status` output for running and stopped
- `logs` masks tokens
- `setup` creates the config once and never overwrites it
- `--` passes args through, plus the `version` and `help` aliases

### Smoke test

`npm run test:smoke`, opt-in, against a real T3 server. It can't touch the live
server or your data:

- Its own temp `HOME` and `T3CODE_HOME`. The real npm cache is shared so npx
  doesn't download the package again
- Drops the `T3_*`, `T3CODE_*`, and `WARP_*` variables agent shells inherit from
  the live server
- The runtime for the pinned version is cloned from `~/.t3/runtime` with APFS
  copy-on-write (`cp -c`), so there's no 600MB download and the real dir isn't shared
- Custom/direct mode, loopback, random free port, no tunnel, no Connect
- Pinned to the package and version the live server runs
- Fake caffeinate
- Aborts before starting if `connect status` in the sandbox shows signed in
- While it runs, checks that none of the sandbox server's open files are under
  the real `~/.t3`
- Checks the live server's PID is still alive before and after
- Runs `start -d`, `pair -d`, `status`, `restart -d`, `stop --all`, then checks
  every process in the sandbox tree is gone

Connect mode shares your sign-in, so it stays a manual check.

## Docs

- README.md: install from npm, `codelaunch setup`, releasing, run `stop`/`restart`
  outside T3
- QUICK-SETUP.md stays lean
- SETUP.md moves to `codelaunch` commands and gets trimmed

## Left out on purpose

- `--json`
- Background handoff for `restart` from an agent, and a guard against it
- Falling back to the last version that started. Pin `T3_VERSION` by hand
- A launchd agent
