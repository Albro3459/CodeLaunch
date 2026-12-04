# Quick Setup

Day-to-day start and stop. Full docs: [SETUP.md](SETUP.md).

## One-time Mac prep

- Plug into power. Required.
- System Settings -> General -> Sharing -> **Remote Login** on.
- System Settings -> Battery -> Options -> **Wake for network access**: "Only on
  power adapter" is fine.
- Check it while plugged in: `pmset -g | grep womp` shows `1`.

Then you can lock the screen and close the lid. On battery it stops.

## Start

```bash
./start.sh
```

`start.sh` starts or reuses `caffeinate -dims`, then calls `./t3-start.sh`.
A TTL like `5m` (default 15m) and `-d`/`--detached` are passed through.
Pairing options apply in custom mode.

**`T3_MODE=connect` (default):** checks `t3 connect status`, signs in and links this
environment if needed, starts the server, then tells you to sign in from any device -
no pairing code, tunnel, or hostname involved:

```
https://app.t3.codes
the T3 Code app on iOS
```

**`T3_MODE=custom`:** prints a pairing code and a numbered list of URLs instead. Press
`c` and pick a number to show that QR, `q` to leave the helper without stopping
anything. With `T3_CUSTOM_ACCESS=full` the URLs go through Cloudflare Access at
`T3_HOSTNAME`. With `T3_CUSTOM_ACCESS=direct` they point at this machine
(`http://127.0.0.1:$T3_PORT`), plus LAN/Wi-Fi and VPN addresses when `T3_BIND=all`.
**`T3_BIND=all` is not VPN-only: every device that can route to this machine,
including everything else on your Wi-Fi, can reach the port - the pairing code is the
only gate.** [More on modes](SETUP.md#modes),
[more on direct LAN/VPN pairing](SETUP.md#direct-lanvpn-pairing).

## Stop and restart

```bash
./stop.sh
./stop.sh --all
./t3-restart.sh
```

`./stop.sh` calls `./t3-stop.sh` to stop the managed backend, its Warp shells,
and its tunnel. Use `--all` to also stop the `caffeinate` process CodeLaunch started.
`./stop.sh t3` is a shortcut for `./t3-stop.sh`.

Use `./t3-restart.sh` to pick up a new release on the configured channel or reload
CLI authentication. It runs `./t3-stop.sh` followed by `./t3-start.sh` with the
same options, such as `-d 5m` for a five-minute pairing token without the menu.

## Push notifications

**Connect mode:** remote access can work while mobile notifications and Live
Activities are off. On an already linked machine, enable activity publishing from
the CLI:

```bash
. ./scripts/env.sh
codelaunch_load_env T3_CHANNEL T3_CHANNEL_SKIP_CHECK T3_PACKAGE T3_VERSION &&
  codelaunch_t3_cli_init "${T3_PACKAGE:-t3}@${T3_VERSION:-${T3_CHANNEL:-latest}}" &&
  codelaunch_t3_cli connect publish &&
  codelaunch_t3_cli connect status
```

The helper uses the CLI configured in `.env`. Publishing takes effect immediately
and survives restarts. See the [CodeWarp settings](SETUP.md#npm-package).
You can leave T3 running in the CLI. No desktop app or localhost pairing is needed.
`T3_PUBLISH_ACTIVITY` is ignored in Connect mode, and CodeLaunch's startup checks
do not verify that the publishing flag is enabled.

On the phone, sign in to the same T3 Connect account and enable **Device
Notifications** and **Live Activity Updates** in **Settings → Notifications**.
Background the app to check ordinary alerts, which stay quiet while it is open.

**Custom mode:** publishing is optional and off by default. It sends thread and
project titles to `relay.t3.codes`, which forwards them to your phone. No code or
diffs are sent, and it does not use your tunnel.
[More](SETUP.md#publishing-agent-activity).

```bash
./t3-publish.sh
```

Custom mode: signs you in from any device with a browser, then links this machine.
Set `T3_PUBLISH_ACTIVITY=1` in `.env` and restart with `./t3-stop.sh && ./t3-start.sh`.
Connect mode: `--check-only` reports that publishing is managed by T3 Connect,
`--verify-only` is a no-op, and setup refuses - there is no publish-only link to set
up in that mode. `--disable` works in both modes without signing out.

Setup survives `stop.sh` and reboots, so there is nothing to re-run. In custom mode,
`t3-start.sh` checks it twice: against `.env` before starting the backend, then once
the backend (and the tunnel, in `full`) is up, to see whether the link actually worked
this boot. The second check exists
because `t3 connect status` only reads local files, so it keeps reporting success long
after the credential stopped working.

## Useful

```bash
./t3-start.sh                        # start/reuse T3 alone, any mode
./t3-stop.sh                         # stop only the T3 server, its Warp shells + tunnel CodeLaunch owns
. ./scripts/env.sh
codelaunch_load_env T3_CHANNEL T3_CHANNEL_SKIP_CHECK T3_PACKAGE T3_VERSION
codelaunch_t3_cli_init "${T3_PACKAGE:-t3}@${T3_VERSION:-${T3_CHANNEL:-latest}}"
codelaunch_t3_cli auth session list       # active device sessions
codelaunch_t3_cli auth pairing list       # outstanding pairing tokens
codelaunch_t3_cli auth pairing revoke <id>
```

Logs saved in `$HOME/.codelaunch/run/`.
